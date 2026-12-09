from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import jwt

from app.core.config import get_settings
from app.models.enums import UserRole


@dataclass
class AuthPayload:
    user_id: str
    role: UserRole


def _get_jwt_secret() -> str:
    secret = get_settings().jwt_secret.strip()
    if len(secret) < 16:
        raise RuntimeError("JWT_SECRET must be configured with at least 16 characters.")
    return secret


def sign_auth_token(user_id: str, role: UserRole) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    exp = now + timedelta(minutes=settings.jwt_expires_minutes)
    payload = {
        "userId": user_id,
        "role": role.value,
        "iat": now,
        "exp": exp,
    }
    return jwt.encode(payload, _get_jwt_secret(), algorithm="HS256")


def decode_auth_token(token: str) -> AuthPayload:
    decoded = jwt.decode(token, _get_jwt_secret(), algorithms=["HS256"])
    return AuthPayload(
        user_id=str(decoded["userId"]),
        role=UserRole(decoded["role"]),
    )
