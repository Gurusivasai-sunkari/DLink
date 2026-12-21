import logging
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field, field_validator, model_validator, model_validator
from sqlalchemy.exc import IntegrityError
from sqlalchemy import and_, case, func, literal, select, union_all
from sqlalchemy.orm import Session, joinedload, selectinload

from app.core.config import get_settings
from app.database.session import get_db
from app.middleware.rate_limit import content_write_rate_limiter, report_rate_limiter
from app.models import (
    Bookmark,
    CampusBattle,
    CampusBattleVote,
    CampusMeme,
    Comment,
    CommentLike,
    Community,
    CommunityMember,
    DailyQuestion,
    DoubtAnswer,
    Hashtag,
    ModerationStatus,
    PollVote,
    Post,
    PostHashtag,
    PostReaction,
    PostView,
    Report,
    StudyDoubt,
    StudyNote,
    User,
    UserRole,
)
from app.moderation.pipeline import moderation_pipeline
from app.services.media_attachments import (
    MAX_ATTACHMENTS_PER_ITEM,
    attach_media_assets,
    load_attachments_map,
    release_attachments_for_target,
    serialize_media_asset,
    validate_and_claim_media_ids,
)
from app.services.media_cleanup import (
    execute_media_cleanup,
    prepare_media_cleanup,
    prepare_media_cleanup_by_ids,
)
from app.recommendations.ranker import (
    CandidateItem,
    RankingContext,
    diversify_ranked_items,
    feed_ranker,
)
from app.security.jwt import AuthPayload
from app.security.rbac import get_current_user
from app.security.sanitize import clean_name, clean_text, require_text, validate_https_url
from app.integrations.realtime.socketio_server import emit_realtime_sync
from app.services.notifications import emit_report_notifications_sync, notify_staff_on_new_report

router = APIRouter(prefix="/api/posts", tags=["Posts"])


def _allowed_media_hosts() -> set[str]:
    """Hosts our own media storage serves from. Post images may only point here."""
    settings = get_settings()
    hosts: set[str] = set()
    for raw in (settings.s3_public_url, settings.s3_endpoint_url):
        raw = raw.strip()
        if raw:
            host = urlsplit(raw).hostname
            if host:
                hosts.add(host.lower())
    return hosts


class PollOption(BaseModel):
    id: str | None = Field(default=None, max_length=40, pattern=r"^[A-Za-z0-9_-]+$")
    text: str = Field(min_length=1, max_length=100)

    @field_validator("text")
    @classmethod
    def _clean_text(cls, v: str) -> str:
        return require_text(v, max_length=100)


class PollPayload(BaseModel):
    question: str = Field(min_length=1, max_length=200)
    endsIn: str = Field(default="24h", max_length=16)
    options: list[PollOption] = Field(min_length=2, max_length=6)

    @field_validator("question")
    @classmethod
    def _clean_question(cls, v: str) -> str:
        return require_text(v, max_length=200)

    @field_validator("endsIn")
    @classmethod
    def _clean_ends_in(cls, v: str) -> str:
        return clean_name(v, max_length=16)

    @model_validator(mode="after")
    def _assign_unique_ids(self):
        seen: set[str] = set()
        for index, opt in enumerate(self.options, start=1):
            opt.id = opt.id or f"opt-{index}"
            if opt.id in seen:
                raise ValueError("poll option ids must be unique")
            seen.add(opt.id)
        return self


class CreatePostRequest(BaseModel):
    communityId: str | None = Field(default=None, max_length=64)
    category: str = Field(min_length=1, max_length=40)
    isAnonymous: bool = False
    isSharedToCampus: bool = False
    confessionTargetName: str | None = Field(default=None, max_length=120)
    title: str | None = Field(default=None, max_length=180)
    content: str = Field(min_length=1, max_length=4000)
    imageUrls: list[str] = Field(default_factory=list, max_length=MAX_ATTACHMENTS_PER_ITEM)
    mediaIds: list[str] = Field(default_factory=list, max_length=MAX_ATTACHMENTS_PER_ITEM)
    tags: list[str] = Field(default_factory=list, max_length=6)
    pollJson: PollPayload | None = None

    @field_validator("category")
    @classmethod
    def _clean_category(cls, v: str) -> str:
        return clean_name(v, max_length=40)

    @field_validator("confessionTargetName")
    @classmethod
    def _clean_confession_target(cls, v: str | None) -> str | None:
        if v is None:
            return None
        return clean_text(v, max_length=120) or None

    @field_validator("title")
    @classmethod
    def _clean_title(cls, v: str | None) -> str | None:
        if v is None:
            return None
        return clean_text(v, max_length=180) or None

    @field_validator("content")
    @classmethod
    def _clean_content(cls, v: str) -> str:
        return require_text(v, max_length=4000, multiline=True)

    @field_validator("imageUrls")
    @classmethod
    def _validate_image_urls(cls, urls: list[str]) -> list[str]:
        if not urls:
            return []
        hosts = _allowed_media_hosts()
        if not hosts:
            raise ValueError("Image attachments are unavailable: media storage hosts are not configured.")
        return [validate_https_url(u, allowed_hosts=hosts) for u in urls]

    @field_validator("tags")
    @classmethod
    def _clean_tags(cls, tags: list[str]) -> list[str]:
        cleaned: list[str] = []
        seen_slugs: set[str] = set()
        for raw in tags:
            tag = clean_name(raw.lstrip("#"), max_length=30, allow_empty=True)
            slug = tag.lower()
            if tag and slug not in seen_slugs:
                seen_slugs.add(slug)
                cleaned.append(tag)
        return cleaned

    @model_validator(mode="after")
    def _enforce_publishing_rules(self):
        cat_norm = self.category.strip().lower()
        if cat_norm in {"confession", "confessions"}:
            if not self.confessionTargetName:
                raise ValueError("Name of the person is required for confessions.")
            self.category = "confession"
            self.isAnonymous = True
            self.communityId = None
            self.isSharedToCampus = False
        else:
            self.confessionTargetName = None
            if not self.communityId:
                self.communityId = None
                self.isSharedToCampus = False
        return self


class EditPostRequest(BaseModel):
    title: str | None = Field(default=None, max_length=180)
    content: str = Field(min_length=1, max_length=4000)
    isSharedToCampus: bool | None = None

    @field_validator("title")
    @classmethod
    def _clean_title(cls, v: str | None) -> str | None:
        if v is None:
            return None
        return clean_text(v, max_length=180) or None

    @field_validator("content")
    @classmethod
    def _clean_content(cls, v: str) -> str:
        return require_text(v, max_length=4000, multiline=True)


class CreateCommentRequest(BaseModel):
    content: str = Field(default="", max_length=1500)
    isAnonymous: bool = False
    parentId: str | None = Field(default=None, max_length=64)
    mediaIds: list[str] = Field(default_factory=list, max_length=1)

    @field_validator("content")
    @classmethod
    def _clean_content(cls, v: str) -> str:
        if not v or not v.strip():
            return ""
        return require_text(v, max_length=1500, multiline=True)

    @model_validator(mode="after")
    def _require_content_or_media(self) -> "CreateCommentRequest":
        if not self.content and not self.mediaIds:
            raise ValueError("Reply must include text or at least one image attachment.")
        return self


class ReactRequest(BaseModel):
    type: str = Field(default="like", max_length=30)

    @field_validator("type")
    @classmethod
    def _clean_type(cls, v: str) -> str:
        return clean_name(v, max_length=30)


class ReportRequest(BaseModel):
    reason: str = Field(min_length=1, max_length=500)

    @field_validator("reason")
    @classmethod
    def _clean_reason(cls, v: str) -> str:
        return require_text(v, max_length=500, multiline=True)


class PollVoteRequest(BaseModel):
    optionId: str = Field(min_length=1, max_length=80)


def _is_portal_admin(role: UserRole) -> bool:
    return role in {UserRole.ADMIN, UserRole.SUPER_ADMIN}


def _can_view_post(db: Session, post: Post, auth: AuthPayload) -> bool:
    """Centralized post visibility authorization check.

    - General posts (communityId is None) are visible to all authenticated users.
    - Community-only posts are visible only to JOINED members or ADMIN/SUPER_ADMIN.
    - Shared-to-campus posts in active, non-archived PUBLIC communities are globally visible.
    - Private community posts are visible only to JOINED members or ADMIN/SUPER_ADMIN.
    """
    if post.authorId == auth.user_id or _is_portal_admin(auth.role):
        return True
    if post.communityId is None:
        return True

    comm = post.community or db.query(Community).filter(Community.id == post.communityId).first()
    if comm is None or not comm.isActive or comm.isArchived:
        return False

    if post.isSharedToCampus and comm.visibility == "PUBLIC":
        return True

    membership = (
        db.query(CommunityMember.id)
        .filter(
            CommunityMember.communityId == post.communityId,
            CommunityMember.userId == auth.user_id,
            CommunityMember.status == "JOINED",
        )
        .first()
    )
    return membership is not None


def _assert_can_view_post(db: Session, post: Post, auth: AuthPayload) -> None:
    """Enforce community visibility without leaking whether a restricted post exists."""
    if not _can_view_post(db, post, auth):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found.")


def _apply_global_visibility_filter(q, auth: AuthPayload):
    """Filter a Post query to records the caller is authorized to see in global feeds."""
    if _is_portal_admin(auth.role):
        return q
    joined_sub = select(CommunityMember.communityId).where(
        CommunityMember.userId == auth.user_id,
        CommunityMember.status == "JOINED",
    )
    public_comm_sub = select(Community.id).where(
        Community.visibility == "PUBLIC",
        Community.isActive.is_(True),
        Community.isArchived.is_(False),
    )
    return q.filter(
        (Post.communityId.is_(None))
        | (Post.communityId.in_(joined_sub))
        | (Post.isSharedToCampus.is_(True) & Post.communityId.in_(public_comm_sub))
    )


def _sync_post_hashtags(db: Session, post: Post, raw_tags: list[str]) -> list[str]:
    """Normalize tags case-insensitively, reuse canonical Hashtag records, and link PostHashtag."""
    canonical_display: list[str] = []
    seen_slugs: set[str] = set()
    for raw in raw_tags:
        cleaned = clean_name(raw.lstrip("#"), max_length=30, allow_empty=True)
        slug = cleaned.lower()
        if not cleaned or slug in seen_slugs:
            continue
        seen_slugs.add(slug)
        hashtag = db.query(Hashtag).filter(Hashtag.slug == slug).first()
        if hashtag is None:
            hashtag = Hashtag(
                slug=slug,
                displayName=cleaned,
                isOfficial=False,
                status="ACTIVE",
                createdById=post.authorId,
            )
            db.add(hashtag)
            db.flush()
        canonical_display.append(hashtag.displayName)
        existing_link = (
            db.query(PostHashtag)
            .filter(PostHashtag.postId == post.id, PostHashtag.hashtagId == hashtag.id)
            .first()
        )
        if existing_link is None:
            db.add(PostHashtag(postId=post.id, hashtagId=hashtag.id))
    post.tags = canonical_display
    return canonical_display


def _get_published_post(db: Session, post_id: str, auth: AuthPayload | None = None) -> Post:
    """Single choke point: interactions are only allowed on posts that are visible to the caller."""
    post = (
        db.query(Post)
        .filter(Post.id == post_id, Post.moderationStatus == ModerationStatus.PUBLISHED)
        .first()
    )
    if post is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found.")
    if auth is not None:
        _assert_can_view_post(db, post, auth)
    return post


def _build_poll_payload(
    post: Post,
    current_user_id: str,
    *,
    vote_counts: dict[str, int] | None = None,
    voted_option_id: str | None = None,
) -> dict[str, Any] | None:
    if not post.pollJson or not isinstance(post.pollJson, dict):
        return None
    raw_options = post.pollJson.get("options") or []
    if vote_counts is None:
        counts: dict[str, int] = {}
        for v in post.pollVotes:
            counts[v.optionId] = counts.get(v.optionId, 0) + 1
            if v.userId == current_user_id:
                voted_option_id = v.optionId
    else:
        counts = vote_counts
    total_votes = sum(counts.values())
    options = []
    for opt in raw_options:
        oid = str(opt.get("id", ""))
        v_count = counts.get(oid, 0)
        pct = round((v_count / total_votes) * 100) if total_votes > 0 else 0
        options.append(
            {
                "id": oid,
                "text": opt.get("text", ""),
                "votes": v_count,
                "percentage": pct,
            }
        )
    return {
        "question": post.pollJson.get("question", ""),
        "endsIn": post.pollJson.get("endsIn", "24h"),
        "options": options,
        "totalVotes": total_votes,
        "votedOptionId": voted_option_id,
    }


def _public_author(u: User | None) -> dict[str, Any] | None:
    if u is None:
        return None
    return {
        "id": u.id,
        "displayName": u.displayName,
        "handle": u.handle,
        "department": u.department,
        "year": u.year,
        "avatarId": u.avatarId,
    }


def _post_load_options():
    return (
        joinedload(Post.author),
        joinedload(Post.community),
        selectinload(Post.reactions),
    )


def _load_comments_for_posts(
    db: Session,
    post_ids: list[str],
    current_user_id: str,
) -> tuple[dict[str, list[Comment]], dict[str, tuple[int, bool]]]:
    """Batch-load published comments, replies, authors, and like aggregates in 2 queries."""
    if not post_ids:
        return {}, {}
    rows = (
        db.query(Comment)
        .options(joinedload(Comment.author))
        .filter(
            Comment.postId.in_(post_ids),
            Comment.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .order_by(Comment.createdAt.asc(), Comment.id.asc())
        .all()
    )
    comments_by_post: dict[str, list[Comment]] = {}
    comment_ids: list[str] = []
    for c in rows:
        comments_by_post.setdefault(c.postId, []).append(c)
        comment_ids.append(c.id)

    likes_map: dict[str, tuple[int, bool]] = {}
    if comment_ids:
        like_rows = (
            db.query(
                CommentLike.commentId,
                func.count(CommentLike.id),
                func.max(case((CommentLike.userId == current_user_id, 1), else_=0)),
            )
            .filter(CommentLike.commentId.in_(comment_ids))
            .group_by(CommentLike.commentId)
            .all()
        )
        for cid, cnt, liked in like_rows:
            likes_map[cid] = (int(cnt), bool(liked))
    return comments_by_post, likes_map


def load_post_viewer_context(
    db: Session,
    posts: list[Post],
    current_user_id: str,
) -> tuple[set[str], dict[str, dict[str, int]], dict[str, str]]:
    """Batch-load viewer bookmarks and aggregated poll counts for a page of posts."""
    if not posts:
        return set(), {}, {}
    post_ids = [p.id for p in posts]
    bookmarked_ids = {
        row[0]
        for row in db.query(Bookmark.postId)
        .filter(Bookmark.userId == current_user_id, Bookmark.postId.in_(post_ids))
        .all()
    }
    poll_post_ids = [p.id for p in posts if p.pollJson and isinstance(p.pollJson, dict)]
    poll_counts_map: dict[str, dict[str, int]] = {}
    user_poll_votes_map: dict[str, str] = {}
    if poll_post_ids:
        for pid, option_id, cnt in (
            db.query(PollVote.postId, PollVote.optionId, func.count(PollVote.id))
            .filter(PollVote.postId.in_(poll_post_ids))
            .group_by(PollVote.postId, PollVote.optionId)
            .all()
        ):
            poll_counts_map.setdefault(pid, {})[option_id] = int(cnt)
        for pid, option_id in (
            db.query(PollVote.postId, PollVote.optionId)
            .filter(PollVote.postId.in_(poll_post_ids), PollVote.userId == current_user_id)
            .all()
        ):
            user_poll_votes_map[pid] = option_id
    return bookmarked_ids, poll_counts_map, user_poll_votes_map


def _serialize_post(
    p: Post,
    current_user_id: str,
    *,
    post_attachments: list[dict[str, Any]] | None = None,
    comment_attachments_map: dict[str, list[dict[str, Any]]] | None = None,
    bookmarked_post_ids: set[str] | None = None,
    poll_counts_map: dict[str, dict[str, int]] | None = None,
    user_poll_votes_map: dict[str, str] | None = None,
    preloaded_comments: list[Comment] | None = None,
    comment_likes_map: dict[str, tuple[int, bool]] | None = None,
) -> dict[str, Any]:
    if preloaded_comments is not None:
        replies_by_parent: dict[str, list[Comment]] = {}
        top_comments: list[Comment] = []
        for c in preloaded_comments:
            if c.moderationStatus != ModerationStatus.PUBLISHED:
                continue
            if c.parentId is None:
                top_comments.append(c)
            else:
                replies_by_parent.setdefault(c.parentId, []).append(c)
    else:
        replies_by_parent = {}
        top_comments = [
            c
            for c in p.comments
            if c.parentId is None and c.moderationStatus == ModerationStatus.PUBLISHED
        ]

    def _likes_for(comment: Comment) -> tuple[int, bool]:
        if comment_likes_map is not None:
            return comment_likes_map.get(comment.id, (0, False))
        return (len(comment.likes), any(lk.userId == current_user_id for lk in comment.likes))

    def _replies_for(comment: Comment) -> list[Comment]:
        if preloaded_comments is not None:
            return replies_by_parent.get(comment.id, [])
        return [r for r in comment.replies if r.moderationStatus == ModerationStatus.PUBLISHED]

    is_confession = (p.category or "").strip().lower() in {"confession", "confessions"}
    is_anon = bool(p.isAnonymous or is_confession)
    is_bookmarked = (
        p.id in bookmarked_post_ids
        if bookmarked_post_ids is not None
        else any(b.userId == current_user_id for b in p.bookmarks)
    )
    poll_payload = (
        _build_poll_payload(
            p,
            current_user_id,
            vote_counts=poll_counts_map.get(p.id, {}),
            voted_option_id=(user_poll_votes_map or {}).get(p.id),
        )
        if poll_counts_map is not None
        else _build_poll_payload(p, current_user_id)
    )
    return {
        "id": p.id,
        "communityId": p.communityId,
        "communityName": p.community.name if p.community else None,
        "category": p.category,
        "isAnonymous": is_anon,
        "isAnnouncement": p.isAnnouncement,
        "isSharedToCampus": bool(p.isSharedToCampus),
        "confessionTargetName": p.confessionTargetName if is_confession else None,
        "isArchived": bool(p.isArchived),
        "moderationStatus": p.moderationStatus.value,
        "isOwnPost": p.authorId == current_user_id,
        "bookmarked": is_bookmarked,
        "author": None if is_anon else _public_author(p.author),
        "title": p.title,
        "content": p.content,
        "imageUrls": p.imageUrls,
        "attachments": post_attachments or [],
        "tags": p.tags,
        "poll": poll_payload,
        "createdAt": p.createdAt.isoformat(),
        "reactions": [{"userId": r.userId, "type": r.type} for r in p.reactions],
        "comments": [
            {
                "id": c.id,
                "postId": c.postId,
                "isAnonymous": c.isAnonymous,
                "isOwnComment": c.authorId == current_user_id,
                "author": None if c.isAnonymous else _public_author(c.author),
                "content": c.content,
                "likes": _likes_for(c)[0],
                "likedByMe": _likes_for(c)[1],
                "createdAt": c.createdAt.isoformat(),
                "attachments": (comment_attachments_map or {}).get(c.id, []),
                "replies": [
                    {
                        "id": r.id,
                        "postId": r.postId,
                        "isAnonymous": r.isAnonymous,
                        "isOwnComment": r.authorId == current_user_id,
                        "author": None if r.isAnonymous else _public_author(r.author),
                        "content": r.content,
                        "likes": _likes_for(r)[0],
                        "likedByMe": _likes_for(r)[1],
                        "createdAt": r.createdAt.isoformat(),
                        "attachments": (comment_attachments_map or {}).get(r.id, []),
                    }
                    for r in _replies_for(c)
                ],
            }
            for c in top_comments
        ],
    }


def _serialize_new_post(
    p: Post,
    author: User | None,
    community_name: str | None,
    post_attachments: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Serialize a freshly created Post without triggering lazy relationship queries."""
    is_confession = (p.category or "").strip().lower() in {"confession", "confessions"}
    is_anon = bool(p.isAnonymous or is_confession)
    poll = None
    if p.pollJson and isinstance(p.pollJson, dict):
        raw_options = p.pollJson.get("options") or []
        poll = {
            "question": p.pollJson.get("question", ""),
            "options": [
                {
                    "id": str(opt.get("id", "")),
                    "text": opt.get("text", ""),
                    "votes": 0,
                    "percentage": 0,
                }
                for opt in raw_options
            ],
            "totalVotes": 0,
            "myVote": None,
        }
    return {
        "id": p.id,
        "communityId": p.communityId,
        "communityName": community_name,
        "category": p.category,
        "isAnonymous": is_anon,
        "isAnnouncement": p.isAnnouncement,
        "isSharedToCampus": bool(p.isSharedToCampus),
        "confessionTargetName": p.confessionTargetName if is_confession else None,
        "isArchived": bool(p.isArchived),
        "moderationStatus": p.moderationStatus.value,
        "isOwnPost": False,
        "bookmarked": False,
        "author": None if is_anon else _public_author(author),
        "title": p.title,
        "content": p.content,
        "imageUrls": p.imageUrls,
        "attachments": post_attachments or [],
        "tags": p.tags,
        "poll": poll,
        "createdAt": p.createdAt.isoformat(),
        "reactions": [],
        "comments": [],
    }


def _compute_topic_affinities(db: Session, user_id: str) -> dict[str, float]:
    """Build decayed hashtag/category affinity from bounded recent user interactions in 1 query."""
    now = datetime.now(timezone.utc)
    affinities: dict[str, float] = {}

    def _add_signal(tags: list[str] | None, category: str | None, created_at: datetime | None, weight: float) -> None:
        ts = created_at or now
        if ts.tzinfo is None:
            ts = ts.replace(tzinfo=timezone.utc)
        age_days = max(0.0, (now - ts).total_seconds() / 86400.0)
        decayed = weight / (1.0 + age_days / 14.0)
        for t in (tags or []):
            slug = str(t).strip().lstrip("#").lower()
            if slug:
                affinities[slug] = affinities.get(slug, 0.0) + decayed
        if category:
            cat_key = f"cat:{category.strip().lower()}"
            affinities[cat_key] = affinities.get(cat_key, 0.0) + decayed

    react_sq = (
        select(
            Post.tags.label("tags"),
            Post.category.label("category"),
            PostReaction.createdAt.label("ts"),
            literal(1.0).label("weight"),
        )
        .select_from(Post)
        .join(PostReaction, PostReaction.postId == Post.id)
        .where(PostReaction.userId == user_id)
        .order_by(PostReaction.createdAt.desc())
        .limit(50)
        .subquery()
    )
    bookmark_sq = (
        select(
            Post.tags.label("tags"),
            Post.category.label("category"),
            Bookmark.createdAt.label("ts"),
            literal(1.5).label("weight"),
        )
        .select_from(Post)
        .join(Bookmark, Bookmark.postId == Post.id)
        .where(Bookmark.userId == user_id)
        .order_by(Bookmark.createdAt.desc())
        .limit(50)
        .subquery()
    )
    comment_sq = (
        select(
            Post.tags.label("tags"),
            Post.category.label("category"),
            Comment.createdAt.label("ts"),
            literal(1.5).label("weight"),
        )
        .select_from(Post)
        .join(Comment, Comment.postId == Post.id)
        .where(Comment.authorId == user_id)
        .order_by(Comment.createdAt.desc())
        .limit(50)
        .subquery()
    )
    view_sq = (
        select(
            Post.tags.label("tags"),
            Post.category.label("category"),
            PostView.createdAt.label("ts"),
            literal(0.5).label("weight"),
        )
        .select_from(Post)
        .join(PostView, PostView.postId == Post.id)
        .where(PostView.userId == user_id)
        .order_by(PostView.createdAt.desc())
        .limit(50)
        .subquery()
    )

    combined = union_all(
        select(react_sq.c.tags, react_sq.c.category, react_sq.c.ts, react_sq.c.weight),
        select(bookmark_sq.c.tags, bookmark_sq.c.category, bookmark_sq.c.ts, bookmark_sq.c.weight),
        select(comment_sq.c.tags, comment_sq.c.category, comment_sq.c.ts, comment_sq.c.weight),
        select(view_sq.c.tags, view_sq.c.category, view_sq.c.ts, view_sq.c.weight),
    )
    for tags, cat, ts, weight in db.execute(combined).all():
        _add_signal(tags, cat, ts, float(weight))

    return affinities


@router.get("/hashtags/official")
def list_official_hashtags(
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(Hashtag)
        .filter(Hashtag.isOfficial.is_(True), Hashtag.status == "ACTIVE")
        .order_by(Hashtag.displayName.asc())
        .all()
    )
    return {
        "hashtags": [
            {
                "id": h.id,
                "slug": h.slug,
                "displayName": h.displayName,
                "isOfficial": h.isOfficial,
                "status": h.status,
            }
            for h in rows
        ]
    }


@router.get("")
def list_posts(
    request: Request,
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=20, ge=1, le=50),
    communityId: str | None = Query(default=None, max_length=64),
    filter: str = Query(default="latest", max_length=30),
    category: str | None = Query(default=None, max_length=40),
    tag: str | None = Query(default=None, max_length=60),
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    start = (page - 1) * limit
    filter_norm = filter.strip().lower()
    tag_slug = tag.strip().lstrip("#").lower() if tag and tag.strip() else None

    if communityId:
        comm = db.query(Community).filter(Community.id == communityId).first()
        if comm is None or ((not comm.isActive or comm.isArchived) and not _is_portal_admin(auth.role)):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Community not found.")
        if not _is_portal_admin(auth.role):
            is_joined = (
                db.query(CommunityMember.id)
                .filter(
                    CommunityMember.communityId == communityId,
                    CommunityMember.userId == auth.user_id,
                    CommunityMember.status == "JOINED",
                )
                .first()
                is not None
            )
            if not is_joined and comm.visibility == "PRIVATE":
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Private community content is restricted to approved members.",
                )
            comm_non_member_public = not is_joined and comm.visibility == "PUBLIC"
        else:
            comm_non_member_public = False
    else:
        comm_non_member_public = False

    def _apply_filters(q):
        q = q.filter(Post.moderationStatus == ModerationStatus.PUBLISHED, Post.isArchived.is_(False))
        if communityId:
            q = q.filter(Post.communityId == communityId)
            if comm_non_member_public:
                q = q.filter(Post.isSharedToCampus.is_(True))
        else:
            q = _apply_global_visibility_filter(q, auth)
        if category:
            q = q.filter(Post.category == category)
        if tag_slug:
            tagged_post_ids = (
                select(PostHashtag.postId)
                .join(Hashtag, Hashtag.id == PostHashtag.hashtagId)
                .where(Hashtag.slug == tag_slug)
            )
            q = q.filter(Post.id.in_(tagged_post_ids))
        if filter_norm == "opinions":
            q = q.filter(func.lower(Post.category).in_(["opinion", "opinions"]))
        elif filter_norm == "confessions":
            q = q.filter(func.lower(Post.category).in_(["confession", "confessions"]))
        return q

    id_query = _apply_filters(db.query(Post.id))

    if filter_norm in {"latest", "opinions", "confessions"}:
        page_ids = [
            row[0]
            for row in id_query.order_by(Post.createdAt.desc(), Post.id.desc())
            .offset(start)
            .limit(limit)
            .all()
        ]
        highlights_out: list[dict[str, Any]] = []
    elif filter_norm == "popular":
        highlights_out = []
        reaction_counts = (
            db.query(PostReaction.postId.label("post_id"), func.count(PostReaction.id).label("cnt"))
            .group_by(PostReaction.postId)
            .subquery()
        )
        page_ids = [
            row[0]
            for row in id_query.outerjoin(reaction_counts, Post.id == reaction_counts.c.post_id)
            .order_by(
                func.coalesce(reaction_counts.c.cnt, 0).desc(),
                Post.createdAt.desc(),
                Post.id.desc(),
            )
            .offset(start)
            .limit(limit)
            .all()
        ]
    elif filter_norm == "trending":
        highlights_out = []
        reaction_counts = (
            db.query(PostReaction.postId.label("post_id"), func.count(PostReaction.id).label("cnt"))
            .group_by(PostReaction.postId)
            .subquery()
        )
        comment_counts = (
            db.query(Comment.postId.label("post_id"), func.count(Comment.id).label("cnt"))
            .filter(Comment.moderationStatus == ModerationStatus.PUBLISHED)
            .group_by(Comment.postId)
            .subquery()
        )
        score_expr = (
            func.coalesce(reaction_counts.c.cnt, 0)
            + func.coalesce(comment_counts.c.cnt, 0) * 4
        )
        page_ids = [
            row[0]
            for row in id_query.outerjoin(reaction_counts, Post.id == reaction_counts.c.post_id)
            .outerjoin(comment_counts, Post.id == comment_counts.c.post_id)
            .order_by(score_expr.desc(), Post.createdAt.desc(), Post.id.desc())
            .offset(start)
            .limit(limit)
            .all()
        ]
    else:
        # Personalized For You feed: bounded candidate projection + engagement/recency/diversity ranking
        # Exclude the current viewer's own interactions so they cannot boost their own feed items.
        reaction_counts = (
            db.query(PostReaction.postId.label("post_id"), func.count(PostReaction.id).label("cnt"))
            .filter(PostReaction.userId != auth.user_id)
            .group_by(PostReaction.postId)
            .subquery()
        )
        comment_counts = (
            db.query(Comment.postId.label("post_id"), func.count(Comment.id).label("cnt"))
            .filter(Comment.moderationStatus == ModerationStatus.PUBLISHED, Comment.authorId != auth.user_id)
            .group_by(Comment.postId)
            .subquery()
        )
        bookmark_counts = (
            db.query(Bookmark.postId.label("post_id"), func.count(Bookmark.id).label("cnt"))
            .filter(Bookmark.userId != auth.user_id)
            .group_by(Bookmark.postId)
            .subquery()
        )
        candidates_rows = (
            _apply_filters(
                db.query(
                    Post.id,
                    Post.communityId,
                    Post.category,
                    Post.tags,
                    Post.createdAt,
                    Post.authorId,
                    Post.isAnonymous,
                    Post.isSharedToCampus,
                    User.department.label("author_dept"),
                    func.coalesce(reaction_counts.c.cnt, 0).label("react_cnt"),
                    func.coalesce(comment_counts.c.cnt, 0).label("comm_cnt"),
                    func.coalesce(bookmark_counts.c.cnt, 0).label("book_cnt"),
                )
                .outerjoin(User, Post.authorId == User.id)
                .outerjoin(reaction_counts, Post.id == reaction_counts.c.post_id)
                .outerjoin(comment_counts, Post.id == comment_counts.c.post_id)
                .outerjoin(bookmark_counts, Post.id == bookmark_counts.c.post_id)
            )
            .order_by(Post.createdAt.desc(), Post.id.desc())
            .limit(200)
            .all()
        )
        current_user = getattr(request.state, "current_user", None)
        if current_user is not None:
            user_interests = list(current_user.interests) if current_user.interests else []
            user_department = current_user.department or ""
        else:
            user_row = db.query(User.interests, User.department).filter(User.id == auth.user_id).first()
            user_interests = list(user_row[0]) if user_row and user_row[0] else []
            user_department = user_row[1] if user_row and user_row[1] else ""
        joined_comms = (
            db.query(Community.id, Community.interestTags)
            .join(CommunityMember, CommunityMember.communityId == Community.id)
            .filter(CommunityMember.userId == auth.user_id, CommunityMember.status == "JOINED")
            .all()
        )
        joined_ids = [row[0] for row in joined_comms]
        comm_interest_tags = [
            str(t) for row in joined_comms for t in (row[1] or []) if str(t).strip()
        ]
        topic_affinities = _compute_topic_affinities(db, auth.user_id)
        ctx = RankingContext(
            user_id=auth.user_id,
            user_interests=user_interests,
            joined_community_ids=joined_ids,
            user_department=user_department,
            topic_affinities=topic_affinities,
            community_interest_tags=comm_interest_tags,
            filter_mode="for_you",
        )

        pool_items: list[CandidateItem] = [
            CandidateItem(
                id=row.id,
                source_type="post",
                bucket="home",
                category=row.category,
                tags=list(row.tags or []),
                community_id=row.communityId,
                department=None if row.isAnonymous else row.author_dept,
                engagement_raw=float(row.react_cnt + row.comm_cnt * 2 + row.book_cnt * 1.5),
                created_at=row.createdAt,
                author_id=None if row.isAnonymous else row.authorId,
                is_shared_to_campus=bool(row.isSharedToCampus),
            )
            for row in candidates_rows
        ]

        highlights_out = []
        if not communityId and not category and page == 1:
            # Softly include eligible Study & Fun Zone highlights (~20% Study, ~20% Fun Zone) on page 1 in 1 query
            answer_counts = (
                select(DoubtAnswer.doubtId.label("doubt_id"), func.count(DoubtAnswer.id).label("cnt"))
                .group_by(DoubtAnswer.doubtId)
                .subquery()
            )
            doubt_sq = (
                select(
                    literal("study_doubt").label("src"),
                    StudyDoubt.id.label("item_id"),
                    StudyDoubt.category.label("cat"),
                    StudyDoubt.subject.label("extra1"),
                    StudyDoubt.department.label("extra2"),
                    StudyDoubt.title.label("title"),
                    StudyDoubt.details.label("summary_raw"),
                    StudyDoubt.isAnonymous.label("is_anon"),
                    func.coalesce(answer_counts.c.cnt, 0).label("eng"),
                    StudyDoubt.createdAt.label("created_at"),
                    User.id.label("auth_id"),
                    User.displayName.label("auth_name"),
                    User.avatarId.label("auth_avatar"),
                )
                .select_from(StudyDoubt)
                .outerjoin(answer_counts, StudyDoubt.id == answer_counts.c.doubt_id)
                .outerjoin(User, StudyDoubt.authorId == User.id)
                .order_by(StudyDoubt.createdAt.desc())
                .limit(10)
                .subquery()
            )
            note_sq = (
                select(
                    literal("study_note").label("src"),
                    StudyNote.id.label("item_id"),
                    literal("Study Resource").label("cat"),
                    StudyNote.subject.label("extra1"),
                    StudyNote.department.label("extra2"),
                    StudyNote.title.label("title"),
                    StudyNote.description.label("summary_raw"),
                    literal(False).label("is_anon"),
                    StudyNote.downloads.label("eng"),
                    StudyNote.createdAt.label("created_at"),
                    User.id.label("auth_id"),
                    User.displayName.label("auth_name"),
                    User.avatarId.label("auth_avatar"),
                )
                .select_from(StudyNote)
                .outerjoin(User, StudyNote.uploaderId == User.id)
                .order_by(StudyNote.createdAt.desc())
                .limit(8)
                .subquery()
            )
            qotd_sq = (
                select(
                    literal("daily_question").label("src"),
                    DailyQuestion.id.label("item_id"),
                    literal("Question of the Day").label("cat"),
                    literal(None).label("extra1"),
                    literal(None).label("extra2"),
                    literal("Question of the Day").label("title"),
                    DailyQuestion.prompt.label("summary_raw"),
                    literal(False).label("is_anon"),
                    literal(5).label("eng"),
                    DailyQuestion.createdAt.label("created_at"),
                    literal(None).label("auth_id"),
                    literal(None).label("auth_name"),
                    literal(None).label("auth_avatar"),
                )
                .select_from(DailyQuestion)
                .order_by(DailyQuestion.createdAt.desc())
                .limit(1)
                .subquery()
            )
            vote_counts = (
                select(CampusBattleVote.battleId.label("battle_id"), func.count(CampusBattleVote.id).label("cnt"))
                .group_by(CampusBattleVote.battleId)
                .subquery()
            )
            battle_sq = (
                select(
                    literal("campus_battle").label("src"),
                    CampusBattle.id.label("item_id"),
                    literal("Campus Battle").label("cat"),
                    CampusBattle.leftLabel.label("extra1"),
                    CampusBattle.rightLabel.label("extra2"),
                    CampusBattle.title.label("title"),
                    literal("").label("summary_raw"),
                    literal(False).label("is_anon"),
                    func.coalesce(vote_counts.c.cnt, 0).label("eng"),
                    CampusBattle.createdAt.label("created_at"),
                    literal(None).label("auth_id"),
                    literal(None).label("auth_name"),
                    literal(None).label("auth_avatar"),
                )
                .select_from(CampusBattle)
                .outerjoin(vote_counts, CampusBattle.id == vote_counts.c.battle_id)
                .where(CampusBattle.isActive.is_(True))
                .order_by(CampusBattle.createdAt.desc())
                .limit(5)
                .subquery()
            )
            meme_sq = (
                select(
                    literal("campus_meme").label("src"),
                    CampusMeme.id.label("item_id"),
                    CampusMeme.tag.label("cat"),
                    literal(None).label("extra1"),
                    literal(None).label("extra2"),
                    CampusMeme.tag.label("title"),
                    CampusMeme.caption.label("summary_raw"),
                    CampusMeme.isAnonymous.label("is_anon"),
                    literal(3).label("eng"),
                    CampusMeme.createdAt.label("created_at"),
                    User.id.label("auth_id"),
                    User.displayName.label("auth_name"),
                    User.avatarId.label("auth_avatar"),
                )
                .select_from(CampusMeme)
                .outerjoin(User, CampusMeme.authorId == User.id)
                .where(CampusMeme.moderationStatus == ModerationStatus.PUBLISHED)
                .order_by(CampusMeme.createdAt.desc())
                .limit(6)
                .subquery()
            )

            hl_union = union_all(
                select(doubt_sq),
                select(note_sq),
                select(qotd_sq),
                select(battle_sq),
                select(meme_sq),
            )
            for row in db.execute(hl_union).all():
                author_obj = (
                    {"id": row.auth_id, "displayName": row.auth_name, "avatarId": row.auth_avatar}
                    if (not row.is_anon and row.auth_id is not None)
                    else None
                )
                if row.src == "study_doubt":
                    pool_items.append(
                        CandidateItem(
                            id=f"study_doubt:{row.item_id}",
                            source_type="study_doubt",
                            bucket="study",
                            category=row.cat,
                            tags=[row.extra1, row.extra2],
                            community_id=None,
                            department=row.extra2,
                            engagement_raw=float(row.eng * 2),
                            created_at=row.created_at,
                            payload={
                                "id": row.item_id,
                                "sourceType": "study_doubt",
                                "targetSection": "study-hub",
                                "title": row.title,
                                "summary": (row.summary_raw or "")[:200],
                                "category": row.extra1,
                                "isAnonymous": bool(row.is_anon),
                                "author": author_obj,
                                "createdAt": row.created_at.isoformat(),
                            },
                        )
                    )
                elif row.src == "study_note":
                    pool_items.append(
                        CandidateItem(
                            id=f"study_note:{row.item_id}",
                            source_type="study_note",
                            bucket="study",
                            category="Study Resource",
                            tags=[row.extra1, row.extra2],
                            community_id=None,
                            department=row.extra2,
                            engagement_raw=float(row.eng),
                            created_at=row.created_at,
                            payload={
                                "id": row.item_id,
                                "sourceType": "study_note",
                                "targetSection": "study-hub",
                                "title": row.title,
                                "summary": (row.summary_raw or "")[:200],
                                "category": row.extra1,
                                "isAnonymous": False,
                                "author": author_obj,
                                "createdAt": row.created_at.isoformat(),
                            },
                        )
                    )
                elif row.src == "daily_question":
                    pool_items.append(
                        CandidateItem(
                            id=f"daily_question:{row.item_id}",
                            source_type="daily_question",
                            bucket="fun_zone",
                            category="Question of the Day",
                            tags=["qotd", "campus"],
                            community_id=None,
                            department=None,
                            engagement_raw=5.0,
                            created_at=row.created_at,
                            payload={
                                "id": row.item_id,
                                "sourceType": "daily_question",
                                "targetSection": "fun-zone",
                                "title": "Question of the Day",
                                "summary": row.summary_raw,
                                "category": "Fun Zone",
                                "isAnonymous": False,
                                "author": None,
                                "createdAt": row.created_at.isoformat(),
                            },
                        )
                    )
                elif row.src == "campus_battle":
                    pool_items.append(
                        CandidateItem(
                            id=f"campus_battle:{row.item_id}",
                            source_type="campus_battle",
                            bucket="fun_zone",
                            category="Campus Battle",
                            tags=["battle", "fun"],
                            community_id=None,
                            department=None,
                            engagement_raw=float(row.eng),
                            created_at=row.created_at,
                            payload={
                                "id": row.item_id,
                                "sourceType": "campus_battle",
                                "targetSection": "fun-zone",
                                "title": row.title,
                                "summary": f"{row.extra1} vs {row.extra2}",
                                "category": "Campus Battle",
                                "isAnonymous": False,
                                "author": None,
                                "createdAt": row.created_at.isoformat(),
                            },
                        )
                    )
                elif row.src == "campus_meme":
                    pool_items.append(
                        CandidateItem(
                            id=f"campus_meme:{row.item_id}",
                            source_type="campus_meme",
                            bucket="fun_zone",
                            category=row.cat or "Campus Meme",
                            tags=[row.cat or "meme", "fun"],
                            community_id=None,
                            department=None,
                            engagement_raw=3.0,
                            created_at=row.created_at,
                            payload={
                                "id": row.item_id,
                                "sourceType": "campus_meme",
                                "targetSection": "fun-zone",
                                "title": row.title or "Campus Shot / Meme",
                                "summary": (row.summary_raw or "")[:200],
                                "category": "Fun Zone",
                                "isAnonymous": bool(row.is_anon),
                                "author": author_obj,
                                "createdAt": row.created_at.isoformat(),
                            },
                        )
                    )

        ranked_all = diversify_ranked_items(pool_items, ctx, limit=start + limit)
        page_items = ranked_all[start : start + limit]
        page_ids = [it.id for it in page_items if it.source_type == "post"]
        highlights_out = [
            {**it.payload, "slotIndex": idx}
            for idx, it in enumerate(page_items)
            if it.source_type != "post" and it.payload is not None
        ]

    if not page_ids and not highlights_out:
        return {"posts": [], "highlights": [], "page": page, "limit": limit}

    hydrated = (
        db.query(Post)
        .filter(Post.id.in_(page_ids))
        .options(*_post_load_options())
        .all()
        if page_ids
        else []
    )
    order_map = {pid: idx for idx, pid in enumerate(page_ids)}
    sliced = sorted(hydrated, key=lambda p: order_map[p.id])

    post_att_map = load_attachments_map(db, "post", [p.id for p in sliced])
    comments_by_post, comment_likes_map = _load_comments_for_posts(
        db, [p.id for p in sliced], auth.user_id
    )
    bookmarked_ids, poll_counts_map, user_poll_votes_map = load_post_viewer_context(
        db, sliced, auth.user_id
    )
    sanitized = [
        _serialize_post(
            p,
            auth.user_id,
            post_attachments=post_att_map.get(p.id, []),
            bookmarked_post_ids=bookmarked_ids,
            poll_counts_map=poll_counts_map,
            user_poll_votes_map=user_poll_votes_map,
            preloaded_comments=comments_by_post.get(p.id, []),
            comment_likes_map=comment_likes_map,
        )
        for p in sliced
    ]

    return {"posts": sanitized, "highlights": highlights_out, "page": page, "limit": limit}


@router.get("/bookmarks/me")
def list_my_bookmarks(
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(Bookmark)
        .filter(Bookmark.userId == auth.user_id)
        .order_by(Bookmark.createdAt.desc())
        .options(selectinload(Bookmark.post).selectinload(Post.author))
        .all()
    )
    return {
        "bookmarks": [
            {
                "id": b.post.id,
                "title": b.post.title,
                "content": b.post.content,
                "category": b.post.category,
                "isAnonymous": b.post.isAnonymous,
                "confessionTargetName": b.post.confessionTargetName
                if (b.post.category or "").lower() in {"confession", "confessions"}
                else None,
                "author": None if b.post.isAnonymous else _public_author(b.post.author),
                "createdAt": b.post.createdAt.isoformat(),
            }
            for b in rows
            if b.post.moderationStatus == ModerationStatus.PUBLISHED
            and not b.post.isArchived
            and _can_view_post(db, b.post, auth)
        ]
    }


@router.get("/{post_id}")
def get_post_detail(
    post_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    post = (
        db.query(Post)
        .filter(Post.id == post_id)
        .options(*_post_load_options())
        .first()
    )
    if post is None or post.moderationStatus == ModerationStatus.REMOVED:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found.")

    _assert_can_view_post(db, post, auth)

    is_staff = auth.role.upper() in (
        "SUPER_ADMIN",
        "ADMIN",
        "MODERATOR",
        "COMMUNITY_MODERATOR",
    )
    if post.moderationStatus == ModerationStatus.PENDING_REVIEW:
        if post.authorId != auth.user_id and not is_staff:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to view this post.",
            )

    if post.moderationStatus == ModerationStatus.PUBLISHED and post.authorId != auth.user_id:
        existing_view = (
            db.query(PostView.id)
            .filter(PostView.userId == auth.user_id, PostView.postId == post.id)
            .first()
        )
        if existing_view is None:
            db.add(PostView(userId=auth.user_id, postId=post.id))
            try:
                db.commit()
            except IntegrityError:
                db.rollback()

    post_att_map = load_attachments_map(db, "post", [post.id])
    comments_by_post, comment_likes_map = _load_comments_for_posts(
        db, [post.id], auth.user_id
    )
    post_comments = comments_by_post.get(post.id, [])
    all_comment_ids = [c.id for c in post_comments]
    comment_att_map = load_attachments_map(db, "comment", all_comment_ids)
    bookmarked_ids, poll_counts_map, user_poll_votes_map = load_post_viewer_context(
        db, [post], auth.user_id
    )
    return {
        "post": _serialize_post(
            post,
            auth.user_id,
            post_attachments=post_att_map.get(post.id, []),
            comment_attachments_map=comment_att_map,
            bookmarked_post_ids=bookmarked_ids,
            poll_counts_map=poll_counts_map,
            user_poll_votes_map=user_poll_votes_map,
            preloaded_comments=post_comments,
            comment_likes_map=comment_likes_map,
        )
    }


@router.post("/{post_id}/bookmark")
def toggle_bookmark(
    post_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    existing = (
        db.query(Bookmark)
        .filter(Bookmark.userId == auth.user_id, Bookmark.postId == post_id)
        .first()
    )
    if existing:
        # Removing is always allowed, even if the post was taken down meanwhile.
        db.delete(existing)
        db.commit()
        return {"bookmarked": False}

    post = _get_published_post(db, post_id, auth)
    db.add(Bookmark(userId=auth.user_id, postId=post.id))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()  # double-tap race: the bookmark already exists
    return {"bookmarked": True}


def _post_target_rooms(post: Post) -> list[str]:
    rooms: list[str] = []
    if post.communityId is None or post.isSharedToCampus:
        rooms.append("campus:global")
    if post.communityId:
        rooms.append(f"community:{post.communityId}")
    return rooms


@router.post("", status_code=status.HTTP_201_CREATED, dependencies=[Depends(content_write_rate_limiter)])
def create_post(
    body: CreatePostRequest,
    request: Request,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    # IDOR: a client-supplied communityId must not let anyone post into a community they
    # have not JOINED (PENDING members must be rejected).
    shared_to_campus = False
    community_name: str | None = None
    if body.communityId:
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
            .filter(Community.id == body.communityId)
            .first()
        )
        comm = row[0] if row else None
        member_id = row[1] if row else None
        if comm is None or not comm.isActive or comm.isArchived:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Community not found.",
            )
        if member_id is None and not _is_portal_admin(auth.role):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Join this community before posting in it.",
            )
        community_name = comm.name
        shared_to_campus = bool(body.isSharedToCampus) and comm.visibility == "PUBLIC"

    poll_json = body.pollJson.model_dump() if body.pollJson else None

    # The poll question and options are user text too; they must go through moderation.
    moderated_text = f"{body.title or ''} {body.confessionTargetName or ''} {body.content}"
    if poll_json:
        option_text = " ".join(o["text"] for o in poll_json["options"])
        moderated_text = f"{moderated_text} {poll_json['question']} {option_text}"
    decision = moderation_pipeline.evaluate(db, moderated_text, "post")

    claimed_assets = (
        validate_and_claim_media_ids(db, body.mediaIds, user_id=auth.user_id, target_type="post")
        if body.mediaIds
        else []
    )
    resolved_image_urls = list(body.imageUrls)
    if claimed_assets and not resolved_image_urls:
        resolved_image_urls = [
            att["url"]
            for att in (serialize_media_asset(a) for a in claimed_assets)
            if isinstance(att.get("url"), str) and att["url"]
        ][:MAX_ATTACHMENTS_PER_ITEM]

    post = Post(
        authorId=auth.user_id,
        communityId=body.communityId,
        category=body.category,
        isAnonymous=body.isAnonymous,
        isSharedToCampus=shared_to_campus,
        confessionTargetName=body.confessionTargetName,
        title=body.title,
        content=body.content,
        imageUrls=resolved_image_urls,
        tags=[],
        pollJson=poll_json,
        moderationStatus=decision.status,
        moderationEvidence=decision.evidence,
    )
    db.add(post)
    if body.tags or claimed_assets:
        db.flush()
    if body.tags:
        _sync_post_hashtags(db, post, body.tags)
    if claimed_assets:
        attach_media_assets(db, claimed_assets, target_type="post", target_id=post.id)
    db.commit()
    serialized_attachments = [serialize_media_asset(a) for a in claimed_assets]
    if post.moderationStatus == ModerationStatus.PUBLISHED:
        author = None if post.isAnonymous else (getattr(request.state, "current_user", None) or db.get(User, auth.user_id))
        emit_realtime_sync(
            "post:created",
            {"post": _serialize_new_post(post, author, community_name, serialized_attachments)},
            rooms=_post_target_rooms(post),
        )

    return {
        "post": {
            "id": post.id,
            "communityId": post.communityId,
            "category": post.category,
            "isSharedToCampus": bool(post.isSharedToCampus),
            "confessionTargetName": post.confessionTargetName,
            "tags": post.tags,
            "moderationStatus": post.moderationStatus.value,
            "isAnonymous": post.isAnonymous,
            "attachments": serialized_attachments,
        },
        "heldForReview": decision.flagged,
    }


def _get_own_live_post(db: Session, post_id: str, user_id: str) -> Post:
    """Posts the caller authored and that have not been removed. Anything else is a 404, so
    callers cannot probe which post ids exist or who owns them."""
    post = db.query(Post).filter(Post.id == post_id).first()
    if (
        post is None
        or post.authorId != user_id
        or post.moderationStatus == ModerationStatus.REMOVED
    ):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found.")
    return post


@router.patch("/{post_id}/archive")
def toggle_archive_post(
    post_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    post = db.query(Post).filter(Post.id == post_id).first()
    if post is None or post.moderationStatus == ModerationStatus.REMOVED:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found.")
    if post.authorId != auth.user_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the post author can archive or restore this post.",
        )
    post.isArchived = not bool(post.isArchived)
    db.commit()
    return {"id": post.id, "isArchived": post.isArchived}


@router.patch("/{post_id}", dependencies=[Depends(content_write_rate_limiter)])
def edit_post(
    post_id: str,
    body: EditPostRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    # Previously an author could edit a REMOVED post and, if the new text passed the automatic
    # check, bring it back to PUBLISHED, undoing a moderator's removal or their own delete.
    existing = _get_own_live_post(db, post_id, auth.user_id)

    next_title = body.title if body.title is not None else existing.title
    decision = moderation_pipeline.evaluate(db, f"{next_title or ''} {body.content}", "post")

    existing.title = next_title
    existing.content = body.content
    if body.isSharedToCampus is not None:
        is_confession = (existing.category or "").strip().lower() in {"confession", "confessions"}
        if existing.communityId and not is_confession:
            comm = db.query(Community).filter(Community.id == existing.communityId).first()
            existing.isSharedToCampus = bool(body.isSharedToCampus) and (comm is not None and comm.visibility == "PUBLIC")
        else:
            existing.isSharedToCampus = False
    existing.moderationStatus = decision.status
    existing.moderationEvidence = decision.evidence
    db.commit()

    rooms = _post_target_rooms(existing)
    if existing.moderationStatus == ModerationStatus.PUBLISHED:
        emit_realtime_sync(
            "post:updated",
            {
                "id": existing.id,
                "title": existing.title,
                "content": existing.content,
                "isSharedToCampus": bool(existing.isSharedToCampus),
            },
            rooms=rooms,
        )
    else:
        emit_realtime_sync("post:deleted", {"id": existing.id}, rooms=rooms)

    return {
        "post": {
            "id": existing.id,
            "moderationStatus": existing.moderationStatus.value,
            "isSharedToCampus": bool(existing.isSharedToCampus),
        },
        "heldForReview": decision.flagged,
    }


@router.delete("/{post_id}")
def delete_post(
    post_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    existing = _get_own_live_post(db, post_id, auth.user_id)
    target_rooms = _post_target_rooms(existing)
    existing.moderationStatus = ModerationStatus.REMOVED
    released_asset_ids = release_attachments_for_target(
        db, target_type="post", target_id=existing.id, preserve_for_moderation=False
    )
    cleanup_ids = (
        prepare_media_cleanup(db, existing.imageUrls, exclude_post_id=existing.id)
        if existing.imageUrls
        else []
    )
    for aid in prepare_media_cleanup_by_ids(db, released_asset_ids, exclude_post_id=existing.id):
        if aid not in cleanup_ids:
            cleanup_ids.append(aid)
    db.commit()
    log = logging.getLogger(__name__)
    try:
        execute_media_cleanup(db, cleanup_ids)
    except Exception as exc:
        log.warning("Post-commit media cleanup failed for post deletion (%s)", type(exc).__name__)
    try:
        emit_realtime_sync("post:deleted", {"id": post_id}, rooms=target_rooms)
    except Exception as exc:
        log.warning("Post-commit realtime emit failed for post deletion (%s)", type(exc).__name__)
    return {"ok": True}


@router.post("/{post_id}/comments", status_code=status.HTTP_201_CREATED, dependencies=[Depends(content_write_rate_limiter)])
def create_comment(
    post_id: str,
    body: CreateCommentRequest,
    request: Request,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    post = _get_published_post(db, post_id, auth)

    parent_id = body.parentId
    if parent_id:
        # The parent must be a visible comment on THIS post. Without this check a reply could
        # be attached to a comment on a different (or removed/private) post.
        parent = (
            db.query(Comment)
            .filter(
                Comment.id == parent_id,
                Comment.postId == post.id,
                Comment.moderationStatus == ModerationStatus.PUBLISHED,
            )
            .first()
        )
        if parent is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Parent comment not found.")
        # Threads are two levels deep; replying to a reply attaches to the same top-level comment.
        parent_id = parent.parentId or parent.id

    target_type = "reply" if parent_id else "comment"
    decision = moderation_pipeline.evaluate(db, body.content, target_type)

    if len(body.mediaIds) > 1:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Maximum 1 image attachment allowed per reply.",
        )

    claimed_assets = (
        validate_and_claim_media_ids(db, body.mediaIds, user_id=auth.user_id, target_type="comment")
        if body.mediaIds
        else []
    )

    comment = Comment(
        postId=post.id,
        authorId=auth.user_id,
        parentId=parent_id,
        isAnonymous=body.isAnonymous,
        content=body.content,
        moderationStatus=decision.status,
        moderationEvidence=decision.evidence,
    )
    db.add(comment)
    if claimed_assets:
        db.flush()
        attach_media_assets(db, claimed_assets, target_type="comment", target_id=comment.id)
    db.commit()
    serialized_attachments = [serialize_media_asset(a) for a in claimed_assets]
    if comment.moderationStatus == ModerationStatus.PUBLISHED:
        author_obj = None
        if not comment.isAnonymous:
            u = getattr(request.state, "current_user", None) or db.query(User).filter(User.id == auth.user_id).first()
            if u is not None:
                author_obj = _public_author(u)
        emit_realtime_sync(
            "comment:created",
            {
                "postId": post.id,
                "parentId": parent_id,
                "comment": {
                    "id": comment.id,
                    "isAnonymous": comment.isAnonymous,
                    "author": author_obj,
                    "content": comment.content,
                    "createdAt": comment.createdAt.isoformat(),
                    "likes": 0,
                    "liked": False,
                    "attachments": serialized_attachments,
                    "replies": [],
                },
            },
            rooms=_post_target_rooms(post),
        )

    return {
        "comment": {
            "id": comment.id,
            "moderationStatus": comment.moderationStatus.value,
            "isAnonymous": comment.isAnonymous,
            "attachments": serialized_attachments,
        },
        "heldForReview": decision.flagged,
    }


@router.delete("/{post_id}/comments/{comment_id}")
def delete_comment(
    post_id: str,
    comment_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    comment = (
        db.query(Comment)
        .filter(Comment.id == comment_id, Comment.postId == post_id)
        .first()
    )
    if comment is None or comment.moderationStatus == ModerationStatus.REMOVED:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Comment not found.")

    post = db.query(Post).filter(Post.id == post_id).first()
    if post is None or post.moderationStatus == ModerationStatus.REMOVED:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found.")

    is_staff = auth.role in (UserRole.ADMIN, UserRole.SUPER_ADMIN)
    if comment.authorId != auth.user_id and not is_staff:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only delete your own comments or replies.",
        )

    is_moderation_removal = comment.authorId != auth.user_id
    comment.moderationStatus = ModerationStatus.REMOVED
    released_ids = release_attachments_for_target(
        db,
        target_type="comment",
        target_id=comment.id,
        preserve_for_moderation=is_moderation_removal,
    )
    cleanup_ids = prepare_media_cleanup_by_ids(db, released_ids)
    db.commit()
    execute_media_cleanup(db, cleanup_ids)
    emit_realtime_sync(
        "comment:deleted",
        {"postId": post.id, "commentId": comment_id},
        rooms=_post_target_rooms(post),
    )
    return {"ok": True}


@router.post("/{post_id}/react")
def react_to_post(
    post_id: str,
    body: ReactRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    post = _get_published_post(db, post_id, auth)

    existing = (
        db.query(PostReaction)
        .filter(PostReaction.postId == post.id, PostReaction.userId == auth.user_id)
        .first()
    )
    result_reacted: str | None = body.type
    if existing and existing.type == body.type:
        db.delete(existing)
        db.commit()
        result_reacted = None
    else:
        if existing:
            existing.type = body.type
        else:
            db.add(PostReaction(postId=post.id, userId=auth.user_id, type=body.type))
        try:
            db.commit()
        except IntegrityError:
            db.rollback()  # concurrent double-tap created the row first
            existing = (
                db.query(PostReaction)
                .filter(PostReaction.postId == post.id, PostReaction.userId == auth.user_id)
                .first()
            )
            if existing:
                existing.type = body.type
                db.commit()

    counts_rows = (
        db.query(PostReaction.type, func.count(PostReaction.id))
        .filter(PostReaction.postId == post.id)
        .group_by(PostReaction.type)
        .all()
    )
    counts = {rtype: int(cnt) for rtype, cnt in counts_rows}
    emit_realtime_sync(
        "reaction:updated",
        {"postId": post.id, "reactions": counts, "likes": sum(counts.values())},
        rooms=_post_target_rooms(post),
    )
    return {"reacted": result_reacted, "reactions": counts, "likes": sum(counts.values())}


@router.post("/{post_id}/report", status_code=status.HTTP_201_CREATED, dependencies=[Depends(report_rate_limiter)])
def report_post(
    post_id: str,
    body: ReportRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    post = _get_published_post(db, post_id, auth)
    if post.authorId == auth.user_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You cannot report your own post.",
        )

    report = Report(
        reporterId=auth.user_id,
        targetType="Post",
        targetId=post.id,
        snippet=post.content[:120],
        reason=body.reason,
        communityId=post.communityId,
        reportedUserId=post.authorId,
    )
    db.add(report)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You have already reported this post.",
        )

    recipient_ids = notify_staff_on_new_report(db, report)
    db.commit()
    db.refresh(report)
    emit_report_notifications_sync(report, recipient_ids)

    return {"report": {"id": report.id, "status": report.status.value}}


@router.post("/{post_id}/poll/vote")
def vote_poll(
    post_id: str,
    body: PollVoteRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    post = (
        db.query(Post)
        .options(selectinload(Post.pollVotes))
        .filter(Post.id == post_id)
        .first()
    )
    if post is None or post.moderationStatus != ModerationStatus.PUBLISHED:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found.")
    _assert_can_view_post(db, post, auth)
    if not post.pollJson or not isinstance(post.pollJson, dict):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Post does not have a poll.")

    valid_option_ids = {str(opt.get("id", "")) for opt in (post.pollJson.get("options") or [])}
    if body.optionId not in valid_option_ids:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid poll option.")

    db.add(PollVote(postId=post.id, userId=auth.user_id, optionId=body.optionId))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You have already voted on this poll.",
        )

    db.expire(post, ["pollVotes"])
    db.refresh(post)
    return {"poll": _build_poll_payload(post, auth.user_id)}


@router.post("/{post_id}/comments/{comment_id}/like")
def toggle_comment_like(
    post_id: str,
    comment_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    post = _get_published_post(db, post_id, auth)
    comment = (
        db.query(Comment)
        .filter(
            Comment.id == comment_id,
            Comment.postId == post.id,
            Comment.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .first()
    )
    if comment is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Comment not found.")

    deleted = (
        db.query(CommentLike)
        .filter(CommentLike.commentId == comment.id, CommentLike.userId == auth.user_id)
        .delete(synchronize_session=False)
    )
    if deleted:
        db.commit()
        liked = False
    else:
        db.add(CommentLike(commentId=comment.id, userId=auth.user_id))
        try:
            db.commit()
            liked = True
        except IntegrityError:
            db.rollback()
            liked = True

    total = db.query(CommentLike).filter(CommentLike.commentId == comment.id).count()
    emit_realtime_sync(
        "comment:liked",
        {"postId": post.id, "commentId": comment.id, "likes": total},
        rooms=_post_target_rooms(post),
    )
    return {"liked": liked, "likes": total}