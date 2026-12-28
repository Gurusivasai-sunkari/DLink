from datetime import datetime, timezone

import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import and_
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.database.session import get_db
from app.models import User, UserRole, UserSession
from app.security.jwt import AuthPayload, decode_auth_token

bearer_scheme = HTTPBearer(auto_error=False)


def _unauthorized(detail: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


def _decode_and_load_user(
    request: Request,
    creds: HTTPAuthorizationCredentials | None,
    db: Session,
    *,
    allow_suspended: bool,
    allow_unboarded: bool,
) -> AuthPayload:
    if creds is None or not creds.credentials:
        raise _unauthorized("Authentication required")
    cached_jwt = getattr(request.state, "_validated_jwt", None)
    if (
        isinstance(cached_jwt, tuple)
        and len(cached_jwt) == 2
        and cached_jwt[0] == creds.credentials
        and isinstance(cached_jwt[1], AuthPayload)
    ):
        token_payload = cached_jwt[1]
    else:
        try:
            token_payload = decode_auth_token(creds.credentials)
        except jwt.PyJWTError:
            raise _unauthorized("Invalid or expired session token")

    if token_payload.session_id:
        row = (
            db.query(User, UserSession.id, UserSession.revokedAt, UserSession.expiresAt)
            .outerjoin(
                UserSession,
                and_(
                    UserSession.id == token_payload.session_id,
                    UserSession.userId == User.id,
                ),
            )
            .filter(User.id == token_payload.user_id)
            .first()
        )
        if row is None:
            # Same message as a bad token so deleted accounts can't be probed.
            raise _unauthorized("Invalid or expired session token")
        user, sess_id, revoked_at, expires_at = row
        if get_settings().require_session_claims and token_payload.token_version is None:
            raise _unauthorized("Invalid or expired session token")
        if token_payload.token_version is not None and token_payload.token_version != int(getattr(user, "tokenVersion", 0) or 0):
            raise _unauthorized("Invalid or expired session token")
        if sess_id is None or revoked_at is not None:
            raise _unauthorized("Invalid or expired session token")
        if expires_at is not None:
            if expires_at.tzinfo is None:
                expires_at = expires_at.replace(tzinfo=timezone.utc)
            if expires_at <= datetime.now(timezone.utc):
                raise _unauthorized("Invalid or expired session token")
    else:
        user = db.query(User).filter(User.id == token_payload.user_id).first()
        if user is None:
            # Same message as a bad token so deleted accounts can't be probed.
            raise _unauthorized("Invalid or expired session token")
        if get_settings().require_session_claims:
            raise _unauthorized("Invalid or expired session token")
        if token_payload.token_version is not None and token_payload.token_version != int(getattr(user, "tokenVersion", 0) or 0):
            raise _unauthorized("Invalid or expired session token")
    if user.isSuspended and not allow_suspended:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is suspended. Submit an appeal for review.",
        )
    password_change_paths = {
        ("GET", "/api/auth/me"),
        ("POST", "/api/auth/logout"),
        ("POST", "/api/auth/admin/change-password"),
    }
    if (
        user.role != UserRole.STUDENT
        and user.mustChangePassword
        and (request.method, request.url.path) not in password_change_paths
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Change your temporary password before continuing.",
            headers={"X-DLink-Error-Code": "PASSWORD_CHANGE_REQUIRED"},
        )
    if user.role == UserRole.STUDENT and not user.onboardingCompleted and not allow_unboarded:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Student onboarding must be completed before accessing DLink.",
        )

    # Role comes from the database, never from the token.
    live_payload = AuthPayload(
        user_id=user.id,
        role=user.role,
        expires_at=token_payload.expires_at,
        token_version=int(getattr(user, "tokenVersion", 0) or 0),
        session_id=token_payload.session_id,
    )
    request.state.auth = live_payload
    request.state.current_user = user
    return live_payload


def authenticate_user_in_session(
    request: Request,
    creds: HTTPAuthorizationCredentials | None,
    db: Session,
) -> AuthPayload:
    """Authenticate the current user inside an explicit short-lived DB session."""
    return _decode_and_load_user(
        request, creds, db, allow_suspended=False, allow_unboarded=False
    )


def get_current_user(
    request: Request,
    creds: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> AuthPayload:
    return _decode_and_load_user(
        request, creds, db, allow_suspended=False, allow_unboarded=False
    )


def get_current_user_allow_onboarding(
    request: Request,
    creds: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> AuthPayload:
    return _decode_and_load_user(
        request, creds, db, allow_suspended=False, allow_unboarded=True
    )


def get_current_user_allow_suspended(
    request: Request,
    creds: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> AuthPayload:
    return _decode_and_load_user(
        request, creds, db, allow_suspended=True, allow_unboarded=True
    )


def require_roles(*allowed_roles: UserRole):
    if not allowed_roles:
        raise ValueError("require_roles() needs at least one role.")

    def _checker(auth: AuthPayload = Depends(get_current_user)) -> AuthPayload:
        if auth.role not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Insufficient permissions",
            )
        return auth

    return _checker
