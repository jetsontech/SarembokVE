from typing import Literal, Optional

from pydantic import BaseModel, EmailStr, Field, constr


Password = constr(min_length=12, max_length=128)


class RegistrationRequest(BaseModel):
    email: EmailStr
    password: Password
    tenantName: constr(min_length=2, max_length=120)


class LoginRequest(BaseModel):
    email: EmailStr
    password: constr(min_length=1, max_length=128)


class RefreshRequest(BaseModel):
    refreshToken: constr(min_length=20)


class RoleAssignmentRequest(BaseModel):
    principalId: constr(min_length=1, max_length=128)
    role: Literal["admin", "operator", "auditor", "viewer"]


class ApprovalDecisionRequest(BaseModel):
    decision: Literal["approved", "rejected"]
    rationale: constr(min_length=1, max_length=2000)


class AuditExportRequest(BaseModel):
    eventIds: list[constr(min_length=1, max_length=128)] = Field(
        min_items=1, max_items=1000
    )
    format: Literal["json"] = "json"


class TokenResponse(BaseModel):
    accessToken: str
    refreshToken: str
    tokenType: str = "Bearer"
    expiresIn: int
    user: dict
    tenant: Optional[dict] = None
