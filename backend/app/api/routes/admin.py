from datetime import datetime, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import case, func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.database.session import get_db
from app.api.routes.fun_zone import _ensure_default_qotd, _suggested_by_label
from app.integrations.realtime.socketio_server import (
    emit_realtime_sync,
    revoke_user_sockets,
    run_async_from_thread,
)
from app.moderation.pipeline import invalidate_moderation_keyword_cache
from app.services.fun_zone_lifecycle import (
    activate_battle_now,
    activate_qotd_now,
    sync_scheduled_fun_zone,
)
from app.services.notifications import notify_author_on_removal
from app.models import (
    Announcement,
    Appeal,
    AuditLog,
    CampusBattle,
    CampusBattleVote,
    Comment,
    Community,
    CommunityMember,
    CommunityMessage,
    DailyQuestion,
    DailyQuestionResponse,
    DailyQuestionResponseReply,
    DisplayNameRequest,
    GovernanceSetting,
    Hashtag,
    KeywordSeverity,
    ModerationKeyword,
    ModerationLog,
    ModerationStatus,
    Notification,
    PinkSlip,
    Post,
    PostHashtag,
    Report,
    ReportStatus,
    StudyDoubt,
    StudyExperience,
    StudyExperienceReply,
    StudyNote,
    DoubtAnswer,
    User,
    UserRole,
)
from app.security.jwt import AuthPayload
from app.security.passwords import hash_password
from app.security.rbac import require_roles
from app.security.sanitize import clean_name, clean_text, require_text
from app.services.media_attachments import release_attachments_for_target
from app.services.media_cleanup import execute_media_cleanup, prepare_media_cleanup, prepare_media_cleanup_by_ids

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


class ModerateReportActionRequest(BaseModel):
    action: Literal["DISMISS", "DELETE_CONTENT", "DELETE_AND_PINK_SLIP", "ISSUE_PINK_SLIP"]
    reason: str | None = Field(default=None, max_length=500)


class OverrideReportRequest(BaseModel):
    status: Literal["REVIEWED", "RESOLVED", "DISMISSED"]
    reason: str = Field(min_length=3, max_length=500)


class ModeratePostRequest(BaseModel):
    status: Literal["PUBLISHED", "REMOVED"]
    reason: str | None = Field(default=None, max_length=500)


class MlModerationDecisionRequest(BaseModel):
    decision: Literal["approved", "removed_strike"]
    reason: str | None = Field(default=None, max_length=500)


class ScheduleFunZoneRequest(BaseModel):
    scheduledAt: str = Field(min_length=10, max_length=64)


class ModerateCommentRequest(BaseModel):
    reason: str = Field(default="Removed by administrator", min_length=3, max_length=400)


class IssuePinkSlipRequest(BaseModel):
    userId: str = Field(min_length=1, max_length=64)
    slipNumber: Literal[1, 2, 3] | None = None
    reason: str = Field(min_length=5, max_length=500)
    reportId: str | None = Field(default=None, max_length=64)
    targetType: str | None = Field(default=None, max_length=40)
    targetId: str | None = Field(default=None, max_length=64)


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


def _parse_iso_dt(raw: str | None, end_of_day: bool = False) -> datetime | None:
    if not raw or not raw.strip():
        return None
    text = raw.strip()
    try:
        if len(text) == 10:
            dt = datetime.fromisoformat(text + ("T23:59:59+00:00" if end_of_day else "T00:00:00+00:00"))
        else:
            dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except ValueError:
        return None


def _recalculate_strike_count(db: Session, user: User) -> int:
    db.flush()
    active_count = (
        db.query(PinkSlip)
        .filter(PinkSlip.userId == user.id, PinkSlip.status == "ACTIVE")
        .count()
    )
    user.strikeCount = active_count
    return active_count


def _post_rooms(post: Post) -> list[str]:
    rooms: list[str] = []
    if post.communityId is None or post.isSharedToCampus:
        rooms.append("campus:global")
    if post.communityId:
        rooms.append(f"community:{post.communityId}")
    return rooms


def _emit_report_updated(report: Report, *, previous_status: str | None = None) -> dict:
    payload: dict = {
        "id": report.id,
        "status": report.status.value,
        "resolutionAction": report.resolutionAction,
        "resolutionReason": report.resolutionReason,
        "resolvedAt": report.resolvedAt.isoformat() if report.resolvedAt else None,
    }
    if previous_status is not None:
        payload["previousStatus"] = previous_status
    emit_realtime_sync("moderation:report_updated", {"report": payload}, rooms=["role:admin"])
    return payload


def _invalidate_and_emit_post_change(
    db: Session,
    post: Post,
    *,
    prev_status: ModerationStatus,
    new_status: ModerationStatus,
) -> None:
    """Scoped post-commit cache invalidation + authorized realtime events for post status changes."""
    from app.services.feed_cache import (
        invalidate_comment_fragments,
        invalidate_global_for_you_pool,
        invalidate_post_fragments,
    )

    invalidate_global_for_you_pool(db)
    invalidate_post_fragments(post.id, db)
    invalidate_comment_fragments(post.id, db)

    if new_status == ModerationStatus.REMOVED and prev_status != ModerationStatus.REMOVED:
        emit_realtime_sync("post:deleted", {"id": post.id}, rooms=_post_rooms(post))
    elif new_status == ModerationStatus.PUBLISHED and prev_status != ModerationStatus.PUBLISHED:
        from app.api.routes.posts import _serialize_post
        from app.services.media_attachments import load_attachments_map

        # Only serialize surviving attachments; never resurrect cleaned-up private media.
        att_map = load_attachments_map(db, "post", [post.id])
        serialized = _serialize_post(post, "", post_attachments=att_map.get(post.id, []))
        emit_realtime_sync("post:created", {"post": serialized}, rooms=_post_rooms(post))
        emit_realtime_sync(
            "post:owned",
            {"postId": post.id, "isOwnPost": True},
            rooms=[f"user:{post.authorId}"],
        )


def _invalidate_and_emit_comment_change(
    db: Session,
    comment: Comment,
    *,
    prev_status: ModerationStatus,
    new_status: ModerationStatus,
    fence=None,
) -> None:
    """Scoped post-commit cache invalidation + engagement delta + realtime events for comments."""
    from app.services.feed_cache import (
        abort_pool_engagement_mutation,
        invalidate_comment_fragments,
        record_pool_engagement_delta,
    )

    invalidate_comment_fragments(comment.postId, db)
    if prev_status == ModerationStatus.PUBLISHED and new_status != ModerationStatus.PUBLISHED:
        record_pool_engagement_delta(db, comment.postId, "c", -1, fence=fence)
    elif prev_status != ModerationStatus.PUBLISHED and new_status == ModerationStatus.PUBLISHED:
        record_pool_engagement_delta(db, comment.postId, "c", 1, fence=fence)
    elif fence is not None:
        abort_pool_engagement_mutation(fence)

    parent_post = db.query(Post).filter(Post.id == comment.postId).first()
    if parent_post is None:
        return
    if new_status == ModerationStatus.REMOVED and prev_status != ModerationStatus.REMOVED:
        emit_realtime_sync(
            "comment:deleted",
            {"postId": parent_post.id, "commentId": comment.id},
            rooms=_post_rooms(parent_post),
        )
    elif new_status == ModerationStatus.PUBLISHED and prev_status != ModerationStatus.PUBLISHED:
        emit_realtime_sync(
            "comment:created",
            {
                "postId": parent_post.id,
                "parentId": comment.parentId,
                "comment": {
                    "id": comment.id,
                    "postId": comment.postId,
                    "parentId": comment.parentId,
                    "isAnonymous": bool(comment.isAnonymous),
                    "content": comment.content,
                    "createdAt": comment.createdAt.isoformat(),
                },
            },
            rooms=_post_rooms(parent_post),
        )


def _delete_reported_content(
    db: Session,
    report: Report,
) -> tuple[bool, list[str]]:
    cleanup_ids: list[str] = []
    deleted = False
    if report.targetType == "Post":
        target_post = db.query(Post).filter(Post.id == report.targetId).first()
        if target_post is not None:
            if target_post.moderationStatus != ModerationStatus.REMOVED:
                target_post.moderationStatus = ModerationStatus.REMOVED
                if target_post.imageUrls:
                    cleanup_ids = prepare_media_cleanup(db, target_post.imageUrls, exclude_post_id=target_post.id)
            deleted = True
    elif report.targetType == "Comment":
        target_comment = db.query(Comment).filter(Comment.id == report.targetId).first()
        if target_comment is not None:
            target_comment.moderationStatus = ModerationStatus.REMOVED
            deleted = True
    elif report.targetType == "CommunityMessage":
        target_msg = db.query(CommunityMessage).filter(CommunityMessage.id == report.targetId).first()
        if target_msg is not None:
            target_msg.moderationStatus = ModerationStatus.REMOVED
            deleted = True
    elif report.targetType == "StudyExperience":
        target_exp = db.query(StudyExperience).filter(StudyExperience.id == report.targetId).first()
        if target_exp is not None:
            target_exp.moderationStatus = ModerationStatus.REMOVED
            deleted = True
    elif report.targetType == "StudyExperienceReply":
        target_rep = db.query(StudyExperienceReply).filter(StudyExperienceReply.id == report.targetId).first()
        if target_rep is not None:
            target_rep.moderationStatus = ModerationStatus.REMOVED
            deleted = True
    elif report.targetType == "StudyDoubt":
        target_doubt = db.query(StudyDoubt).filter(StudyDoubt.id == report.targetId).first()
        if target_doubt is not None:
            db.delete(target_doubt)
            deleted = True
    elif report.targetType == "DoubtAnswer":
        target_ans = db.query(DoubtAnswer).filter(DoubtAnswer.id == report.targetId).first()
        if target_ans is not None:
            db.delete(target_ans)
            deleted = True
    elif report.targetType == "DailyQuestionResponse":
        target_qresp = db.query(DailyQuestionResponse).filter(DailyQuestionResponse.id == report.targetId).first()
        if target_qresp is not None:
            target_qresp.moderationStatus = ModerationStatus.REMOVED
            deleted = True
    elif report.targetType == "DailyQuestionReply":
        target_qrep = db.query(DailyQuestionResponseReply).filter(DailyQuestionResponseReply.id == report.targetId).first()
        if target_qrep is not None:
            target_qrep.moderationStatus = ModerationStatus.REMOVED
            deleted = True
    elif report.targetType in {"Resource", "StudyNote"}:
        target_note = db.query(StudyNote).filter(StudyNote.id == report.targetId).first()
        if target_note is not None:
            note_file_url = target_note.fileUrl
            released_ids = release_attachments_for_target(
                db,
                target_type="study_note",
                target_id=target_note.id,
            )
            db.delete(target_note)
            db.flush()
            if released_ids:
                cleanup_ids.extend(prepare_media_cleanup_by_ids(db, released_ids))
            if note_file_url:
                for cid in prepare_media_cleanup(db, [note_file_url]):
                    if cid not in cleanup_ids:
                        cleanup_ids.append(cid)
            deleted = True
    return deleted, cleanup_ids


def _issue_pink_slip_tx(
    db: Session,
    *,
    target: User,
    actor: AuthPayload,
    reason: str,
    report: Report | None = None,
    target_type: str | None = None,
    target_id: str | None = None,
) -> tuple[PinkSlip, int, bool, list[Notification]]:
    if target.role in {UserRole.ADMIN, UserRole.SUPER_ADMIN}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Cannot issue a Pink Slip to an Admin or Super Admin.",
        )

    # Row-level lock on PostgreSQL so concurrent violations for the same student serialize safely.
    bind = db.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        locked = db.query(User).filter(User.id == target.id).with_for_update().first()
        if locked is not None:
            target = locked

    eff_report_id = report.id if report else None
    eff_target_type = (report.targetType if report else target_type) or None
    eff_target_id = (report.targetId if report else target_id) or None
    if eff_target_type == "User" and eff_target_id and eff_report_id:
        incident_key = f"User:{eff_target_id}:{eff_report_id}"
    elif eff_target_type and eff_target_id:
        incident_key = f"{eff_target_type}:{eff_target_id}"
    else:
        incident_key = None

    if eff_report_id:
        existing_by_report = (
            db.query(PinkSlip)
            .filter(PinkSlip.reportId == eff_report_id)
            .first()
        )
        if existing_by_report is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A Pink Slip has already been issued for this report.",
            )

    if incident_key:
        existing_by_incident = (
            db.query(PinkSlip)
            .filter(
                PinkSlip.userId == target.id,
                PinkSlip.incidentKey == incident_key,
            )
            .first()
        )
        if existing_by_incident is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A Pink Slip has already been issued for this incident.",
            )

    active_slips = (
        db.query(PinkSlip)
        .filter(PinkSlip.userId == target.id, PinkSlip.status == "ACTIVE")
        .order_by(PinkSlip.createdAt.asc())
        .all()
    )
    prev_count = len(active_slips)
    if prev_count >= 3:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Student already has 3 active Pink Slips. Escalate to Super Admin for suspension review.",
        )

    next_num = prev_count + 1
    slip = PinkSlip(
        userId=target.id,
        issuedById=actor.user_id,
        slipNumber=next_num,
        reason=reason,
        status="ACTIVE",
        reportId=eff_report_id,
        targetType=eff_target_type,
        targetId=eff_target_id,
        incidentKey=incident_key,
    )
    db.add(slip)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A Pink Slip has already been issued for this incident.",
        )

    target.strikeCount = next_num
    escalated_to_super_admin = next_num >= 3

    created_notifications: list[Notification] = []
    student_notif = Notification(
        userId=target.id,
        category="moderation",
        title=f"Pink Slip #{next_num} Issued",
        body=f"A moderation notice was issued: {reason}",
        targetSection="settings",
    )
    db.add(student_notif)
    created_notifications.append(student_notif)
    db.add(
        AuditLog(
            adminId=actor.user_id,
            action=f"PINK_SLIP_{next_num}_ISSUED",
            targetId=target.id,
            details=f"Issued Pink Slip #{next_num} to {target.displayName}: {reason}",
            metadataJson={
                "actorRole": actor.role.value,
                "targetStudentId": target.id,
                "pinkSlipId": slip.id,
                "slipNumber": next_num,
                "previousStrikeCount": prev_count,
                "resultingStrikeCount": next_num,
                "reportId": eff_report_id,
                "targetType": eff_target_type,
                "targetId": eff_target_id,
                "reason": reason,
            },
        )
    )

    if escalated_to_super_admin:
        all_three_ids = [s.id for s in active_slips] + [slip.id]
        super_admins = (
            db.query(User)
            .filter(User.role == UserRole.SUPER_ADMIN, User.isSuspended.is_(False))
            .all()
        )
        for sa in super_admins:
            sa_notif = Notification(
                userId=sa.id,
                category="moderation_escalation",
                title="High-Priority: 3 Pink Slips Reached",
                body=f"{target.displayName} ({target.registrationNumber or target.handle}) has reached 3 active Pink Slips and requires Super Admin suspension review.",
                targetSection="admin",
            )
            db.add(sa_notif)
            created_notifications.append(sa_notif)
        db.add(
            AuditLog(
                adminId=actor.user_id,
                action="PINK_SLIP_3_ESCALATION_TRIGGERED",
                targetId=target.id,
                details=f"{target.displayName} reached 3 active Pink Slips; queued for Super Admin suspension review (not auto-suspended).",
                metadataJson={
                    "actorRole": actor.role.value,
                    "targetStudentId": target.id,
                    "pinkSlipIds": all_three_ids,
                    "activeStrikeCount": next_num,
                    "autoSuspended": False,
                },
            )
        )

    return slip, next_num, escalated_to_super_admin, created_notifications


def _emit_created_notifications(notifications: list[Notification]) -> None:
    """Deliver committed notification rows to each recipient's private user room."""
    for notif in notifications:
        try:
            emit_realtime_sync(
                "notification:created",
                {
                    "notification": {
                        "id": notif.id,
                        "category": notif.category,
                        "title": notif.title,
                        "body": notif.body,
                        "targetSection": notif.targetSection,
                        "read": notif.read,
                        "createdAt": notif.createdAt.isoformat() if notif.createdAt else datetime.now(timezone.utc).isoformat(),
                    }
                },
                rooms=[f"user:{notif.userId}"],
            )
        except Exception:
            pass


@router.get("/overview")
def admin_overview(db: Session = Depends(get_db)):
    from sqlalchemy import select

    row = db.execute(
        select(
            select(func.count(User.id)).where(User.role == UserRole.STUDENT).scalar_subquery(),
            select(func.count(Report.id)).where(Report.status == ReportStatus.PENDING).scalar_subquery(),
            select(func.count(Post.id)).where(Post.moderationStatus == ModerationStatus.PENDING_REVIEW).scalar_subquery(),
            select(func.count(ModerationKeyword.id)).scalar_subquery(),
            select(func.count(Appeal.id)).where(Appeal.status == "Pending").scalar_subquery(),
        )
    ).one()
    return {
        "studentCount": int(row[0] or 0),
        "pendingReports": int(row[1] or 0),
        "pendingPosts": int(row[2] or 0),
        "keywordCount": int(row[3] or 0),
        "pendingAppeals": int(row[4] or 0),
    }


@router.get(
    "/students",
    dependencies=[Depends(require_roles(*ADMIN_ROLES))],
)
def list_students(
    q: str = Query(default="", max_length=100),
    page: int = Query(default=1, ge=1),
    pageSize: int = Query(default=50, ge=1, le=100),
    db: Session = Depends(get_db),
):
    query = db.query(User)
    term = q.strip()
    if term:
        like = f"%{_escape_like(term)}%"
        query = query.filter(
            or_(
                User.displayName.ilike(like, escape="\\"),
                User.handle.ilike(like, escape="\\"),
                User.email.ilike(like, escape="\\"),
                User.collegeEmail.ilike(like, escape="\\"),
                User.registrationNumber.ilike(like, escape="\\"),
            )
        )
    total = int(query.with_entities(func.count(User.id)).scalar() or 0)
    offset = (page - 1) * pageSize
    rows = query.order_by(User.createdAt.desc(), User.id.asc()).offset(offset).limit(pageSize).all()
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
        ],
        "total": total,
        "page": page,
        "pageSize": pageSize,
        "hasMore": offset + len(rows) < total,
    }


@router.patch("/students/{student_id}/role")
def change_student_role(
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
    run_async_from_thread(revoke_user_sockets, user.id)
    return {
        "user": {
            "id": user.id,
            "displayName": user.displayName,
            "email": user.email,
            "role": user.role.value,
        }
    }


@router.patch("/students/{student_id}/suspend")
def suspend_student(
    student_id: str,
    body: SuspendRequest,
    auth: AuthPayload = Depends(require_roles(*SUPER_ROLES)),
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
        run_async_from_thread(revoke_user_sockets, user.id)
    emit_realtime_sync(
        "moderation:enforcement_updated",
        {"userId": user.id, "isSuspended": user.isSuspended, "strikeCount": user.strikeCount},
        rooms=["role:super_admin"],
    )
    return {"user": {"id": user.id, "displayName": user.displayName, "isSuspended": user.isSuspended}}


@router.get("/reports")
def list_reports(
    q_text: str = Query(default="", alias="q", max_length=120),
    status_filter: str | None = Query(default=None, alias="status"),
    target_type: str | None = Query(default=None, alias="targetType"),
    severity: str | None = Query(default=None),
    community_id: str | None = Query(default=None, alias="communityId"),
    date_from: str | None = Query(default=None, alias="dateFrom"),
    date_to: str | None = Query(default=None, alias="dateTo"),
    has_pink_slips: bool | None = Query(default=None, alias="hasPinkSlips"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, alias="pageSize", ge=1, le=100),
    db: Session = Depends(get_db),
):
    # REVIEW-12A.2B.3 (A04): Reporter users are already batched into users_by_id below;
    # avoid redundant selectinload(Report.reporter) query on every reports page.
    q = db.query(Report)
    if status_filter and status_filter.upper() == "ACTIVE":
        q = q.filter(
            Report.status.in_(
                [ReportStatus.PENDING, ReportStatus.REVIEWED, ReportStatus.ESCALATED]
            )
        )
    elif status_filter and status_filter.upper() == "HISTORY":
        q = q.filter(
            Report.status.in_([ReportStatus.RESOLVED, ReportStatus.DISMISSED])
        )
    elif status_filter and status_filter.upper() != "ALL":
        try:
            q = q.filter(Report.status == ReportStatus(status_filter.upper()))
        except ValueError:
            pass
    if target_type and target_type.upper() != "ALL":
        q = q.filter(Report.targetType == target_type)
    if severity and severity.upper() != "ALL":
        q = q.filter(Report.severity == severity.upper())
    if community_id and community_id != "ALL":
        q = q.filter(Report.communityId == community_id)

    dt_from = _parse_iso_dt(date_from, end_of_day=False)
    dt_to = _parse_iso_dt(date_to, end_of_day=True)
    if dt_from is not None:
        q = q.filter(Report.createdAt >= dt_from)
    if dt_to is not None:
        q = q.filter(Report.createdAt <= dt_to)

    if has_pink_slips is True:
        q = q.filter(
            Report.reportedUserId.in_(
                db.query(PinkSlip.userId).filter(PinkSlip.status == "ACTIVE")
            )
        )
    elif has_pink_slips is False:
        q = q.filter(
            or_(
                Report.reportedUserId.is_(None),
                ~Report.reportedUserId.in_(
                    db.query(PinkSlip.userId).filter(PinkSlip.status == "ACTIVE")
                ),
            )
        )

    term = q_text.strip()
    if term:
        like = f"%{_escape_like(term)}%"
        matching_user_ids = db.query(User.id).filter(
            or_(
                User.displayName.ilike(like, escape="\\"),
                User.registrationNumber.ilike(like, escape="\\"),
                User.handle.ilike(like, escape="\\"),
            )
        )
        q = q.filter(
            or_(
                Report.id.ilike(like, escape="\\"),
                Report.snippet.ilike(like, escape="\\"),
                Report.reason.ilike(like, escape="\\"),
                Report.reportedUserId.in_(matching_user_ids),
            )
        )

    total = q.count()
    order_cols = (
        (Report.resolvedAt.desc(), Report.createdAt.desc())
        if status_filter and status_filter.upper() == "HISTORY"
        else (Report.createdAt.desc(),)
    )
    rows = (
        q.order_by(*order_cols)
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )

    reported_user_ids = list({r.reportedUserId for r in rows if r.reportedUserId})
    extra_user_ids = list(
        {
            uid
            for r in rows
            for uid in (r.reportedUserId, r.resolvedById, r.reporterId)
            if uid
        }
    )
    community_ids = list({r.communityId for r in rows if r.communityId})
    users_by_id = (
        {
            u.id: u
            for u in db.query(User).filter(User.id.in_(extra_user_ids)).all()
        }
        if extra_user_ids
        else {}
    )
    comms_by_id = (
        {
            cid: cname
            for cid, cname in db.query(Community.id, Community.name)
            .filter(Community.id.in_(community_ids))
            .all()
        }
        if community_ids
        else {}
    )
    slips_by_user: dict[str, list[dict[str, Any]]] = {}
    if reported_user_ids:
        user_slips = (
            db.query(PinkSlip)
            .filter(PinkSlip.userId.in_(reported_user_ids))
            .order_by(PinkSlip.createdAt.desc())
            .all()
        )
        for s in user_slips:
            slips_by_user.setdefault(s.userId, []).append(
                {
                    "id": s.id,
                    "slipNumber": s.slipNumber,
                    "reason": s.reason,
                    "status": s.status,
                    "reportId": s.reportId,
                    "createdAt": s.createdAt.isoformat(),
                }
            )

    return {
        "total": total,
        "page": page,
        "pageSize": page_size,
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
                "communityName": comms_by_id.get(r.communityId) if r.communityId else None,
                "reportedUserId": r.reportedUserId,
                "reportedUser": (
                    {
                        "id": users_by_id[r.reportedUserId].id,
                        "displayName": users_by_id[r.reportedUserId].displayName,
                        "registrationNumber": users_by_id[r.reportedUserId].registrationNumber,
                        "handle": users_by_id[r.reportedUserId].handle,
                        "activePinkSlipCount": sum(
                            1 for s in slips_by_user.get(r.reportedUserId, []) if s["status"] == "ACTIVE"
                        ),
                        "isSuspended": users_by_id[r.reportedUserId].isSuspended,
                        "pinkSlips": slips_by_user.get(r.reportedUserId, [])[:5],
                    }
                    if r.reportedUserId and r.reportedUserId in users_by_id
                    else None
                ),
                "assignedAdminId": r.assignedAdminId,
                "resolvedById": r.resolvedById,
                "resolvedByName": (
                    users_by_id[r.resolvedById].displayName
                    if r.resolvedById and r.resolvedById in users_by_id
                    else ("Deleted User" if r.resolvedById else None)
                ),
                "reporterName": (
                    users_by_id[r.reporterId].displayName
                    if r.reporterId and r.reporterId in users_by_id
                    else "Deleted User"
                ),
                "resolutionAction": r.resolutionAction,
                "resolutionReason": r.resolutionReason,
                "resolvedAt": r.resolvedAt.isoformat() if r.resolvedAt else None,
                "createdAt": r.createdAt.isoformat(),
            }
            for r in rows
        ],
    }


@router.post("/reports/{report_id}/moderate")
def moderate_report_action(
    report_id: str,
    body: ModerateReportActionRequest,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    report = db.query(Report).filter(Report.id == report_id).with_for_update().first()
    if report is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report not found.")
    if report.status in (ReportStatus.RESOLVED, ReportStatus.DISMISSED):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This report has already been resolved.",
        )

    clean_reason = clean_text(body.reason or "", max_length=500)
    if body.action in {"DELETE_AND_PINK_SLIP", "ISSUE_PINK_SLIP"} and len(clean_reason) < 5:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A documented violation reason (at least 5 characters) is required to issue a Pink Slip.",
        )
    if body.action == "DELETE_CONTENT" and len(clean_reason) < 3:
        clean_reason = "Content removed following moderation review."

    now = datetime.now(timezone.utc)
    target_status = ReportStatus.DISMISSED if body.action == "DISMISS" else ReportStatus.RESOLVED
    # Conditional transition guard prevents dual commits even on engines without row locks.
    claimed = (
        db.query(Report)
        .filter(
            Report.id == report_id,
            Report.status.notin_((ReportStatus.RESOLVED, ReportStatus.DISMISSED)),
        )
        .update(
            {
                Report.status: target_status,
                Report.assignedAdminId: report.assignedAdminId or auth.user_id,
                Report.resolvedById: auth.user_id,
                Report.resolvedAt: now,
                Report.resolutionAction: body.action,
                **({Report.resolutionReason: clean_reason} if clean_reason else {}),
            },
            synchronize_session=False,
        )
    )
    if claimed == 0:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This report has already been resolved.",
        )
    db.refresh(report)

    cleanup_ids: list[str] = []
    content_deleted = False
    prev_post_status: ModerationStatus | None = None
    prev_comment_status: ModerationStatus | None = None
    deleted_doubt_answer_doubt_id: str | None = None
    deleted_qotd_question_id: str | None = None
    deleted_qotd_reply_meta: tuple[str, str] | None = None
    issued_slip: PinkSlip | None = None
    slip_notifs: list[Notification] = []
    escalated_to_super_admin = False

    if body.action == "DISMISS":
        db.add(
            AuditLog(
                adminId=auth.user_id,
                action="REPORT_DISMISSED",
                targetId=report.targetId,
                details=f"Dismissed report {report.id}" + (f": {clean_reason}" if clean_reason else ""),
                metadataJson={
                    "actorRole": auth.role.value,
                    "reportId": report.id,
                    "reporterId": report.reporterId,
                    "targetType": report.targetType,
                    "targetId": report.targetId,
                    "targetStudentId": report.reportedUserId,
                    "reason": clean_reason or None,
                },
            )
        )
    else:
        if body.action in {"DELETE_CONTENT", "DELETE_AND_PINK_SLIP"}:
            if report.targetType == "Post":
                _p0 = db.query(Post).filter(Post.id == report.targetId).first()
                prev_post_status = _p0.moderationStatus if _p0 is not None else None
            elif report.targetType == "Comment":
                _c0 = db.query(Comment).filter(Comment.id == report.targetId).first()
                prev_comment_status = _c0.moderationStatus if _c0 is not None else None
            elif report.targetType == "DoubtAnswer":
                _da0 = db.query(DoubtAnswer.doubtId).filter(DoubtAnswer.id == report.targetId).first()
                deleted_doubt_answer_doubt_id = _da0[0] if _da0 is not None else None
            elif report.targetType == "DailyQuestionResponse":
                _qr0 = db.query(DailyQuestionResponse.questionId).filter(DailyQuestionResponse.id == report.targetId).first()
                deleted_qotd_question_id = _qr0[0] if _qr0 is not None else None
            elif report.targetType == "DailyQuestionReply":
                _qrr0 = (
                    db.query(DailyQuestionResponseReply.responseId, DailyQuestionResponse.questionId)
                    .join(DailyQuestionResponse, DailyQuestionResponseReply.responseId == DailyQuestionResponse.id)
                    .filter(DailyQuestionResponseReply.id == report.targetId)
                    .first()
                )
                deleted_qotd_reply_meta = (_qrr0[0], _qrr0[1]) if _qrr0 is not None else None
            content_deleted, cleanup_ids = _delete_reported_content(db, report)
            db.add(
                AuditLog(
                    adminId=auth.user_id,
                    action="CONTENT_DELETED",
                    targetId=report.targetId,
                    details=f"Deleted {report.targetType} {report.targetId} via report {report.id}: {clean_reason}",
                    metadataJson={
                        "actorRole": auth.role.value,
                        "reportId": report.id,
                        "reporterId": report.reporterId,
                        "targetType": report.targetType,
                        "targetId": report.targetId,
                        "targetStudentId": report.reportedUserId,
                        "reason": clean_reason,
                        "contentDeleted": content_deleted,
                    },
                )
            )

        if body.action in {"DELETE_AND_PINK_SLIP", "ISSUE_PINK_SLIP"}:
            target_uid = report.reportedUserId
            if not target_uid:
                if report.targetType == "Post":
                    p = db.query(Post).filter(Post.id == report.targetId).first()
                    target_uid = p.authorId if p else None
                elif report.targetType == "Comment":
                    c = db.query(Comment).filter(Comment.id == report.targetId).first()
                    target_uid = c.authorId if c else None
                elif report.targetType == "CommunityMessage":
                    m = db.query(CommunityMessage).filter(CommunityMessage.id == report.targetId).first()
                    target_uid = m.authorId if m else None
                elif report.targetType == "StudyExperience":
                    se = db.query(StudyExperience).filter(StudyExperience.id == report.targetId).first()
                    target_uid = se.authorId if se else None
                elif report.targetType == "StudyExperienceReply":
                    ser = db.query(StudyExperienceReply).filter(StudyExperienceReply.id == report.targetId).first()
                    target_uid = ser.authorId if ser else None
                elif report.targetType == "StudyDoubt":
                    sd = db.query(StudyDoubt).filter(StudyDoubt.id == report.targetId).first()
                    target_uid = sd.authorId if sd else None
                elif report.targetType == "DoubtAnswer":
                    da = db.query(DoubtAnswer).filter(DoubtAnswer.id == report.targetId).first()
                    target_uid = da.authorId if da else None
                elif report.targetType == "DailyQuestionResponse":
                    qr = db.query(DailyQuestionResponse).filter(DailyQuestionResponse.id == report.targetId).first()
                    target_uid = qr.authorId if qr else None
                elif report.targetType == "DailyQuestionReply":
                    qrr = db.query(DailyQuestionResponseReply).filter(DailyQuestionResponseReply.id == report.targetId).first()
                    target_uid = qrr.authorId if qrr else None
                elif report.targetType in {"Resource", "StudyNote"}:
                    sn = db.query(StudyNote).filter(StudyNote.id == report.targetId).first()
                    target_uid = sn.uploaderId if sn else None
                elif report.targetType == "User":
                    target_uid = report.targetId

            if not target_uid:
                db.rollback()
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot issue a Pink Slip because the reported student could not be resolved.",
                )
            target_user = db.query(User).filter(User.id == target_uid).first()
            if target_user is None:
                db.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Reported student not found.")

            issued_slip, _slip_num, escalated_to_super_admin, slip_notifs = _issue_pink_slip_tx(
                db,
                target=target_user,
                actor=auth,
                reason=clean_reason,
                report=report,
            )

    reporter_notif: Notification | None = None
    if report.reporterId != auth.user_id:
        reporter_notif = Notification(
            userId=report.reporterId,
            category="moderation",
            title=f"Report {report.status.value.title()}",
            body=f"Your {report.targetType.lower()} report has been reviewed and marked {report.status.value.lower()}.",
            targetSection="notifications",
        )
        db.add(reporter_notif)

    comment_fence = None
    if (
        content_deleted
        and report.targetType == "Comment"
        and prev_comment_status == ModerationStatus.PUBLISHED
    ):
        from app.services.feed_cache import begin_pool_engagement_mutation
        _c_fence_row = db.query(Comment.postId).filter(Comment.id == report.targetId).first()
        if _c_fence_row is not None:
            comment_fence = begin_pool_engagement_mutation(db, _c_fence_row[0], "c")
    try:
        db.commit()
    except Exception:
        db.rollback()
        if comment_fence is not None:
            from app.services.feed_cache import abort_pool_engagement_mutation
            abort_pool_engagement_mutation(comment_fence)
        raise
    execute_media_cleanup(db, cleanup_ids)
    msg_del_event: tuple[str, dict] | None = None
    study_del_event: tuple[str, dict] | None = None
    if content_deleted:
        if report.targetType == "Post":
            target_post = db.query(Post).filter(Post.id == report.targetId).first()
            if target_post is not None:
                _invalidate_and_emit_post_change(
                    db,
                    target_post,
                    prev_status=prev_post_status or ModerationStatus.PUBLISHED,
                    new_status=ModerationStatus.REMOVED,
                )
        elif report.targetType == "Comment":
            target_comment = db.query(Comment).filter(Comment.id == report.targetId).first()
            if target_comment is not None:
                _invalidate_and_emit_comment_change(
                    db,
                    target_comment,
                    prev_status=prev_comment_status or ModerationStatus.PUBLISHED,
                    new_status=ModerationStatus.REMOVED,
                    fence=comment_fence,
                )
            elif comment_fence is not None:
                from app.services.feed_cache import abort_pool_engagement_mutation
                abort_pool_engagement_mutation(comment_fence)
        elif report.targetType == "CommunityMessage":
            target_msg = db.query(CommunityMessage).filter(CommunityMessage.id == report.targetId).first()
            if target_msg is not None:
                msg_del_event = (
                    f"community:{target_msg.communityId}",
                    {"communityId": target_msg.communityId, "messageId": target_msg.id},
                )
        elif report.targetType == "StudyExperience":
            study_del_event = ("study:experience_deleted", {"id": report.targetId})
        elif report.targetType == "StudyExperienceReply":
            rep_row = db.query(StudyExperienceReply.experienceId).filter(StudyExperienceReply.id == report.targetId).first()
            if rep_row is not None:
                study_del_event = (
                    "study:experience_reply_deleted",
                    {"experienceId": rep_row[0], "replyId": report.targetId},
                )
        elif report.targetType in {"Resource", "StudyNote"}:
            study_del_event = ("study:note_deleted", {"id": report.targetId})
        elif report.targetType == "StudyDoubt":
            study_del_event = ("study:doubt_deleted", {"id": report.targetId})
        elif report.targetType == "DoubtAnswer":
            study_del_event = (
                "study:doubt_answer_deleted",
                {"doubtId": deleted_doubt_answer_doubt_id, "answerId": report.targetId},
            )
        elif report.targetType == "DailyQuestionResponse":
            study_del_event = (
                "fun_zone:response_deleted",
                {"id": report.targetId, "questionId": deleted_qotd_question_id},
            )
        elif report.targetType == "DailyQuestionReply" and deleted_qotd_reply_meta is not None:
            study_del_event = (
                "fun_zone:reply_deleted",
                {
                    "responseId": deleted_qotd_reply_meta[0],
                    "questionId": deleted_qotd_reply_meta[1],
                    "replyId": report.targetId,
                },
            )
    # REVIEW-12A.2C.2B (T01): Materialize all plain event & response payloads before closing
    # the pooled DB connection so Redis pub/sub emits never hold a DB connection.
    pending_notifs: list[Notification] = []
    if reporter_notif is not None:
        pending_notifs.append(reporter_notif)
    if slip_notifs:
        pending_notifs.extend(slip_notifs)
    notif_events = [
        (
            f"user:{n.userId}",
            {
                "notification": {
                    "id": n.id,
                    "category": n.category,
                    "title": n.title,
                    "body": n.body,
                    "targetSection": n.targetSection,
                    "read": n.read,
                    "createdAt": n.createdAt.isoformat() if n.createdAt else datetime.now(timezone.utc).isoformat(),
                }
            },
        )
        for n in pending_notifs
    ]
    report_payload = {
        "id": report.id,
        "status": report.status.value,
        "resolutionAction": report.resolutionAction,
        "resolutionReason": report.resolutionReason,
        "resolvedAt": report.resolvedAt.isoformat() if report.resolvedAt else None,
    }
    pink_slip_payload = (
        {
            "id": issued_slip.id,
            "userId": issued_slip.userId,
            "slipNumber": issued_slip.slipNumber,
            "reason": issued_slip.reason,
            "status": issued_slip.status,
            "reportId": issued_slip.reportId,
            "createdAt": issued_slip.createdAt.isoformat(),
        }
        if issued_slip
        else None
    )
    enforcement_payload = (
        {
            "userId": issued_slip.userId,
            "strikeCount": issued_slip.slipNumber,
            "escalatedToSuperAdmin": escalated_to_super_admin,
        }
        if issued_slip is not None
        else None
    )
    db.close()

    if msg_del_event is not None:
        emit_realtime_sync("community:message:deleted", msg_del_event[1], rooms=[msg_del_event[0]])
    if study_del_event is not None:
        emit_realtime_sync(study_del_event[0], study_del_event[1], rooms=["campus:global"])
    for room, payload in notif_events:
        try:
            emit_realtime_sync("notification:created", payload, rooms=[room])
        except Exception:
            pass
    emit_realtime_sync("moderation:report_updated", {"report": report_payload}, rooms=["role:admin"])
    if enforcement_payload is not None:
        emit_realtime_sync(
            "moderation:enforcement_updated",
            enforcement_payload,
            rooms=["role:super_admin"],
        )
    return {
        "report": report_payload,
        "contentDeleted": content_deleted,
        "pinkSlip": pink_slip_payload,
        "escalatedToSuperAdmin": escalated_to_super_admin,
    }


@router.patch("/reports/{report_id}")
def update_report_status(
    report_id: str,
    body: UpdateReportRequest,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    report = db.query(Report).filter(Report.id == report_id).with_for_update().first()
    if report is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report not found.")
    if report.status in (ReportStatus.RESOLVED, ReportStatus.DISMISSED):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This report has already been resolved.",
        )

    clean_reason = clean_text(body.reason or "", max_length=500)
    next_status = ReportStatus(body.status)
    update_fields: dict = {
        Report.status: next_status,
        Report.assignedAdminId: report.assignedAdminId or auth.user_id,
    }
    if body.status in {"RESOLVED", "DISMISSED", "ESCALATED"}:
        update_fields[Report.resolvedById] = auth.user_id
        update_fields[Report.resolvedAt] = datetime.now(timezone.utc)
        update_fields[Report.resolutionAction] = body.action or body.status
        if clean_reason:
            update_fields[Report.resolutionReason] = clean_reason

    claimed = (
        db.query(Report)
        .filter(
            Report.id == report_id,
            Report.status.notin_((ReportStatus.RESOLVED, ReportStatus.DISMISSED)),
        )
        .update(update_fields, synchronize_session=False)
    )
    if claimed == 0:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This report has already been resolved.",
        )
    db.refresh(report)

    removed_post: Post | None = None
    prev_post_status: ModerationStatus | None = None
    if body.status == "RESOLVED" and report.targetType == "Post":
        target_post = db.query(Post).filter(Post.id == report.targetId).first()
        if target_post is not None:
            prev_post_status = target_post.moderationStatus
            target_post.moderationStatus = ModerationStatus.REMOVED
            removed_post = target_post

    created_notifs: list[Notification] = []
    # Notify relevant parties: Super Admins on escalation, reporter on final resolution/dismissal.
    if body.status == "ESCALATED":
        super_admins = (
            db.query(User)
            .filter(User.role == UserRole.SUPER_ADMIN, User.isSuspended.is_(False))
            .all()
        )
        for sa in super_admins:
            if sa.id != auth.user_id:
                n = Notification(
                    userId=sa.id,
                    category="moderation_report",
                    title=f"Report Escalated ({report.targetType})",
                    body=clean_reason or f"Report {report.id} escalated for Super Admin review.",
                    targetSection="admin",
                )
                db.add(n)
                created_notifs.append(n)
    elif body.status in {"RESOLVED", "DISMISSED"} and report.reporterId != auth.user_id:
        n = Notification(
            userId=report.reporterId,
            category="moderation",
            title=f"Report {body.status.title()}",
            body=f"Your {report.targetType.lower()} report has been reviewed and marked {body.status.lower()}.",
            targetSection="notifications",
        )
        db.add(n)
        created_notifs.append(n)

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
    if removed_post is not None and prev_post_status is not None:
        _invalidate_and_emit_post_change(
            db,
            removed_post,
            prev_status=prev_post_status,
            new_status=ModerationStatus.REMOVED,
        )
    if created_notifs:
        _emit_created_notifications(created_notifs)
    report_payload = _emit_report_updated(report)
    return {"report": report_payload}


@router.post("/reports/{report_id}/override")
def override_report_decision(
    report_id: str,
    body: OverrideReportRequest,
    auth: AuthPayload = Depends(require_roles(*SUPER_ROLES)),
    db: Session = Depends(get_db),
):
    report = db.query(Report).filter(Report.id == report_id).with_for_update().first()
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
    report_payload = _emit_report_updated(report, previous_status=prev_status)
    return {"report": report_payload}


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


@router.get("/moderation/ml-logs")
def list_ml_moderation_logs(
    decision_filter: str = Query(default="pending", alias="status", max_length=32),
    min_score: float = Query(default=0.0, alias="minScore", ge=0.0, le=1.0),
    source_filter: str | None = Query(default=None, alias="source", max_length=24),
    limit: int = Query(default=100, ge=1, le=250),
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    q = db.query(ModerationLog)
    norm_decision = decision_filter.strip().lower()
    if norm_decision and norm_decision != "all":
        q = q.filter(ModerationLog.adminDecision == norm_decision)
    if min_score > 0.0:
        q = q.filter(ModerationLog.mlScore >= min_score)
    if source_filter and source_filter.strip().lower() != "all":
        q = q.filter(ModerationLog.source == source_filter.strip().lower())

    rows = q.order_by(ModerationLog.createdAt.desc()).limit(limit).all()
    if not rows:
        return {"logs": []}

    author_ids = list({r.authorId for r in rows if r.authorId})
    reviewer_ids = {r.reviewedBy for r in rows if r.reviewedBy}

    # Dynamic author rejection counts & previously rejected history from DB
    rejection_counts: dict[str, int] = {}
    history_by_author: dict[str, list[ModerationLog]] = {}
    if author_ids:
        count_rows = (
            db.query(ModerationLog.authorId, func.count(ModerationLog.id))
            .filter(
                ModerationLog.authorId.in_(author_ids),
                ModerationLog.adminDecision == "removed_strike",
            )
            .group_by(ModerationLog.authorId)
            .all()
        )
        rejection_counts = {uid: int(cnt) for uid, cnt in count_rows}

        rejected_rows = (
            db.query(ModerationLog)
            .filter(
                ModerationLog.authorId.in_(author_ids),
                ModerationLog.adminDecision == "removed_strike",
            )
            .order_by(ModerationLog.reviewedAt.desc(), ModerationLog.createdAt.desc())
            .all()
        )
        for rr in rejected_rows:
            if rr.reviewedBy:
                reviewer_ids.add(rr.reviewedBy)
            bucket = history_by_author.setdefault(rr.authorId, [])
            if len(bucket) < 10:
                bucket.append(rr)

    all_user_ids = list(set(author_ids) | reviewer_ids)
    users_by_id = (
        {u.id: u for u in db.query(User).filter(User.id.in_(all_user_ids)).all()}
        if all_user_ids
        else {}
    )

    items = []
    for r in rows:
        author = users_by_id.get(r.authorId)
        reviewer = users_by_id.get(r.reviewedBy) if r.reviewedBy else None
        hist = [
            {
                "id": h.id,
                "contentId": h.contentId,
                "contentType": h.contentType,
                "rawText": h.rawText,
                "mlScore": round(float(h.mlScore), 4),
                "source": h.source,
                "reviewedBy": h.reviewedBy,
                "reviewedByName": (
                    users_by_id[h.reviewedBy].displayName
                    if h.reviewedBy and h.reviewedBy in users_by_id
                    else None
                ),
                "reviewedAt": h.reviewedAt.isoformat() if h.reviewedAt else None,
            }
            for h in history_by_author.get(r.authorId, [])
            if h.id != r.id
        ]
        items.append(
            {
                "id": r.id,
                "contentId": r.contentId,
                "contentType": r.contentType,
                "authorId": r.authorId,
                "authorName": author.displayName if author else "Unknown User",
                "authorHandle": author.handle if author else None,
                "rawText": r.rawText,
                "mlScore": round(float(r.mlScore), 4),
                "source": r.source,
                "matchedTerms": list(r.matchedTerms or []),
                "adminDecision": r.adminDecision,
                "finalLabel": r.finalLabel,
                "reviewedBy": r.reviewedBy,
                "reviewedByName": reviewer.displayName if reviewer else None,
                "reviewedAt": r.reviewedAt.isoformat() if r.reviewedAt else None,
                "createdAt": r.createdAt.isoformat(),
                "authorRejectionCount": rejection_counts.get(r.authorId, 0),
                "authorRejectedHistory": hist,
            }
        )
    return {"logs": items}


@router.post("/moderation/ml-logs/{log_id}/decision")
def decide_ml_moderation_log(
    log_id: str,
    body: MlModerationDecisionRequest,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    log = db.query(ModerationLog).filter(ModerationLog.id == log_id).first()
    if log is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Moderation log entry not found.",
        )
    if log.adminDecision != "pending":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This moderation log entry has already been reviewed.",
        )

    supported_content_types = {
        "post",
        "comment",
        "study_experience",
        "study_exp_reply",
        "qotd_response",
        "qotd_reply",
    }
    if log.contentType not in supported_content_types:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported moderation contentType '{log.contentType}'.",
        )

    now = datetime.now(timezone.utc)
    clean_reason = clean_text(body.reason or "", max_length=500)
    # Atomic conditional transition so two concurrent admins cannot both resolve
    # the same pending moderation log entry or emit duplicate audit/notifications.
    updated_count = (
        db.query(ModerationLog)
        .filter(ModerationLog.id == log_id, ModerationLog.adminDecision == "pending")
        .update(
            {
                ModerationLog.adminDecision: body.decision,
                ModerationLog.finalLabel: 0 if body.decision == "approved" else 1,
                ModerationLog.reviewedBy: auth.user_id,
                ModerationLog.reviewedAt: now,
            },
            synchronize_session="fetch",
        )
    )
    if updated_count == 0:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This moderation log entry has already been reviewed.",
        )
    db.refresh(log)

    cleanup_ids: list[str] = []
    content_removed = False
    author_notif: Notification | None = None
    deleted_post: Post | None = None
    deleted_comment: Comment | None = None
    approved_post: Post | None = None
    approved_comment: Comment | None = None
    approved_exp: StudyExperience | None = None
    deleted_exp: StudyExperience | None = None
    approved_exp_reply: StudyExperienceReply | None = None
    deleted_exp_reply: StudyExperienceReply | None = None
    approved_qotd_resp: DailyQuestionResponse | None = None
    deleted_qotd_resp: DailyQuestionResponse | None = None
    approved_qotd_reply: DailyQuestionResponseReply | None = None
    approved_qotd_reply_question_id: str | None = None
    deleted_qotd_reply: DailyQuestionResponseReply | None = None
    deleted_qotd_reply_question_id: str | None = None
    was_published_exp_removed = False
    was_published_exp_reply_removed = False
    was_published_qotd_resp_removed = False
    was_published_qotd_reply_removed = False
    issued_slip: PinkSlip | None = None
    slip_notifs: list[Notification] = []
    escalated_to_super_admin = False
    slip_duplicate_skipped = False
    was_published_comment_removed = False

    if body.decision == "approved":
        if log.contentType == "post":
            post = db.query(Post).filter(Post.id == log.contentId).first()
            if post is not None and post.moderationStatus == ModerationStatus.PENDING_REVIEW:
                post.moderationStatus = ModerationStatus.PUBLISHED
                approved_post = post
        elif log.contentType == "comment":
            comment = db.query(Comment).filter(Comment.id == log.contentId).first()
            if comment is not None and comment.moderationStatus == ModerationStatus.PENDING_REVIEW:
                comment.moderationStatus = ModerationStatus.PUBLISHED
                approved_comment = comment
        elif log.contentType == "study_experience":
            exp = db.query(StudyExperience).filter(StudyExperience.id == log.contentId).first()
            if exp is not None and exp.moderationStatus == ModerationStatus.PENDING_REVIEW:
                exp.moderationStatus = ModerationStatus.PUBLISHED
                approved_exp = exp
        elif log.contentType == "study_exp_reply":
            rep = db.query(StudyExperienceReply).filter(StudyExperienceReply.id == log.contentId).first()
            if rep is not None and rep.moderationStatus == ModerationStatus.PENDING_REVIEW:
                # Lock parent before approving reply so concurrent parent removal serializes cleanly (A04).
                parent_row = (
                    db.query(StudyExperience)
                    .filter(StudyExperience.id == rep.experienceId)
                    .with_for_update()
                    .first()
                )
                if parent_row is None or parent_row.moderationStatus != ModerationStatus.PUBLISHED:
                    db.rollback()
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="Cannot approve reply because its parent experience is removed or unavailable.",
                    )
                rep.moderationStatus = ModerationStatus.PUBLISHED
                approved_exp_reply = rep
        elif log.contentType == "qotd_response":
            qresp = db.query(DailyQuestionResponse).filter(DailyQuestionResponse.id == log.contentId).first()
            if qresp is not None and qresp.moderationStatus == ModerationStatus.PENDING_REVIEW:
                qresp.moderationStatus = ModerationStatus.PUBLISHED
                approved_qotd_resp = qresp
        elif log.contentType == "qotd_reply":
            qrep = db.query(DailyQuestionResponseReply).filter(DailyQuestionResponseReply.id == log.contentId).first()
            if qrep is not None and qrep.moderationStatus == ModerationStatus.PENDING_REVIEW:
                parent_qresp = (
                    db.query(DailyQuestionResponse)
                    .filter(DailyQuestionResponse.id == qrep.responseId)
                    .with_for_update()
                    .first()
                )
                if parent_qresp is None or parent_qresp.moderationStatus != ModerationStatus.PUBLISHED:
                    db.rollback()
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="Cannot approve reply because its parent response is removed or unavailable.",
                    )
                qrep.moderationStatus = ModerationStatus.PUBLISHED
                approved_qotd_reply = qrep
                approved_qotd_reply_question_id = parent_qresp.questionId
    elif body.decision == "removed_strike":
        if log.contentType == "post":
            post = db.query(Post).filter(Post.id == log.contentId).first()
            if post is not None and post.moderationStatus != ModerationStatus.REMOVED:
                post.moderationStatus = ModerationStatus.REMOVED
                content_removed = True
                deleted_post = post
                if post.imageUrls:
                    cleanup_ids.extend(prepare_media_cleanup(db, post.imageUrls, exclude_post_id=post.id))
                cleanup_ids.extend(
                    release_attachments_for_target(
                        db, target_type="post", target_id=post.id
                    )
                )
        elif log.contentType == "comment":
            comment = db.query(Comment).filter(Comment.id == log.contentId).first()
            if comment is not None and comment.moderationStatus != ModerationStatus.REMOVED:
                was_published_comment_removed = comment.moderationStatus == ModerationStatus.PUBLISHED
                comment.moderationStatus = ModerationStatus.REMOVED
                content_removed = True
                deleted_comment = comment
                cleanup_ids.extend(
                    release_attachments_for_target(
                        db, target_type="comment", target_id=comment.id
                    )
                )
        elif log.contentType == "study_experience":
            exp = db.query(StudyExperience).filter(StudyExperience.id == log.contentId).first()
            if exp is not None and exp.moderationStatus != ModerationStatus.REMOVED:
                was_published_exp_removed = exp.moderationStatus == ModerationStatus.PUBLISHED
                exp.moderationStatus = ModerationStatus.REMOVED
                content_removed = True
                deleted_exp = exp
        elif log.contentType == "study_exp_reply":
            rep = db.query(StudyExperienceReply).filter(StudyExperienceReply.id == log.contentId).first()
            if rep is not None and rep.moderationStatus != ModerationStatus.REMOVED:
                was_published_exp_reply_removed = rep.moderationStatus == ModerationStatus.PUBLISHED
                rep.moderationStatus = ModerationStatus.REMOVED
                content_removed = True
                deleted_exp_reply = rep
        elif log.contentType == "qotd_response":
            qresp = db.query(DailyQuestionResponse).filter(DailyQuestionResponse.id == log.contentId).first()
            if qresp is not None and qresp.moderationStatus != ModerationStatus.REMOVED:
                was_published_qotd_resp_removed = qresp.moderationStatus == ModerationStatus.PUBLISHED
                qresp.moderationStatus = ModerationStatus.REMOVED
                content_removed = True
                deleted_qotd_resp = qresp
        elif log.contentType == "qotd_reply":
            qrep = db.query(DailyQuestionResponseReply).filter(DailyQuestionResponseReply.id == log.contentId).first()
            if qrep is not None and qrep.moderationStatus != ModerationStatus.REMOVED:
                was_published_qotd_reply_removed = qrep.moderationStatus == ModerationStatus.PUBLISHED
                qrep.moderationStatus = ModerationStatus.REMOVED
                content_removed = True
                deleted_qotd_reply = qrep
                parent_q = (
                    db.query(DailyQuestionResponse.questionId)
                    .filter(DailyQuestionResponse.id == qrep.responseId)
                    .first()
                )
                deleted_qotd_reply_question_id = parent_q[0] if parent_q else None

        # Finalized owner policy: Remove + Strike uses the single authoritative
        # Pink Slip workflow (1 -> #1, 2 -> #2, 3 -> #3 + Super Admin escalation,
        # NEVER auto-suspend). Duplicate report + ML flag on the same content
        # share incidentKey and therefore cannot issue double penalties.
        target_type_map = {
            "post": "Post",
            "comment": "Comment",
            "study_experience": "StudyExperience",
            "study_exp_reply": "StudyExperienceReply",
            "qotd_response": "DailyQuestionResponse",
            "qotd_reply": "DailyQuestionReply",
        }
        eff_target_type = target_type_map[log.contentType]
        target_user = db.query(User).filter(User.id == log.authorId).first()
        if target_user is not None and target_user.role not in {UserRole.ADMIN, UserRole.SUPER_ADMIN}:
            slip_reason = clean_reason or "Content removed with strike following ML moderation review."
            try:
                issued_slip, _slip_num, escalated_to_super_admin, slip_notifs = _issue_pink_slip_tx(
                    db,
                    target=target_user,
                    actor=auth,
                    reason=slip_reason,
                    target_type=eff_target_type,
                    target_id=log.contentId,
                )
            except HTTPException as exc:
                if exc.status_code == status.HTTP_409_CONFLICT:
                    # Either a Pink Slip already exists for this exact content incident
                    # (e.g., resolved via user report) or student already has 3 active slips.
                    slip_duplicate_skipped = True
                else:
                    raise

        author_notif = notify_author_on_removal(
            db,
            author_id=log.authorId,
            content_type=log.contentType,
            raw_text=log.rawText,
            reason=clean_reason,
        )

    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="ML_FLAG_APPROVED" if body.decision == "approved" else "ML_FLAG_REMOVED_STRIKE",
            targetId=log.contentId,
            details=(
                f"{'Approved' if body.decision == 'approved' else 'Removed with strike'} "
                f"{log.contentType} {log.contentId} (ML: {int(round(log.mlScore * 100))}%, source={log.source})"
                + (f" — {clean_reason}" if clean_reason else "")
            ),
            metadataJson={
                "moderationLogId": log.id,
                "contentId": log.contentId,
                "contentType": log.contentType,
                "targetStudentId": log.authorId,
                "mlScore": round(float(log.mlScore), 4),
                "source": log.source,
                "adminDecision": log.adminDecision,
                "finalLabel": log.finalLabel,
                "reviewedBy": log.reviewedBy,
                "reviewedAt": log.reviewedAt.isoformat() if log.reviewedAt else None,
                "reason": clean_reason or None,
                "pinkSlipId": issued_slip.id if issued_slip else None,
                "slipNumber": issued_slip.slipNumber if issued_slip else None,
                "escalatedToSuperAdmin": escalated_to_super_admin,
                "autoSuspended": False,
                "slipDuplicateSkipped": slip_duplicate_skipped,
            },
        )
    )
    from app.services.feed_cache import (
        abort_pool_engagement_mutation,
        begin_pool_engagement_mutation,
        invalidate_comment_fragments,
        invalidate_global_for_you_pool,
        invalidate_post_fragments,
        record_pool_engagement_delta,
    )
    ml_comment_fence = None
    if approved_comment is not None:
        ml_comment_fence = begin_pool_engagement_mutation(db, approved_comment.postId, "c")
    elif was_published_comment_removed and deleted_comment is not None:
        ml_comment_fence = begin_pool_engagement_mutation(db, deleted_comment.postId, "c")
    try:
        db.commit()
    except Exception:
        db.rollback()
        abort_pool_engagement_mutation(ml_comment_fence)
        raise

    if approved_post is not None or deleted_post is not None:
        invalidate_global_for_you_pool(db)
        if approved_post is not None:
            invalidate_post_fragments(approved_post.id, db)
            invalidate_comment_fragments(approved_post.id, db)
        if deleted_post is not None:
            invalidate_post_fragments(deleted_post.id, db)
            invalidate_comment_fragments(deleted_post.id, db)
    elif approved_comment is not None:
        record_pool_engagement_delta(db, approved_comment.postId, "c", 1, fence=ml_comment_fence)
        invalidate_comment_fragments(approved_comment.postId, db)
    elif was_published_comment_removed and deleted_comment is not None:
        record_pool_engagement_delta(db, deleted_comment.postId, "c", -1, fence=ml_comment_fence)
        invalidate_comment_fragments(deleted_comment.postId, db)

    if cleanup_ids:
        execute_media_cleanup(db, list(dict.fromkeys(cleanup_ids)))

    # D01: Materialize all plain event & response payloads BEFORE closing the pooled DB connection
    # so Redis pub/sub emits never hold a database connection.
    emits: list[tuple[str, dict[str, Any], list[str]]] = []
    if approved_post is not None:
        from app.api.routes.posts import _serialize_post
        from app.services.media_attachments import load_attachments_map
        att_map = load_attachments_map(db, "post", [approved_post.id])
        serialized_approved = _serialize_post(
            approved_post,
            "",
            post_attachments=att_map.get(approved_post.id, []),
        )
        target_rooms = _post_rooms(approved_post)
        emits.append(("post:created", {"post": serialized_approved}, target_rooms))
        emits.append(("post:owned", {"postId": approved_post.id, "isOwnPost": True}, [f"user:{approved_post.authorId}"]))
    elif approved_comment is not None:
        parent_post = db.query(Post).filter(Post.id == approved_comment.postId).first()
        if parent_post is not None:
            emits.append((
                "comment:created",
                {
                    "postId": parent_post.id,
                    "parentId": approved_comment.parentId,
                    "comment": {
                        "id": approved_comment.id,
                        "postId": approved_comment.postId,
                        "parentId": approved_comment.parentId,
                        "isAnonymous": bool(approved_comment.isAnonymous),
                        "content": approved_comment.content,
                        "createdAt": approved_comment.createdAt.isoformat(),
                    },
                },
                _post_rooms(parent_post),
            ))
    elif approved_exp is not None:
        from app.api.routes.study import _serialize_experience
        exp_author = None if approved_exp.isAnonymous else db.query(User).filter(User.id == approved_exp.authorId).first()
        pub_exp = _serialize_experience(
            approved_exp, viewer_id="", like_count=0, liked_by_me=False, reply_count=0, author=exp_author
        )
        emits.append(("study:experience_created", {"id": approved_exp.id, "experience": pub_exp}, ["campus:global"]))
        emits.append(("study:experience_owned", {"id": approved_exp.id, "isOwn": True}, [f"user:{approved_exp.authorId}"]))
    elif approved_exp_reply is not None:
        rep_author = None if approved_exp_reply.isAnonymous else db.query(User).filter(User.id == approved_exp_reply.authorId).first()
        pub_rep = {
            "id": approved_exp_reply.id,
            "experienceId": approved_exp_reply.experienceId,
            "content": approved_exp_reply.content,
            "isAnonymous": bool(approved_exp_reply.isAnonymous),
            "isOwn": False,
            "moderationStatus": approved_exp_reply.moderationStatus.value,
            "createdAt": approved_exp_reply.createdAt.isoformat(),
            "author": None if (approved_exp_reply.isAnonymous or rep_author is None) else {
                "id": rep_author.id,
                "displayName": rep_author.displayName,
                "avatarId": rep_author.avatarId,
                "department": rep_author.department,
                "year": rep_author.year,
            },
        }
        emits.append(("study:experience_reply_created", {"experienceId": approved_exp_reply.experienceId, "reply": pub_rep}, ["campus:global"]))
    elif approved_qotd_resp is not None:
        qr_author = None if approved_qotd_resp.isAnonymous else db.query(User).filter(User.id == approved_qotd_resp.authorId).first()
        pub_qresp = {
            "id": approved_qotd_resp.id,
            "isAnonymous": bool(approved_qotd_resp.isAnonymous),
            "isOwn": False,
            "authorLabel": "Anonymous Student"
            if approved_qotd_resp.isAnonymous
            else (qr_author.displayName if qr_author else "Student"),
            "text": approved_qotd_resp.text,
            "reactions": {"like": 0, "fire": 0, "laugh": 0},
            "myReaction": "",
            "replies": [],
            "moderationStatus": approved_qotd_resp.moderationStatus.value,
            "createdAt": approved_qotd_resp.createdAt.isoformat(),
        }
        emits.append(("fun_zone:response_created", {"questionId": approved_qotd_resp.questionId, "response": pub_qresp}, ["campus:global", "role:admin"]))
        emits.append(("fun_zone:response_owned", {"questionId": approved_qotd_resp.questionId, "responseId": approved_qotd_resp.id, "isOwn": True}, [f"user:{approved_qotd_resp.authorId}"]))
    elif approved_qotd_reply is not None:
        from app.api.routes.fun_zone import _public_author
        qrep_author = None if approved_qotd_reply.isAnonymous else db.query(User).filter(User.id == approved_qotd_reply.authorId).first()
        pub_qrep = {
            "id": approved_qotd_reply.id,
            "responseId": approved_qotd_reply.responseId,
            "parentReplyId": approved_qotd_reply.parentReplyId,
            "isAnonymous": bool(approved_qotd_reply.isAnonymous),
            "isOwn": False,
            "authorLabel": "Anonymous Student"
            if approved_qotd_reply.isAnonymous
            else (qrep_author.displayName if qrep_author else "Student"),
            "author": None if approved_qotd_reply.isAnonymous else _public_author(qrep_author),
            "text": approved_qotd_reply.text,
            "reactions": {"like": 0, "fire": 0, "laugh": 0},
            "myReaction": "",
            "moderationStatus": approved_qotd_reply.moderationStatus.value,
            "createdAt": approved_qotd_reply.createdAt.isoformat(),
        }
        emits.append(("fun_zone:reply_created", {"questionId": approved_qotd_reply_question_id, "responseId": approved_qotd_reply.responseId, "reply": pub_qrep}, ["campus:global", "role:admin"]))
        emits.append(("fun_zone:reply_owned", {"responseId": approved_qotd_reply.responseId, "replyId": approved_qotd_reply.id, "isOwn": True}, [f"user:{approved_qotd_reply.authorId}"]))

    if deleted_post is not None:
        emits.append(("post:deleted", {"id": deleted_post.id}, _post_rooms(deleted_post)))
    elif deleted_comment is not None:
        parent_post = db.query(Post).filter(Post.id == deleted_comment.postId).first()
        if parent_post is not None:
            emits.append(("comment:deleted", {"postId": parent_post.id, "commentId": deleted_comment.id}, _post_rooms(parent_post)))
    elif deleted_exp is not None and was_published_exp_removed:
        emits.append(("study:experience_deleted", {"id": deleted_exp.id}, ["campus:global"]))
    elif deleted_exp_reply is not None and was_published_exp_reply_removed:
        emits.append(("study:experience_reply_deleted", {"experienceId": deleted_exp_reply.experienceId, "replyId": deleted_exp_reply.id}, ["campus:global"]))
    elif deleted_qotd_resp is not None and was_published_qotd_resp_removed:
        emits.append(("fun_zone:response_deleted", {"id": deleted_qotd_resp.id, "questionId": deleted_qotd_resp.questionId}, ["campus:global", "role:admin"]))
    elif deleted_qotd_reply is not None and was_published_qotd_reply_removed:
        emits.append(("fun_zone:reply_deleted", {"responseId": deleted_qotd_reply.responseId, "questionId": deleted_qotd_reply_question_id, "replyId": deleted_qotd_reply.id}, ["campus:global", "role:admin"]))

    pending_notifs: list[Notification] = []
    if author_notif is not None:
        pending_notifs.append(author_notif)
    if slip_notifs:
        pending_notifs.extend(slip_notifs)
    notif_events = [
        (
            f"user:{n.userId}",
            {
                "notification": {
                    "id": n.id,
                    "category": n.category,
                    "title": n.title,
                    "body": n.body,
                    "targetSection": n.targetSection,
                    "read": n.read,
                    "createdAt": n.createdAt.isoformat() if n.createdAt else datetime.now(timezone.utc).isoformat(),
                }
            },
        )
        for n in pending_notifs
    ]
    if issued_slip is not None:
        emits.append((
            "moderation:enforcement_updated",
            {
                "userId": issued_slip.userId,
                "strikeCount": issued_slip.slipNumber,
                "escalatedToSuperAdmin": escalated_to_super_admin,
            },
            ["role:super_admin"],
        ))

    response_payload = {
        "log": {
            "id": log.id,
            "contentId": log.contentId,
            "contentType": log.contentType,
            "adminDecision": log.adminDecision,
            "finalLabel": log.finalLabel,
            "reviewedBy": log.reviewedBy,
            "reviewedAt": log.reviewedAt.isoformat() if log.reviewedAt else None,
        },
        "contentRemoved": content_removed,
        "pinkSlip": (
            {
                "id": issued_slip.id,
                "userId": issued_slip.userId,
                "slipNumber": issued_slip.slipNumber,
                "reason": issued_slip.reason,
                "status": issued_slip.status,
                "createdAt": issued_slip.createdAt.isoformat(),
            }
            if issued_slip
            else None
        ),
        "escalatedToSuperAdmin": escalated_to_super_admin,
        "slipDuplicateSkipped": slip_duplicate_skipped,
    }

    # Release pooled DB connection BEFORE any external Redis/Socket.IO emission (D01).
    db.close()

    for ev_name, ev_payload, ev_rooms in emits:
        emit_realtime_sync(ev_name, ev_payload, rooms=ev_rooms)
    for room, payload in notif_events:
        try:
            emit_realtime_sync("notification:created", payload, rooms=[room])
        except Exception:
            pass

    return response_payload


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

    prev_status = post.moderationStatus
    next_status = ModerationStatus(body.status)
    post.moderationStatus = next_status
    cleanup_ids = (
        prepare_media_cleanup(db, post.imageUrls, exclude_post_id=post.id)
        if next_status == ModerationStatus.REMOVED and post.imageUrls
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
    _invalidate_and_emit_post_change(db, post, prev_status=prev_status, new_status=next_status)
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
    prev_status = post.moderationStatus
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
    _invalidate_and_emit_post_change(
        db,
        post,
        prev_status=prev_status,
        new_status=ModerationStatus.PUBLISHED,
    )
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
    prev_status = comment.moderationStatus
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
    from app.services.feed_cache import abort_pool_engagement_mutation, begin_pool_engagement_mutation
    rm_fence = (
        begin_pool_engagement_mutation(db, comment.postId, "c")
        if prev_status == ModerationStatus.PUBLISHED
        else None
    )
    try:
        db.commit()
    except Exception:
        db.rollback()
        abort_pool_engagement_mutation(rm_fence)
        raise
    _invalidate_and_emit_comment_change(
        db,
        comment,
        prev_status=prev_status,
        new_status=ModerationStatus.REMOVED,
        fence=rm_fence,
    )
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
    invalidate_moderation_keyword_cache()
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
    invalidate_moderation_keyword_cache()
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
    invalidate_moderation_keyword_cache()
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
    invalidate_moderation_keyword_cache()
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
    # Only Super Admin may decide account suspension or Pink Slip enforcement appeals.
    if appeal.targetType in (None, "ACCOUNT_SUSPENSION", "PINK_SLIP") and auth.role not in SUPER_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Super Admin can review suspension or Pink Slip appeals.",
        )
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

    prev_strikes: int | None = None
    next_strikes: int | None = None
    if body.status == "Approved":
        if appeal.targetType in (None, "ACCOUNT_SUSPENSION"):
            user = db.query(User).filter(User.id == appeal.userId).first()
            if user:
                user.isSuspended = False
        elif appeal.targetType == "PINK_SLIP" and appeal.targetId:
            slip = db.query(PinkSlip).filter(PinkSlip.id == appeal.targetId).first()
            if slip:
                user = db.query(User).filter(User.id == appeal.userId).first()
                prev_strikes = user.strikeCount if user else None
                slip.status = "REVERSED"
                slip.reversedById = auth.user_id
                slip.reversedAt = now
                slip.reversedReason = clean_reason or "Appeal approved"
                if user:
                    next_strikes = _recalculate_strike_count(db, user)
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
                "actorRole": auth.role.value,
                "targetStudentId": appeal.userId,
                "targetType": appeal.targetType,
                "targetId": appeal.targetId,
                "decisionReason": clean_reason or None,
                **({"previousStrikeCount": prev_strikes, "resultingStrikeCount": next_strikes} if next_strikes is not None else {}),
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


def _enrich_audit_logs(db: Session, rows: list[AuditLog]) -> list[dict[str, Any]]:
    report_ids: set[str] = set()
    user_ids: set[str] = set()
    for l in rows:
        meta = l.metadataJson if isinstance(l.metadataJson, dict) else {}
        if meta.get("reportId"):
            report_ids.add(str(meta["reportId"]))
        if meta.get("targetStudentId"):
            user_ids.add(str(meta["targetStudentId"]))
        if meta.get("reporterId"):
            user_ids.add(str(meta["reporterId"]))
        if l.action in {"USER_SUSPENDED", "USER_RESTORED", "PINK_SLIP_ISSUED", "PINK_SLIP_REVERSED"} and l.targetId:
            user_ids.add(str(l.targetId))

    reports_by_id: dict[str, Report] = {}
    if report_ids:
        for r in db.query(Report).filter(Report.id.in_(report_ids)).all():
            reports_by_id[r.id] = r
            if r.reporterId:
                user_ids.add(r.reporterId)
            if r.reportedUserId:
                user_ids.add(r.reportedUserId)

    users_by_id: dict[str, str] = {}
    if user_ids:
        for uid, dname in db.query(User.id, User.displayName).filter(User.id.in_(user_ids)).all():
            users_by_id[uid] = dname

    result: list[dict[str, Any]] = []
    for l in rows:
        meta = l.metadataJson if isinstance(l.metadataJson, dict) else {}
        rid = str(meta["reportId"]) if meta.get("reportId") else None
        rep = reports_by_id.get(rid) if rid else None

        owner_id = (
            str(meta["targetStudentId"])
            if meta.get("targetStudentId")
            else (rep.reportedUserId if rep and rep.reportedUserId else None)
        )
        if not owner_id and l.action in {"USER_SUSPENDED", "USER_RESTORED", "PINK_SLIP_ISSUED", "PINK_SLIP_REVERSED"}:
            owner_id = l.targetId

        reporter_id = (
            str(meta["reporterId"])
            if meta.get("reporterId")
            else (rep.reporterId if rep and rep.reporterId else None)
        )

        result.append(
            {
                "id": l.id,
                "adminId": l.adminId,
                "adminName": l.admin.displayName if l.admin else "Deleted User",
                "targetOwnerName": users_by_id.get(owner_id, "Deleted User") if owner_id else None,
                "reporterName": users_by_id.get(reporter_id, "Deleted User") if reporter_id else None,
                "action": l.action,
                "targetId": l.targetId,
                "details": l.details,
                "metadata": l.metadataJson,
                "reviewedBy": meta.get("reviewedBy"),
                "reviewedAt": meta.get("reviewedAt"),
                "adminDecision": meta.get("adminDecision"),
                "finalLabel": meta.get("finalLabel"),
                "createdAt": l.createdAt.isoformat(),
            }
        )
    return result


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
    return {"logs": _enrich_audit_logs(db, rows)}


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
    report_counts = {
        st: int(cnt)
        for st, cnt in db.query(Report.status, func.count(Report.id)).group_by(Report.status).all()
    }
    staff_counts = {
        role: int(cnt)
        for role, cnt in (
            db.query(User.role, func.count(User.id))
            .filter(
                User.role.in_([UserRole.ADMIN, UserRole.MODERATOR, UserRole.COMMUNITY_MODERATOR]),
                User.isSuspended.is_(False),
            )
            .group_by(User.role)
            .all()
        )
    }
    from sqlalchemy import select

    extra_counts = db.execute(
        select(
            select(func.count(DisplayNameRequest.id))
            .where(DisplayNameRequest.status == "PENDING")
            .scalar_subquery(),
            select(func.count(PinkSlip.id))
            .where(PinkSlip.status == "ACTIVE")
            .scalar_subquery(),
            select(func.count(Appeal.id))
            .where(Appeal.status == "Pending")
            .scalar_subquery(),
            select(func.count(ModerationKeyword.id))
            .where(ModerationKeyword.isEnabled.is_(True))
            .scalar_subquery(),
        )
    ).one()
    return {
        "pendingReports": report_counts.get(ReportStatus.PENDING, 0),
        "escalatedReports": report_counts.get(ReportStatus.ESCALATED, 0),
        "resolvedReports": report_counts.get(ReportStatus.RESOLVED, 0),
        "activeAdmins": staff_counts.get(UserRole.ADMIN, 0),
        "activeModerators": staff_counts.get(UserRole.MODERATOR, 0) + staff_counts.get(UserRole.COMMUNITY_MODERATOR, 0),
        "pendingDisplayNameRequests": int(extra_counts[0] or 0),
        "activePinkSlips": int(extra_counts[1] or 0),
        "pendingAppeals": int(extra_counts[2] or 0),
        "dictionaryCount": int(extra_counts[3] or 0),
        "recentActions": [
            {
                "id": l.id,
                "adminName": l.admin.displayName if l.admin else "Deleted User",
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

    linked_report: Report | None = None
    if body.reportId:
        linked_report = db.query(Report).filter(Report.id == body.reportId).first()
        if linked_report is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Linked report not found.")
        if linked_report.reportedUserId and linked_report.reportedUserId != target.id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Target student does not match the linked report.",
            )

    reason = require_text(body.reason, max_length=500)
    slip, _slip_num, escalated, slip_notifs = _issue_pink_slip_tx(
        db,
        target=target,
        actor=auth,
        reason=reason,
        report=linked_report,
        target_type=body.targetType,
        target_id=body.targetId,
    )
    db.commit()
    db.refresh(slip)
    _emit_created_notifications(slip_notifs)
    if escalated:
        try:
            emit_realtime_sync(
                "moderation:enforcement_updated",
                {"userId": slip.userId, "strikeCount": slip.slipNumber, "escalatedToSuperAdmin": True},
                rooms=["role:super_admin"],
            )
        except Exception:
            pass
    return {
        "pinkSlip": {
            "id": slip.id,
            "userId": slip.userId,
            "slipNumber": slip.slipNumber,
            "reason": slip.reason,
            "status": slip.status,
            "reportId": slip.reportId,
            "createdAt": slip.createdAt.isoformat(),
        },
        "escalatedToSuperAdmin": escalated,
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
    prev_strikes = target.strikeCount if target else 0
    next_strikes = _recalculate_strike_count(db, target) if target else 0

    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="PINK_SLIP_REVERSED",
            targetId=slip.userId,
            details=f"Reversed Pink Slip {slip.id}: {reason}",
            metadataJson={
                "actorRole": auth.role.value,
                "targetStudentId": slip.userId,
                "pinkSlipId": slip.id,
                "previousStrikeCount": prev_strikes,
                "resultingStrikeCount": next_strikes,
                "reason": reason,
            },
        )
    )
    db.commit()
    return {"ok": True, "activeStrikeCount": next_strikes}


@router.get(
    "/enforcement/students",
    dependencies=[Depends(require_roles(*SUPER_ROLES))],
)
def list_enforcement_students(
    q_text: str = Query(default="", alias="q", max_length=120),
    filter_by: str = Query(default="ALL", alias="filter"),
    date_from: str | None = Query(default=None, alias="dateFrom"),
    date_to: str | None = Query(default=None, alias="dateTo"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, alias="pageSize", ge=1, le=100),
    db: Session = Depends(get_db),
):
    query = db.query(User).filter(User.role != UserRole.SUPER_ADMIN)
    term = q_text.strip()
    if term:
        like = f"%{_escape_like(term)}%"
        query = query.filter(
            or_(
                User.displayName.ilike(like, escape="\\"),
                User.registrationNumber.ilike(like, escape="\\"),
                User.handle.ilike(like, escape="\\"),
                User.id.ilike(like, escape="\\"),
            )
        )

    f = filter_by.upper()
    if f == "ACTIVE":
        query = query.filter(User.isSuspended.is_(False))
    elif f == "SUSPENDED":
        query = query.filter(User.isSuspended.is_(True))
    elif f == "STRIKES_1":
        query = query.filter(User.strikeCount == 1)
    elif f == "STRIKES_2":
        query = query.filter(User.strikeCount == 2)
    elif f == "STRIKES_3_PLUS":
        query = query.filter(User.strikeCount >= 3)
    elif f == "PENDING_REVIEW":
        query = query.filter(User.strikeCount >= 3, User.isSuspended.is_(False))
    elif f == "APPEALED":
        query = query.filter(User.id.in_(db.query(Appeal.userId)))

    dt_from = _parse_iso_dt(date_from, end_of_day=False)
    dt_to = _parse_iso_dt(date_to, end_of_day=True)
    if dt_from is not None or dt_to is not None:
        slip_q = db.query(PinkSlip.userId)
        if dt_from is not None:
            slip_q = slip_q.filter(PinkSlip.createdAt >= dt_from)
        if dt_to is not None:
            slip_q = slip_q.filter(PinkSlip.createdAt <= dt_to)
        query = query.filter(User.id.in_(slip_q))

    total = query.count()
    high_priority_count = (
        db.query(User)
        .filter(User.role != UserRole.SUPER_ADMIN, User.strikeCount >= 3, User.isSuspended.is_(False))
        .count()
    )

    students = (
        query.order_by(User.strikeCount.desc(), User.isSuspended.desc(), User.createdAt.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )
    student_ids = [s.id for s in students]

    slips_by_user: dict[str, list[dict[str, Any]]] = {}
    appeals_by_user: dict[str, list[dict[str, Any]]] = {}
    if student_ids:
        all_slips = (
            db.query(PinkSlip)
            .options(selectinload(PinkSlip.issuedBy))
            .filter(PinkSlip.userId.in_(student_ids))
            .order_by(PinkSlip.createdAt.desc())
            .all()
        )
        for s in all_slips:
            slips_by_user.setdefault(s.userId, []).append(
                {
                    "id": s.id,
                    "userId": s.userId,
                    "slipNumber": s.slipNumber,
                    "reason": s.reason,
                    "status": s.status,
                    "reportId": s.reportId,
                    "targetType": s.targetType,
                    "targetId": s.targetId,
                    "issuedById": s.issuedById,
                    "issuedByName": s.issuedBy.displayName if s.issuedBy else "Admin",
                    "reversedReason": s.reversedReason,
                    "reversedAt": s.reversedAt.isoformat() if s.reversedAt else None,
                    "createdAt": s.createdAt.isoformat(),
                }
            )
        all_appeals = (
            db.query(Appeal)
            .filter(Appeal.userId.in_(student_ids))
            .order_by(Appeal.createdAt.desc())
            .all()
        )
        for a in all_appeals:
            appeals_by_user.setdefault(a.userId, []).append(
                {
                    "id": a.id,
                    "targetType": a.targetType,
                    "targetId": a.targetId,
                    "reason": a.reason,
                    "status": a.status,
                    "decisionReason": a.decisionReason,
                    "createdAt": a.createdAt.isoformat(),
                }
            )

    return {
        "total": total,
        "page": page,
        "pageSize": page_size,
        "highPriorityCount": high_priority_count,
        "students": [
            {
                "id": u.id,
                "displayName": u.displayName,
                "registrationNumber": u.registrationNumber,
                "handle": u.handle,
                "department": u.department,
                "role": u.role.value,
                "strikeCount": u.strikeCount,
                "isSuspended": u.isSuspended,
                "requiresSuperAdminReview": u.strikeCount >= 3 and not u.isSuspended,
                "pinkSlips": slips_by_user.get(u.id, []),
                "appeals": appeals_by_user.get(u.id, []),
            }
            for u in students
        ],
    }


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
    ann_payload = {
        "id": ann.id,
        "title": ann.title,
        "content": ann.content,
        "status": ann.status,
        "communityId": ann.communityId,
        "createdAt": ann.createdAt.isoformat(),
    }
    ann_rooms = ["role:admin"]
    if ann.status == "PUBLISHED":
        ann_rooms.append(f"community:{ann.communityId}" if ann.communityId else "campus:global")
    emit_realtime_sync("admin:announcement_updated", {"announcement": ann_payload}, rooms=ann_rooms)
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
    was_published = ann.status == "PUBLISHED"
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
    ann_payload = {
        "id": ann.id,
        "title": ann.title,
        "content": ann.content,
        "status": ann.status,
        "communityId": ann.communityId,
    }
    ann_rooms = ["role:admin"]
    if ann.status == "PUBLISHED" or was_published:
        target_room = f"community:{ann.communityId}" if ann.communityId else "campus:global"
        ann_rooms.append(target_room)
    payload_out = (
        ann_payload
        if ann.status == "PUBLISHED"
        else {"id": ann.id, "status": ann.status, "communityId": ann.communityId}
    )
    if ann.status == "PUBLISHED":
        emit_realtime_sync("admin:announcement_updated", {"announcement": ann_payload}, rooms=ann_rooms)
    elif was_published:
        emit_realtime_sync("admin:announcement_updated", {"announcement": ann_payload}, rooms=["role:admin"])
        emit_realtime_sync("admin:announcement_updated", {"announcement": payload_out}, rooms=[target_room])
    else:
        emit_realtime_sync("admin:announcement_updated", {"announcement": ann_payload}, rooms=["role:admin"])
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
    invalidate_moderation_keyword_cache()
    return {"ok": True}


def _parse_schedule_dt(raw: str) -> datetime:
    dt = _parse_iso_dt(raw, end_of_day=False)
    if dt is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid scheduledAt ISO datetime.",
        )
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


@router.get("/fun-zone/queue")
def list_fun_zone_queue(db: Session = Depends(get_db)):
    sync_scheduled_fun_zone(db)
    qotds = (
        db.query(DailyQuestion, func.count(DailyQuestionResponse.id))
        .outerjoin(DailyQuestionResponse, DailyQuestionResponse.questionId == DailyQuestion.id)
        .group_by(DailyQuestion.id)
        .order_by(DailyQuestion.createdAt.desc())
        .all()
    )
    battles = (
        db.query(
            CampusBattle,
            func.coalesce(func.sum(case((CampusBattleVote.side == "left", 1), else_=0)), 0),
            func.coalesce(func.sum(case((CampusBattleVote.side == "right", 1), else_=0)), 0),
            func.count(CampusBattleVote.id),
        )
        .outerjoin(CampusBattleVote, CampusBattleVote.battleId == CampusBattle.id)
        .group_by(CampusBattle.id)
        .order_by(CampusBattle.createdAt.desc())
        .all()
    )
    return {
        "qotds": [
            {
                "id": q.id,
                "prompt": q.prompt,
                "isActive": q.isActive,
                "status": "live" if q.isActive else (q.status or "pending"),
                "scheduledAt": q.scheduledAt.isoformat() if q.scheduledAt else None,
                "wentLiveAt": q.wentLiveAt.isoformat() if q.wentLiveAt else None,
                "endedAt": q.endedAt.isoformat() if q.endedAt else None,
                "responseCount": int(resp_count or 0),
                "createdAt": q.createdAt.isoformat(),
            }
            for q, resp_count in qotds
        ],
        "battles": [
            {
                "id": b.id,
                "title": b.title,
                "leftLabel": b.leftLabel,
                "rightLabel": b.rightLabel,
                "isActive": b.isActive,
                "status": "live" if b.isActive else (b.status or "pending"),
                "scheduledAt": b.scheduledAt.isoformat() if b.scheduledAt else None,
                "wentLiveAt": b.wentLiveAt.isoformat() if b.wentLiveAt else None,
                "endedAt": b.endedAt.isoformat() if b.endedAt else None,
                "leftVotes": int(left_votes or 0),
                "rightVotes": int(right_votes or 0),
                "totalVotes": int(total_votes or 0),
                "createdAt": b.createdAt.isoformat(),
            }
            for b, left_votes, right_votes, total_votes in battles
        ],
    }


@router.post("/fun-zone/qotd/{question_id}/activate")
def activate_fun_zone_qotd(
    question_id: str,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    target = (
        db.query(DailyQuestion)
        .options(selectinload(DailyQuestion.suggestedBy))
        .filter(DailyQuestion.id == question_id)
        .first()
    )
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Question not found.")
    activate_qotd_now(db, target)
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="FUN_ZONE_QOTD_ACTIVATED",
            targetId=target.id,
            details=f"Set live QOTD: {target.prompt[:120]}",
        )
    )
    db.commit()
    suggested_by = (
        "Anonymous Student"
        if target.isAnonymous
        else (target.suggestedBy.displayName if target.suggestedBy else "Campus Member")
    )
    q_payload = {
        "id": target.id,
        "prompt": target.prompt,
        "suggestedBy": suggested_by,
        "isActive": target.isActive,
        "status": target.status,
        "wentLiveAt": target.wentLiveAt.isoformat() if target.wentLiveAt else None,
        "createdAt": target.createdAt.isoformat(),
    }
    emit_realtime_sync(
        "fun_zone:item_updated",
        {"kind": "qotd", "action": "activated", "id": target.id, "item": q_payload},
        rooms=["role:admin", "campus:global"],
    )
    return {"question": q_payload}


@router.post("/fun-zone/qotd/{question_id}/schedule")
def schedule_fun_zone_qotd(
    question_id: str,
    body: ScheduleFunZoneRequest,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    target = db.query(DailyQuestion).filter(DailyQuestion.id == question_id).first()
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Question not found.")
    sched_dt = _parse_schedule_dt(body.scheduledAt)
    target.isActive = False
    target.status = "scheduled"
    target.scheduledAt = sched_dt
    target.endedAt = None
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="FUN_ZONE_QOTD_SCHEDULED",
            targetId=target.id,
            details=f"Scheduled QOTD for {sched_dt.isoformat()}: {target.prompt[:100]}",
        )
    )
    db.commit()
    emit_realtime_sync(
        "fun_zone:item_updated",
        {"kind": "qotd", "action": "scheduled", "id": target.id},
        rooms=["role:admin"],
    )
    return {
        "question": {
            "id": target.id,
            "status": target.status,
            "isActive": target.isActive,
            "scheduledAt": target.scheduledAt.isoformat() if target.scheduledAt else None,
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
    deleted_prompt = target.prompt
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
    replacement = _ensure_default_qotd(db, avoid_prompt=deleted_prompt)
    replacement_payload = {
        "id": replacement.id,
        "prompt": replacement.prompt,
        "suggestedBy": _suggested_by_label(bool(replacement.isAnonymous), replacement.suggestedBy),
    }
    emit_realtime_sync(
        "fun_zone:item_updated",
        {"kind": "qotd", "action": "deleted", "id": question_id, "replacement": replacement_payload},
        rooms=["role:admin", "campus:global"],
    )
    return {"ok": True}


@router.post("/fun-zone/battles/{battle_id}/activate")
def activate_fun_zone_battle(
    battle_id: str,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    target = (
        db.query(CampusBattle)
        .options(selectinload(CampusBattle.suggestedBy))
        .filter(CampusBattle.id == battle_id)
        .first()
    )
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Battle not found.")
    activate_battle_now(db, target)
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="FUN_ZONE_BATTLE_ACTIVATED",
            targetId=target.id,
            details=f"Set live Campus Battle: {target.leftLabel} vs {target.rightLabel}",
        )
    )
    db.commit()
    suggested_by = (
        "Anonymous Student"
        if target.isAnonymous
        else (target.suggestedBy.displayName if target.suggestedBy else "Campus Member")
    )
    b_payload = {
        "id": target.id,
        "title": target.title,
        "leftLabel": target.leftLabel,
        "rightLabel": target.rightLabel,
        "suggestedBy": suggested_by,
        "isActive": target.isActive,
        "status": target.status,
        "wentLiveAt": target.wentLiveAt.isoformat() if target.wentLiveAt else None,
        "createdAt": target.createdAt.isoformat(),
    }
    emit_realtime_sync(
        "fun_zone:item_updated",
        {"kind": "battle", "action": "activated", "id": target.id, "item": b_payload},
        rooms=["role:admin", "campus:global"],
    )
    return {"battle": b_payload}


@router.post("/fun-zone/battles/{battle_id}/schedule")
def schedule_fun_zone_battle(
    battle_id: str,
    body: ScheduleFunZoneRequest,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    target = db.query(CampusBattle).filter(CampusBattle.id == battle_id).first()
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Battle not found.")
    sched_dt = _parse_schedule_dt(body.scheduledAt)
    target.isActive = False
    target.status = "scheduled"
    target.scheduledAt = sched_dt
    target.endedAt = None
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="FUN_ZONE_BATTLE_SCHEDULED",
            targetId=target.id,
            details=f"Scheduled Campus Battle for {sched_dt.isoformat()}: {target.leftLabel} vs {target.rightLabel}",
        )
    )
    db.commit()
    emit_realtime_sync(
        "fun_zone:item_updated",
        {"kind": "battle", "action": "scheduled", "id": target.id},
        rooms=["role:admin"],
    )
    return {
        "battle": {
            "id": target.id,
            "status": target.status,
            "isActive": target.isActive,
            "scheduledAt": target.scheduledAt.isoformat() if target.scheduledAt else None,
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
    emit_realtime_sync(
        "fun_zone:item_updated",
        {"kind": "battle", "action": "deleted", "id": battle_id},
        rooms=["role:admin", "campus:global"],
    )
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
    usage_count = (
        0
        if action == "OFFICIAL_HASHTAG_CREATED"
        else (db.query(func.count(PostHashtag.id)).filter(PostHashtag.hashtagId == hashtag.id).scalar() or 0)
    )
    db.commit()
    h_payload = {
        "id": hashtag.id,
        "slug": hashtag.slug,
        "displayName": hashtag.displayName,
        "isOfficial": hashtag.isOfficial,
        "status": hashtag.status,
        "usageCount": int(usage_count),
        "createdAt": hashtag.createdAt.isoformat(),
        "updatedAt": hashtag.updatedAt.isoformat(),
    }
    emit_realtime_sync(
        "hashtag:updated",
        {"action": "created", "hashtag": h_payload},
        rooms=["role:admin", "campus:global"],
    )
    return {"hashtag": h_payload}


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
    usage_count = db.query(func.count(PostHashtag.id)).filter(PostHashtag.hashtagId == hashtag.id).scalar() or 0
    db.commit()
    h_payload = {
        "id": hashtag.id,
        "slug": hashtag.slug,
        "displayName": hashtag.displayName,
        "isOfficial": hashtag.isOfficial,
        "status": hashtag.status,
        "usageCount": int(usage_count),
        "createdAt": hashtag.createdAt.isoformat(),
        "updatedAt": hashtag.updatedAt.isoformat(),
    }
    emit_realtime_sync(
        "hashtag:updated",
        {"action": "updated", "hashtag": h_payload},
        rooms=["role:admin", "campus:global"],
    )
    return {"hashtag": h_payload}


@router.get("/metrics")
def get_runtime_metrics(
    _auth: AuthPayload = Depends(require_roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)),
):
    from app.core.metrics import runtime_metrics
    from app.database.session import get_pool_stats
    from app.integrations.realtime.socketio_server import sio
    from app.integrations.redis_client import check_redis_readiness

    local_sockets = len(list(sio.manager.get_participants("/", None)))
    return {
        "http": runtime_metrics.snapshot(),
        "dbPool": get_pool_stats(),
        "redis": check_redis_readiness(),
        "localSocketConnections": local_sockets,
    }


@router.get("/study-experiences/pending")
def list_pending_study_experiences(
    db: Session = Depends(get_db),
):
    rows = (
        db.query(StudyExperience)
        .filter(StudyExperience.moderationStatus == ModerationStatus.PENDING_REVIEW)
        .order_by(StudyExperience.createdAt.desc(), StudyExperience.id.desc())
        .limit(100)
        .all()
    )
    replies = (
        db.query(StudyExperienceReply)
        .filter(StudyExperienceReply.moderationStatus == ModerationStatus.PENDING_REVIEW)
        .order_by(StudyExperienceReply.createdAt.desc(), StudyExperienceReply.id.desc())
        .limit(100)
        .all()
    )
    return {
        "experiences": [
            {
                "id": e.id,
                "category": e.category,
                "title": e.title,
                "topic": e.topic,
                "content": e.content,
                "isAnonymous": bool(e.isAnonymous),
                "moderationStatus": e.moderationStatus.value,
                "createdAt": e.createdAt.isoformat(),
            }
            for e in rows
        ],
        "replies": [
            {
                "id": r.id,
                "experienceId": r.experienceId,
                "content": r.content,
                "isAnonymous": bool(r.isAnonymous),
                "moderationStatus": r.moderationStatus.value,
                "createdAt": r.createdAt.isoformat(),
            }
            for r in replies
        ],
    }


@router.patch("/study-experiences/{experience_id}/moderate")
def moderate_study_experience(
    experience_id: str,
    body: ModeratePostRequest,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    from app.api.routes.study import _serialize_experience

    exp = db.query(StudyExperience).filter(StudyExperience.id == experience_id).with_for_update().first()
    if exp is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Study experience not found.")

    prev_status = exp.moderationStatus
    new_status = ModerationStatus(body.status)
    if prev_status == new_status:
        return {
            "experience": {"id": exp.id, "moderationStatus": exp.moderationStatus.value},
            "unchanged": True,
        }

    exp.moderationStatus = new_status
    # F01: Synchronize corresponding ModerationLog rows atomically with content transition.
    now_mod = datetime.now(timezone.utc)
    db.query(ModerationLog).filter(
        ModerationLog.contentType == "study_experience",
        ModerationLog.contentId == exp.id,
        ModerationLog.adminDecision == "pending",
    ).update(
        {
            ModerationLog.adminDecision: "approved" if new_status == ModerationStatus.PUBLISHED else "removed_no_strike",
            ModerationLog.finalLabel: 0 if new_status == ModerationStatus.PUBLISHED else 1,
            ModerationLog.reviewedBy: auth.user_id,
            ModerationLog.reviewedAt: now_mod,
        },
        synchronize_session=False,
    )
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action=f"STUDY_EXPERIENCE_{new_status.value}",
            targetId=exp.id,
            details=clean_text(body.reason or f"Moderated study experience to {new_status.value}", max_length=400),
        )
    )
    author = None if exp.isAnonymous else db.query(User).filter(User.id == exp.authorId).first()
    exp_id = exp.id
    author_id = exp.authorId
    db.commit()
    db.refresh(exp)
    public_payload = _serialize_experience(
        exp, viewer_id="", like_count=0, liked_by_me=False, reply_count=0, author=author
    )
    db.close()

    if new_status == ModerationStatus.PUBLISHED and prev_status != ModerationStatus.PUBLISHED:
        emit_realtime_sync(
            "study:experience_created",
            {"id": exp_id, "experience": public_payload},
            rooms=["campus:global"],
        )
        emit_realtime_sync(
            "study:experience_owned",
            {"id": exp_id, "isOwn": True},
            rooms=[f"user:{author_id}"],
        )
    elif new_status == ModerationStatus.REMOVED and prev_status == ModerationStatus.PUBLISHED:
        emit_realtime_sync("study:experience_deleted", {"id": exp_id}, rooms=["campus:global"])

    return {"experience": public_payload, "unchanged": False}


@router.patch("/study-experience-replies/{reply_id}/moderate")
def moderate_study_experience_reply(
    reply_id: str,
    body: ModeratePostRequest,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    reply_ref = db.query(StudyExperienceReply.experienceId).filter(StudyExperienceReply.id == reply_id).first()
    if reply_ref is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Study experience reply not found.")
    parent_exp_id = reply_ref[0]

    # A04: Consistent lock order — lock parent StudyExperience before locking the reply row.
    parent_exp = (
        db.query(StudyExperience)
        .filter(StudyExperience.id == parent_exp_id)
        .with_for_update()
        .first()
    )
    reply = db.query(StudyExperienceReply).filter(StudyExperienceReply.id == reply_id).with_for_update().first()
    if reply is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Study experience reply not found.")

    prev_status = reply.moderationStatus
    new_status = ModerationStatus(body.status)
    if prev_status == new_status:
        return {
            "reply": {"id": reply.id, "experienceId": reply.experienceId, "moderationStatus": reply.moderationStatus.value},
            "unchanged": True,
        }

    # A04: Validate parent existence & visibility BEFORE modifying reply, ModerationLog, or AuditLog.
    if new_status == ModerationStatus.PUBLISHED and (
        parent_exp is None or parent_exp.moderationStatus != ModerationStatus.PUBLISHED
    ):
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cannot approve reply because its parent experience is removed or unavailable.",
        )

    reply.moderationStatus = new_status
    # F01: Synchronize corresponding ModerationLog rows atomically with reply transition.
    now_mod_rep = datetime.now(timezone.utc)
    db.query(ModerationLog).filter(
        ModerationLog.contentType == "study_exp_reply",
        ModerationLog.contentId == reply.id,
        ModerationLog.adminDecision == "pending",
    ).update(
        {
            ModerationLog.adminDecision: "approved" if new_status == ModerationStatus.PUBLISHED else "removed_no_strike",
            ModerationLog.finalLabel: 0 if new_status == ModerationStatus.PUBLISHED else 1,
            ModerationLog.reviewedBy: auth.user_id,
            ModerationLog.reviewedAt: now_mod_rep,
        },
        synchronize_session=False,
    )
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action=f"STUDY_EXPERIENCE_REPLY_{new_status.value}",
            targetId=reply.id,
            details=clean_text(body.reason or f"Moderated study experience reply to {new_status.value}", max_length=400),
        )
    )
    author = None if reply.isAnonymous else db.query(User).filter(User.id == reply.authorId).first()
    reply_id_val = reply.id
    parent_published = parent_exp is not None and parent_exp.moderationStatus == ModerationStatus.PUBLISHED
    db.commit()
    db.refresh(reply)
    public_payload = {
        "id": reply.id,
        "experienceId": reply.experienceId,
        "content": reply.content,
        "isAnonymous": bool(reply.isAnonymous),
        "isOwn": False,
        "moderationStatus": reply.moderationStatus.value,
        "createdAt": reply.createdAt.isoformat(),
        "author": None
        if (reply.isAnonymous or author is None)
        else {
            "id": author.id,
            "displayName": author.displayName,
            "avatarId": author.avatarId,
            "department": author.department,
            "year": author.year,
        },
    }
    db.close()

    if new_status == ModerationStatus.PUBLISHED and prev_status != ModerationStatus.PUBLISHED and parent_published:
        emit_realtime_sync(
            "study:experience_reply_created",
            {"experienceId": parent_exp_id, "reply": public_payload},
            rooms=["campus:global"],
        )
    elif new_status == ModerationStatus.REMOVED and prev_status == ModerationStatus.PUBLISHED:
        emit_realtime_sync(
            "study:experience_reply_deleted",
            {"experienceId": parent_exp_id, "replyId": reply_id_val},
            rooms=["campus:global"],
        )

    return {"reply": public_payload, "unchanged": False}
