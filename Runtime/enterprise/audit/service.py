import base64
import json
import uuid
from typing import Any, Optional

from ..errors import ApiError, ErrorCode


class AuditService:
    def __init__(self, repository: Any, blob_store: Any) -> None:
        self.repository = repository
        self.blob_store = blob_store

    def search(
        self, user: dict, tenant_id: Optional[str], action: Optional[str],
        cursor: Optional[str], limit: int,
    ) -> dict:
        decoded_cursor = None
        if cursor:
            try:
                raw = base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4))
                occurred_at, event_id = json.loads(raw)
                decoded_cursor = (occurred_at, event_id)
            except (ValueError, TypeError, json.JSONDecodeError):
                raise ApiError(ErrorCode.VALIDATION_ERROR, "Invalid audit cursor", 400)
        events = self.repository.audit_events(
            user["id"], tenant_id, action, decoded_cursor, limit + 1
        )
        next_cursor = None
        if len(events) > limit:
            last = events[limit - 1]
            events = events[:limit]
            next_cursor = base64.urlsafe_b64encode(
                json.dumps([last["occurredAt"], last["id"]]).encode()
            ).rstrip(b"=").decode()
        return {"events": events, "nextCursor": next_cursor}

    def create_export(self, user: dict, event_ids: list[str], output_format: str) -> dict:
        if output_format != "json":
            raise ApiError(ErrorCode.VALIDATION_ERROR, "Unsupported export format", 400)
        events = self.repository.events_by_ids(user["id"], event_ids)
        if len(events) != len(set(event_ids)):
            raise ApiError(
                ErrorCode.FORBIDDEN,
                "One or more events are unavailable in your tenant scope",
                403,
            )
        tenant_ids = {event["tenantId"] for event in events}
        if len(tenant_ids) != 1:
            raise ApiError(
                ErrorCode.VALIDATION_ERROR,
                "An export must contain events from exactly one tenant",
                400,
            )
        tenant_id = next(iter(tenant_ids))
        export_id = str(uuid.uuid4())
        blob_name = f"audit-exports/{tenant_id}/{export_id}.json"
        content = json.dumps(
            {"exportId": export_id, "tenantId": tenant_id, "events": events},
            separators=(",", ":"),
        ).encode("utf-8")
        self.blob_store.upload(blob_name, content, "application/json")
        export = self.repository.create_export(
            user["id"], tenant_id, event_ids, blob_name
        )
        return {"exportId": export["id"], "status": export["status"]}

    def get_export(self, user: dict, export_id: str) -> dict:
        export = self.repository.export_for_user(export_id, user["id"])
        if not export:
            raise ApiError(ErrorCode.NOT_FOUND, "Export not found", 404)
        return {
            "export": {k: v for k, v in export.items() if k != "blobName"},
            "downloadUrl": f"/api/v1/audit/exports/{export_id}/download",
        }

    def download_export(self, user: dict, export_id: str) -> bytes:
        export = self.repository.export_for_user(export_id, user["id"])
        if not export:
            raise ApiError(ErrorCode.NOT_FOUND, "Export not found", 404)
        try:
            return self.blob_store.download(export["blobName"])
        except Exception:
            raise ApiError(ErrorCode.SERVICE_UNAVAILABLE, "Export content is unavailable", 503)
