import logging
import re
import secrets
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.database.session import get_db
from app.integrations.authentication.google_oauth import (
    google_verification_failure_category,
    verify_google_id_token,
)
from app.integrations.realtime.socketio_server import revoke_user_sockets, run_async_from_thread
from app.middleware.rate_limit import auth_rate_limiter
from app.models import AuditLog, User, UserRole, UserSession
from app.security.jwt import AuthPayload, sign_auth_token
from app.security.passwords import hash_password, verify_password
from app.security.rbac import (
    get_current_user,
    get_current_user_allow_onboarding,
    get_current_user_allow_suspended,
)
from app.security.sanitize import clean_name, clean_text

logger = logging.getLogger("dlink.auth")

router = APIRouter(prefix="/api/auth", tags=["Authentication"])

CURRENT_TERMS_VERSION = "v1.0"
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_REG_NO_RE = re.compile(r"^[A-Z0-9][A-Z0-9\-_/]{3,63}$")


class GoogleSignInRequest(BaseModel):
    idToken: str = Field(min_length=10, max_length=4096)


class AdminLoginRequest(BaseModel):
    registrationNumber: str = Field(min_length=3, max_length=64)
    password: str = Field(min_length=6, max_length=200)


class ChangePasswordRequest(BaseModel):
    # NEW: the current password is now required, so a stolen/left-open session token alone
    # can no longer take over an admin account. The frontend must send this field.
    currentPassword: str = Field(min_length=1, max_length=200)
    newPassword: str = Field(min_length=10, max_length=200)


class OnboardingRequest(BaseModel):
    collegeEmail: str = Field(min_length=5, max_length=255)
    registrationNumber: str = Field(min_length=4, max_length=64)
    officialName: str = Field(min_length=2, max_length=160)
    displayName: str = Field(min_length=2, max_length=120)
    dateOfBirth: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    termsAccepted: bool
    termsVersion: str = Field(default=CURRENT_TERMS_VERSION, max_length=32)

    @field_validator("collegeEmail")
    @classmethod
    def _check_college_email(cls, v: str) -> str:
        email = clean_text(v, max_length=255).lower()
        if not _EMAIL_RE.match(email):
            raise ValueError("Invalid college email.")
        allowed = get_settings().allowed_email_domain.strip().lower()
        domain = email.rsplit("@", 1)[1]
        if allowed and domain != allowed:
            raise ValueError(f"College email must be an @{allowed} address.")
        return email

    @field_validator("registrationNumber")
    @classmethod
    def _check_registration_number(cls, v: str) -> str:
        reg_no = clean_text(v, max_length=64).upper()
        if not _REG_NO_RE.match(reg_no):
            raise ValueError("Invalid registration number format.")
        return reg_no

    @field_validator("officialName", "displayName")
    @classmethod
    def _check_names(cls, v: str) -> str:
        name = clean_name(v, max_length=160)
        if len(name) < 2:
            raise ValueError("must be at least 2 characters")
        return name

    @field_validator("termsVersion")
    @classmethod
    def _check_terms_version(cls, v: str) -> str:
        # The server decides which terms are current; clients cannot record an arbitrary version.
        if v.strip() != CURRENT_TERMS_VERSION:
            raise ValueError(f"Please accept the current Terms & Conditions ({CURRENT_TERMS_VERSION}).")
        return CURRENT_TERMS_VERSION


def _issue_user_session_token(db: Session, user: User) -> str:
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(minutes=get_settings().jwt_expires_minutes)
    sid = secrets.token_urlsafe(24)
    db.add(
        UserSession(
            id=sid,
            userId=user.id,
            expiresAt=expires_at,
            createdAt=now,
        )
    )
    db.commit()
    return sign_auth_token(
        user.id,
        user.role,
        token_version=int(getattr(user, "tokenVersion", 0) or 0),
        session_id=sid,
    )


def _serialize_self_user(user: User) -> dict:
    return {
        "id": user.id,
        "email": user.email,
        "collegeEmail": user.collegeEmail,
        "registrationNumber": user.registrationNumber,
        "officialName": user.officialName,
        "dateOfBirth": user.dateOfBirth,
        "displayName": user.displayName,
        "handle": user.handle,
        "role": user.role.value.lower(),
        "department": user.department,
        "semester": user.semester,
        "year": user.year,
        "bio": user.bio,
        "avatarId": user.avatarId,
        "profileSetupState": user.profileSetupState,
        "interests": user.interests,
        "skills": user.skills,
        "strikeCount": user.strikeCount,
        "isSuspended": user.isSuspended,
        "mustChangePassword": user.mustChangePassword,
        "onboardingCompleted": user.onboardingCompleted,
        "termsAcceptedVersion": user.termsAcceptedVersion,
        "termsAcceptedAt": user.termsAcceptedAt.isoformat() if user.termsAcceptedAt else None,
        "defaultAnonymous": user.defaultAnonymous,
        "displayNameChangeCount": user.displayNameChangeCount,
        "discoverable": user.discoverable,
    }


def _calculate_age(dob: date, today: date) -> int:
    return today.year - dob.year - ((today.month, today.day) < (dob.month, dob.day))


def _safe_display_name(raw: str | None, fallback: str) -> str:
    """Google profile names are attacker-controlled text: clean them, or fall back."""
    try:
        name = clean_name(raw or "", max_length=120)
    except ValueError:
        return fallback
    return name if len(name) >= 2 else fallback


@router.get("/policies")
def get_policies():
    return {
        "version": CURRENT_TERMS_VERSION,
        "officialAffiliation": "Independent student community platform (not an official SRM AP portal).",
        "terms": [
            "You must provide accurate registration details and an institutional contact email for security notices and authorized manual cross-checking.",
            "Each student may maintain one DLink account; impersonation or claiming another student's credentials is prohibited.",
            "Violations may lead to content removal, strikes, temporary restriction, or suspension with appeal review.",
        ],
        "guidelines": [
            "No abusive language, hate speech, harassment, bullying, threats, or doxxing.",
            "Anonymous posting protects your public identity from peers, but misuse (threats, harassment, spam) is subject to authorized moderation review.",
            "Report harmful content responsibly; duplicate/abusive reporting is restricted.",
        ],
    }


@router.post("/google", dependencies=[Depends(auth_rate_limiter)])
def google_sign_in(body: GoogleSignInRequest, db: Session = Depends(get_db)):
    try:
        identity = verify_google_id_token(body.idToken)
    except RuntimeError:
        # Configuration problems (missing client id etc.) must not be echoed to clients.
        logger.warning("Google token verification failed: category=configuration_error")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Sign-in is temporarily unavailable.",
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc))
    except Exception as exc:
        logger.warning(
            "Google token verification failed: category=%s",
            google_verification_failure_category(exc),
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google token verification failed.",
        )

    email = identity.email.strip().lower()

    # 1) The Google account id (sub) is the stable identity: match on it first.
    user = db.query(User).filter(User.googleId == identity.google_id).first()
    if user is None:
        # 2) Fall back to email only for a pre-provisioned account that has NO Google id yet.
        #    If the email belongs to an account linked to a DIFFERENT Google id (for example a
        #    re-issued university address), refuse rather than hand over the old account.
        user = db.query(User).filter(func.lower(User.email) == email).first()
        if user is not None and user.googleId and user.googleId != identity.google_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="This email is already linked to a different Google account.",
            )

    if user is None:
        handle_base = re.sub(r"[^a-z0-9.]", "", email.split("@")[0], flags=re.I) or "student"
        handle = f"@{handle_base}"
        if db.query(User).filter(User.handle == handle).first():
            handle = f"@{handle_base}.{secrets.token_hex(2)}"
        user = User(
            email=email,
            googleId=identity.google_id,
            displayName=_safe_display_name(identity.name, handle_base[:120] or "Student"),
            handle=handle,
            role=UserRole.STUDENT,
            onboardingCompleted=False,
        )
        db.add(user)
        try:
            db.commit()
            db.refresh(user)
        except IntegrityError:
            db.rollback()
            existing = db.query(User).filter(User.googleId == identity.google_id).first()
            if existing is None:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Account conflict while completing Google Sign-In. Please retry.",
                )
            user = existing
    elif not user.googleId:
        user.googleId = identity.google_id
        db.commit()
        db.refresh(user)

    if user.isSuspended:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is suspended. Submit an appeal to review.",
        )

    token = _issue_user_session_token(db, user)
    return {
        "token": token,
        "onboardingCompleted": user.onboardingCompleted,
        "user": _serialize_self_user(user),
    }


@router.post("/onboarding")
def complete_onboarding(
    body: OnboardingRequest,
    request: Request,
    auth: AuthPayload = Depends(get_current_user_allow_onboarding),
    db: Session = Depends(get_db),
):
    user = getattr(request.state, "current_user", None)
    if user is None or user.id != auth.user_id:
        user = db.query(User).filter(User.id == auth.user_id).first()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    if user.onboardingCompleted:
        return {"ok": True, "user": _serialize_self_user(user)}

    if not body.termsAccepted:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You must accept the DLink Terms & Conditions and Community Guidelines.",
        )

    # collegeEmail / registrationNumber were validated and normalised by the request model.
    college_email = body.collegeEmail
    reg_no = body.registrationNumber

    # Single combined duplicate check (cuts 2 sequential DB round trips -> 1) while
    # preserving exact per-field 409 error messages when either or both conflict.
    from sqlalchemy import or_ as _or

    dup_rows = (
        db.query(User.registrationNumber, User.collegeEmail)
        .filter(
            User.id != user.id,
            _or(
                func.upper(User.registrationNumber) == reg_no,
                func.lower(User.collegeEmail) == college_email,
            ),
        )
        .all()
    )
    if dup_rows:
        has_reg_dup = any((r[0] or "").strip().upper() == reg_no for r in dup_rows)
        if has_reg_dup:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Registration number is already linked to an existing account.",
            )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="College email is already linked to an existing account.",
        )

    try:
        dob = date.fromisoformat(body.dateOfBirth)
    except ValueError:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid date of birth.")

    today = datetime.now(timezone.utc).date()
    if dob >= today:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Date of birth cannot be in the future.")
    age = _calculate_age(dob, today)
    if age < 15 or age > 100:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Date of birth indicates an ineligible age.",
        )

    user.collegeEmail = college_email
    user.registrationNumber = reg_no
    user.officialName = body.officialName
    user.displayName = body.displayName
    user.dateOfBirth = body.dateOfBirth
    user.termsAcceptedVersion = CURRENT_TERMS_VERSION
    user.termsAcceptedAt = datetime.now(timezone.utc)
    user.onboardingCompleted = True
    try:
        db.commit()
        db.refresh(user)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Registration number or college email is already linked to an existing account.",
        )

    return {"ok": True, "user": _serialize_self_user(user)}


@router.post("/admin/login", dependencies=[Depends(auth_rate_limiter)])
def admin_login(body: AdminLoginRequest, db: Session = Depends(get_db)):
    reg_no = body.registrationNumber.strip().upper()
    user = db.query(User).filter(func.upper(User.registrationNumber) == reg_no).first()

    # Always run a bcrypt comparison (against a dummy hash when there is no such user) so an
    # unknown registration number takes as long as a wrong password.
    password_ok = verify_password(body.password, user.passwordHash if user is not None else None)
    if user is None or user.role == UserRole.STUDENT or not password_ok:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid registration number or password.",
        )

    if user.isSuspended:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin account is suspended.")

    token = _issue_user_session_token(db, user)
    return {
        "token": token,
        "mustChangePassword": user.mustChangePassword,
        "user": _serialize_self_user(user),
    }


@router.post("/admin/change-password", dependencies=[Depends(auth_rate_limiter)])
def change_admin_password(
    body: ChangePasswordRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == auth.user_id).first()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    # Students sign in with Google only; this endpoint must not let them create a password.
    if user.role == UserRole.STUDENT or not user.passwordHash:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Password sign-in is not enabled for this account.",
        )

    if not verify_password(body.currentPassword, user.passwordHash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect.",
        )
    if body.currentPassword == body.newPassword:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="New password must be different from the current password.",
        )

    try:
        user.passwordHash = hash_password(body.newPassword)
    except ValueError as exc:
        # hash_password enforces the password policy (min length, bcrypt's 72-byte limit).
        # Its messages are written for end users, so return them as a 400 instead of a 500.
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    user.mustChangePassword = False
    user.tokenVersion = int(getattr(user, "tokenVersion", 0) or 0) + 1
    now = datetime.now(timezone.utc)
    db.query(UserSession).filter(
        UserSession.userId == user.id,
        UserSession.revokedAt.is_(None),
    ).update({"revokedAt": now}, synchronize_session=False)
    db.add(AuditLog(adminId=user.id, action="ADMIN_PASSWORD_CHANGED", targetId=user.id,
                    details="Administrator completed password change."))
    token = _issue_user_session_token(db, user)
    run_async_from_thread(revoke_user_sockets, user.id)
    return {"ok": True, "token": token}


@router.get("/me")
def get_me(request: Request, _auth: AuthPayload = Depends(get_current_user_allow_suspended)):
    return {"user": _serialize_self_user(request.state.current_user)}


@router.post("/logout")
def logout(
    auth: AuthPayload = Depends(get_current_user_allow_suspended),
    db: Session = Depends(get_db),
):
    if auth.session_id:
        now = datetime.now(timezone.utc)
        db.query(UserSession).filter(
            UserSession.id == auth.session_id,
            UserSession.userId == auth.user_id,
            UserSession.revokedAt.is_(None),
        ).update({"revokedAt": now}, synchronize_session=False)
        db.commit()
    return {"ok": True}
