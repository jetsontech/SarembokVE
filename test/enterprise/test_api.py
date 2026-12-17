import json
import os
import unittest
from unittest.mock import patch

from Runtime.enterprise.api.app import EnterpriseApi
from Runtime.enterprise.api.repository import MemoryRepository
from Runtime.enterprise.config import Settings
from Runtime.enterprise.storage import MemoryBlobStore


class EnterpriseApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.repository = MemoryRepository()
        self.blobs = MemoryBlobStore()
        self.settings = Settings(
            environment="development",
            database_url="",
            jwt_secret="unit-test-secret-is-at-least-32-bytes",
            storage_connection_string="",
            storage_account_url="",
            storage_container_name="exports",
            host="127.0.0.1",
            port=8080,
        )
        self.api = EnterpriseApi(self.repository, self.blobs, self.settings)

    def call(self, method, path, body=None, token=None):
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        return self.api.dispatch(method, path, headers, body)

    def register(self, email="owner@example.com"):
        status, result, _ = self.call(
            "POST",
            "/api/v1/auth/register",
            {"email": email, "password": "a-strong-password-123", "tenantName": "Acme"},
        )
        self.assertEqual(status, 201)
        return result

    def test_registration_login_me_and_refresh_rotation(self):
        account = self.register()
        token = account["accessToken"]
        status, result, _ = self.call("GET", "/api/v1/auth/me", token=token)
        self.assertEqual(status, 200)
        self.assertEqual(result["user"]["email"], "owner@example.com")
        self.assertNotIn("passwordHash", result["user"])

        status, logged_in, _ = self.call(
            "POST",
            "/api/v1/auth/login",
            {"email": "OWNER@example.com", "password": "a-strong-password-123"},
        )
        self.assertEqual(status, 200)
        status, refreshed, _ = self.call(
            "POST", "/api/v1/auth/refresh", {"refreshToken": logged_in["refreshToken"]}
        )
        self.assertEqual(status, 200)
        status, error, _ = self.call(
            "POST", "/api/v1/auth/refresh", {"refreshToken": logged_in["refreshToken"]}
        )
        self.assertEqual(status, 401)
        self.assertEqual(error["error"]["code"], "unauthorized")
        self.assertNotEqual(refreshed["refreshToken"], logged_in["refreshToken"])

        status, _, _ = self.call(
            "POST",
            "/api/v1/auth/register",
            {"email": "owner@example.com", "password": "a-strong-password-123", "tenantName": "Acme"},
        )
        self.assertEqual(status, 409)

        status, _, _ = self.call("POST", "/api/v1/auth/logout", token=refreshed["accessToken"])
        self.assertEqual(status, 200)
        status, error, _ = self.call("GET", "/api/v1/auth/me", token=refreshed["accessToken"])
        self.assertEqual(status, 401)
        self.assertEqual(error["error"]["code"], "unauthorized")

    def test_role_assignment_and_tenant_isolation(self):
        owner = self.register()
        other = self.register("other@example.com")
        tenant_id = owner["tenant"]["id"]
        other_user_id = other["user"]["id"]

        status, value, _ = self.call(
            "POST",
            f"/api/v1/tenants/{tenant_id}/roles",
            {"principalId": other_user_id, "role": "auditor"},
            owner["accessToken"],
        )
        self.assertEqual(status, 201)
        self.assertEqual(value["assignment"]["role"], "auditor")

        status, value, _ = self.call(
            "GET", f"/api/v1/tenants/{tenant_id}", token=other["accessToken"]
        )
        self.assertEqual(status, 200)
        self.assertEqual(value["tenant"]["role"], "auditor")

        status, error, _ = self.call(
            "POST",
            f"/api/v1/tenants/{tenant_id}/roles",
            {"principalId": owner["user"]["id"], "role": "viewer"},
            other["accessToken"],
        )
        self.assertEqual(status, 403)
        self.assertEqual(set(error), {"error"})

    def test_approval_decision_requires_authorized_pending_approval(self):
        account = self.register()
        tenant_id = account["tenant"]["id"]
        self.repository.approvals["approval-1"] = {
            "id": "approval-1", "tenantId": tenant_id, "state": "pending",
        }
        status, result, _ = self.call(
            "POST",
            "/api/v1/approvals/approval-1/decision",
            {"decision": "approved", "rationale": "Reviewed"},
            account["accessToken"],
        )
        self.assertEqual(status, 200)
        self.assertEqual(result["approval"]["state"], "approved")
        status, error, _ = self.call(
            "POST",
            "/api/v1/approvals/approval-1/decision",
            {"decision": "rejected", "rationale": "Already decided"},
            account["accessToken"],
        )
        self.assertEqual(status, 409)
        self.assertEqual(error["error"]["code"], "conflict")

    def test_approval_list_is_authenticated_and_tenant_scoped(self):
        account = self.register()
        tenant_id = account["tenant"]["id"]
        self.repository.approvals["approval-1"] = {
            "id": "approval-1", "tenantId": tenant_id, "policy": "Export",
            "requesterId": account["user"]["id"], "impact": "high",
            "state": "pending", "createdAt": "2026-12-11T00:00:00+00:00",
        }
        status, denied, _ = self.call("GET", "/api/v1/approvals")
        self.assertEqual(status, 401)
        self.assertEqual(denied["error"]["code"], "unauthorized")
        status, response, _ = self.call(
            "GET", "/api/v1/approvals", token=account["accessToken"]
        )
        self.assertEqual(status, 200)
        self.assertEqual([item["id"] for item in response["approvals"]], ["approval-1"])

    def test_audit_search_export_and_download_are_tenant_scoped(self):
        account = self.register()
        tenant_id = account["tenant"]["id"]
        status, result, _ = self.call(
            "GET",
            f"/api/v1/audit/events?tenantId={tenant_id}",
            token=account["accessToken"],
        )
        self.assertEqual(status, 200)
        event_id = result["events"][0]["id"]
        status, created, _ = self.call(
            "POST",
            "/api/v1/audit/exports",
            {"eventIds": [event_id], "format": "json"},
            account["accessToken"],
        )
        self.assertEqual(status, 202)
        export_id = created["exportId"]
        status, info, _ = self.call(
            "GET", f"/api/v1/audit/exports/{export_id}", token=account["accessToken"]
        )
        self.assertEqual(status, 200)
        self.assertEqual(info["export"]["status"], "completed")
        status, content, content_type = self.call(
            "GET",
            f"/api/v1/audit/exports/{export_id}/download",
            token=account["accessToken"],
        )
        self.assertEqual(status, 200)
        self.assertEqual(content_type, "application/json")
        self.assertEqual(json.loads(content)["events"][0]["id"], event_id)

        outsider = self.register("outsider@example.com")
        status, error, _ = self.call(
            "GET", f"/api/v1/audit/exports/{export_id}", token=outsider["accessToken"]
        )
        self.assertEqual(status, 404)
        self.assertEqual(error["error"]["code"], "not_found")

    def test_auth_validation_health_and_openapi(self):
        status, error, _ = self.call("GET", "/api/v1/tenants")
        self.assertEqual(status, 401)
        self.assertEqual(set(error["error"]), {"code", "message", "details"})

        status, error, _ = self.call(
            "POST",
            "/api/v1/auth/register",
            {"email": "bad", "password": "short", "tenantName": "x"},
        )
        self.assertEqual(status, 400)
        self.assertEqual(error["error"]["code"], "validation_error")

        status, health, _ = self.call("GET", "/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(health["status"], "healthy")

        status, openapi, _ = self.call("GET", "/openapi.json")
        self.assertEqual(status, 200)
        self.assertIn("/api/v1/tenants/{tenantId}/roles", openapi["paths"])

    def test_development_configuration_marker_is_exact(self):
        with patch.dict(os.environ, {"SAREMBOK_ENV": "development"}, clear=True):
            settings = Settings.from_env()
            self.assertTrue(settings.is_development)
        with patch.dict(
            os.environ,
            {"SAREMBOK_ENV": "Development", "JWT_SECRET": "x" * 40},
            clear=True,
        ):
            settings = Settings.from_env()
            self.assertFalse(settings.is_development)

    def test_audit_cursor_does_not_skip_the_next_page(self):
        account = self.register()
        tenant_id = account["tenant"]["id"]
        self.call(
            "POST",
            f"/api/v1/tenants/{tenant_id}/roles",
            {"principalId": account["user"]["id"], "role": "admin"},
            account["accessToken"],
        )
        status, first, _ = self.call(
            "GET",
            f"/api/v1/audit/events?tenantId={tenant_id}&limit=1",
            token=account["accessToken"],
        )
        self.assertEqual(status, 200)
        self.assertIsNotNone(first["nextCursor"])
        status, second, _ = self.call(
            "GET",
            f"/api/v1/audit/events?tenantId={tenant_id}&limit=1&cursor={first['nextCursor']}",
            token=account["accessToken"],
        )
        self.assertEqual(status, 200)
        self.assertEqual(len(second["events"]), 1)
        self.assertNotEqual(first["events"][0]["id"], second["events"][0]["id"])


if __name__ == "__main__":
    unittest.main()
