from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import jwt

from app.core.config import get_settings
from app.models.enums import UserRole

ALGORITHM = "HS256"
ISSUER = "dlink-srmap-api"
AUDIENCE = "dlink-srmap-web"
LEEWAY_SECONDS = 10


@dataclass
class AuthPayload:
    user_id: str
    role: UserRole
    expires_at: int | None = None
    token_version: int | None = None
    session_id: str | None = None


def _get_jwt_secret() -> str:
    secret = get_settings().jwt_secret.strip()
    if len(secret) < 32:
        raise RuntimeError("JWT_SECRET must be configured with at least 32 characters.")
    return secret


def sign_auth_token(
    user_id: str,
    role: UserRole,
    *,
    token_version: int | None = None,
    session_id: str | None = None,
) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    exp = now + timedelta(minutes=settings.jwt_expires_minutes)
    payload = {
        "userId": user_id,
        "role": role.value,
        "iat": now,
        "exp": exp,
        "iss": ISSUER,
        "aud": AUDIENCE,
    }
    if token_version is not None:
        payload["tv"] = int(token_version)
    if session_id:
        payload["sid"] = session_id
    return jwt.encode(payload, _get_jwt_secret(), algorithm=ALGORITHM)


def decode_auth_token(token: str) -> AuthPayload:
    decoded = jwt.decode(
        token,
        _get_jwt_secret(),
        algorithms=[ALGORITHM],
        issuer=ISSUER,
        audience=AUDIENCE,
        leeway=LEEWAY_SECONDS,
        options={"require": ["exp", "iat", "iss", "aud", "userId", "role"]},
    )
    user_id = str(decoded["userId"]).strip()
    if not user_id:
        raise jwt.InvalidTokenError("Missing user id")
    try:
        role = UserRole(decoded["role"])
    except ValueError:
        raise jwt.InvalidTokenError("Unknown role")
    raw_tv = decoded.get("tv")
    token_version = int(raw_tv) if isinstance(raw_tv, int) and not isinstance(raw_tv, bool) else None
    raw_sid = decoded.get("sid")
    session_id = raw_sid.strip() if isinstance(raw_sid, str) and raw_sid.strip() else None
    return AuthPayload(
        user_id=user_id,
        role=role,
        expires_at=int(decoded["exp"]),
        token_version=token_version,
        session_id=session_id,
    )
