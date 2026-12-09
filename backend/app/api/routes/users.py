from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.models import Appeal, Notification, User
from app.security.jwt import AuthPayload
from app.security.rbac import get_current_user, get_current_user_allow_suspended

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


@router.patch("/me")
def update_profile(
    body: UpdateProfileRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == auth.user_id).first()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    for key, val in body.model_dump(exclude_none=True).items():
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
            "role": user.role.value.lower(),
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
