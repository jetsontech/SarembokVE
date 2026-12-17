import base64
import hashlib
import hmac
import json
import secrets
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from ..errors import ApiError, ErrorCode
from ..api.repository import DuplicateAccountError


ACCESS_TOKEN_SECONDS = 900
SESSION_SECONDS = 60 * 60 * 24 * 30


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    derived = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1)
    return f"scrypt${_b64(salt)}${_b64(derived)}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        algorithm, salt_text, expected = stored_hash.split("$", 2)
        if algorithm != "scrypt":
            return False
        salt = base64.urlsafe_b64decode(salt_text + "=" * (-len(salt_text) % 4))
        actual = _b64(hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1))
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError):
        return False


class AuthService:
    def __init__(self, repository: Any, secret: str) -> None:
        self.repository = repository
        self.secret = secret.encode("utf-8")

    def _sign(self, payload: dict[str, Any]) -> str:
        header = _b64(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
        body = _b64(json.dumps(payload, separators=(",", ":")).encode())
        signature = _b64(hmac.new(self.secret, f"{header}.{body}".encode(), hashlib.sha256).digest())
        return f"{header}.{body}.{signature}"

    def _decode(self, token: str) -> dict[str, Any]:
        try:
            header, body, signature = token.split(".")
            header_value = json.loads(base64.urlsafe_b64decode(header + "=" * (-len(header) % 4)))
            payload = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
            expected = _b64(hmac.new(self.secret, f"{header}.{body}".encode(), hashlib.sha256).digest())
            if header_value.get("alg") != "HS256" or not hmac.compare_digest(signature, expected):
                raise ValueError("invalid signature")
            if not isinstance(payload.get("exp"), int) or payload["exp"] <= int(time.time()):
                raise ValueError("expired token")
            return payload
        except (ValueError, TypeError, KeyError, json.JSONDecodeError):
            raise ApiError(ErrorCode.UNAUTHORIZED, "Invalid or expired token", 401)

    def _tokens(self, user: dict, session_id: str) -> dict:
        now = int(time.time())
        access = self._sign({
            "sub": user["id"], "sid": session_id, "typ": "access",
            "iat": now, "exp": now + ACCESS_TOKEN_SECONDS,
        })
        refresh = self._sign({
            "sub": user["id"], "sid": session_id, "typ": "refresh",
            "iat": now, "exp": now + SESSION_SECONDS,
        })
        safe_user = {k: v for k, v in user.items() if k not in ("passwordHash", "password_hash")}
        return {
            "accessToken": access, "refreshToken": refresh, "tokenType": "Bearer",
            "expiresIn": ACCESS_TOKEN_SECONDS, "user": safe_user,
        }

    def _create_session(self, user: dict) -> dict:
        session_id = str(uuid.uuid4())
        expiry = datetime.now(timezone.utc) + timedelta(seconds=SESSION_SECONDS)
        self.repository.create_session(session_id, user["id"], expiry)
        return self._tokens(user, session_id)

    def register(self, email: str, password: str, tenant_name: str) -> dict:
        try:
            user, tenant = self.repository.register(email.lower(), hash_password(password), tenant_name)
        except Exception as exc:
            if isinstance(exc, DuplicateAccountError) or getattr(exc, "sqlstate", None) == "23505":
                raise ApiError(ErrorCode.CONFLICT, "An account with this email already exists", 409)
            raise
        result = self._create_session(user)
        result["tenant"] = tenant
        return result

    def login(self, email: str, password: str) -> dict:
        user = self.repository.user_by_email(email.lower())
        password_hash = (user or {}).get("passwordHash") or (user or {}).get("password_hash") or ""
        if not user or not verify_password(password, password_hash):
            raise ApiError(ErrorCode.UNAUTHORIZED, "Invalid email or password", 401)
        return self._tokens(self._public_user(user), self._new_session(user["id"]))

    def _public_user(self, user: dict) -> dict:
        return {k: v for k, v in user.items() if k not in ("passwordHash", "password_hash")}

    def _new_session(self, user_id: str) -> str:
        session_id = str(uuid.uuid4())
        self.repository.create_session(
            session_id, user_id,
            datetime.now(timezone.utc) + timedelta(seconds=SESSION_SECONDS),
        )
        return session_id

    def authenticate(self, token: str) -> tuple[dict, str]:
        claims = self._decode(token)
        if claims.get("typ") != "access" or not claims.get("sub") or not claims.get("sid"):
            raise ApiError(ErrorCode.UNAUTHORIZED, "Invalid access token", 401)
        session = self.repository.session(claims["sid"])
        if (
            not session or session.get("revoked")
            or session.get("userId") != claims["sub"]
            or session.get("expiresAt") <= datetime.now(timezone.utc)
        ):
            raise ApiError(ErrorCode.UNAUTHORIZED, "Session is no longer active", 401)
        user = self.repository.user_by_id(claims["sub"])
        if not user:
            raise ApiError(ErrorCode.UNAUTHORIZED, "Account is no longer active", 401)
        return self._public_user(user), claims["sid"]

    def refresh(self, token: str) -> dict:
        claims = self._decode(token)
        if claims.get("typ") != "refresh" or not claims.get("sid"):
            raise ApiError(ErrorCode.UNAUTHORIZED, "Invalid refresh token", 401)
        session = self.repository.session(claims["sid"])
        if (
            not session or session.get("revoked")
            or session.get("userId") != claims.get("sub")
            or session.get("expiresAt") <= datetime.now(timezone.utc)
        ):
            raise ApiError(ErrorCode.UNAUTHORIZED, "Session is no longer active", 401)
        user = self.repository.user_by_id(claims["sub"])
        if not user:
            raise ApiError(ErrorCode.UNAUTHORIZED, "Account is no longer active", 401)
        self.repository.revoke_session(claims["sid"])
        return self._tokens(self._public_user(user), self._new_session(user["id"]))

    def logout(self, session_id: str) -> None:
        self.repository.revoke_session(session_id)

