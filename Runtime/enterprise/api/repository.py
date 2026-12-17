import json
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Iterator, Optional, Protocol


class DuplicateAccountError(Exception):
    pass


class EnterpriseRepository(Protocol):
    def initialize(self) -> None: ...
    def health(self) -> bool: ...
    def register(self, email: str, password_hash: str, tenant_name: str) -> tuple[dict, dict]: ...
    def user_by_email(self, email: str) -> Optional[dict]: ...
    def user_by_id(self, user_id: str) -> Optional[dict]: ...
    def create_session(self, session_id: str, user_id: str, expires_at: datetime) -> None: ...
    def session(self, session_id: str) -> Optional[dict]: ...
    def revoke_session(self, session_id: str) -> None: ...
    def tenants_for_user(self, user_id: str) -> list[dict]: ...
    def tenant_for_user(self, tenant_id: str, user_id: str) -> Optional[dict]: ...
    def assign_role(self, tenant_id: str, principal_id: str, role: str, actor_id: str) -> Optional[dict]: ...
    def policies_for_user(self, user_id: str) -> list[dict]: ...
    def decide_approval(self, approval_id: str, user_id: str, decision: str, rationale: str) -> Optional[dict]: ...
    def audit_events(
        self, user_id: str, tenant_id: Optional[str], action: Optional[str],
        cursor: Optional[tuple[str, str]], limit: int,
    ) -> list[dict]: ...
    def events_by_ids(self, user_id: str, event_ids: list[str]) -> list[dict]: ...
    def create_export(
        self, user_id: str, tenant_id: str, event_ids: list[str], blob_name: str
    ) -> dict: ...
    def export_for_user(self, export_id: str, user_id: str) -> Optional[dict]: ...


def _now() -> datetime:
    return datetime.now(timezone.utc)


class PostgresRepository:
    """PostgreSQL persistence for enterprise identities and control-plane records."""

    def __init__(self, database_url: str) -> None:
        self.database_url = database_url

    @contextmanager
    def _connection(self) -> Iterator[Any]:
        import psycopg

        with psycopg.connect(self.database_url) as connection:
            yield connection

    def initialize(self) -> None:
        from ..migrations import migrate

        migrate(self.database_url, "upgrade")

    def health(self) -> bool:
        try:
            with self._connection() as connection:
                connection.execute("SELECT 1")
            return True
        except Exception:
            return False

    def register(self, email: str, password_hash: str, tenant_name: str) -> tuple[dict, dict]:
        now = _now()
        user = {"id": str(uuid.uuid4()), "email": email, "createdAt": now.isoformat()}
        tenant = {"id": str(uuid.uuid4()), "name": tenant_name, "createdAt": now.isoformat()}
        with self._connection() as connection:
            connection.execute(
                "INSERT INTO enterprise_users(id,email,password_hash,created_at) VALUES (%s,%s,%s,%s)",
                (user["id"], email, password_hash, now),
            )
            connection.execute(
                "INSERT INTO enterprise_tenants(id,name,created_at) VALUES (%s,%s,%s)",
                (tenant["id"], tenant_name, now),
            )
            connection.execute(
                "INSERT INTO enterprise_roles(id,tenant_id,principal_id,role,created_at) VALUES (%s,%s,%s,%s,%s)",
                (str(uuid.uuid4()), tenant["id"], user["id"], "admin", now),
            )
            self._insert_event(
                connection, tenant["id"], user["id"], "account.registered",
                {"email": email},
            )
        return user, tenant

    def user_by_email(self, email: str) -> Optional[dict]:
        with self._connection() as connection:
            row = connection.execute(
                "SELECT id,email,password_hash,created_at FROM enterprise_users WHERE email=%s",
                (email,),
            ).fetchone()
        return self._user_row(row)

    def user_by_id(self, user_id: str) -> Optional[dict]:
        with self._connection() as connection:
            row = connection.execute(
                "SELECT id,email,password_hash,created_at FROM enterprise_users WHERE id=%s",
                (user_id,),
            ).fetchone()
        return self._user_row(row)

    @staticmethod
    def _user_row(row: Any) -> Optional[dict]:
        if not row:
            return None
        return {
            "id": row[0],
            "email": row[1],
            "passwordHash": row[2],
            "createdAt": row[3].isoformat(),
        }

    def create_session(self, session_id: str, user_id: str, expires_at: datetime) -> None:
        with self._connection() as connection:
            connection.execute(
                "INSERT INTO enterprise_sessions(id,user_id,expires_at) VALUES (%s,%s,%s)",
                (session_id, user_id, expires_at),
            )

    def session(self, session_id: str) -> Optional[dict]:
        with self._connection() as connection:
            row = connection.execute(
                "SELECT id,user_id,expires_at,revoked FROM enterprise_sessions WHERE id=%s",
                (session_id,),
            ).fetchone()
        if not row:
            return None
        return {
            "id": row[0], "userId": row[1],
            "expiresAt": row[2], "revoked": row[3],
        }

    def revoke_session(self, session_id: str) -> None:
        with self._connection() as connection:
            connection.execute(
                "UPDATE enterprise_sessions SET revoked=TRUE WHERE id=%s", (session_id,)
            )

    def tenants_for_user(self, user_id: str) -> list[dict]:
        with self._connection() as connection:
            rows = connection.execute(
                """SELECT t.id,t.name,r.role FROM enterprise_tenants t
                   JOIN enterprise_roles r ON r.tenant_id=t.id
                   WHERE r.principal_id=%s ORDER BY t.name""",
                (user_id,),
            ).fetchall()
        return [{"id": r[0], "name": r[1], "role": r[2]} for r in rows]

    def tenant_for_user(self, tenant_id: str, user_id: str) -> Optional[dict]:
        with self._connection() as connection:
            row = connection.execute(
                """SELECT t.id,t.name,t.created_at,r.role FROM enterprise_tenants t
                   JOIN enterprise_roles r ON r.tenant_id=t.id
                   WHERE t.id=%s AND r.principal_id=%s""",
                (tenant_id, user_id),
            ).fetchone()
            if not row:
                return None
            members = connection.execute(
                "SELECT COUNT(*) FROM enterprise_roles WHERE tenant_id=%s",
                (tenant_id,),
            ).fetchone()[0]
        return {
            "id": row[0], "name": row[1], "createdAt": row[2].isoformat(),
            "role": row[3], "memberCount": members,
        }

    def assign_role(self, tenant_id: str, principal_id: str, role: str, actor_id: str) -> Optional[dict]:
        now = _now()
        with self._connection() as connection:
            tenant_exists = connection.execute(
                "SELECT 1 FROM enterprise_tenants WHERE id=%s", (tenant_id,)
            ).fetchone()
            principal = connection.execute(
                "SELECT 1 FROM enterprise_users WHERE id=%s", (principal_id,)
            ).fetchone()
            if not tenant_exists or not principal:
                return None
            connection.execute(
                """INSERT INTO enterprise_roles(id,tenant_id,principal_id,role,created_at)
                   VALUES (%s,%s,%s,%s,%s) ON CONFLICT(tenant_id,principal_id)
                   DO UPDATE SET role=EXCLUDED.role,created_at=EXCLUDED.created_at""",
                (str(uuid.uuid4()), tenant_id, principal_id, role, now),
            )
            self._insert_event(
                connection, tenant_id, actor_id, "tenant.role.assigned",
                {"principalId": principal_id, "role": role},
            )
        return {"tenantId": tenant_id, "principalId": principal_id, "role": role}

    def policies_for_user(self, user_id: str) -> list[dict]:
        with self._connection() as connection:
            rows = connection.execute(
                """SELECT p.id,p.tenant_id,p.name,p.status,p.config
                   FROM enterprise_policies p JOIN enterprise_roles r
                   ON r.tenant_id=p.tenant_id WHERE r.principal_id=%s ORDER BY p.name""",
                (user_id,),
            ).fetchall()
        return [
            {"id": r[0], "tenantId": r[1], "name": r[2], "status": r[3],
             "config": json.loads(r[4])}
            for r in rows
        ]

    def approvals_for_user(self, user_id: str) -> list[dict]:
        with self._connection() as connection:
            rows = connection.execute(
                """SELECT a.id,a.tenant_id,a.policy_name,a.requester_id,a.impact,
                          a.state,a.rationale,a.decided_by
                   FROM enterprise_approvals a JOIN enterprise_roles r
                   ON r.tenant_id=a.tenant_id WHERE r.principal_id=%s
                   ORDER BY a.created_at DESC,a.id""",
                (user_id,),
            ).fetchall()
        return [
            {"id": row[0], "tenantId": row[1], "policy": row[2],
             "requesterId": row[3], "impact": row[4], "state": row[5],
             "rationale": row[6], "decidedBy": row[7]}
            for row in rows
        ]

    def decide_approval(
        self, approval_id: str, user_id: str, decision: str, rationale: str
    ) -> Optional[dict]:
        with self._connection() as connection:
            row = connection.execute(
                """SELECT a.id,a.tenant_id,a.policy_name,a.requester_id,a.impact,a.state
                   FROM enterprise_approvals a JOIN enterprise_roles r
                   ON r.tenant_id=a.tenant_id
                   WHERE a.id=%s AND r.principal_id=%s AND r.role IN ('admin','operator')
                   FOR UPDATE OF a""",
                (approval_id, user_id),
            ).fetchone()
            if not row:
                return None
            if row[5] != "pending":
                return {"conflict": True}
            connection.execute(
                """UPDATE enterprise_approvals SET state=%s,rationale=%s,decided_by=%s
                   WHERE id=%s""",
                (decision, rationale, user_id, approval_id),
            )
            self._insert_event(
                connection, row[1], user_id, "approval.decision",
                {"approvalId": approval_id, "decision": decision},
            )
        return {
            "id": row[0], "tenantId": row[1], "policy": row[2],
            "requesterId": row[3], "impact": row[4], "state": decision,
            "rationale": rationale, "decidedBy": user_id,
        }

    @staticmethod
    def _insert_event(connection: Any, tenant_id: str, actor_id: str, action: str, details: dict) -> str:
        event_id = str(uuid.uuid4())
        connection.execute(
            """INSERT INTO enterprise_audit_events
               (id,tenant_id,actor_id,action,occurred_at,details) VALUES (%s,%s,%s,%s,%s,%s)""",
            (event_id, tenant_id, actor_id, action, _now(), json.dumps(details)),
        )
        return event_id

    def audit_events(
        self, user_id: str, tenant_id: Optional[str], action: Optional[str],
        cursor: Optional[tuple[str, str]], limit: int,
    ) -> list[dict]:
        tenant_ids = [t["id"] for t in self.tenants_for_user(user_id)]
        if tenant_id:
            tenant_ids = [value for value in tenant_ids if value == tenant_id]
        if not tenant_ids:
            return []
        query = """SELECT e.id,e.tenant_id,e.actor_id,e.action,e.occurred_at,e.details
                   FROM enterprise_audit_events e WHERE e.tenant_id=ANY(%s)"""
        params: list[Any] = [tenant_ids]
        if action:
            query += " AND e.action=%s"
            params.append(action)
        if cursor:
            query += " AND (e.occurred_at,e.id)<(%s,%s)"
            params.extend((datetime.fromisoformat(cursor[0]), cursor[1]))
        query += " ORDER BY e.occurred_at DESC,e.id DESC LIMIT %s"
        params.append(limit)
        with self._connection() as connection:
            rows = connection.execute(query, params).fetchall()
        return [
            {"id": r[0], "tenantId": r[1], "actorId": r[2], "action": r[3],
             "occurredAt": r[4].isoformat(), "details": json.loads(r[5])}
            for r in rows
        ]

    def events_by_ids(self, user_id: str, event_ids: list[str]) -> list[dict]:
        tenant_ids = [t["id"] for t in self.tenants_for_user(user_id)]
        if not tenant_ids or not event_ids:
            return []
        with self._connection() as connection:
            rows = connection.execute(
                """SELECT id,tenant_id,actor_id,action,occurred_at,details
                   FROM enterprise_audit_events
                   WHERE id=ANY(%s) AND tenant_id=ANY(%s)
                   ORDER BY occurred_at,id""",
                (event_ids, tenant_ids),
            ).fetchall()
        return [
            {"id": r[0], "tenantId": r[1], "actorId": r[2], "action": r[3],
             "occurredAt": r[4].isoformat(), "details": json.loads(r[5])}
            for r in rows
        ]

    def create_export(
        self, user_id: str, tenant_id: str, event_ids: list[str], blob_name: str
    ) -> dict:
        export = {
            "id": str(uuid.uuid4()), "tenantId": tenant_id, "createdBy": user_id,
            "status": "completed", "blobName": blob_name,
            "createdAt": _now().isoformat(), "eventIds": event_ids,
        }
        with self._connection() as connection:
            connection.execute(
                """INSERT INTO enterprise_audit_exports
                   (id,tenant_id,created_by,status,blob_name,created_at,event_ids)
                   VALUES (%s,%s,%s,%s,%s,%s,%s)""",
                (export["id"], tenant_id, user_id, "completed", blob_name,
                 _now(), json.dumps(event_ids)),
            )
            self._insert_event(
                connection, tenant_id, user_id, "audit.export.created",
                {"exportId": export["id"], "eventCount": len(event_ids)},
            )
        return export

    def export_for_user(self, export_id: str, user_id: str) -> Optional[dict]:
        with self._connection() as connection:
            row = connection.execute(
                """SELECT x.id,x.tenant_id,x.created_by,x.status,x.blob_name,
                          x.created_at,x.event_ids
                   FROM enterprise_audit_exports x JOIN enterprise_roles r
                   ON r.tenant_id=x.tenant_id
                   WHERE x.id=%s AND r.principal_id=%s""",
                (export_id, user_id),
            ).fetchone()
        if not row:
            return None
        return {
            "id": row[0], "tenantId": row[1], "createdBy": row[2],
            "status": row[3], "blobName": row[4], "createdAt": row[5].isoformat(),
            "eventIds": json.loads(row[6]),
        }


class MemoryRepository:
    """Small in-memory implementation for isolated API tests; not a runtime store."""

    def __init__(self) -> None:
        self.users: dict[str, dict] = {}
        self.sessions: dict[str, dict] = {}
        self.tenants: dict[str, dict] = {}
        self.roles: dict[tuple[str, str], str] = {}
        self.policies: list[dict] = []
        self.approvals: dict[str, dict] = {}
        self.events: list[dict] = []
        self.exports: dict[str, dict] = {}

    def initialize(self) -> None: pass
    def health(self) -> bool: return True

    def _event(self, tenant_id: str, actor_id: str, action: str, details: dict) -> None:
        self.events.append({
            "id": str(uuid.uuid4()), "tenantId": tenant_id, "actorId": actor_id,
            "action": action, "occurredAt": _now().isoformat(), "details": details,
        })

    def register(self, email: str, password_hash: str, tenant_name: str) -> tuple[dict, dict]:
        if email in self.users:
            raise DuplicateAccountError("email already exists")
        user = {"id": str(uuid.uuid4()), "email": email, "passwordHash": password_hash,
                "createdAt": _now().isoformat()}
        tenant = {"id": str(uuid.uuid4()), "name": tenant_name, "createdAt": _now().isoformat()}
        self.users[email] = user
        self.tenants[tenant["id"]] = tenant
        self.roles[(tenant["id"], user["id"])] = "admin"
        self._event(tenant["id"], user["id"], "account.registered", {"email": email})
        return {k: v for k, v in user.items() if k != "passwordHash"}, tenant

    def user_by_email(self, email: str) -> Optional[dict]:
        return self.users.get(email)
    def user_by_id(self, user_id: str) -> Optional[dict]:
        return next((u for u in self.users.values() if u["id"] == user_id), None)
    def create_session(self, session_id: str, user_id: str, expires_at: datetime) -> None:
        self.sessions[session_id] = {"id": session_id, "userId": user_id,
                                     "expiresAt": expires_at, "revoked": False}
    def session(self, session_id: str) -> Optional[dict]:
        return self.sessions.get(session_id)
    def revoke_session(self, session_id: str) -> None:
        if session_id in self.sessions:
            self.sessions[session_id]["revoked"] = True
    def tenants_for_user(self, user_id: str) -> list[dict]:
        return [{"id": tenant_id, "name": self.tenants[tenant_id]["name"], "role": role}
                for (tenant_id, principal_id), role in self.roles.items()
                if principal_id == user_id]
    def tenant_for_user(self, tenant_id: str, user_id: str) -> Optional[dict]:
        tenant = self.tenants.get(tenant_id)
        role = self.roles.get((tenant_id, user_id))
        if not tenant or not role:
            return None
        return {**tenant, "role": role, "memberCount": sum(1 for tid, _ in self.roles if tid == tenant_id)}
    def assign_role(self, tenant_id: str, principal_id: str, role: str, actor_id: str) -> Optional[dict]:
        if tenant_id not in self.tenants or not self.user_by_id(principal_id):
            return None
        self.roles[(tenant_id, principal_id)] = role
        self._event(tenant_id, actor_id, "tenant.role.assigned",
                    {"principalId": principal_id, "role": role})
        return {"tenantId": tenant_id, "principalId": principal_id, "role": role}
    def policies_for_user(self, user_id: str) -> list[dict]:
        visible = {t["id"] for t in self.tenants_for_user(user_id)}
        return [p for p in self.policies if p["tenantId"] in visible]
    def approvals_for_user(self, user_id: str) -> list[dict]:
        visible = {t["id"] for t in self.tenants_for_user(user_id)}
        return sorted(
            (approval for approval in self.approvals.values()
             if approval["tenantId"] in visible),
            key=lambda approval: (approval.get("createdAt", ""), approval["id"]),
            reverse=True,
        )
    def decide_approval(self, approval_id: str, user_id: str, decision: str, rationale: str) -> Optional[dict]:
        approval = self.approvals.get(approval_id)
        role = self.roles.get((approval["tenantId"], user_id)) if approval else None
        if not approval or role not in ("admin", "operator"):
            return None
        if approval["state"] != "pending":
            return {"conflict": True}
        approval.update(state=decision, rationale=rationale, decidedBy=user_id)
        self._event(approval["tenantId"], user_id, "approval.decision",
                    {"approvalId": approval_id, "decision": decision})
        return approval
    def audit_events(self, user_id: str, tenant_id: Optional[str], action: Optional[str],
                     cursor: Optional[tuple[str, str]], limit: int) -> list[dict]:
        visible = {t["id"] for t in self.tenants_for_user(user_id)}
        if tenant_id:
            visible.intersection_update({tenant_id})
        events = [e for e in self.events if e["tenantId"] in visible and
                  (not action or e["action"] == action)]
        if cursor:
            events = [e for e in events if (e["occurredAt"], e["id"]) < cursor]
        return sorted(events, key=lambda e: (e["occurredAt"], e["id"]), reverse=True)[:limit]
    def events_by_ids(self, user_id: str, event_ids: list[str]) -> list[dict]:
        visible = {t["id"] for t in self.tenants_for_user(user_id)}
        return [e for e in self.events if e["id"] in event_ids and e["tenantId"] in visible]
    def create_export(self, user_id: str, tenant_id: str, event_ids: list[str], blob_name: str) -> dict:
        value = {"id": str(uuid.uuid4()), "tenantId": tenant_id, "createdBy": user_id,
                 "status": "completed", "blobName": blob_name,
                 "createdAt": _now().isoformat(), "eventIds": event_ids}
        self.exports[value["id"]] = value
        self._event(tenant_id, user_id, "audit.export.created",
                    {"exportId": value["id"], "eventCount": len(event_ids)})
        return value
    def export_for_user(self, export_id: str, user_id: str) -> Optional[dict]:
        value = self.exports.get(export_id)
        if value and (value["tenantId"], user_id) in self.roles:
            return value
        return None
