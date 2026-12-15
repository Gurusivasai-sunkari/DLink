from datetime import datetime, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, or_
from sqlalchemy.orm import Session, selectinload

from app.database.session import get_db
from app.integrations.realtime.socketio_server import revoke_user_sockets
from app.models import (
    Announcement,
    Appeal,
    AuditLog,
    CampusBattle,
    Comment,
    Community,
    CommunityMember,
    CommunityMessage,
    DailyQuestion,
    DisplayNameRequest,
    GovernanceSetting,
    Hashtag,
    KeywordSeverity,
    ModerationKeyword,
    ModerationStatus,
    Notification,
    PinkSlip,
    Post,
    PostHashtag,
    Report,
    ReportStatus,
    User,
    UserRole,
)
from app.security.jwt import AuthPayload
from app.security.passwords import hash_password
from app.security.rbac import require_roles
from app.security.sanitize import clean_name, clean_text, require_text
from app.services.media_cleanup import execute_media_cleanup, prepare_media_cleanup

# Role tiers, lowest to highest privilege. Every endpoint below states its tier explicitly.
# Global /api/admin routes are strictly restricted to ADMIN and SUPER_ADMIN.
# MODERATOR has community-chat-only authority via /api/communities/{id}/messages.
ADMIN_ROLES = (UserRole.ADMIN, UserRole.SUPER_ADMIN)
SUPER_ROLES = (UserRole.SUPER_ADMIN,)

# Router-level gate: nothing under /api/admin is reachable without ADMIN or SUPER_ADMIN.
# Endpoints then narrow it further (dependencies are ANDed, never ORed).
router = APIRouter(
    prefix="/api/admin",
    tags=["Admin & Moderation"],
    dependencies=[Depends(require_roles(*ADMIN_ROLES))],
)

MAX_KEYWORDS_PER_IMPORT = 6500


class RoleChangeRequest(BaseModel):
    role: Literal["STUDENT", "MODERATOR", "COMMUNITY_MODERATOR", "ADMIN"]
    reason: str = Field(default="Governance role update", min_length=3, max_length=400)
    temporaryPassword: str | None = Field(default=None, min_length=10, max_length=200)


class SuspendRequest(BaseModel):
    suspend: bool
    reason: str = Field(min_length=3, max_length=500)

    @field_validator("reason")
    @classmethod
    def _clean_reason(cls, v: str) -> str:
        cleaned = clean_text(v, max_length=500)
        if len(cleaned) < 3:
            raise ValueError("Suspension reason must be at least 3 characters.")
        return cleaned


class UpdateReportRequest(BaseModel):
    status: Literal["REVIEWED", "RESOLVED", "ESCALATED", "DISMISSED"]
    reason: str | None = Field(default=None, max_length=500)
    action: str | None = Field(default=None, max_length=80)


class OverrideReportRequest(BaseModel):
    status: Literal["REVIEWED", "RESOLVED", "DISMISSED"]
    reason: str = Field(min_length=3, max_length=500)


class ModeratePostRequest(BaseModel):
    status: Literal["PUBLISHED", "REMOVED"]
    reason: str | None = Field(default=None, max_length=500)


class ModerateCommentRequest(BaseModel):
    reason: str = Field(default="Removed by administrator", min_length=3, max_length=400)


class IssuePinkSlipRequest(BaseModel):
    userId: str = Field(min_length=1, max_length=64)
    slipNumber: Literal[1, 2] = 1
    reason: str = Field(min_length=5, max_length=500)
    reportId: str | None = Field(default=None, max_length=64)


class ReversePinkSlipRequest(BaseModel):
    reason: str = Field(min_length=5, max_length=500)


class ReviewDisplayNameRequest(BaseModel):
    status: Literal["APPROVED", "REJECTED"]
    decisionReason: str = Field(min_length=3, max_length=400)


class CreateAnnouncementRequest(BaseModel):
    title: str = Field(min_length=2, max_length=180)
    content: str = Field(min_length=2, max_length=4000)
    communityId: str | None = Field(default=None, max_length=64)
    status: Literal["DRAFT", "PUBLISHED", "ARCHIVED"] = "PUBLISHED"


class UpdateAnnouncementRequest(BaseModel):
    title: str | None = Field(default=None, min_length=2, max_length=180)
    content: str | None = Field(default=None, min_length=2, max_length=4000)
    status: Literal["DRAFT", "PUBLISHED", "ARCHIVED"] | None = None


class GovernanceSettingsUpdate(BaseModel):
    settings: dict[str, Any]


class AddKeywordRequest(BaseModel):
    word: str = Field(min_length=1, max_length=200)
    language: Literal["en", "te", "hi"] = "en"
    classification: Literal["SEVERE_ABUSE", "TARGETED_HARASSMENT", "MILD_PROFANITY"] = "TARGETED_HARASSMENT"
    category: str = Field(default="other", max_length=50)
    severity: KeywordSeverity = KeywordSeverity.MEDIUM

    @field_validator("word")
    @classmethod
    def _clean_word(cls, v: str) -> str:
        cleaned = clean_text(v, max_length=200).lower()
        if not cleaned:
            raise ValueError("must not be empty")
        return cleaned

    @field_validator("category")
    @classmethod
    def _clean_category(cls, v: str) -> str:
        return clean_name(v, max_length=50)


class UpdateKeywordRequest(BaseModel):
    word: str | None = Field(default=None, min_length=1, max_length=200)
    language: Literal["en", "te", "hi"] | None = None
    classification: Literal["SEVERE_ABUSE", "TARGETED_HARASSMENT", "MILD_PROFANITY"] | None = None
    isEnabled: bool | None = None
    category: str | None = Field(default=None, max_length=50)
    severity: KeywordSeverity | None = None

    @field_validator("word")
    @classmethod
    def _clean_word(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = clean_text(v, max_length=200).lower()
        if not cleaned:
            raise ValueError("must not be empty")
        return cleaned

    @field_validator("category")
    @classmethod
    def _clean_category(cls, v: str | None) -> str | None:
        return None if v is None else clean_name(v, max_length=50)


class BulkKeywordsRequest(BaseModel):
    words: list[str] = Field(min_length=1, max_length=MAX_KEYWORDS_PER_IMPORT)
    language: Literal["en", "te", "hi"] = "en"
    classification: Literal["SEVERE_ABUSE", "TARGETED_HARASSMENT", "MILD_PROFANITY"] = "TARGETED_HARASSMENT"
    category: str = Field(default="other", max_length=50)
    severity: KeywordSeverity = KeywordSeverity.MEDIUM

    @field_validator("words")
    @classmethod
    def _clean_words(cls, v: list[str]) -> list[str]:
        cleaned: list[str] = []
        for raw in v:
            if len(raw) > 200:
                raise ValueError("each keyword must be at most 200 characters")
            word = clean_text(raw, max_length=200).lower()
            if word:
                cleaned.append(word)
        return list(dict.fromkeys(cleaned))

    @field_validator("category")
    @classmethod
    def _clean_category(cls, v: str) -> str:
        return clean_name(v, max_length=50)


class ResolveAppealRequest(BaseModel):
    status: Literal["Approved", "Rejected"]
    decisionReason: str | None = Field(default=None, max_length=500)


def _escape_like(term: str) -> str:
    """Escape LIKE wildcards so a search for '%' or '_' is literal."""
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _visible_author_id(auth: AuthPayload, is_anonymous: bool, author_id: str | None) -> str | None:
    """Only admins may see who is behind an anonymous item; lower staff tiers may not."""
    if is_anonymous and auth.role not in ADMIN_ROLES:
        return None
    return author_id


@router.get("/overview")
def admin_overview(db: Session = Depends(get_db)):
    return {
        "studentCount": db.query(User).filter(User.role == UserRole.STUDENT).count(),
        "pendingReports": db.query(Report).filter(Report.status == ReportStatus.PENDING).count(),
        "pendingPosts": db.query(Post)
        .filter(Post.moderationStatus == ModerationStatus.PENDING_REVIEW)
        .count(),
        "keywordCount": db.query(ModerationKeyword).count(),
        "pendingAppeals": db.query(Appeal).filter(Appeal.status == "Pending").count(),
    }


@router.get(
    "/students",
    dependencies=[Depends(require_roles(*ADMIN_ROLES))],
)
def list_students(q: str = Query(default="", max_length=100), db: Session = Depends(get_db)):
    query = db.query(User)
    term = q.strip()
    if term:
        like = f"%{_escape_like(term)}%"
        query = query.filter(
            or_(
                User.displayName.ilike(like, escape="\\"),
                User.email.ilike(like, escape="\\"),
                User.collegeEmail.ilike(like, escape="\\"),
                User.registrationNumber.ilike(like, escape="\\"),
            )
        )
    rows = query.order_by(User.createdAt.desc()).limit(50).all()
    return {
        "students": [
            {
                "id": u.id,
                "email": u.email,
                "collegeEmail": u.collegeEmail,
                "registrationNumber": u.registrationNumber,
                "officialName": u.officialName,
                "displayName": u.displayName,
                "handle": u.handle,
                "department": u.department,
                "year": u.year,
                "role": u.role.value,
                "strikeCount": u.strikeCount,
                "isSuspended": u.isSuspended,
            }
            for u in rows
        ]
    }


@router.patch("/students/{student_id}/role")
async def change_student_role(
    student_id: str,
    body: RoleChangeRequest,
    auth: AuthPayload = Depends(require_roles(*SUPER_ROLES)),
    db: Session = Depends(get_db),
):
    if student_id == auth.user_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot change your own role.",
        )

    user = db.query(User).filter(User.id == student_id).first()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Student not found.")
    if user.role == UserRole.SUPER_ADMIN:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="A super admin's role cannot be changed here.",
        )

    old_role = user.role.value
    user.role = UserRole(body.role)
    if body.temporaryPassword and body.role in {"ADMIN", "MODERATOR"}:
        try:
            user.passwordHash = hash_password(body.temporaryPassword)
            user.mustChangePassword = True
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    clean_reason = clean_text(body.reason, max_length=400) or "Governance role update"
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="ROLE_UPDATED",
            targetId=user.id,
            details=f"Changed {user.displayName} role from {old_role} to {body.role} ({clean_reason})",
            metadataJson={
                "previousRole": old_role,
                "newRole": body.role,
                "reason": clean_reason,
                "grantedBy": auth.user_id,
                "portalCredentialsProvisioned": bool(body.temporaryPassword),
            },
        )
    )
    db.commit()
    db.refresh(user)
    await revoke_user_sockets(user.id)
    return {
        "user": {
            "id": user.id,
            "displayName": user.displayName,
            "email": user.email,
            "role": user.role.value,
        }
    }


@router.patch("/students/{student_id}/suspend")
async def suspend_student(
    student_id: str,
    body: SuspendRequest,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    if student_id == auth.user_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot suspend or restore your own account.",
        )

    user = db.query(User).filter(User.id == student_id).first()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Student not found.")

    if user.role == UserRole.SUPER_ADMIN:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="A super admin account cannot be suspended here.",
        )

    clean_reason = body.reason
    user.isSuspended = body.suspend
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="USER_SUSPENDED" if body.suspend else "USER_RESTORED",
            targetId=user.id,
            details=f"{'Suspended' if body.suspend else 'Restored'} {user.displayName}: {clean_reason}",
            metadataJson={
                "reason": clean_reason,
                "suspend": body.suspend,
                "reviewerRole": auth.role.value,
            },
        )
    )
    db.commit()
    if body.suspend:
        await revoke_user_sockets(user.id)
    return {"user": {"id": user.id, "displayName": user.displayName, "isSuspended": user.isSuspended}}


@router.get("/reports")
def list_reports(
    status_filter: str | None = Query(default=None, alias="status"),
    target_type: str | None = Query(default=None, alias="targetType"),
    severity: str | None = Query(default=None),
    db: Session = Depends(get_db),
):
    q = db.query(Report).options(selectinload(Report.reporter))
    if status_filter:
        try:
            q = q.filter(Report.status == ReportStatus(status_filter.upper()))
        except ValueError:
            pass
    if target_type:
        q = q.filter(Report.targetType == target_type)
    if severity:
        q = q.filter(Report.severity == severity.upper())
    rows = q.order_by(Report.createdAt.desc()).limit(200).all()
    return {
        "reports": [
            {
                "id": r.id,
                "targetType": r.targetType,
                "targetId": r.targetId,
                "snippet": r.snippet,
                "reason": r.reason,
                "status": r.status.value,
                "severity": r.severity,
                "communityId": r.communityId,
                "reportedUserId": r.reportedUserId,
                "assignedAdminId": r.assignedAdminId,
                "resolvedById": r.resolvedById,
                "resolutionAction": r.resolutionAction,
                "resolutionReason": r.resolutionReason,
                "resolvedAt": r.resolvedAt.isoformat() if r.resolvedAt else None,
                "createdAt": r.createdAt.isoformat(),
            }
            for r in rows
        ]
    }


@router.patch("/reports/{report_id}")
def update_report_status(
    report_id: str,
    body: UpdateReportRequest,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    report = db.query(Report).filter(Report.id == report_id).first()
    if report is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report not found.")

    report.status = ReportStatus(body.status)
    report.assignedAdminId = report.assignedAdminId or auth.user_id
    clean_reason = clean_text(body.reason or "", max_length=500)
    if body.status in {"RESOLVED", "DISMISSED", "ESCALATED"}:
        report.resolvedById = auth.user_id
        report.resolvedAt = datetime.now(timezone.utc)
        report.resolutionAction = body.action or body.status
        if clean_reason:
            report.resolutionReason = clean_reason

    if body.status == "RESOLVED" and report.targetType == "Post":
        target_post = db.query(Post).filter(Post.id == report.targetId).first()
        if target_post:
            target_post.moderationStatus = ModerationStatus.REMOVED

    # Notify relevant parties: Super Admins on escalation, reporter on final resolution/dismissal.
    if body.status == "ESCALATED":
        super_admins = (
            db.query(User)
            .filter(User.role == UserRole.SUPER_ADMIN, User.isSuspended.is_(False))
            .all()
        )
        for sa in super_admins:
            if sa.id != auth.user_id:
                db.add(
                    Notification(
                        userId=sa.id,
                        category="moderation_report",
                        title=f"Report Escalated ({report.targetType})",
                        body=clean_reason or f"Report {report.id} escalated for Super Admin review.",
                        targetSection="admin",
                    )
                )
    elif body.status in {"RESOLVED", "DISMISSED"} and report.reporterId != auth.user_id:
        db.add(
            Notification(
                userId=report.reporterId,
                category="moderation",
                title=f"Report {body.status.title()}",
                body=f"Your {report.targetType.lower()} report has been reviewed and marked {body.status.lower()}.",
                targetSection="notifications",
            )
        )

    db.add(
        AuditLog(
            adminId=auth.user_id,
            action=f"REPORT_{body.status}",
            targetId=report.targetId,
            details=f"Marked report {report.id} as {body.status}" + (f": {clean_reason}" if clean_reason else ""),
            metadataJson={"reportId": report.id, "status": body.status, "reason": clean_reason},
        )
    )
    db.commit()
    return {
        "report": {
            "id": report.id,
            "status": report.status.value,
            "resolutionReason": report.resolutionReason,
            "resolvedAt": report.resolvedAt.isoformat() if report.resolvedAt else None,
        }
    }


@router.post("/reports/{report_id}/override")
def override_report_decision(
    report_id: str,
    body: OverrideReportRequest,
    auth: AuthPayload = Depends(require_roles(*SUPER_ROLES)),
    db: Session = Depends(get_db),
):
    report = db.query(Report).filter(Report.id == report_id).first()
    if report is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report not found.")

    clean_reason = require_text(body.reason, max_length=500)
    prev_status = report.status.value
    report.status = ReportStatus(body.status)
    report.resolvedById = auth.user_id
    report.resolvedAt = datetime.now(timezone.utc)
    report.resolutionAction = f"SUPER_ADMIN_OVERRIDE_{body.status}"
    report.resolutionReason = clean_reason

    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="REPORT_OVERRIDDEN",
            targetId=report.id,
            details=f"Overrode report {report.id} from {prev_status} to {body.status}: {clean_reason}",
            metadataJson={"previousStatus": prev_status, "newStatus": body.status, "reason": clean_reason},
        )
    )
    db.commit()
    return {"report": {"id": report.id, "status": report.status.value, "resolutionReason": report.resolutionReason}}


@router.get("/moderation/queue")
def get_moderation_queue(
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    posts = (
        db.query(Post)
        .filter(Post.moderationStatus == ModerationStatus.PENDING_REVIEW)
        .order_by(Post.createdAt.desc())
        .limit(100)
        .all()
    )
    comments = (
        db.query(Comment)
        .filter(Comment.moderationStatus == ModerationStatus.PENDING_REVIEW)
        .order_by(Comment.createdAt.desc())
        .limit(100)
        .all()
    )
    messages = (
        db.query(CommunityMessage)
        .filter(CommunityMessage.moderationStatus == ModerationStatus.PENDING_REVIEW)
        .order_by(CommunityMessage.createdAt.desc())
        .limit(100)
        .all()
    )

    return {
        "flaggedPosts": [
            {
                "id": p.id,
                "title": p.title,
                "content": p.content,
                "isAnonymous": p.isAnonymous,
                "authorId": _visible_author_id(auth, p.isAnonymous, p.authorId),
                "moderationEvidence": p.moderationEvidence,
                "createdAt": p.createdAt.isoformat(),
            }
            for p in posts
        ],
        "flaggedComments": [
            {
                "id": c.id,
                "postId": c.postId,
                "parentId": c.parentId,
                "content": c.content,
                "isAnonymous": c.isAnonymous,
                "authorId": _visible_author_id(auth, c.isAnonymous, c.authorId),
                "moderationEvidence": c.moderationEvidence,
                "createdAt": c.createdAt.isoformat(),
            }
            for c in comments
        ],
        "flaggedMessages": [
            {
                "id": m.id,
                "communityId": m.communityId,
                "text": m.text,
                "isAnonymous": m.isAnonymous,
                "authorId": _visible_author_id(auth, m.isAnonymous, m.authorId),
                "moderationEvidence": m.moderationEvidence,
                "createdAt": m.createdAt.isoformat(),
            }
            for m in messages
        ],
    }


@router.patch("/moderation/posts/{post_id}")
def moderate_post(
    post_id: str,
    body: ModeratePostRequest,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    post = db.query(Post).filter(Post.id == post_id).first()
    if post is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found.")

    post.moderationStatus = ModerationStatus(body.status)
    cleanup_ids = (
        prepare_media_cleanup(db, post.imageUrls, exclude_post_id=post.id)
        if post.moderationStatus == ModerationStatus.REMOVED and post.imageUrls
        else []
    )
    reason_text = clean_text(body.reason or "", max_length=500)
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="POST_APPROVED" if body.status == "PUBLISHED" else "POST_REMOVED",
            targetId=post_id,
            details=f"Set post moderationStatus={body.status}" + (f" ({reason_text})" if reason_text else ""),
            metadataJson={"status": body.status, "reason": reason_text},
        )
    )
    db.commit()
    execute_media_cleanup(db, cleanup_ids)
    return {"post": {"id": post.id, "moderationStatus": post.moderationStatus.value}}


@router.patch("/posts/{post_id}/restore")
def restore_post(
    post_id: str,
    body: ModerateCommentRequest,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    post = db.query(Post).filter(Post.id == post_id).first()
    if post is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found.")
    post.moderationStatus = ModerationStatus.PUBLISHED
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="POST_RESTORED",
            targetId=post_id,
            details=f"Restored post: {clean_text(body.reason, max_length=400)}",
        )
    )
    db.commit()
    return {"post": {"id": post.id, "moderationStatus": post.moderationStatus.value}}


@router.delete("/comments/{comment_id}")
def admin_remove_comment(
    comment_id: str,
    reason: str = Query(default="Removed by administrator", max_length=400),
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    comment = db.query(Comment).filter(Comment.id == comment_id).first()
    if comment is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Comment not found.")
    clean_reason = clean_text(reason, max_length=400) or "Removed by administrator"
    comment.moderationStatus = ModerationStatus.REMOVED
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="COMMENT_REMOVED",
            targetId=comment_id,
            details=f"Removed comment on post {comment.postId}: {clean_reason}",
            metadataJson={"postId": comment.postId, "reason": clean_reason},
        )
    )
    db.commit()
    return {"ok": True}


@router.get("/dictionary")
def list_dictionary(db: Session = Depends(get_db)):
    rows = (
        db.query(ModerationKeyword)
        .order_by(ModerationKeyword.source.asc(), ModerationKeyword.addedAt.desc())
        .limit(MAX_KEYWORDS_PER_IMPORT)
        .all()
    )
    return {
        "keywords": [
            {
                "id": k.id,
                "word": k.word,
                "language": k.language,
                "source": k.source,
                "classification": k.classification,
                "category": k.category,
                "severity": k.severity.value,
                "isEnabled": k.isEnabled,
                "createdById": k.createdById,
                "updatedById": k.updatedById,
                "addedAt": k.addedAt.isoformat(),
                "updatedAt": k.updatedAt.isoformat() if k.updatedAt else k.addedAt.isoformat(),
            }
            for k in rows
        ]
    }


@router.post("/dictionary", status_code=status.HTTP_201_CREATED)
def add_keyword(
    body: AddKeywordRequest,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    word = body.word  # already cleaned and lower-cased by the request model

    kw = db.query(ModerationKeyword).filter(ModerationKeyword.word == word).first()
    if kw:
        kw.language = body.language
        kw.classification = body.classification
        kw.category = body.category
        kw.severity = body.severity
        kw.isEnabled = True
        kw.updatedById = auth.user_id
    else:
        kw = ModerationKeyword(
            word=word,
            language=body.language,
            source="CUSTOM",
            classification=body.classification,
            category=body.category,
            severity=body.severity,
            isEnabled=True,
            createdById=auth.user_id,
            updatedById=auth.user_id,
        )
        db.add(kw)
        db.flush()

    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="KEYWORD_ADDED",
            targetId=kw.id,
            details=f'Added keyword "{word}" [{body.language}/{body.classification}] ({body.severity.value})',
            metadataJson={
                "word": word,
                "language": body.language,
                "classification": body.classification,
                "source": kw.source,
            },
        )
    )
    db.commit()
    db.refresh(kw)
    return {
        "keyword": {
            "id": kw.id,
            "word": kw.word,
            "language": kw.language,
            "source": kw.source,
            "classification": kw.classification,
            "severity": kw.severity.value,
            "isEnabled": kw.isEnabled,
        }
    }


@router.patch("/dictionary/{keyword_id}")
def update_keyword(
    keyword_id: str,
    body: UpdateKeywordRequest,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    kw = db.query(ModerationKeyword).filter(ModerationKeyword.id == keyword_id).first()
    if kw is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Keyword not found.")

    changes = body.model_dump(exclude_none=True)
    if "word" in changes and kw.source == "BUILT_IN":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Built-in dictionary words cannot be renamed; you may disable or reclassify them.",
        )
    for k, v in changes.items():
        setattr(kw, k, v)
    kw.updatedById = auth.user_id
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="KEYWORD_UPDATED",
            targetId=kw.id,
            details=f'Updated keyword "{kw.word}": {", ".join(sorted(changes)) or "no changes"}',
            metadataJson={"changes": sorted(changes), "source": kw.source},
        )
    )
    db.commit()
    db.refresh(kw)
    return {
        "keyword": {
            "id": kw.id,
            "word": kw.word,
            "language": kw.language,
            "source": kw.source,
            "classification": kw.classification,
            "isEnabled": kw.isEnabled,
        }
    }


@router.delete("/dictionary/{keyword_id}")
def delete_keyword(
    keyword_id: str,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    kw = db.query(ModerationKeyword).filter(ModerationKeyword.id == keyword_id).first()
    if kw is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Keyword not found.")
    if kw.source == "BUILT_IN":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Built-in dictionary entries cannot be deleted; disable them instead.",
        )
    db.delete(kw)
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="KEYWORD_REMOVED",
            targetId=keyword_id,
            details=f'Deleted custom moderation dictionary entry "{kw.word}"',
        )
    )
    db.commit()
    return {"ok": True}


@router.post("/dictionary/bulk", status_code=status.HTTP_201_CREATED)
def bulk_import_keywords(
    body: BulkKeywordsRequest,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    clean = body.words  # already cleaned, lower-cased, de-duplicated and capped by the model
    existing = {
        r[0]
        for r in db.query(ModerationKeyword.word)
        .filter(ModerationKeyword.word.in_(clean))
        .all()
    }
    to_insert = [
        ModerationKeyword(
            word=w,
            language=body.language,
            source="CUSTOM",
            classification=body.classification,
            category=body.category,
            severity=body.severity,
            isEnabled=True,
            createdById=auth.user_id,
            updatedById=auth.user_id,
        )
        for w in clean
        if w not in existing
    ]
    db.add_all(to_insert)
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="DICTIONARY_CSV_IMPORT",
            targetId="dictionary",
            details=f"Imported {len(to_insert)} moderation keywords",
        )
    )
    db.commit()
    return {"imported": len(to_insert)}


@router.get(
    "/appeals",
    dependencies=[Depends(require_roles(*ADMIN_ROLES))],
)
def list_appeals(db: Session = Depends(get_db)):
    rows = (
        db.query(Appeal)
        .options(selectinload(Appeal.user))
        .order_by(Appeal.createdAt.desc())
        .limit(200)
        .all()
    )
    return {
        "appeals": [
            {
                "id": a.id,
                "userId": a.userId,
                "targetType": a.targetType,
                "targetId": a.targetId,
                "reason": a.reason,
                "status": a.status,
                "decisionReason": a.decisionReason,
                "reviewedById": a.reviewedById,
                "reviewedAt": a.reviewedAt.isoformat() if a.reviewedAt else None,
                "createdAt": a.createdAt.isoformat(),
                "user": {"id": a.user.id, "displayName": a.user.displayName, "email": a.user.email},
            }
            for a in rows
        ]
    }


@router.patch("/appeals/{appeal_id}")
def resolve_appeal(
    appeal_id: str,
    body: ResolveAppealRequest,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    appeal = db.query(Appeal).filter(Appeal.id == appeal_id).first()
    if appeal is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Appeal not found.")
    # An appeal is decided once. Re-resolving an old "Approved" appeal must not silently
    # un-suspend a user who was suspended again afterwards.
    if appeal.status != "Pending":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This appeal has already been resolved.",
        )

    now = datetime.now(timezone.utc)
    clean_reason = clean_text(body.decisionReason or "", max_length=500)
    appeal.status = body.status
    appeal.reviewedById = auth.user_id
    appeal.reviewedAt = now
    if clean_reason:
        appeal.decisionReason = clean_reason

    if body.status == "Approved":
        if appeal.targetType in (None, "ACCOUNT_SUSPENSION"):
            user = db.query(User).filter(User.id == appeal.userId).first()
            if user:
                user.isSuspended = False
        elif appeal.targetType == "PINK_SLIP" and appeal.targetId:
            slip = db.query(PinkSlip).filter(PinkSlip.id == appeal.targetId).first()
            if slip:
                slip.status = "REVERSED"
                slip.reversedById = auth.user_id
                slip.reversedAt = now
                slip.reversedReason = clean_reason or "Appeal approved"
        elif appeal.targetType == "POST_REMOVAL" and appeal.targetId:
            post = db.query(Post).filter(Post.id == appeal.targetId).first()
            if post:
                post.moderationStatus = ModerationStatus.PUBLISHED
        elif appeal.targetType == "COMMENT_REMOVAL" and appeal.targetId:
            comment = db.query(Comment).filter(Comment.id == appeal.targetId).first()
            if comment:
                comment.moderationStatus = ModerationStatus.PUBLISHED

    db.add(
        Notification(
            userId=appeal.userId,
            category="appeal_decision",
            title=f"Appeal {body.status}",
            body=(
                f"Your appeal was {body.status.lower()}."
                + (f" Reason: {clean_reason}" if clean_reason else "")
            ),
            targetSection="settings",
        )
    )
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action=f"APPEAL_{body.status.upper()}",
            targetId=appeal.id,
            details=f"{body.status} appeal for user {appeal.userId}"
            + (f" ({clean_reason})" if clean_reason else ""),
            metadataJson={
                "targetType": appeal.targetType,
                "targetId": appeal.targetId,
                "decisionReason": clean_reason or None,
            },
        )
    )
    db.commit()
    return {
        "appeal": {
            "id": appeal.id,
            "status": appeal.status,
            "decisionReason": appeal.decisionReason,
            "reviewedAt": appeal.reviewedAt.isoformat() if appeal.reviewedAt else None,
        }
    }


@router.get(
    "/audit-logs",
    dependencies=[Depends(require_roles(*SUPER_ROLES))],
)
def list_audit_logs(
    action: str | None = Query(default=None, max_length=80),
    db: Session = Depends(get_db),
):
    q = db.query(AuditLog).options(selectinload(AuditLog.admin))
    if action:
        q = q.filter(AuditLog.action == action)
    rows = q.order_by(AuditLog.createdAt.desc()).limit(250).all()
    return {
        "logs": [
            {
                "id": l.id,
                "adminId": l.adminId,
                "adminName": l.admin.displayName if l.admin else "Admin",
                "action": l.action,
                "targetId": l.targetId,
                "details": l.details,
                "metadata": l.metadataJson,
                "createdAt": l.createdAt.isoformat(),
            }
            for l in rows
        ]
    }


@router.get(
    "/governance/overview",
    dependencies=[Depends(require_roles(*SUPER_ROLES))],
)
def governance_overview(db: Session = Depends(get_db)):
    recent_logs = (
        db.query(AuditLog)
        .options(selectinload(AuditLog.admin))
        .order_by(AuditLog.createdAt.desc())
        .limit(8)
        .all()
    )
    return {
        "pendingReports": db.query(Report).filter(Report.status == ReportStatus.PENDING).count(),
        "escalatedReports": db.query(Report).filter(Report.status == ReportStatus.ESCALATED).count(),
        "resolvedReports": db.query(Report).filter(Report.status == ReportStatus.RESOLVED).count(),
        "activeAdmins": db.query(User).filter(User.role == UserRole.ADMIN, User.isSuspended.is_(False)).count(),
        "activeModerators": db.query(User)
        .filter(User.role.in_([UserRole.MODERATOR, UserRole.COMMUNITY_MODERATOR]), User.isSuspended.is_(False))
        .count(),
        "pendingDisplayNameRequests": db.query(DisplayNameRequest)
        .filter(DisplayNameRequest.status == "PENDING")
        .count(),
        "activePinkSlips": db.query(PinkSlip).filter(PinkSlip.status == "ACTIVE").count(),
        "pendingAppeals": db.query(Appeal).filter(Appeal.status == "Pending").count(),
        "dictionaryCount": db.query(ModerationKeyword).filter(ModerationKeyword.isEnabled.is_(True)).count(),
        "recentActions": [
            {
                "id": l.id,
                "adminName": l.admin.displayName if l.admin else "System",
                "action": l.action,
                "details": l.details,
                "createdAt": l.createdAt.isoformat(),
            }
            for l in recent_logs
        ],
    }


@router.get(
    "/staff",
    dependencies=[Depends(require_roles(*SUPER_ROLES))],
)
def list_staff_accounts(db: Session = Depends(get_db)):
    staff_users = (
        db.query(User)
        .filter(User.role.in_([UserRole.ADMIN, UserRole.MODERATOR, UserRole.COMMUNITY_MODERATOR, UserRole.SUPER_ADMIN]))
        .order_by(User.createdAt.desc())
        .all()
    )
    staff_ids = [u.id for u in staff_users]
    memberships = (
        db.query(CommunityMember)
        .options(selectinload(CommunityMember.community))
        .filter(CommunityMember.userId.in_(staff_ids), CommunityMember.isModerator.is_(True))
        .all()
        if staff_ids
        else []
    )
    comms_by_user: dict[str, list[dict[str, str]]] = {}
    for m in memberships:
        if m.community:
            comms_by_user.setdefault(m.userId, []).append(
                {"communityId": m.communityId, "communityName": m.community.name, "role": m.role}
            )
    return {
        "staff": [
            {
                "id": u.id,
                "displayName": u.displayName,
                "registrationNumber": u.registrationNumber,
                "department": u.department,
                "role": u.role.value,
                "isSuspended": u.isSuspended,
                "hasPortalPassword": bool(u.passwordHash),
                "createdAt": u.createdAt.isoformat(),
                "updatedAt": u.updatedAt.isoformat(),
                "assignedCommunities": comms_by_user.get(u.id, []),
            }
            for u in staff_users
        ]
    }


@router.get("/pink-slips")
def list_pink_slips(db: Session = Depends(get_db)):
    rows = (
        db.query(PinkSlip)
        .options(selectinload(PinkSlip.user), selectinload(PinkSlip.issuedBy))
        .order_by(PinkSlip.createdAt.desc())
        .limit(200)
        .all()
    )
    return {
        "pinkSlips": [
            {
                "id": s.id,
                "userId": s.userId,
                "userName": s.user.displayName if s.user else "Unknown",
                "userRegNo": s.user.registrationNumber if s.user else None,
                "userSuspended": s.user.isSuspended if s.user else False,
                "issuedById": s.issuedById,
                "issuedByName": s.issuedBy.displayName if s.issuedBy else "Admin",
                "slipNumber": s.slipNumber,
                "reason": s.reason,
                "status": s.status,
                "reportId": s.reportId,
                "reversedReason": s.reversedReason,
                "createdAt": s.createdAt.isoformat(),
            }
            for s in rows
        ]
    }


@router.post("/pink-slips", status_code=status.HTTP_201_CREATED)
def issue_pink_slip(
    body: IssuePinkSlipRequest,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    target = db.query(User).filter(User.id == body.userId).first()
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Student not found.")
    if target.role in {UserRole.ADMIN, UserRole.SUPER_ADMIN}:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Cannot issue a Pink Slip to an Admin or Super Admin.")

    reason = require_text(body.reason, max_length=500)
    slip = PinkSlip(
        userId=target.id,
        issuedById=auth.user_id,
        slipNumber=body.slipNumber,
        reason=reason,
        status="ACTIVE",
        reportId=body.reportId,
    )
    target.strikeCount = (target.strikeCount or 0) + 1
    db.add(slip)
    db.add(
        Notification(
            userId=target.id,
            category="moderation",
            title=f"Pink Slip #{body.slipNumber} Issued",
            body=f"A moderation notice was issued: {reason}",
            targetSection="settings",
        )
    )
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action=f"PINK_SLIP_{body.slipNumber}_ISSUED",
            targetId=target.id,
            details=f"Issued Pink Slip #{body.slipNumber} to {target.displayName}: {reason}",
            metadataJson={"slipNumber": body.slipNumber, "reason": reason, "reportId": body.reportId},
        )
    )
    db.commit()
    db.refresh(slip)
    return {
        "pinkSlip": {
            "id": slip.id,
            "userId": slip.userId,
            "slipNumber": slip.slipNumber,
            "reason": slip.reason,
            "status": slip.status,
            "createdAt": slip.createdAt.isoformat(),
        }
    }


@router.post("/pink-slips/{slip_id}/reverse")
def reverse_pink_slip(
    slip_id: str,
    body: ReversePinkSlipRequest,
    auth: AuthPayload = Depends(require_roles(*SUPER_ROLES)),
    db: Session = Depends(get_db),
):
    slip = db.query(PinkSlip).filter(PinkSlip.id == slip_id).first()
    if slip is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pink slip not found.")
    if slip.status == "REVERSED":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Pink slip already reversed.")

    reason = require_text(body.reason, max_length=500)
    slip.status = "REVERSED"
    slip.reversedById = auth.user_id
    slip.reversedReason = reason
    slip.reversedAt = datetime.now(timezone.utc)
    target = db.query(User).filter(User.id == slip.userId).first()
    if target and target.strikeCount > 0:
        target.strikeCount -= 1

    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="PINK_SLIP_REVERSED",
            targetId=slip.userId,
            details=f"Reversed Pink Slip {slip.id}: {reason}",
        )
    )
    db.commit()
    return {"ok": True}


@router.get("/display-name-requests")
def list_display_name_requests(
    status_filter: str | None = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
):
    q = db.query(DisplayNameRequest).options(selectinload(DisplayNameRequest.user))
    if status_filter:
        q = q.filter(DisplayNameRequest.status == status_filter.upper())
    rows = q.order_by(DisplayNameRequest.createdAt.desc()).limit(150).all()
    return {
        "requests": [
            {
                "id": r.id,
                "userId": r.userId,
                "userHandle": r.user.handle if r.user else None,
                "registrationNumber": r.user.registrationNumber if r.user else None,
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


@router.patch("/display-name-requests/{req_id}")
def review_display_name_request(
    req_id: str,
    body: ReviewDisplayNameRequest,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    req = db.query(DisplayNameRequest).filter(DisplayNameRequest.id == req_id).first()
    if req is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Request not found.")
    if req.status != "PENDING":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Request has already been reviewed.")

    reason = require_text(body.decisionReason, max_length=400)
    req.status = body.status
    req.reviewedById = auth.user_id
    req.decisionReason = reason
    req.reviewedAt = datetime.now(timezone.utc)

    user = db.query(User).filter(User.id == req.userId).first()
    if user and body.status == "APPROVED":
        user.displayName = req.requestedName
        user.displayNameChangeCount = (user.displayNameChangeCount or 0) + 1

    db.add(
        Notification(
            userId=req.userId,
            category="account",
            title=f"Display Name Request {body.status.title()}",
            body=f'Your request to change display name to "{req.requestedName}" was {body.status.lower()}: {reason}',
            targetSection="settings",
        )
    )
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action=f"DISPLAY_NAME_{body.status}",
            targetId=req.userId,
            details=f'{body.status} display name "{req.previousName}" -> "{req.requestedName}": {reason}',
        )
    )
    db.commit()
    return {"request": {"id": req.id, "status": req.status, "decisionReason": req.decisionReason}}


@router.get("/announcements")
def list_announcements(db: Session = Depends(get_db)):
    rows = (
        db.query(Announcement)
        .options(selectinload(Announcement.author))
        .order_by(Announcement.createdAt.desc())
        .limit(100)
        .all()
    )
    return {
        "announcements": [
            {
                "id": a.id,
                "title": a.title,
                "content": a.content,
                "communityId": a.communityId,
                "authorName": a.author.displayName if a.author else "Admin",
                "status": a.status,
                "publishedAt": a.publishedAt.isoformat() if a.publishedAt else None,
                "createdAt": a.createdAt.isoformat(),
            }
            for a in rows
        ]
    }


@router.post("/announcements", status_code=status.HTTP_201_CREATED)
def create_announcement(
    body: CreateAnnouncementRequest,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    ann = Announcement(
        title=require_text(body.title, max_length=180),
        content=require_text(body.content, max_length=4000, multiline=True),
        communityId=body.communityId,
        authorId=auth.user_id,
        status=body.status,
        publishedAt=now if body.status == "PUBLISHED" else None,
    )
    db.add(ann)
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="ANNOUNCEMENT_CREATED",
            targetId=ann.id or "announcement",
            details=f"Created announcement ({body.status}): {ann.title}",
        )
    )
    db.commit()
    db.refresh(ann)
    return {
        "announcement": {
            "id": ann.id,
            "title": ann.title,
            "content": ann.content,
            "status": ann.status,
            "createdAt": ann.createdAt.isoformat(),
        }
    }


@router.patch("/announcements/{ann_id}")
def update_announcement(
    ann_id: str,
    body: UpdateAnnouncementRequest,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    ann = db.query(Announcement).filter(Announcement.id == ann_id).first()
    if ann is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Announcement not found.")
    if body.title is not None:
        ann.title = require_text(body.title, max_length=180)
    if body.content is not None:
        ann.content = require_text(body.content, max_length=4000, multiline=True)
    if body.status is not None:
        ann.status = body.status
        if body.status == "PUBLISHED" and ann.publishedAt is None:
            ann.publishedAt = datetime.now(timezone.utc)
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="ANNOUNCEMENT_UPDATED",
            targetId=ann.id,
            details=f"Updated announcement {ann.title} (status={ann.status})",
        )
    )
    db.commit()
    return {"announcement": {"id": ann.id, "title": ann.title, "content": ann.content, "status": ann.status}}


@router.get(
    "/governance/settings",
    dependencies=[Depends(require_roles(*SUPER_ROLES))],
)
def get_governance_settings(db: Session = Depends(get_db)):
    rows = db.query(GovernanceSetting).all()
    defaults = {
        "freeDisplayNameChanges": 3,
        "requireReasonForModeration": True,
        "notifyAdminsOnNewReport": True,
        "notifySuperAdminsOnNewReport": True,
        "dictionaryAutoHoldOnly": True,
    }
    for r in rows:
        defaults[r.key] = r.valueJson.get("value") if isinstance(r.valueJson, dict) and "value" in r.valueJson else r.valueJson
    return {"settings": defaults}


@router.patch("/governance/settings")
def update_governance_settings(
    body: GovernanceSettingsUpdate,
    auth: AuthPayload = Depends(require_roles(*SUPER_ROLES)),
    db: Session = Depends(get_db),
):
    for key, val in body.settings.items():
        clean_k = clean_name(key, max_length=80)
        if not clean_k:
            continue
        existing = db.query(GovernanceSetting).filter(GovernanceSetting.key == clean_k).first()
        if existing:
            existing.valueJson = {"value": val}
            existing.updatedById = auth.user_id
        else:
            db.add(GovernanceSetting(key=clean_k, valueJson={"value": val}, updatedById=auth.user_id))
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="GOVERNANCE_SETTINGS_UPDATED",
            targetId="governance",
            details=f"Updated governance settings: {', '.join(sorted(body.settings.keys()))}",
        )
    )
    db.commit()
    return {"ok": True}


@router.get("/fun-zone/queue")
def list_fun_zone_queue(db: Session = Depends(get_db)):
    qotds = (
        db.query(DailyQuestion)
        .options(selectinload(DailyQuestion.responses))
        .order_by(DailyQuestion.createdAt.desc())
        .all()
    )
    battles = (
        db.query(CampusBattle)
        .options(selectinload(CampusBattle.votes))
        .order_by(CampusBattle.createdAt.desc())
        .all()
    )
    return {
        "qotds": [
            {
                "id": q.id,
                "prompt": q.prompt,
                "isActive": q.isActive,
                "responseCount": len(q.responses),
                "createdAt": q.createdAt.isoformat(),
            }
            for q in qotds
        ],
        "battles": [
            {
                "id": b.id,
                "title": b.title,
                "leftLabel": b.leftLabel,
                "rightLabel": b.rightLabel,
                "isActive": b.isActive,
                "leftVotes": sum(1 for v in b.votes if v.side == "left"),
                "rightVotes": sum(1 for v in b.votes if v.side == "right"),
                "totalVotes": len(b.votes),
                "createdAt": b.createdAt.isoformat(),
            }
            for b in battles
        ],
    }


@router.post("/fun-zone/qotd/{question_id}/activate")
def activate_fun_zone_qotd(
    question_id: str,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    target = db.query(DailyQuestion).filter(DailyQuestion.id == question_id).first()
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Question not found.")
    db.query(DailyQuestion).update({DailyQuestion.isActive: False})
    target.isActive = True
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="FUN_ZONE_QOTD_ACTIVATED",
            targetId=target.id,
            details=f"Set live QOTD: {target.prompt[:120]}",
        )
    )
    db.commit()
    db.refresh(target)
    return {
        "question": {
            "id": target.id,
            "prompt": target.prompt,
            "isActive": target.isActive,
            "createdAt": target.createdAt.isoformat(),
        }
    }


@router.delete("/fun-zone/qotd/{question_id}")
def delete_fun_zone_qotd(
    question_id: str,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    target = db.query(DailyQuestion).filter(DailyQuestion.id == question_id).first()
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Question not found.")
    db.delete(target)
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="FUN_ZONE_QOTD_DELETED",
            targetId=question_id,
            details=f"Deleted QOTD: {target.prompt[:120]}",
        )
    )
    db.commit()
    return {"ok": True}


@router.post("/fun-zone/battles/{battle_id}/activate")
def activate_fun_zone_battle(
    battle_id: str,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    target = db.query(CampusBattle).filter(CampusBattle.id == battle_id).first()
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Battle not found.")
    target.isActive = True
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="FUN_ZONE_BATTLE_ACTIVATED",
            targetId=target.id,
            details=f"Set live Campus Battle: {target.leftLabel} vs {target.rightLabel}",
        )
    )
    db.commit()
    db.refresh(target)
    return {
        "battle": {
            "id": target.id,
            "title": target.title,
            "leftLabel": target.leftLabel,
            "rightLabel": target.rightLabel,
            "isActive": target.isActive,
            "createdAt": target.createdAt.isoformat(),
        }
    }


@router.delete("/fun-zone/battles/{battle_id}")
def delete_fun_zone_battle(
    battle_id: str,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    target = db.query(CampusBattle).filter(CampusBattle.id == battle_id).first()
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Battle not found.")
    db.delete(target)
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="FUN_ZONE_BATTLE_DELETED",
            targetId=battle_id,
            details=f"Deleted Campus Battle: {target.leftLabel} vs {target.rightLabel}",
        )
    )
    db.commit()
    return {"ok": True}


class CreateOfficialHashtagRequest(BaseModel):
    displayName: str = Field(min_length=1, max_length=60)

    @field_validator("displayName")
    @classmethod
    def _clean_display(cls, v: str) -> str:
        cleaned = clean_name(v.lstrip("#"), max_length=60, allow_empty=True)
        if not cleaned:
            raise ValueError("Hashtag name must not be empty.")
        return cleaned


class UpdateOfficialHashtagRequest(BaseModel):
    displayName: str | None = Field(default=None, min_length=1, max_length=60)
    status: Literal["ACTIVE", "INACTIVE", "ARCHIVED"] | None = None

    @field_validator("displayName")
    @classmethod
    def _clean_display(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = clean_name(v.lstrip("#"), max_length=60, allow_empty=True)
        if not cleaned:
            raise ValueError("Hashtag name must not be empty.")
        return cleaned


@router.get(
    "/hashtags",
    dependencies=[Depends(require_roles(*SUPER_ROLES))],
)
def list_admin_hashtags(
    officialOnly: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    usage_counts = (
        db.query(
            PostHashtag.hashtagId.label("hashtag_id"),
            func.count(PostHashtag.id).label("cnt"),
        )
        .group_by(PostHashtag.hashtagId)
        .subquery()
    )
    q = db.query(Hashtag, func.coalesce(usage_counts.c.cnt, 0).label("usage_count")).outerjoin(
        usage_counts, Hashtag.id == usage_counts.c.hashtag_id
    )
    if officialOnly:
        q = q.filter(Hashtag.isOfficial.is_(True))
    rows = q.order_by(Hashtag.isOfficial.desc(), Hashtag.displayName.asc()).all()
    return {
        "hashtags": [
            {
                "id": h.id,
                "slug": h.slug,
                "displayName": h.displayName,
                "isOfficial": h.isOfficial,
                "status": h.status,
                "usageCount": int(cnt or 0),
                "createdAt": h.createdAt.isoformat(),
                "updatedAt": h.updatedAt.isoformat(),
            }
            for h, cnt in rows
        ]
    }


@router.post("/hashtags", status_code=status.HTTP_201_CREATED)
def create_official_hashtag(
    body: CreateOfficialHashtagRequest,
    auth: AuthPayload = Depends(require_roles(*SUPER_ROLES)),
    db: Session = Depends(get_db),
):
    slug = body.displayName.lower()
    existing = db.query(Hashtag).filter(Hashtag.slug == slug).first()
    if existing:
        if existing.isOfficial:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Official hashtag '#{existing.displayName}' already exists.",
            )
        existing.isOfficial = True
        existing.displayName = body.displayName
        existing.status = "ACTIVE"
        existing.createdById = auth.user_id
        hashtag = existing
        action = "OFFICIAL_HASHTAG_PROMOTED"
    else:
        hashtag = Hashtag(
            slug=slug,
            displayName=body.displayName,
            isOfficial=True,
            status="ACTIVE",
            createdById=auth.user_id,
        )
        db.add(hashtag)
        db.flush()
        action = "OFFICIAL_HASHTAG_CREATED"

    db.add(
        AuditLog(
            adminId=auth.user_id,
            action=action,
            targetId=hashtag.id,
            details=f"Created official hashtag #{hashtag.displayName} (slug={hashtag.slug})",
        )
    )
    db.commit()
    db.refresh(hashtag)
    usage_count = db.query(func.count(PostHashtag.id)).filter(PostHashtag.hashtagId == hashtag.id).scalar() or 0
    return {
        "hashtag": {
            "id": hashtag.id,
            "slug": hashtag.slug,
            "displayName": hashtag.displayName,
            "isOfficial": hashtag.isOfficial,
            "status": hashtag.status,
            "usageCount": int(usage_count),
            "createdAt": hashtag.createdAt.isoformat(),
            "updatedAt": hashtag.updatedAt.isoformat(),
        }
    }


@router.patch("/hashtags/{hashtag_id}")
def update_official_hashtag(
    hashtag_id: str,
    body: UpdateOfficialHashtagRequest,
    auth: AuthPayload = Depends(require_roles(*SUPER_ROLES)),
    db: Session = Depends(get_db),
):
    hashtag = db.query(Hashtag).filter(Hashtag.id == hashtag_id).first()
    if hashtag is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Hashtag not found.")

    changes: list[str] = []
    if body.displayName is not None:
        new_slug = body.displayName.lower()
        if new_slug != hashtag.slug:
            collision = db.query(Hashtag.id).filter(Hashtag.slug == new_slug, Hashtag.id != hashtag.id).first()
            if collision:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Another hashtag with this normalized slug already exists.",
                )
            hashtag.slug = new_slug
        hashtag.displayName = body.displayName
        hashtag.isOfficial = True
        changes.append(f"displayName=#{hashtag.displayName}")

    if body.status is not None:
        hashtag.status = body.status
        changes.append(f"status={hashtag.status}")

    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="OFFICIAL_HASHTAG_UPDATED",
            targetId=hashtag.id,
            details=f"Updated hashtag #{hashtag.displayName}: {', '.join(changes) or 'no-op'}",
        )
    )
    db.commit()
    db.refresh(hashtag)
    usage_count = db.query(func.count(PostHashtag.id)).filter(PostHashtag.hashtagId == hashtag.id).scalar() or 0
    return {
        "hashtag": {
            "id": hashtag.id,
            "slug": hashtag.slug,
            "displayName": hashtag.displayName,
            "isOfficial": hashtag.isOfficial,
            "status": hashtag.status,
            "usageCount": int(usage_count),
            "createdAt": hashtag.createdAt.isoformat(),
            "updatedAt": hashtag.updatedAt.isoformat(),
        }
    }
