from typing import Any

from ..errors import ApiError, ErrorCode


class ApprovalService:
    def __init__(self, repository: Any) -> None:
        self.repository = repository

    def decide(self, user: dict, approval_id: str, decision: str, rationale: str) -> dict:
        approval = self.repository.decide_approval(
            approval_id, user["id"], decision, rationale
        )
        if not approval:
            raise ApiError(ErrorCode.NOT_FOUND, "Approval not found", 404)
        if approval.get("conflict"):
            raise ApiError(ErrorCode.CONFLICT, "Approval has already been decided", 409)
        return {"approval": approval}
