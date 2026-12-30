import logging

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import and_, func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.database.session import get_db
from app.integrations.realtime.socketio_server import (
    emit_realtime_sync,
    revoke_user_community_room,
    run_async_from_thread,
)
from app.middleware.rate_limit import content_write_rate_limiter
from app.models import (
    AuditLog,
    Community,
    CommunityCategory,
    CommunityMember,
    CommunityMessage,
    ModerationStatus,
    Post,
    User,
    UserRole,
)
from app.moderation.pipeline import moderation_pipeline
from app.security.jwt import AuthPayload
from app.security.rbac import get_current_user, require_roles
from app.security.sanitize import clean_name, clean_text, require_text
from app.services.feed_cache import invalidate_user_joined_communities
from app.services.media_attachments import (
    MAX_ATTACHMENTS_PER_ITEM,
    attach_media_assets,
    load_attachments_map,
    serialize_media_asset,
    validate_and_claim_media_ids,
)
from app.services.media_cleanup import execute_media_cleanup, prepare_media_cleanup

router = APIRouter(prefix="/api/communities", tags=["Communities"])

VALID_VISIBILITIES = {"PUBLIC", "PRIVATE"}
VALID_COMMUNITY_ROLES = {"COMMUNITY_OWNER", "COMMUNITY_MODERATOR", "MEMBER"}


class CreateCommunityRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    description: str = Field(min_length=5, max_length=800)
    category: CommunityCategory
    visibility: str = Field(default="PUBLIC", max_length=20)
    purpose: str = Field(default="", max_length=800)
    rules: list[str] | None = Field(default=None, max_length=20)
    department: str | None = Field(default=None, max_length=80)
    hostel: str | None = Field(default=None, max_length=80)
    clubType: str | None = Field(default=None, max_length=80)
    interestTags: list[str] = Field(default_factory=list, max_length=15)
    logoUrl: str | None = Field(default=None, max_length=500)
    coverUrl: str | None = Field(default=None, max_length=500)
    isActive: bool = True

    @field_validator("visibility")
    @classmethod
    def _check_visibility(cls, v: str) -> str:
        norm = v.strip().upper()
        if norm not in VALID_VISIBILITIES:
            raise ValueError("Visibility must be PUBLIC or PRIVATE.")
        return norm


class UpdateCommunityRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    description: str | None = Field(default=None, min_length=5, max_length=800)
    category: CommunityCategory | None = None
    visibility: str | None = Field(default=None, max_length=20)
    purpose: str | None = Field(default=None, min_length=3, max_length=800)
    rules: list[str] | None = Field(default=None, min_length=1, max_length=20)
    department: str | None = Field(default=None, max_length=80)
    hostel: str | None = Field(default=None, max_length=80)
    clubType: str | None = Field(default=None, max_length=80)
    interestTags: list[str] | None = Field(default=None, max_length=15)
    logoUrl: str | None = Field(default=None, max_length=500)
    coverUrl: str | None = Field(default=None, max_length=500)
    isActive: bool | None = None
    isArchived: bool | None = None

    @field_validator("visibility")
    @classmethod
    def _check_visibility(cls, v: str | None) -> str | None:
        if v is None:
            return None
        norm = v.strip().upper()
        if norm not in VALID_VISIBILITIES:
            raise ValueError("Visibility must be PUBLIC or PRIVATE.")
        return norm


class UpdateMemberRequest(BaseModel):
    role: str | None = Field(default=None, max_length=30)
    status: str | None = Field(default=None, max_length=20)

    @field_validator("role")
    @classmethod
    def _check_role(cls, v: str | None) -> str | None:
        if v is None:
            return None
        norm = v.strip().upper()
        if norm not in VALID_COMMUNITY_ROLES:
            raise ValueError("Role must be COMMUNITY_OWNER, COMMUNITY_MODERATOR, or MEMBER.")
        return norm

    @field_validator("status")
    @classmethod
    def _check_status(cls, v: str | None) -> str | None:
        if v is None:
            return None
        norm = v.strip().upper()
        if norm not in {"JOINED", "PENDING"}:
            raise ValueError("Status must be JOINED or PENDING.")
        return norm


class CreateAnnouncementRequest(BaseModel):
    title: str = Field(min_length=2, max_length=180)
    content: str = Field(min_length=2, max_length=4000)


class SendMessageRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    isAnonymous: bool = False
    imageUrl: str | None = None
    mediaIds: list[str] = Field(default_factory=list, max_length=MAX_ATTACHMENTS_PER_ITEM)
    fileName: str | None = Field(default=None, max_length=180)
    replyToId: str | None = None
    clientMessageId: str | None = Field(default=None, min_length=8, max_length=80)

    @field_validator("clientMessageId", mode="before")
    @classmethod
    def _normalize_client_msg_id(cls, v: object) -> str | None:
        if v is None:
            return None
        if not isinstance(v, str):
            raise ValueError("clientMessageId must be a string")
        cleaned = v.strip()
        return cleaned or None


class ReactMessageRequest(BaseModel):
    emoji: str = Field(default="👍", max_length=8)


def _is_portal_admin(role: UserRole) -> bool:
    return role in {UserRole.ADMIN, UserRole.SUPER_ADMIN}


def _is_portal_staff(role: UserRole) -> bool:
    # Only global ADMIN / SUPER_ADMIN have cross-community portal bypass.
    # MODERATOR must be explicitly assigned to a community via CommunityMember.
    return role in {UserRole.ADMIN, UserRole.SUPER_ADMIN}


def _safe_member_payload(member: CommunityMember) -> dict:
    u = member.user
    return {
        "id": u.id,
        "displayName": u.displayName,
        "handle": u.handle,
        "department": u.department,
        "year": u.year,
        "role": member.role,
        "status": member.status,
        "joinedAt": member.joinedAt.isoformat(),
    }


def _serialize_community_summary(
    c: Community,
    member_count: int,
    my_membership: CommunityMember | None,
) -> dict:
    membership_status = my_membership.status if my_membership else "NOT_JOINED"
    return {
        "id": c.id,
        "name": c.name,
        "description": c.description,
        "category": c.category.value.lower(),
        "visibility": c.visibility,
        "purpose": c.purpose,
        "department": c.department,
        "hostel": c.hostel,
        "clubType": c.clubType,
        "interestTags": c.interestTags or [],
        "logoUrl": c.logoUrl,
        "coverUrl": c.coverUrl,
        "isActive": c.isActive,
        "isArchived": c.isArchived,
        "memberCount": int(member_count or 0),
        "isJoined": membership_status == "JOINED",
        "membershipStatus": membership_status,
        "myRole": my_membership.role if my_membership and membership_status == "JOINED" else None,
        "rules": c.rules or [],
    }


@router.get("")
def list_communities(
    category: str | None = Query(default=None, max_length=30),
    joinedOnly: bool = Query(default=False),
    includeInactive: bool = Query(default=False),
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=100, ge=1, le=100),
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    member_counts = (
        db.query(
            CommunityMember.communityId.label("community_id"),
            func.count(CommunityMember.id).label("cnt"),
        )
        .filter(CommunityMember.status == "JOINED")
        .group_by(CommunityMember.communityId)
        .subquery()
    )

    q = db.query(Community, func.coalesce(member_counts.c.cnt, 0).label("member_count")).outerjoin(
        member_counts, Community.id == member_counts.c.community_id
    )

    if not (includeInactive and _is_portal_admin(auth.role)):
        q = q.filter(Community.isActive.is_(True), Community.isArchived.is_(False))

    if category:
        cat_norm = category.strip().upper()
        try:
            cat_enum = CommunityCategory(cat_norm)
        except ValueError:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid community category.")
        q = q.filter(Community.category == cat_enum)

    if joinedOnly:
        q = q.join(
            CommunityMember,
            (CommunityMember.communityId == Community.id)
            & (CommunityMember.userId == auth.user_id)
            & (CommunityMember.status == "JOINED"),
        )

    rows = (
        q.order_by(func.coalesce(member_counts.c.cnt, 0).desc(), Community.name.asc())
        .offset((page - 1) * limit)
        .limit(limit)
        .all()
    )

    comm_ids = [c.id for c, _cnt in rows]
    my_memberships: dict[str, CommunityMember] = {}
    if comm_ids:
        m_rows = (
            db.query(CommunityMember)
            .filter(
                CommunityMember.userId == auth.user_id,
                CommunityMember.communityId.in_(comm_ids),
            )
            .all()
        )
        my_memberships = {m.communityId: m for m in m_rows}

    return {
        "communities": [
            _serialize_community_summary(c, cnt, my_memberships.get(c.id))
            for c, cnt in rows
        ],
        "page": page,
        "limit": limit,
    }


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_roles(UserRole.ADMIN, UserRole.SUPER_ADMIN))],
)
def create_community(
    body: CreateCommunityRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    name = clean_name(body.name, max_length=120)
    if db.query(Community.id).filter(func.lower(Community.name) == name.lower()).first():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A community with this name already exists.",
        )

    rules = [clean_text(r, max_length=240) for r in (body.rules or []) if r.strip()]
    if not rules:
        rules = ["Be respectful to all SRM AP students."]

    purpose_raw = body.purpose.strip() or body.description.strip()

    comm = Community(
        name=name,
        description=require_text(body.description, max_length=800, multiline=True),
        category=body.category,
        visibility=body.visibility,
        purpose=require_text(purpose_raw, max_length=800, multiline=True),
        department=clean_name(body.department, max_length=80) if body.department else None,
        hostel=clean_name(body.hostel, max_length=80) if body.hostel else None,
        clubType=clean_name(body.clubType, max_length=80) if body.clubType else None,
        interestTags=[
            clean_name(t.lstrip("#"), max_length=30, allow_empty=True).lower()
            for t in body.interestTags
            if t.strip()
        ],
        logoUrl=body.logoUrl.strip() if body.logoUrl else None,
        coverUrl=body.coverUrl.strip() if body.coverUrl else None,
        rules=rules,
        isActive=body.isActive,
        isArchived=False,
    )
    db.add(comm)
    db.flush()
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="COMMUNITY_CREATED",
            targetId=comm.id,
            details=f"Created {comm.category.value} community '{comm.name}' ({comm.visibility})",
        )
    )
    db.commit()
    try:
        from app.services.feed_cache import invalidate_all_content_fragments, invalidate_global_for_you_pool
        invalidate_all_content_fragments(db)
        invalidate_global_for_you_pool(db)
    except Exception:
        pass
    db.refresh(comm)
    payload = _serialize_community_summary(comm, 0, None)
    if comm.isActive and not comm.isArchived:
        emit_realtime_sync(
            "community:created",
            {"community": payload},
            rooms=["campus:global"],
        )
    return {"community": payload}


@router.patch(
    "/{community_id}",
    dependencies=[Depends(require_roles(UserRole.ADMIN, UserRole.SUPER_ADMIN))],
)
def update_community(
    community_id: str,
    body: UpdateCommunityRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    comm = db.query(Community).filter(Community.id == community_id).first()
    if comm is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Community not found.")

    if body.name is not None:
        comm.name = clean_name(body.name, max_length=120)
    if body.description is not None:
        comm.description = require_text(body.description, max_length=800, multiline=True)
    if body.category is not None:
        comm.category = body.category
    if body.visibility is not None:
        comm.visibility = body.visibility
    if body.purpose is not None:
        comm.purpose = require_text(body.purpose, max_length=800, multiline=True)
    if body.rules is not None:
        comm.rules = [clean_text(r, max_length=240) for r in body.rules if r.strip()]
    if body.department is not None:
        comm.department = clean_name(body.department, max_length=80) if body.department else None
    if body.hostel is not None:
        comm.hostel = clean_name(body.hostel, max_length=80) if body.hostel else None
    if body.clubType is not None:
        comm.clubType = clean_name(body.clubType, max_length=80) if body.clubType else None
    if body.interestTags is not None:
        comm.interestTags = [
            clean_name(t.lstrip("#"), max_length=30, allow_empty=True).lower()
            for t in body.interestTags
            if t.strip()
        ]
    if body.logoUrl is not None:
        comm.logoUrl = body.logoUrl.strip() or None
    if body.coverUrl is not None:
        comm.coverUrl = body.coverUrl.strip() or None
    if body.isActive is not None:
        comm.isActive = body.isActive
    if body.isArchived is not None:
        comm.isArchived = body.isArchived
        if body.isArchived:
            comm.isActive = False

    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="COMMUNITY_UPDATED",
            targetId=comm.id,
            details=f"Updated community '{comm.name}' (active={comm.isActive}, archived={comm.isArchived})",
        )
    )
    db.commit()
    try:
        from app.services.feed_cache import invalidate_all_content_fragments, invalidate_global_for_you_pool
        invalidate_all_content_fragments(db)
        invalidate_global_for_you_pool(db)
    except Exception:
        pass
    db.refresh(comm)

    member_count = (
        db.query(func.count(CommunityMember.id))
        .filter(CommunityMember.communityId == comm.id, CommunityMember.status == "JOINED")
        .scalar()
        or 0
    )
    my_m = (
        db.query(CommunityMember)
        .filter(CommunityMember.communityId == comm.id, CommunityMember.userId == auth.user_id)
        .first()
    )
    summary = _serialize_community_summary(comm, member_count, my_m)
    emit_realtime_sync(
        "community:updated",
        {"community": _serialize_community_summary(comm, member_count, None)},
        rooms=["campus:global"],
    )
    return {"community": summary}


@router.get("/{community_id}")
def get_community(
    community_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    comm = db.query(Community).filter(Community.id == community_id).first()
    if comm is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Community not found.")

    if (not comm.isActive or comm.isArchived) and not _is_portal_admin(auth.role):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Community is unavailable.")

    my_membership = (
        db.query(CommunityMember)
        .filter(
            CommunityMember.communityId == comm.id,
            CommunityMember.userId == auth.user_id,
        )
        .first()
    )
    is_joined = bool(my_membership and my_membership.status == "JOINED")

    if comm.visibility == "PRIVATE" and not is_joined and not _is_portal_staff(auth.role):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Private community content is restricted to approved members.",
        )

    member_count = (
        db.query(func.count(CommunityMember.id))
        .filter(
            CommunityMember.communityId == comm.id,
            CommunityMember.status == "JOINED",
        )
        .scalar()
        or 0
    )
    manager_rows = (
        db.query(CommunityMember)
        .filter(
            CommunityMember.communityId == comm.id,
            CommunityMember.status == "JOINED",
            CommunityMember.role.in_(("COMMUNITY_OWNER", "COMMUNITY_MODERATOR")),
        )
        .options(selectinload(CommunityMember.user))
        .all()
    )
    managers = [_safe_member_payload(m) for m in manager_rows]

    member_rows = (
        db.query(CommunityMember)
        .filter(
            CommunityMember.communityId == comm.id,
            CommunityMember.status == "JOINED",
        )
        .options(selectinload(CommunityMember.user))
        .order_by(CommunityMember.joinedAt.asc())
        .limit(100)
        .all()
    )

    from app.api.routes.posts import (
        _load_comments_for_posts,
        _load_reactions_for_posts,
        _post_batch_load_options,
        _serialize_post,
        load_post_viewer_context,
    )
    from app.services.media_attachments import load_attachments_map

    posts_q = (
        db.query(Post)
        .filter(
            Post.communityId == comm.id,
            Post.moderationStatus == ModerationStatus.PUBLISHED,
            Post.isArchived.is_(False),
        )
    )
    if not is_joined and not _is_portal_staff(auth.role):
        posts_q = posts_q.filter(Post.isSharedToCampus.is_(True))

    posts_rows = (
        posts_q.order_by(Post.createdAt.desc())
        .limit(50)
        .options(*_post_batch_load_options())
        .all()
    )

    post_ids = [p.id for p in posts_rows]
    post_att_map = load_attachments_map(db, "post", post_ids)
    reactions_by_post = _load_reactions_for_posts(db, post_ids)
    comments_by_post, comment_likes_map = _load_comments_for_posts(db, post_ids, auth.user_id)
    bookmarked_ids, poll_counts_map, user_poll_votes_map = load_post_viewer_context(
        db, posts_rows, auth.user_id
    )
    announcements = [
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
        for p in posts_rows
        if p.isAnnouncement
    ]
    regular_posts = [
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
        for p in posts_rows
        if not p.isAnnouncement
    ]

    base = _serialize_community_summary(comm, int(member_count), my_membership)
    return JSONResponse(
        content={
            "community": {
                **base,
                "postCount": len(posts_rows),
                "managers": managers,
                "members": [_safe_member_payload(m) for m in member_rows],
                "announcements": announcements,
                "posts": regular_posts,
            }
        }
    )


@router.post("/{community_id}/join")
def join_community(
    community_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    comm = db.query(Community).filter(Community.id == community_id).first()
    if comm is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Community not found.")
    if not comm.isActive or comm.isArchived:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Inactive or archived communities cannot be joined.",
        )

    existing = (
        db.query(CommunityMember)
        .filter(
            CommunityMember.userId == auth.user_id,
            CommunityMember.communityId == community_id,
        )
        .first()
    )
    if existing:
        # Idempotent join: NEVER silently leave an already-joined community.
        return {
            "joined": existing.status == "JOINED",
            "membershipStatus": existing.status,
        }

    next_status = "PENDING" if comm.visibility == "PRIVATE" else "JOINED"
    db.add(
        CommunityMember(
            userId=auth.user_id,
            communityId=community_id,
            role="MEMBER",
            status=next_status,
            isModerator=False,
        )
    )
    db.commit()
    invalidate_user_joined_communities(auth.user_id)
    return {
        "joined": next_status == "JOINED",
        "membershipStatus": next_status,
    }


@router.post("/{community_id}/leave")
@router.delete("/{community_id}/join")
def leave_community(
    community_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    existing = (
        db.query(CommunityMember)
        .filter(
            CommunityMember.userId == auth.user_id,
            CommunityMember.communityId == community_id,
        )
        .first()
    )
    if existing:
        db.delete(existing)
        db.commit()
        invalidate_user_joined_communities(auth.user_id)
    run_async_from_thread(revoke_user_community_room, auth.user_id, community_id)
    return {"joined": False, "membershipStatus": "NOT_JOINED"}


def _require_community_access(db: Session, community_id: str, auth: AuthPayload) -> Community:
    row = (
        db.query(Community, CommunityMember.id)
        .outerjoin(
            CommunityMember,
            and_(
                CommunityMember.communityId == Community.id,
                CommunityMember.userId == auth.user_id,
                CommunityMember.status == "JOINED",
            ),
        )
        .filter(Community.id == community_id)
        .first()
    )
    comm = row[0] if row else None
    member_id = row[1] if row else None
    if comm is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Community not found.")
    if (not comm.isActive or comm.isArchived) and not _is_portal_admin(auth.role):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Community is inactive.")
    if not _is_portal_staff(auth.role) and member_id is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Join this community first.",
        )
    return comm


def _require_community_manager(db: Session, community_id: str, auth: AuthPayload) -> Community:
    comm = db.query(Community).filter(Community.id == community_id).first()
    if comm is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Community not found.")
    if _is_portal_admin(auth.role):
        return comm
    membership = (
        db.query(CommunityMember)
        .filter(
            CommunityMember.communityId == community_id,
            CommunityMember.userId == auth.user_id,
            CommunityMember.status == "JOINED",
        )
        .first()
    )
    if membership is None or membership.role not in {"COMMUNITY_OWNER", "COMMUNITY_MODERATOR"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Community manager permissions required.",
        )
    return comm


@router.post("/{community_id}/announcements", status_code=status.HTTP_201_CREATED)
def create_community_announcement(
    community_id: str,
    body: CreateAnnouncementRequest,
    request: Request,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    comm = _require_community_manager(db, community_id, auth)
    post = Post(
        communityId=community_id,
        category="announcement",
        isAnonymous=False,
        isAnnouncement=True,
        authorId=auth.user_id,
        title=clean_text(body.title, max_length=180),
        content=require_text(body.content, max_length=4000, multiline=True),
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    db.add(post)
    db.commit()
    from app.api.routes.posts import _serialize_new_post

    author = getattr(request.state, "current_user", None) or db.get(User, auth.user_id)
    emit_realtime_sync(
        "post:created",
        {"post": _serialize_new_post(post, author, comm.name)},
        rooms=[f"community:{community_id}"],
    )
    return {
        "announcement": {
            "id": post.id,
            "title": post.title,
            "content": post.content,
            "isAnnouncement": True,
            "createdAt": post.createdAt.isoformat(),
        }
    }


@router.get("/{community_id}/members")
def list_community_members(
    community_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    comm = db.query(Community.id).filter(Community.id == community_id).first()
    if comm is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Community not found.")
    if not _is_portal_admin(auth.role):
        _require_community_access(db, community_id, auth)

    rows = (
        db.query(
            User.id,
            User.displayName,
            User.handle,
            User.department,
            User.year,
            CommunityMember.role,
            CommunityMember.status,
            CommunityMember.joinedAt,
        )
        .join(User, CommunityMember.userId == User.id)
        .filter(CommunityMember.communityId == community_id)
        .order_by(CommunityMember.joinedAt.asc())
        .all()
    )
    return {
        "members": [
            {
                "id": uid,
                "displayName": display_name,
                "handle": handle,
                "department": dept,
                "year": year,
                "role": m_role,
                "status": m_status,
                "joinedAt": joined_at.isoformat(),
            }
            for uid, display_name, handle, dept, year, m_role, m_status, joined_at in rows
        ]
    }


@router.patch("/{community_id}/members/{target_user_id}")
def update_community_member(
    community_id: str,
    target_user_id: str,
    body: UpdateMemberRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    comm = db.query(Community).filter(Community.id == community_id).first()
    if comm is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Community not found.")

    is_admin = _is_portal_admin(auth.role)
    if not is_admin:
        # Community owner may approve PENDING requests, but only Portal Admin/Super Admin can assign roles.
        if body.role is not None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only Portal Admins can assign or change community roles.",
            )
        _require_community_manager(db, community_id, auth)

    member = (
        db.query(CommunityMember)
        .filter(
            CommunityMember.communityId == community_id,
            CommunityMember.userId == target_user_id,
        )
        .first()
    )
    if member is None:
        if not is_admin:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Membership not found.")
        target_user = db.query(User).filter(User.id == target_user_id).first()
        if target_user is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
        member = CommunityMember(
            userId=target_user_id,
            communityId=community_id,
            role=body.role or "MEMBER",
            status=body.status or "JOINED",
            isModerator=(body.role in {"COMMUNITY_OWNER", "COMMUNITY_MODERATOR"}),
        )
        db.add(member)
    else:
        if body.role is not None:
            member.role = body.role
            member.isModerator = body.role in {"COMMUNITY_OWNER", "COMMUNITY_MODERATOR"}
        if body.status is not None:
            member.status = body.status

    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="COMMUNITY_MEMBER_UPDATED",
            targetId=f"{community_id}:{target_user_id}",
            details=f"Updated member role={member.role}, status={member.status}",
        )
    )
    db.commit()
    db.refresh(member)
    invalidate_user_joined_communities(target_user_id)
    if member.status != "JOINED":
        run_async_from_thread(revoke_user_community_room, target_user_id, community_id)
    return {"ok": True, "role": member.role, "status": member.status}


@router.delete("/{community_id}/members/{target_user_id}")
def remove_community_member(
    community_id: str,
    target_user_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _require_community_manager(db, community_id, auth)
    member = (
        db.query(CommunityMember)
        .filter(
            CommunityMember.communityId == community_id,
            CommunityMember.userId == target_user_id,
        )
        .first()
    )
    if member is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Membership not found.")
    db.delete(member)
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="COMMUNITY_MEMBER_REMOVED",
            targetId=f"{community_id}:{target_user_id}",
            details="Removed member from community",
        )
    )
    db.commit()
    invalidate_user_joined_communities(target_user_id)
    run_async_from_thread(revoke_user_community_room, target_user_id, community_id)
    try:
        emit_realtime_sync(
            "community:membership_revoked",
            {"communityId": community_id},
            rooms=[f"user:{target_user_id}"],
        )
    except Exception:
        pass
    return {"ok": True}


def _get_visible_reply_parent(
    db: Session,
    community_id: str,
    reply_to_id: str,
) -> dict | None:
    """Return a safe reply preview dict only for a published parent in the same community."""
    replied = (
        db.query(
            CommunityMessage.id,
            CommunityMessage.isAnonymous,
            CommunityMessage.text,
            User.displayName,
        )
        .outerjoin(User, CommunityMessage.authorId == User.id)
        .filter(
            CommunityMessage.id == reply_to_id,
            CommunityMessage.communityId == community_id,
            CommunityMessage.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .first()
    )
    if replied is None:
        return None
    return {
        "id": replied[0],
        "authorLabel": "Anonymous Student" if replied[1] else (replied[3] or "Student"),
        "text": (replied[2] or "")[:70],
    }


@router.get("/{community_id}/messages")
def list_community_messages(
    community_id: str,
    limit: int = Query(default=100, ge=1, le=100),
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from sqlalchemy.orm import aliased

    _require_community_access(db, community_id, auth)
    author_u = aliased(User)
    reply_m = aliased(CommunityMessage)
    reply_u = aliased(User)
    rows = (
        db.query(
            CommunityMessage.id,
            CommunityMessage.communityId,
            CommunityMessage.authorId,
            CommunityMessage.isAnonymous,
            CommunityMessage.text,
            CommunityMessage.imageUrl,
            CommunityMessage.fileName,
            CommunityMessage.reactionsJson,
            CommunityMessage.createdAt,
            author_u.id.label("author_uid"),
            author_u.displayName.label("author_name"),
            author_u.avatarId.label("author_avatar"),
            reply_m.id.label("reply_id"),
            reply_m.isAnonymous.label("reply_anon"),
            reply_m.text.label("reply_text"),
            reply_u.displayName.label("reply_author_name"),
        )
        .outerjoin(author_u, author_u.id == CommunityMessage.authorId)
        .outerjoin(
            reply_m,
            (reply_m.id == CommunityMessage.replyToId)
            & (reply_m.communityId == community_id)
            & (reply_m.moderationStatus == ModerationStatus.PUBLISHED),
        )
        .outerjoin(reply_u, reply_u.id == reply_m.authorId)
        .filter(
            CommunityMessage.communityId == community_id,
            CommunityMessage.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .order_by(CommunityMessage.createdAt.desc(), CommunityMessage.id.desc())
        .limit(limit)
        .all()
    )
    rows = list(reversed(rows))

    msg_att_map = load_attachments_map(db, "community_message", [r.id for r in rows])

    return {
        "messages": [
            {
                "id": r.id,
                "communityId": r.communityId,
                "isAnonymous": r.isAnonymous,
                "isOwnMessage": r.authorId == auth.user_id,
                "author": None
                if r.isAnonymous or r.author_uid is None
                else {"id": r.author_uid, "displayName": r.author_name, "avatarId": r.author_avatar},
                "text": r.text,
                "imageUrl": r.imageUrl,
                "attachments": msg_att_map.get(r.id, []),
                "fileName": r.fileName,
                "replyTo": (
                    {
                        "id": r.reply_id,
                        "authorLabel": "Anonymous Student"
                        if r.reply_anon
                        else (r.reply_author_name or "Student"),
                        "text": (r.reply_text or "")[:70],
                    }
                    if r.reply_id is not None
                    else None
                ),
                "reactions": r.reactionsJson,
                "reactionRevision": sum(int(v) for v in (r.reactionsJson or {}).values()),
                "createdAt": r.createdAt.isoformat(),
            }
            for r in rows
        ]
    }


def _serialize_existing_idempotent_message(
    db: Session,
    existing: CommunityMessage,
    body: SendMessageRequest,
) -> dict:
    """Validate that an idempotent retry matches the original message payload and return it."""
    att_map = load_attachments_map(db, "community_message", [existing.id])
    existing_attachments = att_map.get(existing.id, [])
    existing_media_ids = sorted(
        str(a.get("id")) for a in existing_attachments if a.get("id") is not None
    )
    requested_media_ids = sorted(str(mid) for mid in body.mediaIds)
    if (
        existing.text != body.text
        or existing.isAnonymous != body.isAnonymous
        or existing.fileName != body.fileName
        or existing.replyToId != body.replyToId
        or existing_media_ids != requested_media_ids
        or (not body.mediaIds and existing.imageUrl != body.imageUrl)
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="clientMessageId already used with different message content.",
        )
    return {
        "id": existing.id,
        "isOwnMessage": True,
        "attachments": existing_attachments,
        "heldForReview": existing.moderationStatus != ModerationStatus.PUBLISHED,
        "deduplicated": True,
    }


@router.post(
    "/{community_id}/messages",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(content_write_rate_limiter)],
)
def send_community_message(
    community_id: str,
    body: SendMessageRequest,
    request: Request,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _require_community_access(db, community_id, auth)

    if body.clientMessageId:
        existing = (
            db.query(CommunityMessage)
            .filter(
                CommunityMessage.communityId == community_id,
                CommunityMessage.authorId == auth.user_id,
                CommunityMessage.clientMessageId == body.clientMessageId,
            )
            .first()
        )
        if existing is not None:
            return _serialize_existing_idempotent_message(db, existing, body)

    reply_preview = None
    if body.replyToId:
        reply_preview = _get_visible_reply_parent(db, community_id, body.replyToId)
        if reply_preview is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Reply target message not found in this community.",
            )

    claimed_assets = (
        validate_and_claim_media_ids(
            db, body.mediaIds, user_id=auth.user_id, target_type="community_message"
        )
        if body.mediaIds
        else []
    )
    serialized_attachments = [serialize_media_asset(a) for a in claimed_assets]
    resolved_image_url = body.imageUrl or (
        serialized_attachments[0]["originalUrl"] if serialized_attachments else None
    )

    decision = moderation_pipeline.evaluate(db, body.text, "community_message")
    msg = CommunityMessage(
        communityId=community_id,
        authorId=auth.user_id,
        clientMessageId=body.clientMessageId,
        isAnonymous=body.isAnonymous,
        text=body.text,
        imageUrl=resolved_image_url,
        fileName=body.fileName,
        replyToId=body.replyToId,
        moderationStatus=decision.status,
        moderationEvidence=decision.evidence,
    )
    db.add(msg)
    if claimed_assets:
        db.flush()
        attach_media_assets(
            db, claimed_assets, target_type="community_message", target_id=msg.id
        )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        if body.clientMessageId:
            existing = (
                db.query(CommunityMessage)
                .filter(
                    CommunityMessage.communityId == community_id,
                    CommunityMessage.authorId == auth.user_id,
                    CommunityMessage.clientMessageId == body.clientMessageId,
                )
                .first()
            )
            if existing is not None:
                return _serialize_existing_idempotent_message(db, existing, body)
        raise

    if msg.moderationStatus == ModerationStatus.PUBLISHED:
        author = None if msg.isAnonymous else (getattr(request.state, "current_user", None) or db.get(User, auth.user_id))
        # REVIEW-12A.2B.1 (C05): Reuse reply_preview already validated in this exact request
        # instead of issuing a second identical _get_visible_reply_parent() SELECT after commit.
        reply_payload = reply_preview if msg.replyToId else None
        realtime_payload = {
            "id": msg.id,
            "communityId": msg.communityId,
            "isAnonymous": msg.isAnonymous,
            "author": None
            if (msg.isAnonymous or author is None)
            else {"id": author.id, "displayName": author.displayName, "avatarId": author.avatarId},
            "text": msg.text,
            "imageUrl": msg.imageUrl,
            "attachments": serialized_attachments,
            "fileName": msg.fileName,
            "replyTo": reply_payload,
            "createdAt": msg.createdAt.isoformat(),
        }
        # Release the pooled DB connection before Redis pub/sub network I/O.
        db.close()
        try:
            emit_realtime_sync(
                "community:message",
                realtime_payload,
                rooms=[f"community:{community_id}"],
            )
        except Exception as exc:
            logging.getLogger(__name__).warning(
                "Chat realtime broadcast failed after commit (%s)", type(exc).__name__
            )

    return {
        "id": msg.id,
        "isOwnMessage": True,
        "attachments": serialized_attachments,
        "heldForReview": msg.moderationStatus != ModerationStatus.PUBLISHED,
    }


@router.post("/{community_id}/messages/{message_id}/react")
def react_community_message(
    community_id: str,
    message_id: str,
    body: ReactMessageRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _require_community_access(db, community_id, auth)
    msg = (
        db.query(CommunityMessage)
        .filter(
            CommunityMessage.id == message_id,
            CommunityMessage.communityId == community_id,
        )
        .with_for_update()
        .first()
    )
    if msg is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found.")

    reactions = dict(msg.reactionsJson or {})
    reactions[body.emoji] = int(reactions.get(body.emoji, 0)) + 1
    reaction_revision = sum(int(v) for v in reactions.values())
    msg.reactionsJson = reactions
    db.commit()
    db.close()
    try:
        emit_realtime_sync(
            "community:message:reacted",
            {
                "communityId": community_id,
                "messageId": message_id,
                "reactions": reactions,
                "reactionRevision": reaction_revision,
            },
            rooms=[f"community:{community_id}"],
        )
    except Exception as exc:
        logging.getLogger(__name__).warning(
            "Chat reaction realtime broadcast failed after commit (%s)", type(exc).__name__
        )
    return {"reactions": reactions, "reactionRevision": reaction_revision}


@router.delete("/{community_id}/messages/{message_id}")
def delete_community_message(
    community_id: str,
    message_id: str,
    reason: str = Query(default="Inappropriate chat message", max_length=300),
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    msg = (
        db.query(CommunityMessage)
        .filter(
            CommunityMessage.id == message_id,
            CommunityMessage.communityId == community_id,
        )
        .first()
    )
    if msg is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found.")

    is_author = msg.authorId == auth.user_id
    if is_author:
        _require_community_access(db, community_id, auth)
    elif auth.role in {UserRole.ADMIN, UserRole.SUPER_ADMIN}:
        pass
    elif auth.role in {UserRole.COMMUNITY_MODERATOR, UserRole.MODERATOR}:
        mod_membership = (
            db.query(CommunityMember)
            .filter(
                CommunityMember.communityId == community_id,
                CommunityMember.userId == auth.user_id,
                CommunityMember.status == "JOINED",
                CommunityMember.isModerator.is_(True),
            )
            .first()
        )
        if mod_membership is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Moderator privileges are restricted to explicitly assigned communities.",
            )
    else:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only delete your own messages.",
        )

    clean_reason = clean_text(reason, max_length=300) or (
        "Deleted by author" if is_author else "Inappropriate chat message"
    )
    msg.moderationStatus = ModerationStatus.REMOVED
    cleanup_ids = (
        prepare_media_cleanup(db, [msg.imageUrl], exclude_message_id=msg.id)
        if msg.imageUrl
        else []
    )
    if not is_author:
        db.add(
            AuditLog(
                adminId=auth.user_id,
                action="MESSAGE_REMOVED",
                targetId=message_id,
                details=f"Removed chat message in community {community_id}: {clean_reason}",
                metadataJson={
                    "moderatorId": auth.user_id,
                    "communityId": community_id,
                    "messageId": message_id,
                    "reason": clean_reason,
                    "originalContentRef": (msg.text or "")[:160],
                },
            )
        )
    db.commit()
    execute_media_cleanup(db, cleanup_ids)
    emit_realtime_sync(
        "community:message:deleted",
        {"communityId": community_id, "messageId": msg.id},
        rooms=[f"community:{community_id}"],
    )
    return {"ok": True}
