from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import Session

from app.core.profile_constants import (
    MAX_INTERESTS,
    SUPPORTED_AVATAR_IDS,
    SUPPORTED_BRANCHES,
    SUPPORTED_INTERESTS,
    SUPPORTED_YEARS,
)
from app.database.session import get_db
from app.integrations.realtime.socketio_server import emit_realtime_sync
from app.models import (
    Appeal,
    Bookmark,
    Comment,
    Community,
    CommunityMember,
    DisplayNameRequest,
    ModerationStatus,
    Notification,
    PinkSlip,
    Post,
    User,
    UserRole,
)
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
    avatarId: str | None = Field(default=None, max_length=32)
    profileSetupState: Literal["completed", "skipped"] | None = None
    interests: list[str] | None = Field(default=None, max_length=15)
    skills: list[str] | None = Field(default=None, max_length=15)
    defaultAnonymous: bool | None = None
    discoverable: bool | None = None


class CreateAppealRequest(BaseModel):
    reason: str = Field(min_length=10, max_length=1000)
    targetType: Literal["POST_REMOVAL", "COMMENT_REMOVAL", "PINK_SLIP", "ACCOUNT_SUSPENSION"] | None = None
    targetId: str | None = Field(default=None, max_length=64)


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
    if "department" in updates:
        cleaned_dept = updates["department"].strip()
        branch_match = next(
            (b for b in SUPPORTED_BRANCHES if b.lower() == cleaned_dept.lower()),
            None,
        )
        if branch_match is None:
            if user.role in (UserRole.ADMIN, UserRole.SUPER_ADMIN) and cleaned_dept.lower() == (user.department or "").strip().lower():
                branch_match = user.department
            else:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Unsupported branch. Supported values: {', '.join(SUPPORTED_BRANCHES)}.",
                )
        updates["department"] = branch_match

    if "year" in updates:
        cleaned_year = updates["year"].strip()
        year_match = next(
            (y for y in SUPPORTED_YEARS if y.lower() == cleaned_year.lower()),
            None,
        )
        if year_match is None:
            if user.role in (UserRole.ADMIN, UserRole.SUPER_ADMIN) and cleaned_year.lower() == (user.year or "").strip().lower():
                year_match = user.year
            else:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Unsupported academic year. Supported values: {', '.join(SUPPORTED_YEARS)}.",
                )
        updates["year"] = year_match

    if "avatarId" in updates:
        raw_val = updates["avatarId"]
        raw_avatar = raw_val.strip() if isinstance(raw_val, str) else ""
        if raw_avatar in ("", "none", "initials"):
            updates["avatarId"] = None
        elif raw_avatar not in SUPPORTED_AVATAR_IDS:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Unsupported avatar identifier.",
            )
        else:
            updates["avatarId"] = raw_avatar

    if "interests" in updates:
        deduped_interests: list[str] = []
        seen_interests: set[str] = set()
        for raw_interest in updates["interests"]:
            cleaned = str(raw_interest).strip()
            if not cleaned:
                continue
            matched = next(
                (item for item in SUPPORTED_INTERESTS if item.lower() == cleaned.lower()),
                None,
            )
            if matched is None:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Unsupported interest '{cleaned}'.",
                )
            if matched not in seen_interests:
                seen_interests.add(matched)
                deduped_interests.append(matched)
        if len(deduped_interests) > MAX_INTERESTS:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Select at most {MAX_INTERESTS} interests.",
            )
        updates["interests"] = deduped_interests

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

    from app.api.routes.auth import _serialize_self_user

    db.commit()
    try:
        from app.services.feed_cache import invalidate_all_content_fragments
        invalidate_all_content_fragments(db)
    except Exception:
        pass
    emit_realtime_sync(
        "user:profile_updated",
        {
            "user": {
                "id": user.id,
                "displayName": user.displayName,
                "avatarId": user.avatarId,
                "department": user.department,
                "year": user.year,
            }
        },
        rooms=["campus:global"],
    )
    return {"user": _serialize_self_user(user)}


@router.get("/me/stats")
def get_my_profile_stats(
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from sqlalchemy import select as _select
    from app.services.saved_posts import published_visible

    my_posts_sq = (
        _select(func.count(Post.id))
        .where(
            Post.authorId == auth.user_id,
            Post.moderationStatus != ModerationStatus.REMOVED,
        )
        .scalar_subquery()
    )
    archived_sq = (
        _select(func.count(Post.id))
        .where(
            Post.authorId == auth.user_id,
            Post.moderationStatus != ModerationStatus.REMOVED,
            Post.isArchived.is_(True),
        )
        .scalar_subquery()
    )
    saved_sq = (
        _select(func.count(Bookmark.id))
        .join(Post, Bookmark.postId == Post.id)
        .where(
            Bookmark.userId == auth.user_id,
            published_visible(auth),
        )
        .scalar_subquery()
    )
    row = db.execute(_select(my_posts_sq, archived_sq, saved_sq)).first()
    my_posts_count = int(row[0] or 0) if row else 0
    archived_count = int(row[1] or 0) if row else 0
    saved_count = int(row[2] or 0) if row else 0
    return {
        "stats": {
            "myPostsCount": my_posts_count,
            "archivedCount": archived_count,
            "savedCount": saved_count,
        }
    }


@router.get("/me/posts")
def list_my_profile_posts(
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=20, ge=1, le=50),
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from app.api.routes.posts import (
        _load_comments_for_posts,
        _load_reactions_for_posts,
        _post_batch_load_options,
        _serialize_post,
        load_post_viewer_context,
    )
    from app.services.media_attachments import load_attachments_map

    offset = (page - 1) * limit
    base_q = db.query(Post).filter(
        Post.authorId == auth.user_id,
        Post.moderationStatus != ModerationStatus.REMOVED,
    )
    total = int(base_q.with_entities(func.count(Post.id)).scalar() or 0)
    rows = (
        base_q.options(*_post_batch_load_options())
        .order_by(Post.createdAt.desc(), Post.id.desc())
        .offset(offset)
        .limit(limit + 1)
        .all()
    )
    has_more = len(rows) > limit
    rows = rows[:limit]
    post_ids = [p.id for p in rows]
    post_att_map = load_attachments_map(db, "post", post_ids)
    reactions_by_post = _load_reactions_for_posts(db, post_ids)
    comments_by_post, comment_likes_map = _load_comments_for_posts(
        db, post_ids, auth.user_id
    )
    bookmarked_ids, poll_counts_map, user_poll_votes_map = load_post_viewer_context(
        db, rows, auth.user_id
    )
    return {
        "posts": [
            _serialize_post(
                p,
                auth.user_id,
                post_attachments=post_att_map.get(p.id, []),
                bookmarked_post_ids=bookmarked_ids,
                poll_counts_map=poll_counts_map,
                user_poll_votes_map=user_poll_votes_map,
                preloaded_comments=comments_by_post.get(p.id, []),
                comment_likes_map=comment_likes_map,
                preloaded_reactions=reactions_by_post.get(p.id, []),
            )
            for p in rows
        ],
        "page": page,
        "limit": limit,
        "total": total,
        "hasMore": has_more,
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
        .order_by(Notification.createdAt.desc(), Notification.id.desc())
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


_NOTIFICATION_BATCH_SIZE = 500


def _emit_user_notification_sync(user_id: str, event: str, notification_ids: list[str], *, bulk: bool) -> None:
    """Emit notification state change to the owner's private room after DB commit."""
    if not notification_ids:
        return
    # Avoid oversized Socket.IO frames on huge inboxes; client falls back to bounded reconciliation.
    payload: dict[str, object] = (
        {
            "bulk": True,
            "truncated": True,
            "committedAt": datetime.now(timezone.utc).isoformat(),
        }
        if len(notification_ids) > _NOTIFICATION_BATCH_SIZE
        else {"notificationIds": notification_ids, "bulk": bulk}
    )
    try:
        emit_realtime_sync(
            event,
            payload,
            rooms=[f"user:{user_id}"],
        )
    except Exception:
        # Realtime delivery failure must never reverse a committed DB state change.
        pass


@router.patch("/notifications/{notification_id}/read")
def mark_notification_read(
    notification_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    updated = (
        db.query(Notification)
        .filter(
            Notification.id == notification_id,
            Notification.userId == auth.user_id,
        )
        .update({"read": True}, synchronize_session=False)
    )
    db.commit()
    affected = [notification_id] if updated else []
    _emit_user_notification_sync(auth.user_id, "notification:read", affected, bulk=False)
    return {"ok": True, "notificationIds": affected}


@router.post("/notifications/read-all")
def mark_all_notifications_read(
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Set-based single-round-trip mark-all-read on PostgreSQL (with SQLite compatibility)."""
    bind = db.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        from sqlalchemy import text as _text
        rows = db.execute(
            _text(
                'UPDATE "Notification" SET read = true '
                'WHERE "userId" = :uid AND read = false RETURNING id'
            ),
            {"uid": auth.user_id},
        ).fetchall()
        affected_ids = [r[0] for r in rows]
        db.commit()
    else:
        affected_ids = [
            row[0]
            for row in db.query(Notification.id)
            .filter(
                Notification.userId == auth.user_id,
                Notification.read.is_(False),
            )
            .all()
        ]
        for i in range(0, len(affected_ids), _NOTIFICATION_BATCH_SIZE):
            chunk = affected_ids[i : i + _NOTIFICATION_BATCH_SIZE]
            db.query(Notification).filter(
                Notification.id.in_(chunk),
                Notification.userId == auth.user_id,
            ).update({"read": True}, synchronize_session=False)
        db.commit()
    _emit_user_notification_sync(auth.user_id, "notification:read", affected_ids, bulk=True)
    return {"ok": True, "notificationIds": affected_ids}


@router.delete("/notifications/{notification_id}")
def delete_notification(
    notification_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    deleted = (
        db.query(Notification)
        .filter(
            Notification.id == notification_id,
            Notification.userId == auth.user_id,
        )
        .delete(synchronize_session=False)
    )
    db.commit()
    affected = [notification_id] if deleted else []
    _emit_user_notification_sync(auth.user_id, "notification:deleted", affected, bulk=False)
    return {"ok": True, "notificationIds": affected}


@router.delete("/notifications")
def clear_all_notifications(
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Set-based single-round-trip clear-all on PostgreSQL (with SQLite compatibility)."""
    bind = db.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        from sqlalchemy import text as _text
        rows = db.execute(
            _text('DELETE FROM "Notification" WHERE "userId" = :uid RETURNING id'),
            {"uid": auth.user_id},
        ).fetchall()
        deleted_ids = [r[0] for r in rows]
        db.commit()
    else:
        deleted_ids = [
            row[0]
            for row in db.query(Notification.id)
            .filter(Notification.userId == auth.user_id)
            .all()
        ]
        for i in range(0, len(deleted_ids), _NOTIFICATION_BATCH_SIZE):
            chunk = deleted_ids[i : i + _NOTIFICATION_BATCH_SIZE]
            db.query(Notification).filter(
                Notification.id.in_(chunk),
                Notification.userId == auth.user_id,
            ).delete(synchronize_session=False)
        db.commit()
    _emit_user_notification_sync(auth.user_id, "notification:deleted", deleted_ids, bulk=True)
    return {"ok": True, "notificationIds": deleted_ids}


@router.post("/appeals", status_code=status.HTTP_201_CREATED)
def submit_appeal(
    body: CreateAppealRequest,
    auth: AuthPayload = Depends(get_current_user_allow_suspended),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == auth.user_id).first()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    target_type = body.targetType
    target_id = body.targetId.strip() if body.targetId else None

    if (target_type is None) != (target_id is None):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Both targetType and targetId are required for action-linked appeals.",
        )

    if target_type is None and user.isSuspended:
        target_type = "ACCOUNT_SUSPENSION"
        target_id = user.id

    if target_type is not None and target_id is not None:
        if target_type == "ACCOUNT_SUSPENSION":
            if target_id != auth.user_id:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You can only appeal your own suspension.")
            if not user.isSuspended:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Your account is not suspended.")
        elif target_type == "PINK_SLIP":
            slip = db.query(PinkSlip).filter(PinkSlip.id == target_id).first()
            if slip is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pink slip not found.")
            if slip.userId != auth.user_id:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You can only appeal your own pink slip.")
            if slip.status != "ACTIVE":
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only active pink slips can be appealed.")
        elif target_type == "POST_REMOVAL":
            post = db.query(Post).filter(Post.id == target_id).first()
            if post is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found.")
            if post.authorId != auth.user_id:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You can only appeal your own post.")
            if post.moderationStatus != ModerationStatus.REMOVED:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only removed posts are eligible for appeal.")
        elif target_type == "COMMENT_REMOVAL":
            comment = db.query(Comment).filter(Comment.id == target_id).first()
            if comment is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Comment not found.")
            if comment.authorId != auth.user_id:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You can only appeal your own comment.")
            if comment.moderationStatus != ModerationStatus.REMOVED:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only removed comments are eligible for appeal.")

        duplicate = (
            db.query(Appeal)
            .filter(
                Appeal.userId == auth.user_id,
                Appeal.targetType == target_type,
                Appeal.targetId == target_id,
                Appeal.status == "Pending",
            )
            .first()
        )
        if duplicate is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A pending appeal already exists for this moderation decision.",
            )

    appeal = Appeal(
        userId=auth.user_id,
        targetType=target_type,
        targetId=target_id,
        reason=require_text(body.reason, max_length=1000),
    )
    db.add(appeal)
    db.commit()
    db.refresh(appeal)
    return {
        "appeal": {
            "id": appeal.id,
            "userId": appeal.userId,
            "targetType": appeal.targetType,
            "targetId": appeal.targetId,
            "reason": appeal.reason,
            "status": appeal.status,
            "decisionReason": appeal.decisionReason,
            "reviewedAt": appeal.reviewedAt.isoformat() if appeal.reviewedAt else None,
            "createdAt": appeal.createdAt.isoformat(),
        }
    }


@router.get("/appeals/eligible")
def list_eligible_appeals(
    auth: AuthPayload = Depends(get_current_user_allow_suspended),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == auth.user_id).first()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    my_appeals = (
        db.query(Appeal)
        .filter(Appeal.userId == auth.user_id)
        .order_by(Appeal.createdAt.desc())
        .limit(50)
        .all()
    )
    pending_keys = {
        (a.targetType, a.targetId)
        for a in my_appeals
        if a.status == "Pending" and a.targetType and a.targetId
    }

    eligible: list[dict] = []
    if user.isSuspended:
        eligible.append(
            {
                "targetType": "ACCOUNT_SUSPENSION",
                "targetId": user.id,
                "title": "Account Suspension",
                "detail": "Your account is currently suspended.",
                "createdAt": user.updatedAt.isoformat(),
                "hasPendingAppeal": ("ACCOUNT_SUSPENSION", user.id) in pending_keys,
            }
        )

    active_slips = (
        db.query(PinkSlip)
        .filter(PinkSlip.userId == auth.user_id, PinkSlip.status == "ACTIVE")
        .order_by(PinkSlip.createdAt.desc())
        .limit(20)
        .all()
    )
    for slip in active_slips:
        eligible.append(
            {
                "targetType": "PINK_SLIP",
                "targetId": slip.id,
                "title": f"Pink Slip #{slip.slipNumber}",
                "detail": slip.reason,
                "createdAt": slip.createdAt.isoformat(),
                "hasPendingAppeal": ("PINK_SLIP", slip.id) in pending_keys,
            }
        )

    removed_posts = (
        db.query(Post)
        .filter(Post.authorId == auth.user_id, Post.moderationStatus == ModerationStatus.REMOVED)
        .order_by(Post.updatedAt.desc())
        .limit(20)
        .all()
    )
    for post in removed_posts:
        preview = (post.title or post.content or "")[:100]
        eligible.append(
            {
                "targetType": "POST_REMOVAL",
                "targetId": post.id,
                "title": "Post Removed",
                "detail": preview,
                "createdAt": post.updatedAt.isoformat(),
                "hasPendingAppeal": ("POST_REMOVAL", post.id) in pending_keys,
            }
        )

    removed_comments = (
        db.query(Comment)
        .filter(Comment.authorId == auth.user_id, Comment.moderationStatus == ModerationStatus.REMOVED)
        .order_by(Comment.updatedAt.desc())
        .limit(20)
        .all()
    )
    for comment in removed_comments:
        eligible.append(
            {
                "targetType": "COMMENT_REMOVAL",
                "targetId": comment.id,
                "title": "Comment Removed",
                "detail": (comment.content or "")[:100],
                "createdAt": comment.updatedAt.isoformat(),
                "hasPendingAppeal": ("COMMENT_REMOVAL", comment.id) in pending_keys,
            }
        )

    return {
        "eligibleActions": eligible,
        "appeals": [
            {
                "id": a.id,
                "targetType": a.targetType,
                "targetId": a.targetId,
                "reason": a.reason,
                "status": a.status,
                "decisionReason": a.decisionReason,
                "reviewedAt": a.reviewedAt.isoformat() if a.reviewedAt else None,
                "createdAt": a.createdAt.isoformat(),
            }
            for a in my_appeals
        ],
    }


@router.get("/search")
def search_public_students(
    q: str = Query(default="", max_length=100),
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    query = db.query(
        User.id,
        User.displayName,
        User.handle,
        User.department,
        User.year,
        User.avatarId,
    ).filter(
        User.discoverable.is_(True),
        User.isSuspended.is_(False),
        User.onboardingCompleted.is_(True),
    )
    term = q.strip()
    if term:
        escaped = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        like = f"%{escaped}%"
        query = query.filter(
            or_(
                User.displayName.ilike(like, escape="\\"),
                User.handle.ilike(like, escape="\\"),
                User.department.ilike(like, escape="\\"),
            )
        )
    rows = query.order_by(User.displayName.asc()).limit(30).all()
    return {
        "students": [
            {
                "id": u.id,
                "displayName": u.displayName,
                "handle": u.handle,
                "department": u.department,
                "year": u.year,
                "avatarId": u.avatarId,
            }
            for u in rows
        ]
    }


@router.get("/{user_id}/public")
def get_public_student_profile(
    user_id: str,
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=10, ge=1, le=50),
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from app.api.routes.posts import (
        _apply_global_visibility_filter,
        _load_comments_for_posts,
        _load_reactions_for_posts,
        _post_batch_load_options,
        _serialize_post,
        load_post_viewer_context,
    )
    from app.services.media_attachments import load_attachments_map

    target = db.query(User).filter(User.id == user_id).first()
    if target is None or target.isSuspended:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Student not found.")

    if target.id != auth.user_id and not target.discoverable:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This student profile is private.",
        )

    q = (
        db.query(Post)
        .filter(
            Post.authorId == target.id,
            Post.isAnonymous.is_(False),
            Post.isArchived.is_(False),
            Post.moderationStatus == ModerationStatus.PUBLISHED,
        )
    )
    q = _apply_global_visibility_filter(q, auth)

    offset = (page - 1) * limit
    rows = (
        q.options(*_post_batch_load_options())
        .order_by(Post.createdAt.desc(), Post.id.desc())
        .offset(offset)
        .limit(limit + 1)
        .all()
    )
    has_more = len(rows) > limit
    rows = rows[:limit]

    post_ids = [p.id for p in rows]
    post_att_map = load_attachments_map(db, "post", post_ids)
    reactions_by_post = _load_reactions_for_posts(db, post_ids)
    comments_by_post, comment_likes_map = _load_comments_for_posts(
        db, post_ids, auth.user_id
    )
    bookmarked_ids, poll_counts_map, user_poll_votes_map = load_post_viewer_context(
        db, rows, auth.user_id
    )
    return {
        "profile": {
            "id": target.id,
            "displayName": target.displayName,
            "handle": target.handle,
            "department": target.department,
            "year": target.year,
            "avatarId": target.avatarId,
            "discoverable": target.discoverable,
        },
        "posts": [
            _serialize_post(
                p,
                auth.user_id,
                post_attachments=post_att_map.get(p.id, []),
                bookmarked_post_ids=bookmarked_ids,
                poll_counts_map=poll_counts_map,
                user_poll_votes_map=user_poll_votes_map,
                preloaded_comments=comments_by_post.get(p.id, []),
                comment_likes_map=comment_likes_map,
                preloaded_reactions=reactions_by_post.get(p.id, []),
            )
            for p in rows
        ],
        "page": page,
        "limit": limit,
        "hasMore": has_more,
    }
