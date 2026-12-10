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


def _get_jwt_secret() -> str:
    secret = get_settings().jwt_secret.strip()
    if len(secret) < 32:
        raise RuntimeError("JWT_SECRET must be configured with at least 32 characters.")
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
        "iss": ISSUER,
        "aud": AUDIENCE,
    }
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
    return AuthPayload(user_id=user_id, role=role)