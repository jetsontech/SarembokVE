import json
import logging
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Optional
from urllib.parse import parse_qs, urlsplit

from pydantic import ValidationError

from ..approvals.service import ApprovalService
from ..audit.service import AuditService
from ..auth.service import AuthService
from ..config import Settings
from ..errors import ApiError, ErrorCode
from ..models import (
    ApprovalDecisionRequest,
    AuditExportRequest,
    LoginRequest,
    RefreshRequest,
    RegistrationRequest,
    RoleAssignmentRequest,
)
from ..policies.service import PolicyService
from ..storage import create_blob_store
from ..tenants.service import TenantService
from .repository import PostgresRepository


class JsonLogFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        value = {
            "timestamp": self.formatTime(record, "%Y-%m-%dT%H:%M:%S%z"),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        for field in ("method", "path", "status", "host", "port"):
            if hasattr(record, field):
                value[field] = getattr(record, field)
        if record.exc_info:
            value["exception"] = self.formatException(record.exc_info)
        return json.dumps(value, separators=(",", ":"))


logger = logging.getLogger("sarembok.enterprise.api")
if not logger.handlers:
    handler = logging.StreamHandler()
    handler.setFormatter(JsonLogFormatter())
    logger.addHandler(handler)
    logger.setLevel(logging.INFO)
    logger.propagate = False


OPENAPI_DOCUMENT = {
    "openapi": "3.0.3",
    "info": {"title": "Sarembok Enterprise API", "version": "1.0.0"},
    "servers": [{"url": "/"}],
    "components": {
        "securitySchemes": {
            "BearerAuth": {"type": "http", "scheme": "bearer", "bearerFormat": "JWT"}
        }
    },
    "paths": {
        "/api/health": {"get": {"summary": "Service health"}},
        "/api/v1/auth/register": {"post": {"summary": "Create an account and tenant"}},
        "/api/v1/auth/login": {"post": {"summary": "Create a session"}},
        "/api/v1/auth/me": {"get": {"summary": "Get the current user", "security": [{"BearerAuth": []}]}},
        "/api/v1/auth/refresh": {"post": {"summary": "Rotate a refresh token"}},
        "/api/v1/auth/logout": {"post": {"summary": "Revoke the current session", "security": [{"BearerAuth": []}]}},
        "/api/v1/tenants": {"get": {"summary": "List visible tenants", "security": [{"BearerAuth": []}]}},
        "/api/v1/tenants/{tenantId}": {"get": {"summary": "Get tenant details", "security": [{"BearerAuth": []}]}},
        "/api/v1/tenants/{tenantId}/roles": {"post": {"summary": "Assign a tenant role", "security": [{"BearerAuth": []}]}},
        "/api/v1/policies": {"get": {"summary": "List tenant policies", "security": [{"BearerAuth": []}]}},
        "/api/v1/approvals": {"get": {"summary": "List tenant approvals", "security": [{"BearerAuth": []}]}},
        "/api/v1/approvals/{approvalId}/decision": {"post": {"summary": "Decide an approval", "security": [{"BearerAuth": []}]}},
        "/api/v1/audit/events": {"get": {"summary": "Search tenant audit events", "security": [{"BearerAuth": []}]}},
        "/api/v1/audit/exports": {"post": {"summary": "Create an evidence export", "security": [{"BearerAuth": []}]}},
        "/api/v1/audit/exports/{exportId}": {"get": {"summary": "Get evidence export status", "security": [{"BearerAuth": []}]}},
        "/api/v1/audit/exports/{exportId}/download": {"get": {"summary": "Download an evidence export", "security": [{"BearerAuth": []}]}},
    },
}
_request_models = {
    "/api/v1/auth/register": RegistrationRequest,
    "/api/v1/auth/login": LoginRequest,
    "/api/v1/auth/refresh": RefreshRequest,
    "/api/v1/tenants/{tenantId}/roles": RoleAssignmentRequest,
    "/api/v1/approvals/{approvalId}/decision": ApprovalDecisionRequest,
    "/api/v1/audit/exports": AuditExportRequest,
}
for _path, _operations in OPENAPI_DOCUMENT["paths"].items():
    _path_parameters = [
        {"name": name, "in": "path", "required": True, "schema": {"type": "string"}}
        for name in re.findall(r"{([^}]+)}", _path)
    ]
    for _method, _operation in _operations.items():
        if _path_parameters:
            _operation["parameters"] = _path_parameters
        _success_code = (
            "201"
            if _path in ("/api/v1/auth/register", "/api/v1/tenants/{tenantId}/roles")
            else "202" if _path == "/api/v1/audit/exports" else "200"
        )
        _operation["responses"] = {
            _success_code: {"description": "Successful response"},
            "400": {"description": "Validation error"},
            "401": {"description": "Authentication required"},
            "403": {"description": "Access denied"},
            "503": {"description": "Service unavailable"},
        }
        if _method == "post" and _path in _request_models:
            _operation["requestBody"] = {
                "required": True,
                "content": {
                    "application/json": {
                        "schema": _request_models[_path].model_json_schema()
                        if hasattr(_request_models[_path], "model_json_schema")
                        else _request_models[_path].schema()
                    }
                },
            }


class EnterpriseApi:
    def __init__(self, repository: Any, blob_store: Any, settings: Settings) -> None:
        self.repository = repository
        self.blob_store = blob_store
        self.settings = settings
        self.auth = AuthService(repository, settings.jwt_secret)
        self.tenants = TenantService(repository)
        self.policies = PolicyService(repository)
        self.approvals = ApprovalService(repository)
        self.audit = AuditService(repository, blob_store)

    @staticmethod
    def _validation_error(error: ValidationError) -> ApiError:
        details = [
            {"field": ".".join(str(item) for item in entry["loc"]),
             "message": entry["msg"], "type": entry["type"]}
            for entry in error.errors()
        ]
        return ApiError(ErrorCode.VALIDATION_ERROR, "Request validation failed", 400, details)

    @staticmethod
    def _model(model: Any, body: Any) -> Any:
        try:
            validator = getattr(model, "model_validate", None)
            return validator(body) if validator else model.parse_obj(body)
        except ValidationError as exc:
            raise EnterpriseApi._validation_error(exc)

    @staticmethod
    def _json_body(body: Any) -> dict:
        if not isinstance(body, dict):
            raise ApiError(ErrorCode.VALIDATION_ERROR, "JSON object body required", 400)
        return body

    def _current_user(self, headers: dict[str, str]) -> tuple[dict, str]:
        auth_header = headers.get("authorization", "")
        scheme, _, token = auth_header.partition(" ")
        if scheme.lower() != "bearer" or not token:
            raise ApiError(ErrorCode.UNAUTHORIZED, "Bearer token required", 401)
        return self.auth.authenticate(token)

    def dispatch(
        self,
        method: str,
        target: str,
        headers: Optional[dict[str, str]] = None,
        body: Any = None,
    ) -> tuple[int, Any, str]:
        headers = {k.lower(): v for k, v in (headers or {}).items()}
        parsed = urlsplit(target)
        path = parsed.path.rstrip("/") or "/"
        query = parse_qs(parsed.query, keep_blank_values=False)
        try:
            if method == "GET" and path in ("/openapi.json", "/api/openapi.json"):
                return 200, OPENAPI_DOCUMENT, "application/json"
            if method == "GET" and path == "/api/health":
                services = {
                    "postgresql": bool(self.repository.health()),
                    "blobStorage": bool(self.blob_store.health()),
                }
                healthy = all(services.values())
                return (200 if healthy else 503), {
                    "status": "healthy" if healthy else "unhealthy",
                    "services": services,
                }, "application/json"
            if method == "POST" and path == "/api/v1/auth/register":
                request = self._model(RegistrationRequest, self._json_body(body))
                return 201, self.auth.register(
                    request.email, request.password, request.tenantName
                ), "application/json"
            if method == "POST" and path == "/api/v1/auth/login":
                request = self._model(LoginRequest, self._json_body(body))
                return 200, self.auth.login(request.email, request.password), "application/json"
            if method == "POST" and path == "/api/v1/auth/refresh":
                request = self._model(RefreshRequest, self._json_body(body))
                return 200, self.auth.refresh(request.refreshToken), "application/json"

            user, session_id = self._current_user(headers)
            if method == "GET" and path == "/api/v1/auth/me":
                return 200, {"user": user}, "application/json"
            if method == "POST" and path == "/api/v1/auth/logout":
                self.auth.logout(session_id)
                return 200, {"status": "logged_out"}, "application/json"
            if method == "GET" and path == "/api/v1/tenants":
                return 200, self.tenants.list(user), "application/json"
            match = re.fullmatch(r"/api/v1/tenants/([^/]+)", path)
            if method == "GET" and match:
                return 200, self.tenants.get(user, match.group(1)), "application/json"
            match = re.fullmatch(r"/api/v1/tenants/([^/]+)/roles", path)
            if method == "POST" and match:
                request = self._model(RoleAssignmentRequest, self._json_body(body))
                return 201, self.tenants.assign_role(
                    user, match.group(1), request.principalId, request.role
                ), "application/json"
            if method == "GET" and path == "/api/v1/policies":
                return 200, self.policies.list(user), "application/json"
            if method == "GET" and path == "/api/v1/approvals":
                return 200, {"approvals": self.repository.approvals_for_user(user["id"])}, "application/json"
            match = re.fullmatch(r"/api/v1/approvals/([^/]+)/decision", path)
            if method == "POST" and match:
                request = self._model(ApprovalDecisionRequest, self._json_body(body))
                return 200, self.approvals.decide(
                    user, match.group(1), request.decision, request.rationale
                ), "application/json"
            if method == "GET" and path == "/api/v1/audit/events":
                tenant_id = query.get("tenantId", [None])[0]
                if tenant_id and not self.repository.tenant_for_user(tenant_id, user["id"]):
                    raise ApiError(ErrorCode.FORBIDDEN, "Tenant access denied", 403)
                try:
                    limit = int(query.get("limit", ["100"])[0])
                except ValueError:
                    raise ApiError(ErrorCode.VALIDATION_ERROR, "Invalid limit", 400)
                if limit < 1 or limit > 500:
                    raise ApiError(ErrorCode.VALIDATION_ERROR, "Limit must be between 1 and 500", 400)
                return 200, self.audit.search(
                    user, tenant_id, query.get("action", [None])[0],
                    query.get("cursor", [None])[0], limit,
                ), "application/json"
            if method == "POST" and path == "/api/v1/audit/exports":
                request = self._model(AuditExportRequest, self._json_body(body))
                return 202, self.audit.create_export(
                    user, request.eventIds, request.format
                ), "application/json"
            match = re.fullmatch(r"/api/v1/audit/exports/([^/]+)(/download)?", path)
            if method == "GET" and match:
                if match.group(2):
                    return 200, self.audit.download_export(user, match.group(1)), "application/json"
                return 200, self.audit.get_export(user, match.group(1)), "application/json"
            known_paths = {
                "/api/health", "/api/v1/auth/register", "/api/v1/auth/login",
                "/api/v1/auth/me", "/api/v1/auth/refresh", "/api/v1/auth/logout",
                "/api/v1/tenants", "/api/v1/policies", "/api/v1/audit/events",
                "/api/v1/approvals",
                "/api/v1/audit/exports", "/openapi.json", "/api/openapi.json",
            }
            if path in known_paths or re.fullmatch(
                r"/api/v1/(tenants/[^/]+(?:/roles)?|approvals/[^/]+/decision|audit/exports/[^/]+(?:/download)?)",
                path,
            ):
                raise ApiError(ErrorCode.METHOD_NOT_ALLOWED, "Method not allowed", 405)
            raise ApiError(ErrorCode.NOT_FOUND, "Route not found", 404)
        except ApiError as exc:
            return exc.status, exc.response(), "application/json"
        except Exception:
            logger.exception("Unhandled API request error", extra={"method": method, "path": path})
            error = ApiError(ErrorCode.INTERNAL_ERROR, "Internal server error", 500)
            return 500, error.response(), "application/json"

    def serve(self, host: str, port: int) -> None:
        api = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def _handle(self) -> None:
                try:
                    content_length = int(self.headers.get("Content-Length", "0"))
                except ValueError:
                    status, payload, content_type = 400, ApiError(
                        ErrorCode.VALIDATION_ERROR, "Invalid Content-Length", 400
                    ).response(), "application/json"
                    self._write(status, payload, content_type)
                    return
                if content_length > 1_048_576:
                    self.close_connection = True
                    status, payload, content_type = 413, ApiError(
                        ErrorCode.VALIDATION_ERROR, "Request body is too large", 413
                    ).response(), "application/json"
                else:
                    raw = self.rfile.read(content_length) if content_length else b""
                    body_value = None
                    if raw:
                        try:
                            body_value = json.loads(raw.decode("utf-8"))
                        except (UnicodeDecodeError, json.JSONDecodeError):
                            status, payload, content_type = 400, ApiError(
                                ErrorCode.VALIDATION_ERROR, "Malformed JSON request body", 400
                            ).response(), "application/json"
                            self._write(status, payload, content_type)
                            return
                    status, payload, content_type = api.dispatch(
                        self.command, self.path, dict(self.headers.items()), body_value
                    )
                self._write(status, payload, content_type)

            def _write(self, status: int, payload: Any, content_type: str) -> None:
                raw = payload if isinstance(payload, bytes) else json.dumps(payload).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(raw)))
                self.send_header("X-Content-Type-Options", "nosniff")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(raw)
                logger.info(
                    "HTTP request",
                    extra={"method": self.command, "path": urlsplit(self.path).path, "status": status},
                )

            do_GET = _handle
            do_HEAD = _handle
            do_POST = _handle
            do_PUT = _handle
            do_PATCH = _handle
            do_DELETE = _handle
            do_OPTIONS = _handle

            def log_message(self, fmt: str, *args: Any) -> None:
                return

        server = ThreadingHTTPServer((host, port), Handler)
        server.daemon_threads = True
        logger.info("Enterprise HTTP API listening", extra={"host": host, "port": port})
        try:
            server.serve_forever()
        finally:
            server.server_close()


def create_app(
    settings: Optional[Settings] = None,
    repository: Optional[Any] = None,
    blob_store: Optional[Any] = None,
) -> EnterpriseApi:
    settings = settings or Settings.from_env()
    repository = repository or PostgresRepository(settings.database_url)
    blob_store = blob_store or create_blob_store(settings)
    return EnterpriseApi(repository, blob_store, settings)


def main() -> None:
    settings = Settings.from_env()
    repository = PostgresRepository(settings.database_url)
    repository.initialize()
    blob_store = create_blob_store(settings)
    if settings.is_development:
        blob_store.ensure_container()
    EnterpriseApi(repository, blob_store, settings).serve(settings.host, settings.port)


if __name__ == "__main__":
    main()
