from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.models import Appeal, DisplayNameRequest, Notification, User
from app.security.jwt import AuthPayload
from app.security.rbac import get_current_user, get_current_user_allow_suspended
from app.security.sanitize import clean_name, clean_text, require_text

router = APIRouter(prefix="/api/users", tags=["Users"])


class UpdateProfileRequest(BaseModel):
    displayName: str | None = Field(default=None, min_length=2, max_length=80)
    department: str | None = Field(default=None, min_length=2, max_length=60)
    semester: str | None = Field(default=None, min_length=2, max_length=20)
    year: str | None = Field(default=None, min_length=2, max_length=20)
    bio: str | None = Field(default=None, max_length=400)
    interests: list[str] | None = Field(default=None, max_length=15)
    skills: list[str] | None = Field(default=None, max_length=15)
    defaultAnonymous: bool | None = None
    discoverable: bool | None = None


class CreateAppealRequest(BaseModel):
    reason: str = Field(min_length=10, max_length=1000)


class DisplayNameChangeRequestBody(BaseModel):
    requestedName: str = Field(min_length=2, max_length=80)
    reason: str = Field(min_length=5, max_length=400)


FREE_DISPLAY_NAME_CHANGES = 3


@router.patch("/me")
def update_profile(
    body: UpdateProfileRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == auth.user_id).first()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    updates = body.model_dump(exclude_none=True)
    if "displayName" in updates:
        next_name = clean_name(updates["displayName"], max_length=80)
        if len(next_name) < 2:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Display name must be at least 2 characters.")
        if next_name != user.displayName:
            if (user.displayNameChangeCount or 0) >= FREE_DISPLAY_NAME_CHANGES:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Free display name change allowance (3) exhausted. Submit a Display Name Change Request for Admin review.",
                )
            user.displayNameChangeCount = (user.displayNameChangeCount or 0) + 1
        updates["displayName"] = next_name

    for key, val in updates.items():
        setattr(user, key, val)

    db.commit()
    db.refresh(user)
    return {
        "user": {
            "id": user.id,
            "email": user.email,
            "displayName": user.displayName,
            "handle": user.handle,
            "department": user.department,
            "semester": user.semester,
            "year": user.year,
            "bio": user.bio,
            "interests": user.interests,
            "skills": user.skills,
            "defaultAnonymous": user.defaultAnonymous,
            "discoverable": user.discoverable,
            "displayNameChangeCount": user.displayNameChangeCount,
            "role": user.role.value.lower(),
        }
    }


@router.get("/display-name-requests")
def list_my_display_name_requests(
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(DisplayNameRequest)
        .filter(DisplayNameRequest.userId == auth.user_id)
        .order_by(DisplayNameRequest.createdAt.desc())
        .limit(20)
        .all()
    )
    return {
        "requests": [
            {
                "id": r.id,
                "previousName": r.previousName,
                "requestedName": r.requestedName,
                "reason": r.reason,
                "status": r.status,
                "decisionReason": r.decisionReason,
                "createdAt": r.createdAt.isoformat(),
                "reviewedAt": r.reviewedAt.isoformat() if r.reviewedAt else None,
            }
            for r in rows
        ]
    }


@router.post("/display-name-requests", status_code=status.HTTP_201_CREATED)
def submit_display_name_request(
    body: DisplayNameChangeRequestBody,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == auth.user_id).first()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    pending = (
        db.query(DisplayNameRequest)
        .filter(DisplayNameRequest.userId == auth.user_id, DisplayNameRequest.status == "PENDING")
        .first()
    )
    if pending is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You already have a pending display name change request.",
        )

    req_name = clean_name(body.requestedName, max_length=80)
    if len(req_name) < 2:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Requested name must be at least 2 characters.")

    req = DisplayNameRequest(
        userId=auth.user_id,
        previousName=user.displayName,
        requestedName=req_name,
        reason=require_text(body.reason, max_length=400),
    )
    db.add(req)
    db.commit()
    db.refresh(req)
    return {
        "request": {
            "id": req.id,
            "previousName": req.previousName,
            "requestedName": req.requestedName,
            "reason": req.reason,
            "status": req.status,
            "createdAt": req.createdAt.isoformat(),
        }
    }


@router.get("/notifications")
def list_notifications(
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(Notification)
        .filter(Notification.userId == auth.user_id)
        .order_by(Notification.createdAt.desc())
        .limit(50)
        .all()
    )
    return {
        "notifications": [
            {
                "id": n.id,
                "category": n.category,
                "title": n.title,
                "body": n.body,
                "targetSection": n.targetSection,
                "read": n.read,
                "createdAt": n.createdAt.isoformat(),
            }
            for n in rows
        ]
    }


@router.patch("/notifications/{notification_id}/read")
def mark_notification_read(
    notification_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    db.query(Notification).filter(
        Notification.id == notification_id,
        Notification.userId == auth.user_id,
    ).update({"read": True})
    db.commit()
    return {"ok": True}


@router.post("/notifications/read-all")
def mark_all_notifications_read(
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    db.query(Notification).filter(
        Notification.userId == auth.user_id,
        Notification.read.is_(False),
    ).update({"read": True})
    db.commit()
    return {"ok": True}


@router.post("/appeals", status_code=status.HTTP_201_CREATED)
def submit_appeal(
    body: CreateAppealRequest,
    auth: AuthPayload = Depends(get_current_user_allow_suspended),
    db: Session = Depends(get_db),
):
    appeal = Appeal(userId=auth.user_id, reason=body.reason.strip())
    db.add(appeal)
    db.commit()
    db.refresh(appeal)
    return {
        "appeal": {
            "id": appeal.id,
            "userId": appeal.userId,
            "reason": appeal.reason,
            "status": appeal.status,
            "createdAt": appeal.createdAt.isoformat(),
        }
    }
