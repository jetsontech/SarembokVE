from typing import Any

from ..errors import ApiError, ErrorCode


class TenantService:
    def __init__(self, repository: Any) -> None:
        self.repository = repository

    def list(self, user: dict) -> dict:
        return {"tenants": self.repository.tenants_for_user(user["id"])}

    def get(self, user: dict, tenant_id: str) -> dict:
        tenant = self.repository.tenant_for_user(tenant_id, user["id"])
        if not tenant:
            raise ApiError(ErrorCode.NOT_FOUND, "Tenant not found", 404)
        return {"tenant": tenant}

    def assign_role(self, user: dict, tenant_id: str, principal_id: str, role: str) -> dict:
        tenant = self.repository.tenant_for_user(tenant_id, user["id"])
        if not tenant:
            raise ApiError(ErrorCode.NOT_FOUND, "Tenant not found", 404)
        if tenant["role"] != "admin":
            raise ApiError(ErrorCode.FORBIDDEN, "Tenant administrator role required", 403)
        assignment = self.repository.assign_role(tenant_id, principal_id, role, user["id"])
        if not assignment:
            raise ApiError(ErrorCode.NOT_FOUND, "Principal not found", 404)
        return {"assignment": assignment}
