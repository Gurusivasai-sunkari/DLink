import re
import secrets
from datetime import date, datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.integrations.authentication.google_oauth import verify_google_id_token
from app.middleware.rate_limit import auth_rate_limiter
from app.models import User, UserRole
from app.security.jwt import AuthPayload, sign_auth_token
from app.security.passwords import hash_password, verify_password
from app.security.rbac import (
    get_current_user,
    get_current_user_allow_onboarding,
    get_current_user_allow_suspended,
)

router = APIRouter(prefix="/api/auth", tags=["Authentication"])

CURRENT_TERMS_VERSION = "v1.0"
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class GoogleSignInRequest(BaseModel):
    idToken: str = Field(min_length=10)


class AdminLoginRequest(BaseModel):
    registrationNumber: str = Field(min_length=3, max_length=64)
    password: str = Field(min_length=6, max_length=200)


class ChangePasswordRequest(BaseModel):
    newPassword: str = Field(min_length=10, max_length=200)


class OnboardingRequest(BaseModel):
    collegeEmail: str = Field(min_length=5, max_length=255)
    registrationNumber: str = Field(min_length=4, max_length=64)
    officialName: str = Field(min_length=2, max_length=160)
    displayName: str = Field(min_length=2, max_length=120)
    dateOfBirth: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    termsAccepted: bool
    termsVersion: str = Field(default=CURRENT_TERMS_VERSION, max_length=32)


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
        "interests": user.interests,
        "skills": user.skills,
        "strikeCount": user.strikeCount,
        "isSuspended": user.isSuspended,
        "mustChangePassword": user.mustChangePassword,
        "onboardingCompleted": user.onboardingCompleted,
        "termsAcceptedVersion": user.termsAcceptedVersion,
        "termsAcceptedAt": user.termsAcceptedAt.isoformat() if user.termsAcceptedAt else None,
        "defaultAnonymous": user.defaultAnonymous,
        "discoverable": user.discoverable,
    }


def _calculate_age(dob: date, today: date) -> int:
    return today.year - dob.year - ((today.month, today.day) < (dob.month, dob.day))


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
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc))
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google token verification failed.",
        )

    user = (
        db.query(User)
        .filter(or_(User.googleId == identity.google_id, User.email == identity.email))
        .first()
    )

    if user is None:
        handle_base = re.sub(r"[^a-z0-9.]", "", identity.email.split("@")[0], flags=re.I) or "student"
        handle = f"@{handle_base}"
        if db.query(User).filter(User.handle == handle).first():
            handle = f"@{handle_base}.{secrets.token_hex(2)}"
        user = User(
            email=identity.email,
            googleId=identity.google_id,
            displayName=identity.name,
            handle=handle,
            role=UserRole.STUDENT,
            onboardingCompleted=False,
        )
        db.add(user)
        db.commit()
        db.refresh(user)
    elif not user.googleId:
        user.googleId = identity.google_id
        db.commit()
        db.refresh(user)

    if user.isSuspended:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is suspended. Submit an appeal to review.",
        )

    token = sign_auth_token(user.id, user.role)
    return {
        "token": token,
        "onboardingCompleted": user.onboardingCompleted,
        "user": _serialize_self_user(user),
    }


@router.post("/onboarding")
def complete_onboarding(
    body: OnboardingRequest,
    auth: AuthPayload = Depends(get_current_user_allow_onboarding),
    db: Session = Depends(get_db),
):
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

    college_email = body.collegeEmail.strip().lower()
    if not _EMAIL_RE.match(college_email):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid college email.")

    reg_no = body.registrationNumber.strip().upper()
    dup_reg = (
        db.query(User)
        .filter(func.upper(User.registrationNumber) == reg_no, User.id != user.id)
        .first()
    )
    if dup_reg is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Registration number is already linked to an existing account.",
        )

    dup_email = (
        db.query(User)
        .filter(func.lower(User.collegeEmail) == college_email, User.id != user.id)
        .first()
    )
    if dup_email is not None:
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
    user.officialName = body.officialName.strip()
    user.displayName = body.displayName.strip()
    user.dateOfBirth = body.dateOfBirth
    user.termsAcceptedVersion = body.termsVersion.strip() or CURRENT_TERMS_VERSION
    user.termsAcceptedAt = datetime.now(timezone.utc)
    user.onboardingCompleted = True
    db.commit()
    db.refresh(user)

    return {"ok": True, "user": _serialize_self_user(user)}


@router.post("/admin/login", dependencies=[Depends(auth_rate_limiter)])
def admin_login(body: AdminLoginRequest, db: Session = Depends(get_db)):
    user = (
        db.query(User)
        .filter(User.registrationNumber == body.registrationNumber.strip())
        .first()
    )
    if (
        user is None
        or not user.passwordHash
        or user.role == UserRole.STUDENT
        or not verify_password(body.password, user.passwordHash)
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid registration number or password.",
        )

    if user.isSuspended:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin account is suspended.")

    token = sign_auth_token(user.id, user.role)
    return {
        "token": token,
        "mustChangePassword": user.mustChangePassword,
        "user": _serialize_self_user(user),
    }


@router.post("/admin/change-password")
def change_admin_password(
    body: ChangePasswordRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == auth.user_id).first()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    user.passwordHash = hash_password(body.newPassword)
    user.mustChangePassword = False
    db.commit()
    return {"ok": True}


@router.get("/me")
def get_me(auth: AuthPayload = Depends(get_current_user_allow_suspended), db: Session = Depends(get_db)):
    user = db.query(User).filter(User.id == auth.user_id).first()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    return {"user": _serialize_self_user(user)}
