import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.models import User, UserRole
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
    try:
        token_payload = decode_auth_token(creds.credentials)
    except jwt.PyJWTError:
        raise _unauthorized("Invalid or expired session token")

    user = db.query(User).filter(User.id == token_payload.user_id).first()
    if user is None:
        # Same message as a bad token so deleted accounts can't be probed.
        raise _unauthorized("Invalid or expired session token")
    if user.isSuspended and not allow_suspended:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is suspended. Submit an appeal for review.",
        )
    if user.role == UserRole.STUDENT and not user.onboardingCompleted and not allow_unboarded:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Student onboarding must be completed before accessing DLink.",
        )

    # Role comes from the database, never from the token.
    live_payload = AuthPayload(user_id=user.id, role=user.role)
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