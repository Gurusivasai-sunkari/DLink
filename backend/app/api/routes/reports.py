from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.middleware.rate_limit import report_rate_limiter
from app.models import (
    AuditLog,
    Comment,
    CommunityMessage,
    Post,
    Report,
    User,
)
from app.security.jwt import AuthPayload
from app.security.rbac import get_current_user
from app.security.sanitize import clean_text, require_text
from app.services.notifications import emit_report_notifications, notify_staff_on_new_report

router = APIRouter(prefix="/api/reports", tags=["Reports"])


class CreateUnifiedReportRequest(BaseModel):
    targetType: Literal["Post", "Comment", "CommunityMessage", "User"]
    targetId: str = Field(min_length=1, max_length=64)
    reason: str = Field(min_length=3, max_length=600)
    severity: Literal["LOW", "MEDIUM", "HIGH"] = "MEDIUM"


@router.post("", status_code=status.HTTP_201_CREATED, dependencies=[Depends(report_rate_limiter)])
async def create_report(
    body: CreateUnifiedReportRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    clean_reason = require_text(body.reason, max_length=600)
    snippet = ""
    community_id: str | None = None
    reported_user_id: str | None = None

    if body.targetType == "Post":
        target = db.query(Post).filter(Post.id == body.targetId).first()
        if target is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found.")
        snippet = clean_text(target.content or "", max_length=160)
        community_id = target.communityId
        reported_user_id = target.authorId
    elif body.targetType == "Comment":
        target = db.query(Comment).filter(Comment.id == body.targetId).first()
        if target is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Comment not found.")
        snippet = clean_text(target.content or "", max_length=160)
        reported_user_id = target.authorId
    elif body.targetType == "CommunityMessage":
        target = db.query(CommunityMessage).filter(CommunityMessage.id == body.targetId).first()
        if target is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found.")
        snippet = clean_text(target.text or "", max_length=160)
        community_id = target.communityId
        reported_user_id = target.authorId
    elif body.targetType == "User":
        target = db.query(User).filter(User.id == body.targetId).first()
        if target is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
        snippet = f"User: {target.displayName} ({target.handle})"
        reported_user_id = target.id

    if reported_user_id == auth.user_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You cannot report your own content.",
        )

    report = Report(
        reporterId=auth.user_id,
        targetType=body.targetType,
        targetId=body.targetId,
        snippet=snippet or body.targetType,
        reason=clean_reason,
        severity=body.severity,
        communityId=community_id,
        reportedUserId=reported_user_id,
    )
    db.add(report)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You have already reported this item.",
        )

    recipient_ids = notify_staff_on_new_report(db, report)
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="REPORT_SUBMITTED",
            targetId=report.id,
            details=f"Submitted {body.targetType} report ({body.severity})",
        )
    )
    db.commit()
    db.refresh(report)
    await emit_report_notifications(report, recipient_ids)
    return {
        "report": {
            "id": report.id,
            "targetType": report.targetType,
            "targetId": report.targetId,
            "status": report.status.value,
            "severity": report.severity,
            "createdAt": report.createdAt.isoformat(),
        }
    }
