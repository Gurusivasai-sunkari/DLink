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
    Community,
    CommunityMember,
    CommunityMessage,
    DailyQuestionResponse,
    DailyQuestionResponseReply,
    DoubtAnswer,
    ModerationStatus,
    Post,
    Report,
    StudyDoubt,
    StudyExperience,
    StudyExperienceReply,
    StudyNote,
    User,
    UserRole,
)
from app.security.jwt import AuthPayload
from app.security.rbac import get_current_user
from app.security.sanitize import clean_text, require_text
from app.services.notifications import emit_report_notifications_sync, notify_staff_on_new_report

router = APIRouter(prefix="/api/reports", tags=["Reports"])


class CreateUnifiedReportRequest(BaseModel):
    targetType: Literal[
        "Post",
        "Comment",
        "CommunityMessage",
        "User",
        "Resource",
        "StudyExperience",
        "StudyExperienceReply",
        "StudyDoubt",
        "DoubtAnswer",
        "DailyQuestionResponse",
        "DailyQuestionReply",
    ]
    targetId: str = Field(min_length=1, max_length=64)
    reason: str = Field(min_length=3, max_length=600)
    severity: Literal["LOW", "MEDIUM", "HIGH"] = "MEDIUM"


@router.post("", status_code=status.HTTP_201_CREATED, dependencies=[Depends(report_rate_limiter)])
def create_report(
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
        if target is None or target.moderationStatus == ModerationStatus.REMOVED:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found.")
        comm = db.query(Community.visibility).filter(Community.id == target.communityId).first()
        if comm is not None and str(comm[0]).upper() == "PRIVATE" and auth.role not in (UserRole.ADMIN, UserRole.SUPER_ADMIN):
            member = (
                db.query(CommunityMember.id)
                .filter(
                    CommunityMember.communityId == target.communityId,
                    CommunityMember.userId == auth.user_id,
                    CommunityMember.status == "JOINED",
                )
                .first()
            )
            if member is None:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not a member of this community.")
        snippet = clean_text(target.text or "", max_length=160)
        community_id = target.communityId
        reported_user_id = target.authorId
    elif body.targetType == "User":
        target = db.query(User).filter(User.id == body.targetId).first()
        if target is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
        snippet = f"User: {target.displayName} ({target.handle})"
        reported_user_id = target.id
    elif body.targetType == "Resource":
        target = db.query(StudyNote).filter(StudyNote.id == body.targetId).first()
        if target is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Resource not found.")
        snippet = clean_text(f"{target.title} ({target.subject})", max_length=160)
        reported_user_id = target.uploaderId
    elif body.targetType == "StudyExperience":
        target = (
            db.query(StudyExperience)
            .filter(
                StudyExperience.id == body.targetId,
                StudyExperience.moderationStatus == ModerationStatus.PUBLISHED,
            )
            .first()
        )
        if target is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Study experience not found.")
        snippet = clean_text(f"{target.title} ({target.category})", max_length=160)
        reported_user_id = target.authorId
    elif body.targetType == "StudyExperienceReply":
        target = (
            db.query(StudyExperienceReply)
            .join(StudyExperience, StudyExperienceReply.experienceId == StudyExperience.id)
            .filter(
                StudyExperienceReply.id == body.targetId,
                StudyExperienceReply.moderationStatus == ModerationStatus.PUBLISHED,
                StudyExperience.moderationStatus == ModerationStatus.PUBLISHED,
            )
            .first()
        )
        if target is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Study experience reply not found.")
        snippet = clean_text(target.content or "", max_length=160)
        reported_user_id = target.authorId
    elif body.targetType == "StudyDoubt":
        target = db.query(StudyDoubt).filter(StudyDoubt.id == body.targetId).first()
        if target is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Study doubt not found.")
        snippet = clean_text(target.title or "", max_length=160)
        reported_user_id = target.authorId
    elif body.targetType == "DoubtAnswer":
        target = db.query(DoubtAnswer).filter(DoubtAnswer.id == body.targetId).first()
        if target is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Doubt answer not found.")
        snippet = clean_text(target.content or "", max_length=160)
        reported_user_id = target.authorId
    elif body.targetType == "DailyQuestionResponse":
        target = (
            db.query(DailyQuestionResponse)
            .filter(
                DailyQuestionResponse.id == body.targetId,
                DailyQuestionResponse.moderationStatus == ModerationStatus.PUBLISHED,
            )
            .first()
        )
        if target is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Daily Pulse response not found.")
        snippet = clean_text(target.text or "", max_length=160)
        reported_user_id = target.authorId
    elif body.targetType == "DailyQuestionReply":
        target = (
            db.query(DailyQuestionResponseReply)
            .join(DailyQuestionResponse, DailyQuestionResponseReply.responseId == DailyQuestionResponse.id)
            .filter(
                DailyQuestionResponseReply.id == body.targetId,
                DailyQuestionResponseReply.moderationStatus == ModerationStatus.PUBLISHED,
                DailyQuestionResponse.moderationStatus == ModerationStatus.PUBLISHED,
            )
            .first()
        )
        if target is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Daily Pulse reply not found.")
        snippet = clean_text(target.text or "", max_length=160)
        reported_user_id = target.authorId

    if reported_user_id == auth.user_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You cannot report your own content.",
        )

    existing = (
        db.query(Report.id)
        .filter(
            Report.reporterId == auth.user_id,
            Report.targetType == body.targetType,
            Report.targetId == body.targetId,
        )
        .first()
    )
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You have already reported this item.",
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
    # Materialize attributes before releasing the DB connection so async emit never hits a detached load.
    _ = (
        report.id,
        report.targetType,
        report.targetId,
        report.snippet,
        report.reason,
        report.severity,
        report.communityId,
        report.status,
        report.createdAt,
    )
    report_payload = {
        "id": report.id,
        "targetType": report.targetType,
        "targetId": report.targetId,
        "targetSnippet": report.snippet,
        "reason": report.reason,
        "status": report.status.value,
        "severity": report.severity,
        "createdAt": report.createdAt.isoformat(),
    }
    db.expunge(report)
    db.close()
    emit_report_notifications_sync(report, recipient_ids)
    return {"report": report_payload}
