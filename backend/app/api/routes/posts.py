import logging
import threading
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import JSONResponse, Response
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import BaseModel, Field, field_validator, model_validator, model_validator
from sqlalchemy.exc import IntegrityError
from sqlalchemy import String, and_, case, func, literal, or_, select, union_all
from sqlalchemy.orm import Session, defer, joinedload, load_only, selectinload

from app.core.config import get_settings
from app.database.session import get_db, run_short_db_tx
from app.middleware.rate_limit import (
    content_write_rate_limiter,
    public_read_rate_limiter,
    report_rate_limiter,
)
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
    DailyQuestionResponse,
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
from app.services.fun_zone_lifecycle import sync_scheduled_fun_zone
from app.services.feed_cache import (
    FeedCapacityBusyError,
    abort_pool_engagement_mutation,
    begin_pool_engagement_mutation,
    get_cached_global_for_you_pool,
    get_cached_global_highlights,
    get_cached_joined_communities,
    get_cached_post_fragments_with_revs,
    get_cached_topic_affinities,
    get_or_load_global_for_you_pool,
    get_or_load_global_for_you_pool_with_deltas,
    invalidate_comment_fragments,
    invalidate_global_for_you_pool,
    invalidate_post_fragments,
    invalidate_user_topic_affinities,
    record_pool_engagement_delta,
    release_fragment_refresh,
    set_cached_global_for_you_pool,
    set_cached_global_highlights,
    set_cached_joined_communities,
    set_cached_post_fragments,
    set_cached_topic_affinities,
)
from app.services.notifications import notify_admins_on_ml_flag, record_moderation_flag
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
    diversify_fast_candidates,
    diversify_ranked_items,
    feed_ranker,
)
from app.security.jwt import AuthPayload
from app.security.rbac import get_current_user, authenticate_user_in_session, bearer_scheme
from app.security.sanitize import clean_name, clean_text, require_text, validate_https_url
from app.integrations.realtime.socketio_server import emit_realtime_sync
from app.services.notifications import emit_report_notifications_sync, notify_staff_on_new_report
from app.services.saved_posts import (
    bookmark_states, load_compact_viewer_context_batch, post_visibility_condition,
    saved_comment_context, saved_reaction_context, select_saved_page,
)
from app.services.feed_session import (
    decode_cursor,
    decode_keyset_cursor,
    encode_keyset_cursor,
    feed_session_store,
    make_scope_key,
)
from app.services.post_media_privacy import (
    protect_attachments, protect_legacy_images, asset_read_plan, legacy_read_plan, read_media_bytes,
)

_ARCHIVE_VERSION_LOCK = threading.Lock()
_LAST_ARCHIVE_VERSION = 0


_VERSION_KEY_TTL_SECONDS = 604800  # 7 days; timestamp prefix prevents regression after expiry.


def _next_archive_version(post_id: str = "") -> int:
    """Return a monotonic archive-specific revision independent of reaction versions."""
    global _LAST_ARCHIVE_VERSION
    now_ms = time.time_ns() // 1_000_000
    if post_id:
        try:
            from app.integrations.redis_client import get_redis_client
            rclient = get_redis_client()
            if rclient is not None:
                prefix = get_settings().effective_redis_prefix
                akey = f"{prefix}:arver:{post_id}"
                seq = int(rclient.incr(akey))
                if seq == 1 and hasattr(rclient, "expire"):
                    rclient.expire(akey, _VERSION_KEY_TTL_SECONDS)
                candidate = (now_ms << 10) | (seq & 0x3FF)
                with _ARCHIVE_VERSION_LOCK:
                    nxt = candidate if candidate > _LAST_ARCHIVE_VERSION else _LAST_ARCHIVE_VERSION + 1
                    _LAST_ARCHIVE_VERSION = nxt
                    return min(nxt, _MAX_JS_SAFE_INT)
        except Exception:
            pass
    with _ARCHIVE_VERSION_LOCK:
        candidate = now_ms << 10
        nxt = candidate if candidate > _LAST_ARCHIVE_VERSION else _LAST_ARCHIVE_VERSION + 1
        _LAST_ARCHIVE_VERSION = nxt
        return min(nxt, _MAX_JS_SAFE_INT)


_REACTION_VERSION_LOCK = threading.Lock()
_LAST_REACTION_VERSION = 0


_MAX_JS_SAFE_INT = (1 << 53) - 1


def _next_reaction_version(post_id: str = "") -> int:
    """Return a globally comparable, JavaScript-safe (<= 2^53 - 1) monotonic revision.

    Packs epoch milliseconds (41 bits, safe through year 2248) with a 10-bit
    sequence counter (1,024 distinct updates/ms/post). Uses an atomic Redis
    counter across workers when enabled, with a monotonic in-process fallback.
    """
    global _LAST_REACTION_VERSION
    now_ms = time.time_ns() // 1_000_000
    if post_id:
        try:
            from app.integrations.redis_client import get_redis_client
            rclient = get_redis_client()
            if rclient is not None:
                prefix = get_settings().effective_redis_prefix
                rkey = f"{prefix}:rxver:{post_id}"
                seq = int(rclient.incr(rkey))
                if seq == 1 and hasattr(rclient, "expire"):
                    rclient.expire(rkey, _VERSION_KEY_TTL_SECONDS)
                candidate = (now_ms << 10) | (seq & 0x3FF)
                with _REACTION_VERSION_LOCK:
                    nxt = candidate if candidate > _LAST_REACTION_VERSION else _LAST_REACTION_VERSION + 1
                    _LAST_REACTION_VERSION = nxt
                    return min(nxt, _MAX_JS_SAFE_INT)
        except Exception:
            pass
    with _REACTION_VERSION_LOCK:
        candidate = now_ms << 10
        nxt = candidate if candidate > _LAST_REACTION_VERSION else _LAST_REACTION_VERSION + 1
        _LAST_REACTION_VERSION = nxt
        return min(nxt, _MAX_JS_SAFE_INT)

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
    clientSubmissionId: str | None = Field(default=None, min_length=8, max_length=80)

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


ALLOWED_REACTION_TYPES = (
    "love",
    "laugh",
    "fire",
    "skull",
    "cry",
    "wow",
    "clap",
    "hundred",
    "win",
    "think",
    "like",
    "interesting",
    "support",
)


class ReactRequest(BaseModel):
    type: Literal[
        "love",
        "laugh",
        "fire",
        "skull",
        "cry",
        "wow",
        "clap",
        "hundred",
        "win",
        "think",
        "like",
        "interesting",
        "support",
    ] = "like"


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

    return db.query(Post.id).filter(Post.id == post.id, post_visibility_condition(auth)).first() is not None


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


def _build_poll_payload_from_json(
    poll_json: dict[str, Any] | None,
    *,
    vote_counts: dict[str, int],
    voted_option_id: str | None = None,
) -> dict[str, Any] | None:
    if not poll_json or not isinstance(poll_json, dict):
        return None
    raw_options = poll_json.get("options") or []
    total_votes = sum(vote_counts.values())
    options = []
    for opt in raw_options:
        oid = str(opt.get("id", ""))
        v_count = vote_counts.get(oid, 0)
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
        "question": poll_json.get("question", ""),
        "endsIn": poll_json.get("endsIn", "24h"),
        "options": options,
        "totalVotes": total_votes,
        "votedOptionId": voted_option_id,
    }


def _build_public_post_fragment(
    p: Post,
    post_attachments: list[dict[str, Any]] | None,
) -> dict[str, Any]:
    """Build an immutable viewer-neutral public fragment for a published post.

    NEVER stores viewer-specific flags (isOwnPost, bookmarked, myReaction,
    votedOptionId), temporary signed URLs, or author identity in public `author`
    for anonymous/confession posts. `_authorId` is used strictly server-side to
    derive `isOwnPost` and private media URLs and is NEVER emitted in JSON.
    """
    is_confession = (p.category or "").strip().lower() in {"confession", "confessions"}
    is_anon = bool(p.isAnonymous or is_confession)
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
        "author": None if is_anon else _public_author(p.author),
        "title": p.title,
        "content": p.content,
        "tags": list(p.tags or []),
        "createdAt": p.createdAt.isoformat(),
        "_authorId": p.authorId,
        "_isAnon": is_anon,
        "_rawImageUrls": list(p.imageUrls or ()),
        "_rawAttachments": list(post_attachments or ()),
        "_pollJson": p.pollJson if (p.pollJson and isinstance(p.pollJson, dict)) else None,
    }


def _assemble_compact_post_from_fragment(
    frag: dict[str, Any],
    current_user_id: str,
    *,
    bookmarked_ids: set[str],
    poll_counts_map: dict[str, dict[str, int]],
    user_poll_votes_map: dict[str, str],
    reaction_counts_map: dict[str, dict[str, int]],
    my_reactions_map: dict[str, str],
    comment_previews: list[Any],
    comment_likes_map: dict[str, tuple[int, bool]],
    comment_count_entry: Any,
) -> dict[str, Any]:
    """Assemble a fresh per-viewer compact post payload from a cached public fragment."""
    pid = frag["id"]
    author_id = frag["_authorId"]
    is_anon = frag["_isAnon"]
    raw_poll = frag["_pollJson"]
    r_counts = reaction_counts_map.get(pid, {})

    replies_by_parent: dict[str, list[Any]] = {}
    top_comments: list[Any] = []
    for c in comment_previews:
        if c.moderationStatus != ModerationStatus.PUBLISHED:
            continue
        if c.parentId is None:
            top_comments.append(c)
        else:
            replies_by_parent.setdefault(c.parentId, []).append(c)

    def _serialize_preview_comment(c: Any, include_replies: bool) -> dict[str, Any]:
        likes_cnt, liked_me = comment_likes_map.get(c.id, (0, False))
        out = {
            "id": c.id,
            "postId": c.postId,
            "isAnonymous": c.isAnonymous,
            "isOwnComment": c.authorId == current_user_id,
            "author": None if c.isAnonymous else c.author,
            "content": c.content,
            "likes": likes_cnt,
            "likedByMe": liked_me,
            "createdAt": c.createdAt.isoformat(),
            "attachments": [],
        }
        if include_replies:
            out["replies"] = [_serialize_preview_comment(r, False) for r in replies_by_parent.get(c.id, [])]
        return out

    comments_out = [_serialize_preview_comment(c, True) for c in top_comments]
    c_count = int(
        comment_count_entry.get("commentCount", 0)
        if isinstance(comment_count_entry, dict)
        else (comment_count_entry or 0)
    )
    r_count = int(
        comment_count_entry.get("replyCount", 0)
        if isinstance(comment_count_entry, dict)
        else 0
    )

    return {
        "id": pid,
        "communityId": frag["communityId"],
        "communityName": frag["communityName"],
        "category": frag["category"],
        "isAnonymous": frag["isAnonymous"],
        "isAnnouncement": frag["isAnnouncement"],
        "isSharedToCampus": frag["isSharedToCampus"],
        "confessionTargetName": frag["confessionTargetName"],
        "isArchived": frag["isArchived"],
        "moderationStatus": frag["moderationStatus"],
        "isOwnPost": author_id == current_user_id,
        "bookmarked": pid in bookmarked_ids,
        "author": frag["author"],
        "title": frag["title"],
        "content": frag["content"],
        "imageUrls": protect_legacy_images(frag["_rawImageUrls"], pid, author_id, is_anon),
        "attachments": protect_attachments(frag["_rawAttachments"], pid, author_id, is_anon),
        "tags": frag["tags"],
        "poll": (
            _build_poll_payload_from_json(
                raw_poll,
                vote_counts=poll_counts_map.get(pid, {}),
                voted_option_id=user_poll_votes_map.get(pid),
            )
            if raw_poll is not None
            else None
        ),
        "createdAt": frag["createdAt"],
        "comments": comments_out,
        "reactionCounts": r_counts,
        "likes": sum(r_counts.values()),
        "myReaction": my_reactions_map.get(pid),
        "commentCount": c_count,
        "replyCount": r_count,
        "commentsTruncated": c_count > len(comments_out),
    }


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


def _post_batch_load_options():
    """Lightweight eager-load options for batch feed/community endpoints using tuple-projected reactions/comments."""
    return (
        joinedload(Post.author).load_only(
            User.id,
            User.displayName,
            User.handle,
            User.department,
            User.year,
            User.avatarId,
        ),
        joinedload(Post.community).load_only(Community.id, Community.name),
        defer(Post.moderationEvidence),
    )


@dataclass(slots=True)
class _ProjectedComment:
    id: str
    postId: str
    parentId: str | None
    authorId: str
    isAnonymous: bool
    content: str
    createdAt: datetime
    author: dict[str, Any] | None
    moderationStatus: ModerationStatus = ModerationStatus.PUBLISHED


def _load_reactions_for_posts(
    db: Session,
    post_ids: list[str],
) -> dict[str, list[dict[str, str]]]:
    """Batch-load compact post reactions without ORM or User-profile join overhead."""
    if not post_ids:
        return {}
    rows = (
        db.query(PostReaction.postId, PostReaction.userId, PostReaction.type)
        .filter(PostReaction.postId.in_(post_ids))
        .all()
    )
    out: dict[str, list[dict[str, str]]] = {}
    for pid, uid, rtype in rows:
        bucket = out.get(pid)
        if bucket is None:
            bucket = []
            out[pid] = bucket
        bucket.append({"userId": uid, "type": rtype})
    return out


def _load_comments_for_posts(
    db: Session,
    post_ids: list[str],
    current_user_id: str,
) -> tuple[dict[str, list[_ProjectedComment]], dict[str, tuple[int, bool]]]:
    """Batch-load published comments, replies, authors, and like aggregates in 2 tuple-projected queries."""
    if not post_ids:
        return {}, {}
    rows = (
        db.query(
            Comment.id,
            Comment.postId,
            Comment.parentId,
            Comment.authorId,
            Comment.isAnonymous,
            Comment.content,
            Comment.createdAt,
            User.id.label("u_id"),
            User.displayName.label("u_name"),
            User.handle.label("u_handle"),
            User.department.label("u_dept"),
            User.year.label("u_year"),
            User.avatarId.label("u_avatar"),
        )
        .outerjoin(User, Comment.authorId == User.id)
        .filter(
            Comment.postId.in_(post_ids),
            Comment.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .order_by(Comment.createdAt.asc(), Comment.id.asc())
        .all()
    )
    comments_by_post: dict[str, list[_ProjectedComment]] = {}
    comment_ids: list[str] = []
    author_cache: dict[str, dict[str, Any]] = {}
    for (
        cid,
        pid,
        parent_id,
        author_id,
        is_anon,
        content,
        created_at,
        u_id,
        u_name,
        u_handle,
        u_dept,
        u_year,
        u_avatar,
    ) in rows:
        if is_anon or u_id is None:
            author_dict = None
        else:
            author_dict = author_cache.get(u_id)
            if author_dict is None:
                author_dict = {
                    "id": u_id,
                    "displayName": u_name,
                    "handle": u_handle,
                    "department": u_dept,
                    "year": u_year,
                    "avatarId": u_avatar,
                }
                author_cache[u_id] = author_dict
        bucket = comments_by_post.get(pid)
        if bucket is None:
            bucket = []
            comments_by_post[pid] = bucket
        bucket.append(
            _ProjectedComment(
                id=cid,
                postId=pid,
                parentId=parent_id,
                authorId=author_id,
                isAnonymous=bool(is_anon),
                content=content,
                createdAt=created_at,
                author=author_dict,
            )
        )
        comment_ids.append(cid)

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
        for pid, option_id, cnt, is_mine in (
            db.query(
                PollVote.postId,
                PollVote.optionId,
                func.count(PollVote.id),
                func.max(case((PollVote.userId == current_user_id, 1), else_=0)),
            )
            .filter(PollVote.postId.in_(poll_post_ids))
            .group_by(PollVote.postId, PollVote.optionId)
            .all()
        ):
            poll_counts_map.setdefault(pid, {})[option_id] = int(cnt)
            if is_mine:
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
    preloaded_comments: list[Any] | None = None,
    comment_likes_map: dict[str, tuple[int, bool]] | None = None,
    preloaded_reactions: list[dict[str, str]] | None = None,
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
    def _comment_author(comment: Any) -> dict[str, Any] | None:
        if comment.isAnonymous:
            return None
        auth_val = comment.author
        if auth_val is None or isinstance(auth_val, dict):
            return auth_val
        return _public_author(auth_val)

    def _serialize_comment(c: Any, include_replies: bool) -> dict[str, Any]:
        likes_cnt, liked_me = _likes_for(c)
        out = {
            "id": c.id,
            "postId": c.postId,
            "isAnonymous": c.isAnonymous,
            "isOwnComment": c.authorId == current_user_id,
            "author": _comment_author(c),
            "content": c.content,
            "likes": likes_cnt,
            "likedByMe": liked_me,
            "createdAt": c.createdAt.isoformat(),
            "attachments": protect_attachments((comment_attachments_map or {}).get(c.id, []), p.id, c.authorId, c.isAnonymous),
        }
        if include_replies:
            out["replies"] = [_serialize_comment(r, False) for r in _replies_for(c)]
        return out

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
        "imageUrls": protect_legacy_images(p.imageUrls, p.id, p.authorId, is_anon),
        "attachments": protect_attachments(post_attachments or [], p.id, p.authorId, is_anon),
        "tags": p.tags,
        "poll": poll_payload,
        "createdAt": p.createdAt.isoformat(),
        "reactions": (
            preloaded_reactions
            if preloaded_reactions is not None
            else [{"userId": r.userId, "type": r.type} for r in p.reactions]
        ),
        "comments": [_serialize_comment(c, True) for c in top_comments],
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
        "imageUrls": protect_legacy_images(p.imageUrls, p.id, p.authorId, is_anon),
        "attachments": protect_attachments(post_attachments or [], p.id, p.authorId, is_anon),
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


_HEAVY_FEED_SEMAPHORE = threading.BoundedSemaphore(8)
_HEAVY_FEED_WAIT_SECONDS = 1.0


@router.get("", dependencies=[Depends(public_read_rate_limiter)])
def list_posts(
    request: Request,
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=20, ge=1, le=50),
    communityId: str | None = Query(default=None, max_length=64),
    filter: str = Query(default="latest", max_length=30),
    category: str | None = Query(default=None, max_length=40),
    tag: str | None = Query(default=None, max_length=60),
    cursor: str | None = Query(default=None, max_length=256),
    compact: bool = Query(default=False),
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    start = (page - 1) * limit
    filter_norm = filter.strip().lower()
    tag_slug = tag.strip().lstrip("#").lower() if tag and tag.strip() else None

    heavy_feed = filter_norm not in {"latest", "opinions", "confessions"} and not (cursor and cursor.strip())
    lease = getattr(request.state, "heavy_feed_lease", None)
    if heavy_feed:
        if lease is None or not lease.start():
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Feed capacity temporarily saturated; please retry.",
                headers={"Retry-After": "1", "X-DLink-Error-Code": "FEED_CAPACITY_BUSY"},
            )
    try:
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
        return _list_posts_inner(
            db=db,
            auth=auth,
            page=page,
            limit=limit,
            communityId=communityId,
            filter_norm=filter_norm,
            category=category,
            tag_slug=tag_slug,
            start=start,
            comm_non_member_public=comm_non_member_public,
            request=request,
            cursor=cursor,
            compact=compact,
        )
    except FeedCapacityBusyError:
        try:
            from app.core.metrics import runtime_metrics
            runtime_metrics.record_request(
                503,
                0.0,
                route_key="GET /api/posts",
                error_code="FEED_CAPACITY_BUSY",
            )
        except Exception:
            pass
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Feed capacity temporarily saturated; please retry.",
            headers={"Retry-After": "1", "X-DLink-Error-Code": "FEED_CAPACITY_BUSY"},
        )
    finally:
        # REVIEW-11A (B01): Guarantee any fallback heavy-feed permit acquired on expired/invalid
        # cursor is released exactly once on every exit path, exception, or early return.
        fb = getattr(request.state, "_fallback_feed_permit", None)
        if fb is not None:
            fb.release()
            request.state._fallback_feed_permit = None
        if heavy_feed and lease is not None:
            lease.finish()


def _list_posts_inner(
    *,
    db: Session,
    auth: AuthPayload,
    page: int,
    limit: int,
    communityId: str | None,
    filter_norm: str,
    category: str | None,
    tag_slug: str | None,
    start: int,
    comm_non_member_public: bool,
    request: Request,
    cursor: str | None = None,
    compact: bool = False,
):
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
    next_cursor_out: str | None = None
    feed_session_id_out: str | None = None
    has_more_out: bool | None = None
    ids_already_live_filtered = False

    if filter_norm in {"latest", "opinions", "confessions"}:
        rows_ids = [
            row[0]
            for row in id_query.order_by(Post.createdAt.desc(), Post.id.desc())
            .offset(start)
            .limit(limit + 1)
            .all()
        ]
        has_more_out = len(rows_ids) > limit
        page_ids = rows_ids[:limit]
        ids_already_live_filtered = True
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
        ids_already_live_filtered = True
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
        ids_already_live_filtered = True
    else:
        # Personalized For You feed with bounded viewer/scope-bound recommendation session.
        # If the caller supplies a valid cursor for this exact viewer & scope, slice
        # directly from the frozen ranked ID list so concurrent inserts/reactions/comments
        # never duplicate or skip eligible posts mid-browse.
        scope_key = make_scope_key(
            filter_norm=filter_norm,
            community_id=communityId,
            category=category,
            tag_slug=tag_slug,
        )
        resumed_snap = None
        resumed_offset = start
        cursor_expired_fallback = False
        keyset_anchor: tuple[str, int, Any, str] | None = None
        if cursor:
            ks_decoded = decode_keyset_cursor(cursor, user_id=auth.user_id, expected_scope_key=scope_key)
            if ks_decoded is not None:
                ks_sid, ks_offset, ks_dt, ks_id = ks_decoded
                keyset_anchor = ks_decoded
                resumed_offset = ks_offset
                resumed_snap = feed_session_store.get(
                    db, session_id=ks_sid, user_id=auth.user_id, scope_key=scope_key
                )
                # Note: Even if Redis TTL expired (resumed_snap is None), a valid HMAC-signed
                # keyset cursor lets us continue cleanly without re-ranking or needing a heavy permit!
            else:
                decoded = decode_cursor(cursor, user_id=auth.user_id, expected_scope_key=scope_key)
                if decoded is not None:
                    sid, cur_offset = decoded
                    resumed_snap = feed_session_store.get(
                        db, session_id=sid, user_id=auth.user_id, scope_key=scope_key
                    )
                    if resumed_snap is not None:
                        resumed_offset = cur_offset
                    else:
                        cursor_expired_fallback = True
                else:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Invalid or incompatible feed cursor.",
                        headers={"X-DLink-Error-Code": "FEED_CURSOR_INVALID"},
                    )

        # P08 / REVIEW-11A (B01) / REVIEW-12A (P01): HeavyFeedAdmissionMiddleware bypasses admission
        # when a cursor query param is present. If that valid cursor's session expired/disappeared
        # across workers, acquire a bounded heavy-feed permit and return 503 FEED_CAPACITY_BUSY
        # (never misreporting capacity saturation as 409 session expiry).
        class _FallbackPermit:
            __slots__ = ("_gate", "_released")

            def __init__(self, gate):
                self._gate = gate
                self._released = False

            def release(self):
                if not self._released:
                    self._released = True
                    self._gate.release()

        fallback_permit: _FallbackPermit | None = None
        if cursor_expired_fallback:
            if not _HEAVY_FEED_SEMAPHORE.acquire(blocking=False):
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Feed capacity temporarily saturated; please retry.",
                    headers={"Retry-After": "1", "X-DLink-Error-Code": "FEED_CAPACITY_BUSY"},
                )
            fallback_permit = _FallbackPermit(_HEAVY_FEED_SEMAPHORE)
            request.state._fallback_feed_permit = fallback_permit

        keyset_handled = False
        try:
            if keyset_anchor is not None:
                # REVIEW-11B.1 Item 05/06: O(1) keyset continuation (createdAt DESC, id DESC)
                # excluding snapshot IDs when the session snapshot is still available, and
                # surviving 5-minute Redis session TTL expiry seamlessly with zero re-ranking.
                ks_sid, ks_offset, ks_dt, ks_id = keyset_anchor
                ks_query = id_query.filter(
                    or_(
                        Post.createdAt < ks_dt,
                        and_(Post.createdAt == ks_dt, Post.id < ks_id),
                    )
                )
                if resumed_snap is not None and resumed_snap.ordered_post_ids:
                    ks_query = ks_query.filter(~Post.id.in_(resumed_snap.ordered_post_ids))
                extra_rows = (
                    ks_query.with_entities(Post.id, Post.createdAt)
                    .order_by(Post.createdAt.desc(), Post.id.desc())
                    .limit(limit + 1)
                    .all()
                )
                has_more_out = len(extra_rows) > limit
                page_pairs = extra_rows[:limit]
                page_ids = [r[0] for r in page_pairs]
                ids_already_live_filtered = True
                highlights_out = []
                feed_session_id_out = ks_sid
                if has_more_out and page_pairs:
                    last_id, last_dt = page_pairs[-1]
                    cand_cursor = encode_keyset_cursor(
                        session_id=ks_sid,
                        user_id=auth.user_id,
                        scope_key=scope_key,
                        offset=ks_offset + len(page_ids),
                        anchor_created_at=last_dt,
                        anchor_post_id=last_id,
                    )
                    next_cursor_out = cand_cursor if cand_cursor != cursor else None
                    if next_cursor_out is None:
                        has_more_out = False
                else:
                    next_cursor_out = None
                keyset_handled = True
            elif resumed_snap is not None:
                if resumed_offset < len(resumed_snap.ordered_post_ids):
                    page_ids = list(resumed_snap.ordered_post_ids[resumed_offset : resumed_offset + limit])
                    highlights_out = []
                    feed_session_id_out = resumed_snap.session_id
                    next_off = resumed_offset + len(page_ids)
                    next_cursor_out = feed_session_store.next_cursor(resumed_snap, next_off)
                    has_more_out = next_cursor_out is not None
                    if next_cursor_out is None and len(resumed_snap.ordered_post_ids) >= 200:
                        # P07: Check whether eligible older posts exist beyond the 200-ID
                        # ranked snapshot and issue a signed continuation cursor if so.
                        has_extra = (
                            id_query.filter(~Post.id.in_(resumed_snap.ordered_post_ids))
                            .limit(1)
                            .first()
                            is not None
                        )
                        has_more_out = has_extra
                        if has_extra:
                            next_cursor_out = feed_session_store.next_cursor(
                                resumed_snap, next_off, allow_continuation=True
                            )
                else:
                    # Beyond the ranked 200-ID snapshot: first page after snapshot excludes
                    # all snapshot IDs and transitions immediately to a signed keyset cursor
                    # anchored on the last post returned (zero deep SQL OFFSET going forward).
                    extra_offset = max(0, resumed_offset - len(resumed_snap.ordered_post_ids))
                    extra_q = (
                        id_query.filter(~Post.id.in_(resumed_snap.ordered_post_ids))
                        .with_entities(Post.id, Post.createdAt)
                        .order_by(Post.createdAt.desc(), Post.id.desc())
                    )
                    if extra_offset > 0:
                        extra_q = extra_q.offset(extra_offset)
                    extra_rows = extra_q.limit(limit + 1).all()
                    has_more_out = len(extra_rows) > limit
                    page_pairs = extra_rows[:limit]
                    page_ids = [r[0] for r in page_pairs]
                    ids_already_live_filtered = True
                    highlights_out = []
                    feed_session_id_out = resumed_snap.session_id
                    if has_more_out and page_pairs:
                        last_id, last_dt = page_pairs[-1]
                        cand_cursor = encode_keyset_cursor(
                            session_id=resumed_snap.session_id,
                            user_id=auth.user_id,
                            scope_key=scope_key,
                            offset=resumed_offset + len(page_ids),
                            anchor_created_at=last_dt,
                            anchor_post_id=last_id,
                        )
                        next_cursor_out = cand_cursor if cand_cursor != cursor else None
                        if next_cursor_out is None:
                            has_more_out = False
                    else:
                        next_cursor_out = None
        finally:
            # Release fallback permit only if we are NOT about to execute ranking below.
            if fallback_permit is not None and (resumed_snap is not None or keyset_handled):
                fallback_permit.release()
                request.state._fallback_feed_permit = None
                fallback_permit = None

        if resumed_snap is None and not keyset_handled:
            is_global_for_you = not communityId and not category and not tag_slug
            use_shared_pool = is_global_for_you and get_settings().environment != "test"

            def _load_global_pool():
                raw_cands = (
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
                    )
                    .outerjoin(User, Post.authorId == User.id)
                    .filter(
                        Post.moderationStatus == ModerationStatus.PUBLISHED,
                        Post.isArchived.is_(False),
                        (Post.communityId.is_(None)) | (Post.isSharedToCampus.is_(True)),
                    )
                    .order_by(Post.createdAt.desc(), Post.id.desc())
                    .limit(200)
                    .all()
                )
                cids = [row.id for row in raw_cands]
                rmap: dict[str, int] = {}
                cmap: dict[str, int] = {}
                bmap: dict[str, int] = {}
                if cids:
                    eng_q = union_all(
                        select(
                            literal("r").label("kind"),
                            PostReaction.postId.label("post_id"),
                            func.count(PostReaction.id).label("cnt"),
                        )
                        .where(PostReaction.postId.in_(cids))
                        .group_by(PostReaction.postId),
                        select(
                            literal("c").label("kind"),
                            Comment.postId.label("post_id"),
                            func.count(Comment.id).label("cnt"),
                        )
                        .where(
                            Comment.postId.in_(cids),
                            Comment.moderationStatus == ModerationStatus.PUBLISHED,
                        )
                        .group_by(Comment.postId),
                        select(
                            literal("b").label("kind"),
                            Bookmark.postId.label("post_id"),
                            func.count(Bookmark.id).label("cnt"),
                        )
                        .where(Bookmark.postId.in_(cids))
                        .group_by(Bookmark.postId),
                    )
                    for kind, pid, cnt in db.execute(eng_q).all():
                        if kind == "r":
                            rmap[pid] = int(cnt)
                        elif kind == "c":
                            cmap[pid] = int(cnt)
                        else:
                            bmap[pid] = int(cnt)
                c_dicts = [
                    {
                        "id": row.id,
                        "communityId": row.communityId,
                        "category": row.category,
                        "tags": list(row.tags or []),
                        "createdAt": row.createdAt,
                        "authorId": row.authorId,
                        "isAnonymous": bool(row.isAnonymous),
                        "isSharedToCampus": bool(row.isSharedToCampus),
                        "author_dept": row.author_dept,
                        # Pre-normalized immutable ranking fields (computed once per 10s snapshot).
                        "_cat_l": (row.category or "").strip().lower(),
                        "_t_set": frozenset(t.strip().lstrip("#").lower() for t in (row.tags or ()) if t.strip()),
                        "_created_ts": (
                            row.createdAt.replace(tzinfo=timezone.utc).timestamp()
                            if row.createdAt.tzinfo is None
                            else row.createdAt.timestamp()
                        ),
                        "_dept_l": row.author_dept.lower() if row.author_dept else "",
                    }
                    for row in raw_cands
                ]
                return c_dicts, rmap, cmap, bmap

            if use_shared_pool:
                cand_dicts, g_react, g_comm, g_book, g_deltas = get_or_load_global_for_you_pool_with_deltas(
                    db, _load_global_pool
                )
                base_candidates = cand_dicts
                react_map = dict(g_react)
                comm_map = dict(g_comm)
                book_map = dict(g_book)
                # Apply exact engagement deltas recorded since pool snapshot so
                # cached_total + delta - live_own matches live V1 self-excluded totals.
                if g_deltas:
                    for field, delta in g_deltas.items():
                        if not delta or ":" not in field:
                            continue
                        dkind, dpid = field.split(":", 1)
                        if dkind == "r":
                            react_map[dpid] = max(0, react_map.get(dpid, 0) + delta)
                        elif dkind == "c":
                            comm_map[dpid] = max(0, comm_map.get(dpid, 0) + delta)
                        elif dkind == "b":
                            book_map[dpid] = max(0, book_map.get(dpid, 0) + delta)
                # Restore EXACT V1 self-engagement exclusion semantics via 1 tiny indexed
                # per-viewer deduction query, clamped >= 0 so scores can never go negative.
                cids = [row["id"] for row in base_candidates]
                if cids:
                    cids_set = set(cids)
                    oldest_ts = min(row["createdAt"] for row in base_candidates)
                    own_q = union_all(
                        select(
                            literal("r").label("kind"),
                            PostReaction.postId.label("post_id"),
                            func.count(PostReaction.id).label("cnt"),
                        )
                        .where(
                            PostReaction.userId == auth.user_id,
                            PostReaction.createdAt >= oldest_ts,
                        )
                        .group_by(PostReaction.postId),
                        select(
                            literal("c").label("kind"),
                            Comment.postId.label("post_id"),
                            func.count(Comment.id).label("cnt"),
                        )
                        .where(
                            Comment.authorId == auth.user_id,
                            Comment.moderationStatus == ModerationStatus.PUBLISHED,
                            Comment.createdAt >= oldest_ts,
                        )
                        .group_by(Comment.postId),
                        select(
                            literal("b").label("kind"),
                            Bookmark.postId.label("post_id"),
                            func.count(Bookmark.id).label("cnt"),
                        )
                        .where(
                            Bookmark.userId == auth.user_id,
                            Bookmark.createdAt >= oldest_ts,
                        )
                        .group_by(Bookmark.postId),
                    )
                    for kind, pid, cnt in db.execute(own_q).all():
                        if pid not in cids_set:
                            continue
                        deduct = int(cnt)
                        if kind == "r" and pid in react_map:
                            react_map[pid] = max(0, react_map[pid] - deduct)
                        elif kind == "c" and pid in comm_map:
                            comm_map[pid] = max(0, comm_map[pid] - deduct)
                        elif kind == "b" and pid in book_map:
                            book_map[pid] = max(0, book_map[pid] - deduct)
            else:
                raw_cands = (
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
                        )
                        .outerjoin(User, Post.authorId == User.id)
                    )
                    .order_by(Post.createdAt.desc(), Post.id.desc())
                    .limit(200)
                    .all()
                )
                cand_ids = [row.id for row in raw_cands]
                react_map = {}
                comm_map = {}
                book_map = {}
                if cand_ids:
                    eng_q = union_all(
                        select(
                            literal("r").label("kind"),
                            PostReaction.postId.label("post_id"),
                            func.count(PostReaction.id).label("cnt"),
                        )
                        .where(PostReaction.postId.in_(cand_ids), PostReaction.userId != auth.user_id)
                        .group_by(PostReaction.postId),
                        select(
                            literal("c").label("kind"),
                            Comment.postId.label("post_id"),
                            func.count(Comment.id).label("cnt"),
                        )
                        .where(
                            Comment.postId.in_(cand_ids),
                            Comment.moderationStatus == ModerationStatus.PUBLISHED,
                            Comment.authorId != auth.user_id,
                        )
                        .group_by(Comment.postId),
                        select(
                            literal("b").label("kind"),
                            Bookmark.postId.label("post_id"),
                            func.count(Bookmark.id).label("cnt"),
                        )
                        .where(Bookmark.postId.in_(cand_ids), Bookmark.userId != auth.user_id)
                        .group_by(Bookmark.postId),
                    )
                    for kind, pid, cnt in db.execute(eng_q).all():
                        if kind == "r":
                            react_map[pid] = int(cnt)
                        elif kind == "c":
                            comm_map[pid] = int(cnt)
                        else:
                            book_map[pid] = int(cnt)
                base_candidates = [
                    {
                        "id": row.id,
                        "communityId": row.communityId,
                        "category": row.category,
                        "tags": list(row.tags or []),
                        "createdAt": row.createdAt,
                        "authorId": row.authorId,
                        "isAnonymous": bool(row.isAnonymous),
                        "isSharedToCampus": bool(row.isSharedToCampus),
                        "author_dept": row.author_dept,
                    }
                    for row in raw_cands
                ]

            current_user = getattr(request.state, "current_user", None)
            if current_user is not None:
                user_interests = list(current_user.interests) if current_user.interests else []
                user_department = current_user.department or ""
            else:
                user_row = db.query(User.interests, User.department).filter(User.id == auth.user_id).first()
                user_interests = list(user_row[0]) if user_row and user_row[0] else []
                user_department = user_row[1] if user_row and user_row[1] else ""
            cached_joined = get_cached_joined_communities(db, auth.user_id)
            if cached_joined is not None:
                joined_ids, comm_interest_tags = cached_joined
            else:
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
                set_cached_joined_communities(db, auth.user_id, joined_ids, comm_interest_tags)
            topic_affinities = get_cached_topic_affinities(db, auth.user_id)
            if topic_affinities is None:
                topic_affinities = _compute_topic_affinities(db, auth.user_id)
                set_cached_topic_affinities(db, auth.user_id, topic_affinities)
            ctx = RankingContext(
                user_id=auth.user_id,
                user_interests=user_interests,
                joined_community_ids=joined_ids,
                user_department=user_department,
                topic_affinities=topic_affinities,
                community_interest_tags=comm_interest_tags,
                filter_mode="for_you",
            )

            if use_shared_pool:
                # Defer CandidateItem construction on the global For You hot path:
                # diversify_fast_candidates ranks directly over pre-normalized tuples.
                pool_items: list[CandidateItem] = []
                fast_rank_data = (base_candidates, react_map, comm_map, book_map)
            else:
                fast_rank_data = None
                pool_items = [
                    CandidateItem(
                        id=row["id"],
                        source_type="post",
                        bucket="home",
                        category=row["category"],
                        tags=list(row["tags"] or []),
                        community_id=row["communityId"],
                        department=None if row["isAnonymous"] else row["author_dept"],
                        engagement_raw=float(
                            react_map.get(row["id"], 0)
                            + comm_map.get(row["id"], 0) * 2
                            + book_map.get(row["id"], 0) * 1.5
                        ),
                        created_at=row["createdAt"],
                        author_id=None if row["isAnonymous"] else row["authorId"],
                        is_shared_to_campus=bool(row["isSharedToCampus"]),
                    )
                    for row in base_candidates
                ]

        highlights_out = []
        if not communityId and not category and page == 1 and resumed_snap is None and not keyset_handled:
            sync_scheduled_fun_zone(db)
            hl_rows = get_cached_global_highlights(db)
            if hl_rows is None:
                # Build the 5-branch Study & Fun Zone highlight union ONLY on cache miss
                # (avoids constructing 8 SQLAlchemy subquery trees + GC churn on every hit).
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
                qotd_resp_counts = (
                    select(
                        DailyQuestionResponse.questionId.label("q_id"),
                        func.count(DailyQuestionResponse.id).label("cnt"),
                    )
                    .where(DailyQuestionResponse.moderationStatus == ModerationStatus.PUBLISHED)
                    .group_by(DailyQuestionResponse.questionId)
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
                        func.coalesce(qotd_resp_counts.c.cnt, 0).label("eng"),
                        DailyQuestion.createdAt.label("created_at"),
                        literal(None).label("auth_id"),
                        literal(None).label("auth_name"),
                        literal(None).label("auth_avatar"),
                    )
                    .select_from(DailyQuestion)
                    .outerjoin(qotd_resp_counts, DailyQuestion.id == qotd_resp_counts.c.q_id)
                    .where(DailyQuestion.isActive.is_(True))
                    .order_by(DailyQuestion.createdAt.desc())
                    .limit(1)
                    .subquery()
                )
                vote_counts = (
                    select(
                        CampusBattleVote.battleId.label("battle_id"),
                        func.coalesce(func.sum(case((CampusBattleVote.side == "left", 1), else_=0)), 0).label("left_cnt"),
                        func.coalesce(func.sum(case((CampusBattleVote.side == "right", 1), else_=0)), 0).label("right_cnt"),
                        func.count(CampusBattleVote.id).label("cnt"),
                    )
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
                        (
                            func.cast(func.coalesce(vote_counts.c.left_cnt, 0), String)
                            + literal(":")
                            + func.cast(func.coalesce(vote_counts.c.right_cnt, 0), String)
                        ).label("summary_raw"),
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
                    .limit(1)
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
                hl_rows = [
                    {
                        "src": row.src,
                        "item_id": row.item_id,
                        "cat": row.cat,
                        "extra1": row.extra1,
                        "extra2": row.extra2,
                        "title": row.title,
                        "summary_raw": row.summary_raw,
                        "is_anon": bool(row.is_anon),
                        "eng": row.eng,
                        "created_at": row.created_at,
                        "auth_id": row.auth_id,
                        "auth_name": row.auth_name,
                        "auth_avatar": row.auth_avatar,
                    }
                    for row in db.execute(hl_union).all()
                ]
                set_cached_global_highlights(db, hl_rows)

            active_battle_ids = [r["item_id"] for r in hl_rows if r["src"] == "campus_battle"]
            my_battle_votes: dict[str, str] = {}
            if active_battle_ids:
                for bid, side in (
                    db.query(CampusBattleVote.battleId, CampusBattleVote.side)
                    .filter(
                        CampusBattleVote.battleId.in_(active_battle_ids),
                        CampusBattleVote.userId == auth.user_id,
                    )
                    .all()
                ):
                    my_battle_votes[bid] = side

            for row in hl_rows:
                author_obj = (
                    {"id": row["auth_id"], "displayName": row["auth_name"], "avatarId": row["auth_avatar"]}
                    if (not row["is_anon"] and row["auth_id"] is not None)
                    else None
                )
                if row["src"] == "study_doubt":
                    pool_items.append(
                        CandidateItem(
                            id=f"study_doubt:{row['item_id']}",
                            source_type="study_doubt",
                            bucket="study",
                            category=row["cat"],
                            tags=[row["extra1"], row["extra2"]],
                            community_id=None,
                            department=row["extra2"],
                            engagement_raw=float(row["eng"] * 2),
                            created_at=row["created_at"],
                            payload={
                                "id": row["item_id"],
                                "sourceType": "study_doubt",
                                "targetSection": "study-hub",
                                "title": row["title"],
                                "summary": (row["summary_raw"] or "")[:200],
                                "category": row["extra1"],
                                "isAnonymous": bool(row["is_anon"]),
                                "author": author_obj,
                                "createdAt": row["created_at"].isoformat(),
                            },
                        )
                    )
                elif row["src"] == "study_note":
                    pool_items.append(
                        CandidateItem(
                            id=f"study_note:{row['item_id']}",
                            source_type="study_note",
                            bucket="study",
                            category="Study Resource",
                            tags=[row["extra1"], row["extra2"]],
                            community_id=None,
                            department=row["extra2"],
                            engagement_raw=float(row["eng"]),
                            created_at=row["created_at"],
                            payload={
                                "id": row["item_id"],
                                "sourceType": "study_note",
                                "targetSection": "study-hub",
                                "title": row["title"],
                                "summary": (row["summary_raw"] or "")[:200],
                                "category": row["extra1"],
                                "isAnonymous": False,
                                "author": author_obj,
                                "createdAt": row["created_at"].isoformat(),
                            },
                        )
                    )
                elif row["src"] == "daily_question":
                    resp_count = int(row["eng"] or 0)
                    pool_items.append(
                        CandidateItem(
                            id=f"daily_question:{row['item_id']}",
                            source_type="daily_question",
                            bucket="fun_zone",
                            category="Question of the Day",
                            tags=["qotd", "campus"],
                            community_id=None,
                            department=None,
                            engagement_raw=float(max(5, resp_count)),
                            created_at=row["created_at"],
                            payload={
                                "id": row["item_id"],
                                "sourceType": "daily_question",
                                "targetSection": "fun-zone",
                                "title": "Question of the Day",
                                "summary": row["summary_raw"],
                                "category": "Fun Zone",
                                "responseCount": resp_count,
                                "isAnonymous": False,
                                "author": None,
                                "createdAt": row["created_at"].isoformat(),
                            },
                        )
                    )
                elif row["src"] == "campus_battle":
                    parts = str(row["summary_raw"] or "0:0").split(":", 1)
                    left_votes = int(parts[0]) if parts[0].isdigit() else 0
                    right_votes = int(parts[1]) if len(parts) > 1 and parts[1].isdigit() else 0
                    total_votes = int(row["eng"] or (left_votes + right_votes))
                    pool_items.append(
                        CandidateItem(
                            id=f"campus_battle:{row['item_id']}",
                            source_type="campus_battle",
                            bucket="fun_zone",
                            category="Campus Battle",
                            tags=["battle", "fun"],
                            community_id=None,
                            department=None,
                            engagement_raw=float(total_votes),
                            created_at=row["created_at"],
                            payload={
                                "id": row["item_id"],
                                "sourceType": "campus_battle",
                                "targetSection": "fun-zone",
                                "title": row["title"],
                                "summary": f"{row['extra1']} vs {row['extra2']}",
                                "leftLabel": row["extra1"],
                                "rightLabel": row["extra2"],
                                "leftVotes": left_votes,
                                "rightVotes": right_votes,
                                "totalVotes": total_votes,
                                "voted": my_battle_votes.get(row["item_id"], ""),
                                "category": "Campus Battle",
                                "isAnonymous": False,
                                "author": None,
                                "createdAt": row["created_at"].isoformat(),
                            },
                        )
                    )
                elif row["src"] == "campus_meme":
                    pool_items.append(
                        CandidateItem(
                            id=f"campus_meme:{row['item_id']}",
                            source_type="campus_meme",
                            bucket="fun_zone",
                            category=row["cat"] or "Campus Meme",
                            tags=[row["cat"] or "meme", "fun"],
                            community_id=None,
                            department=None,
                            engagement_raw=3.0,
                            created_at=row["created_at"],
                            payload={
                                "id": row["item_id"],
                                "sourceType": "campus_meme",
                                "targetSection": "fun-zone",
                                "title": row["title"] or "Campus Shot / Meme",
                                "summary": (row["summary_raw"] or "")[:200],
                                "category": "Fun Zone",
                                "isAnonymous": bool(row["is_anon"]),
                                "author": author_obj,
                                "createdAt": row["created_at"].isoformat(),
                            },
                        )
                    )

        # Separate post pagination from widget highlights so page 1 returns a full
        # page of ranked posts and subsequent pages never skip or duplicate posts.
        if resumed_snap is None and not keyset_handled:
            if fast_rank_data is not None:
                fcands, frmap, fcmap, fbmap = fast_rank_data
                ordered_ids = diversify_fast_candidates(
                    fcands, frmap, fcmap, fbmap, ctx, limit=len(fcands)
                )
            else:
                post_candidates = [it for it in pool_items if it.source_type == "post"]
                ranked_posts = diversify_ranked_items(post_candidates, ctx, limit=len(post_candidates))
                ordered_ids = [it.id for it in ranked_posts]
            highlight_candidates = [it for it in pool_items if it.source_type != "post" and it.payload is not None]
            snap = feed_session_store.create(
                db,
                user_id=auth.user_id,
                scope_key=scope_key,
                ordered_post_ids=ordered_ids,
            )
            if cursor_expired_fallback and start >= len(snap.ordered_post_ids):
                # REVIEW-11B.1 Item 06 / REVIEW-12A P01: Never silently slice past a fresh 200-ID
                # ranked snapshot and return an incorrect empty final page when a legacy deep cursor expires.
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Feed session expired. Please refresh.",
                    headers={"X-DLink-Error-Code": "FEED_SESSION_EXPIRED"},
                )
            page_ids = list(snap.ordered_post_ids[start : start + limit])
            feed_session_id_out = snap.session_id
            next_off = start + len(page_ids)
            next_cursor_out = feed_session_store.next_cursor(snap, next_off)
            has_more_out = next_cursor_out is not None
            if next_cursor_out is None and len(snap.ordered_post_ids) >= 200:
                has_extra = (
                    id_query.filter(~Post.id.in_(snap.ordered_post_ids))
                    .limit(1)
                    .first()
                    is not None
                )
                has_more_out = has_extra
                if has_extra:
                    next_cursor_out = feed_session_store.next_cursor(
                        snap, next_off, allow_continuation=True
                    )
            highlights_out = []
            if highlight_candidates and page == 1:
                ranked_hl = diversify_ranked_items(highlight_candidates, ctx, limit=4)
                highlights_out = [
                    {**it.payload, "slotIndex": idx}
                    for idx, it in enumerate(ranked_hl)
                    if it.payload is not None
                ]

        if fallback_permit is not None:
            fallback_permit.release()
            request.state._fallback_feed_permit = None
            fallback_permit = None

    if not page_ids and not highlights_out:
        empty_payload: dict[str, Any] = {"posts": [], "highlights": [], "page": page, "limit": limit}
        if has_more_out is not None:
            empty_payload["hasMore"] = has_more_out
        if feed_session_id_out is not None:
            empty_payload["feedSessionId"] = feed_session_id_out
        if next_cursor_out is not None:
            empty_payload["cursor"] = next_cursor_out
        if compact:
            empty_payload["responseVersion"] = 2
        return JSONResponse(content=empty_payload)

    if compact:
        # PERF-08 / REVIEW-12A.2A (D04): Bounded, epoch-aware viewer-neutral public fragment cache
        # paired with a LIVE SQL visibility/authorization check. Skip the redundant second SELECT
        # ONLY when page_ids was just returned by live SQL _apply_filters() in this exact request
        # and transaction (latest/opinions/confessions/popular/trending/keyset).
        if ids_already_live_filtered:
            sliced_ids = list(page_ids)
        else:
            live_allowed_ids = (
                {row[0] for row in _apply_filters(db.query(Post.id).filter(Post.id.in_(page_ids))).all()}
                if page_ids
                else set()
            )
            sliced_ids = [pid for pid in page_ids if pid in live_allowed_ids]

        frag_hits, frag_epoch, frag_revs = get_cached_post_fragments_with_revs(db, sliced_ids)
        missed_ids = [pid for pid in sliced_ids if pid not in frag_hits]
        if missed_ids:
            try:
                hydrated_miss = (
                    db.query(Post)
                    .filter(Post.id.in_(missed_ids))
                    .options(*_post_batch_load_options())
                    .all()
                )
                miss_att_map = load_attachments_map(db, "post", missed_ids)
                new_frags = {
                    p.id: _build_public_post_fragment(p, miss_att_map.get(p.id, []))
                    for p in hydrated_miss
                }
                set_cached_post_fragments(db, new_frags, epoch=frag_epoch, revs=frag_revs)
                frag_hits.update(new_frags)
            except Exception:
                release_fragment_refresh(db, missed_ids, is_comment=False)
                raise

        ordered_frags = [frag_hits[pid] for pid in sliced_ids if pid in frag_hits]
        sliced_ids = [f["id"] for f in ordered_frags]

        comment_previews_map, preview_likes_map, comment_counts_map = saved_comment_context(
            db, sliced_ids, auth.user_id, skip_viewer_likes=True
        )
        all_preview_comment_ids = [
            c.id for c_list in comment_previews_map.values() for c in c_list
        ]
        poll_post_ids = [f["id"] for f in ordered_frags if f["_pollJson"] is not None]
        (
            bookmarked_ids,
            reaction_counts_map,
            my_reactions_map,
            poll_counts_map,
            user_poll_votes_map,
            liked_comment_ids,
        ) = load_compact_viewer_context_batch(
            db,
            sliced_ids,
            auth.user_id,
            poll_post_ids=poll_post_ids or None,
            comment_ids=all_preview_comment_ids or None,
        )
        if liked_comment_ids:
            preview_likes_map = {
                cid: (preview_likes_map.get(cid, (0, False))[0], cid in liked_comment_ids)
                for cid in set(preview_likes_map) | liked_comment_ids
            }
        sanitized = [
            _assemble_compact_post_from_fragment(
                frag,
                auth.user_id,
                bookmarked_ids=bookmarked_ids,
                poll_counts_map=poll_counts_map,
                user_poll_votes_map=user_poll_votes_map,
                reaction_counts_map=reaction_counts_map,
                my_reactions_map=my_reactions_map,
                comment_previews=comment_previews_map.get(frag["id"], []),
                comment_likes_map=preview_likes_map,
                comment_count_entry=comment_counts_map.get(frag["id"]),
            )
            for frag in ordered_frags
        ]
    else:
        hydrated = (
            _apply_filters(db.query(Post).filter(Post.id.in_(page_ids)))
            .options(*_post_batch_load_options())
            .all()
            if page_ids
            else []
        )
        order_map = {pid: idx for idx, pid in enumerate(page_ids)}
        sliced = sorted(hydrated, key=lambda p: order_map[p.id])
        sliced_ids = [p.id for p in sliced]
        post_att_map = load_attachments_map(db, "post", sliced_ids)
        bookmarked_ids, poll_counts_map, user_poll_votes_map = load_post_viewer_context(
            db, sliced, auth.user_id
        )
        reactions_by_post = _load_reactions_for_posts(db, sliced_ids)
        comments_by_post, comment_likes_map = _load_comments_for_posts(
            db, sliced_ids, auth.user_id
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
                preloaded_reactions=reactions_by_post.get(p.id, []),
            )
            for p in sliced
        ]

    payload: dict[str, Any] = {"posts": sanitized, "highlights": highlights_out, "page": page, "limit": limit}
    if has_more_out is not None:
        payload["hasMore"] = has_more_out
    if feed_session_id_out is not None:
        payload["feedSessionId"] = feed_session_id_out
    if next_cursor_out is not None:
        payload["cursor"] = next_cursor_out
    if compact:
        payload["responseVersion"] = 2
    return JSONResponse(content=payload)


@router.get("/bookmarks/me")
def list_my_bookmarks(
    request: Request,
    pagination: Literal["cursor"] | None = Query(default=None),
    limit: int = Query(default=20, ge=1, le=50),
    cursor: str | None = Query(default=None, max_length=768),
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if pagination == "cursor":
        return _saved_bookmarks_page(db, auth, limit, cursor, _saved_revalidation(request, db))
    if cursor is not None:
        raise HTTPException(400, "A cursor requires pagination=cursor.")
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
                "isAnonymous": bool(b.post.isAnonymous or (b.post.category or "").lower() in {"confession", "confessions"}),
                "confessionTargetName": b.post.confessionTargetName
                if (b.post.category or "").lower() in {"confession", "confessions"}
                else None,
                "author": None if b.post.isAnonymous or (b.post.category or "").lower() in {"confession", "confessions"} else _public_author(b.post.author),
                "createdAt": b.post.createdAt.isoformat(),
            }
            for b in rows
            if b.post.moderationStatus == ModerationStatus.PUBLISHED
            and not b.post.isArchived
            and _can_view_post(db, b.post, auth)
        ]
    }


def _saved_post_load_options():
    return (*_post_batch_load_options(), load_only(
        Post.id, Post.communityId, Post.authorId, Post.category, Post.isAnonymous,
        Post.isAnnouncement, Post.isSharedToCampus, Post.confessionTargetName,
        Post.isArchived, Post.moderationStatus, Post.title, Post.content,
        Post.imageUrls, Post.tags, Post.pollJson, Post.createdAt,
    ))


def _saved_revalidation(request: Request, db: Session):
    def revalidate():
        user = getattr(request.state, "current_user", None)
        if user is not None:
            db.expire(user)
        # Reuse the existing JWT, live-role, suspension, onboarding and password-change boundary.
        bearer = request.headers.get("authorization", "").partition(" ")[2]
        return authenticate_user_in_session(request, HTTPAuthorizationCredentials(scheme="Bearer", credentials=bearer), db)
    return revalidate


def _saved_bookmarks_page(db: Session, auth: AuthPayload, limit: int, cursor: str | None, revalidate=None):
    selected, next_cursor, has_more = select_saved_page(db, auth, limit, cursor, _saved_post_load_options, revalidate)
    return {"items": _saved_bookmark_items(db, auth, selected), "nextCursor": next_cursor, "hasMore": has_more}


def _saved_bookmark_items(db: Session, auth: AuthPayload, selected):
    posts = [post for _, post in selected]
    ids = [post.id for post in posts]
    comments, likes, counts = saved_comment_context(db, ids, auth.user_id)
    reactions, mine = saved_reaction_context(db, ids, auth.user_id)
    attachments = load_attachments_map(db, "post", ids)
    comment_attachments = load_attachments_map(db, "comment", [c.id for values in comments.values() for c in values])
    bookmarks, polls, votes = load_post_viewer_context(db, posts, auth.user_id)
    items = []
    for bookmark, post in selected:
        item = _serialize_post(post, auth.user_id, post_attachments=attachments.get(post.id, []),
            comment_attachments_map=comment_attachments, bookmarked_post_ids=bookmarks,
            poll_counts_map=polls, user_poll_votes_map=votes,
            preloaded_comments=comments.get(post.id, []), comment_likes_map=likes, preloaded_reactions=[])
        item.update(reactions=reactions.get(post.id, {}), myReaction=mine.get(post.id),
            bookmarkId=bookmark.id, bookmarkedAt=bookmark.createdAt.replace(tzinfo=timezone.utc).isoformat()
            if bookmark.createdAt.tzinfo is None else bookmark.createdAt.isoformat(),
            **counts.get(post.id, {"commentCount": 0, "replyCount": 0}))
        items.append(item)
    return items


class BookmarkStatesRequest(BaseModel):
    postIds: list[str] = Field(min_length=1, max_length=1000)

    @field_validator("postIds")
    @classmethod
    def _bounded_ids(cls, values):
        if any(not value or len(value) > 64 for value in values):
            raise ValueError("Invalid post identifier.")
        return values


@router.get("/bookmarks/me/state")
def get_bookmark_state(postId: str = Query(min_length=1, max_length=64),
    auth: AuthPayload = Depends(get_current_user), db: Session = Depends(get_db)):
    return bookmark_states(db, auth, [postId])[0]


@router.post("/bookmarks/me/states")
def get_bookmark_states(body: BookmarkStatesRequest,
    auth: AuthPayload = Depends(get_current_user), db: Session = Depends(get_db)):
    return {"items": bookmark_states(db, auth, body.postIds)}


class BookmarkResolveRequest(BookmarkStatesRequest):
    postIds: list[str] = Field(min_length=1, max_length=50)


@router.post("/bookmarks/me/resolve")
def resolve_bookmark_posts(body: BookmarkResolveRequest,
    auth: AuthPayload = Depends(get_current_user), db: Session = Depends(get_db)):
    selected = (db.query(Bookmark, Post).join(Post, Post.id == Bookmark.postId)
        .filter(Bookmark.userId == auth.user_id, Bookmark.postId.in_(body.postIds),
                post_visibility_condition(auth), Post.moderationStatus == ModerationStatus.PUBLISHED,
                Post.isArchived.is_(False))
        .options(*_saved_post_load_options()).order_by(Bookmark.createdAt.desc(), Bookmark.id.desc()).all())
    return {"items": _saved_bookmark_items(db, auth, selected), "states": bookmark_states(db, auth, body.postIds)}


def _encode_comment_cursor(created_at: datetime, comment_id: str) -> str:
    import base64 as _b64, json as _json
    ts = created_at if created_at.tzinfo is not None else created_at.replace(tzinfo=timezone.utc)
    raw = _json.dumps({"v": 1, "t": ts.astimezone(timezone.utc).isoformat(), "id": comment_id}, separators=(",", ":")).encode()
    return _b64.urlsafe_b64encode(raw).decode().rstrip("=")


def _decode_comment_cursor(cursor: str | None) -> tuple[datetime, str] | None:
    if not cursor:
        return None
    import base64 as _b64, json as _json
    try:
        raw = _b64.b64decode(cursor + "=" * (-len(cursor) % 4), altchars=b"-_", validate=True)
        data = _json.loads(raw)
        if not isinstance(data, dict) or data.get("v") != 1:
            raise ValueError()
        ts = datetime.fromisoformat(str(data["t"]))
        if ts.tzinfo is None:
            ts = ts.replace(tzinfo=timezone.utc)
        cid = str(data["id"]).strip()
        if not cid or len(cid) > 64:
            raise ValueError()
        return ts.astimezone(timezone.utc), cid
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid comment pagination cursor.",
            headers={"X-DLink-Error-Code": "INVALID_COMMENT_CURSOR"},
        ) from None


def _load_bounded_comment_page(
    db: Session,
    post_id: str,
    current_user_id: str,
    *,
    limit: int = 20,
    reply_limit: int = 2,
    cursor: str | None = None,
    parent_id: str | None = None,
) -> dict[str, Any]:
    """Bounded keyset-paginated comments (top-level + preview replies, or replies for one parent).

    Never loads unbounded comment histories into Python. Preserves chronological order
    (createdAt ASC, id ASC), anonymous privacy, viewer likedByMe, and exact published counts.
    """
    anchor = _decode_comment_cursor(cursor)
    if parent_id is not None:
        # Paginating nested replies for a single top-level parent comment
        parent_row = (
            db.query(Comment.id)
            .filter(
                Comment.id == parent_id,
                Comment.postId == post_id,
                Comment.parentId.is_(None),
                Comment.moderationStatus == ModerationStatus.PUBLISHED,
            )
            .first()
        )
        if parent_row is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Parent comment not found.")
        q = (
            db.query(
                Comment.id, Comment.postId, Comment.parentId, Comment.authorId,
                Comment.isAnonymous, Comment.content, Comment.createdAt,
                User.id.label("u_id"), User.displayName.label("u_name"),
                User.handle.label("u_handle"), User.department.label("u_dept"),
                User.year.label("u_year"), User.avatarId.label("u_avatar"),
            )
            .outerjoin(User, Comment.authorId == User.id)
            .filter(
                Comment.postId == post_id,
                Comment.parentId == parent_id,
                Comment.moderationStatus == ModerationStatus.PUBLISHED,
            )
        )
        if anchor is not None:
            ts, cid = anchor
            q = q.filter(or_(Comment.createdAt > ts, and_(Comment.createdAt == ts, Comment.id > cid)))
        rows = q.order_by(Comment.createdAt.asc(), Comment.id.asc()).limit(limit + 1).all()
        has_more = len(rows) > limit
        page_rows = rows[:limit]
        next_cursor = _encode_comment_cursor(page_rows[-1].createdAt, page_rows[-1].id) if (has_more and page_rows) else None
        reply_ids = [r.id for r in page_rows]
        like_counts: dict[str, int] = {}
        liked_by_me: set[str] = set()
        if reply_ids:
            for cid, cnt in (
                db.query(CommentLike.commentId, func.count(CommentLike.id))
                .filter(CommentLike.commentId.in_(reply_ids))
                .group_by(CommentLike.commentId)
                .all()
            ):
                like_counts[cid] = int(cnt)
            liked_by_me = {
                r[0] for r in db.query(CommentLike.commentId)
                .filter(CommentLike.userId == current_user_id, CommentLike.commentId.in_(reply_ids))
                .all()
            }
        att_map = load_attachments_map(db, "comment", reply_ids) if reply_ids else {}
        total_replies = int(
            db.query(func.count(Comment.id))
            .filter(Comment.postId == post_id, Comment.parentId == parent_id, Comment.moderationStatus == ModerationStatus.PUBLISHED)
            .scalar() or 0
        )
        serialized = [
            {
                "id": r.id,
                "postId": r.postId,
                "parentId": r.parentId,
                "isAnonymous": bool(r.isAnonymous),
                "isOwnComment": r.authorId == current_user_id,
                "author": None if (r.isAnonymous or r.u_id is None) else {
                    "id": r.u_id, "displayName": r.u_name, "handle": r.u_handle,
                    "department": r.u_dept, "year": r.u_year, "avatarId": r.u_avatar,
                },
                "content": r.content,
                "attachments": att_map.get(r.id, []),
                "likes": like_counts.get(r.id, 0),
                "likedByMe": r.id in liked_by_me,
                "createdAt": r.createdAt.isoformat() if r.createdAt else None,
            }
            for r in page_rows
        ]
        return {
            "parentId": parent_id,
            "replies": serialized,
            "replyCount": total_replies,
            "hasMoreReplies": has_more,
            "nextReplyCursor": next_cursor,
        }

    # Top-level comment page + bounded preview replies per top-level comment
    top_q = (
        db.query(
            Comment.id, Comment.postId, Comment.parentId, Comment.authorId,
            Comment.isAnonymous, Comment.content, Comment.createdAt,
            User.id.label("u_id"), User.displayName.label("u_name"),
            User.handle.label("u_handle"), User.department.label("u_dept"),
            User.year.label("u_year"), User.avatarId.label("u_avatar"),
        )
        .outerjoin(User, Comment.authorId == User.id)
        .filter(
            Comment.postId == post_id,
            Comment.parentId.is_(None),
            Comment.moderationStatus == ModerationStatus.PUBLISHED,
        )
    )
    if anchor is not None:
        ts, cid = anchor
        top_q = top_q.filter(or_(Comment.createdAt > ts, and_(Comment.createdAt == ts, Comment.id > cid)))
    top_rows_plus = top_q.order_by(Comment.createdAt.asc(), Comment.id.asc()).limit(limit + 1).all()
    has_more_comments = len(top_rows_plus) > limit
    top_rows = top_rows_plus[:limit]
    next_comment_cursor = (
        _encode_comment_cursor(top_rows[-1].createdAt, top_rows[-1].id)
        if (has_more_comments and top_rows) else None
    )
    top_ids = [r.id for r in top_rows]

    # Exact reply counts per parent + bounded preview replies
    reply_counts_by_parent: dict[str, int] = {}
    preview_reply_rows: list[Any] = []
    if top_ids:
        for pid, cnt in (
            db.query(Comment.parentId, func.count(Comment.id))
            .filter(Comment.parentId.in_(top_ids), Comment.moderationStatus == ModerationStatus.PUBLISHED)
            .group_by(Comment.parentId)
            .all()
        ):
            reply_counts_by_parent[pid] = int(cnt)
        if reply_limit > 0:
            rep_sq = (
                select(
                    Comment.id.label("id"),
                    func.row_number()
                    .over(partition_by=Comment.parentId, order_by=(Comment.createdAt.asc(), Comment.id.asc()))
                    .label("n"),
                )
                .where(Comment.parentId.in_(top_ids), Comment.moderationStatus == ModerationStatus.PUBLISHED)
                .subquery()
            )
            rep_ids = [row[0] for row in db.execute(select(rep_sq.c.id).where(rep_sq.c.n <= reply_limit)).all()]
            if rep_ids:
                preview_reply_rows = (
                    db.query(
                        Comment.id, Comment.postId, Comment.parentId, Comment.authorId,
                        Comment.isAnonymous, Comment.content, Comment.createdAt,
                        User.id.label("u_id"), User.displayName.label("u_name"),
                        User.handle.label("u_handle"), User.department.label("u_dept"),
                        User.year.label("u_year"), User.avatarId.label("u_avatar"),
                    )
                    .outerjoin(User, Comment.authorId == User.id)
                    .filter(Comment.id.in_(rep_ids))
                    .order_by(Comment.createdAt.asc(), Comment.id.asc())
                    .all()
                )

    all_ids = top_ids + [r.id for r in preview_reply_rows]
    like_counts: dict[str, int] = {}
    liked_by_me: set[str] = set()
    if all_ids:
        for cid, cnt in (
            db.query(CommentLike.commentId, func.count(CommentLike.id))
            .filter(CommentLike.commentId.in_(all_ids))
            .group_by(CommentLike.commentId)
            .all()
        ):
            like_counts[cid] = int(cnt)
        liked_by_me = {
            r[0] for r in db.query(CommentLike.commentId)
            .filter(CommentLike.userId == current_user_id, CommentLike.commentId.in_(all_ids))
            .all()
        }
    att_map = load_attachments_map(db, "comment", all_ids) if all_ids else {}

    replies_by_parent: dict[str, list[dict[str, Any]]] = {}
    for r in preview_reply_rows:
        replies_by_parent.setdefault(r.parentId, []).append({
            "id": r.id,
            "postId": r.postId,
            "parentId": r.parentId,
            "isAnonymous": bool(r.isAnonymous),
            "isOwnComment": r.authorId == current_user_id,
            "author": None if (r.isAnonymous or r.u_id is None) else {
                "id": r.u_id, "displayName": r.u_name, "handle": r.u_handle,
                "department": r.u_dept, "year": r.u_year, "avatarId": r.u_avatar,
            },
            "content": r.content,
            "attachments": att_map.get(r.id, []),
            "likes": like_counts.get(r.id, 0),
            "likedByMe": r.id in liked_by_me,
            "createdAt": r.createdAt.isoformat() if r.createdAt else None,
        })

    serialized_comments: list[dict[str, Any]] = []
    for r in top_rows:
        rlist = replies_by_parent.get(r.id, [])
        rcnt = reply_counts_by_parent.get(r.id, 0)
        more_rep = rcnt > len(rlist)
        next_rep_cursor = _encode_comment_cursor(
            datetime.fromisoformat(rlist[-1]["createdAt"]), rlist[-1]["id"]
        ) if (more_rep and rlist and rlist[-1].get("createdAt")) else None
        serialized_comments.append({
            "id": r.id,
            "postId": r.postId,
            "parentId": None,
            "isAnonymous": bool(r.isAnonymous),
            "isOwnComment": r.authorId == current_user_id,
            "author": None if (r.isAnonymous or r.u_id is None) else {
                "id": r.u_id, "displayName": r.u_name, "handle": r.u_handle,
                "department": r.u_dept, "year": r.u_year, "avatarId": r.u_avatar,
            },
            "content": r.content,
            "attachments": att_map.get(r.id, []),
            "likes": like_counts.get(r.id, 0),
            "likedByMe": r.id in liked_by_me,
            "createdAt": r.createdAt.isoformat() if r.createdAt else None,
            "replies": rlist,
            "replyCount": rcnt,
            "hasMoreReplies": more_rep,
            "nextReplyCursor": next_rep_cursor,
        })

    # Exact total published comment + reply counts (indexed)
    total_top = int(
        db.query(func.count(Comment.id))
        .filter(Comment.postId == post_id, Comment.parentId.is_(None), Comment.moderationStatus == ModerationStatus.PUBLISHED)
        .scalar() or 0
    )
    total_replies = int(
        db.query(func.count(Comment.id))
        .filter(Comment.postId == post_id, Comment.parentId.is_not(None), Comment.moderationStatus == ModerationStatus.PUBLISHED)
        .scalar() or 0
    )
    return {
        "comments": serialized_comments,
        "commentCount": total_top + total_replies,
        "topLevelCommentCount": total_top,
        "replyCount": total_replies,
        "hasMoreComments": has_more_comments,
        "nextCommentCursor": next_comment_cursor,
    }


@router.get("/{post_id}/state")
def get_post_interaction_state(
    post_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Lightweight authoritative interaction state (zero comments loaded)."""
    post = (
        db.query(Post.id, Post.authorId, Post.communityId, Post.isSharedToCampus, Post.moderationStatus, Post.isArchived)
        .filter(Post.id == post_id)
        .first()
    )
    if post is None or post.moderationStatus == ModerationStatus.REMOVED:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found.")
    full_post = db.query(Post).filter(Post.id == post_id).first()
    assert full_post is not None
    _assert_can_view_post(db, full_post, auth)
    is_staff = auth.role.upper() in ("SUPER_ADMIN", "ADMIN", "MODERATOR", "COMMUNITY_MODERATOR")
    if full_post.moderationStatus == ModerationStatus.PENDING_REVIEW and full_post.authorId != auth.user_id and not is_staff:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You do not have permission to view this post.")

    counts_rows = (
        db.query(PostReaction.type, func.count(PostReaction.id))
        .filter(PostReaction.postId == post_id)
        .group_by(PostReaction.type)
        .all()
    )
    reactions = {str(rtype): int(cnt) for rtype, cnt in counts_rows}
    likes = sum(reactions.values())
    my_rx = (
        db.query(PostReaction.type)
        .filter(PostReaction.postId == post_id, PostReaction.userId == auth.user_id)
        .scalar()
    )
    comment_count = int(
        db.query(func.count(Comment.id))
        .filter(Comment.postId == post_id, Comment.moderationStatus == ModerationStatus.PUBLISHED)
        .scalar() or 0
    )
    bookmarked = (
        db.query(Bookmark.id)
        .filter(Bookmark.userId == auth.user_id, Bookmark.postId == post_id)
        .first() is not None
    )
    return {
        "id": post_id,
        "likes": likes,
        "reactions": reactions,
        "myReaction": str(my_rx) if my_rx else None,
        "likedByMe": my_rx is not None,
        "commentCount": comment_count,
        "bookmarked": bookmarked,
        "isArchived": bool(full_post.isArchived),
        "moderationStatus": full_post.moderationStatus.value,
    }


@router.get("/{post_id}/comments/{comment_id}/state")
def get_comment_state(
    post_id: str,
    comment_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Authoritative target-specific comment state (never confused by bounded pagination pages)."""
    post = db.query(Post).filter(Post.id == post_id).first()
    if post is None or post.moderationStatus == ModerationStatus.REMOVED:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found.")
    _assert_can_view_post(db, post, auth)
    is_staff = auth.role.upper() in ("SUPER_ADMIN", "ADMIN", "MODERATOR", "COMMUNITY_MODERATOR")
    if post.moderationStatus == ModerationStatus.PENDING_REVIEW and post.authorId != auth.user_id and not is_staff:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You do not have permission to view this post.")

    comment = (
        db.query(Comment)
        .filter(Comment.id == comment_id, Comment.postId == post_id)
        .first()
    )
    if comment is None or comment.moderationStatus == ModerationStatus.REMOVED:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Comment not found.")
    if comment.moderationStatus == ModerationStatus.PENDING_REVIEW and comment.authorId != auth.user_id and not is_staff:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Comment not found.")

    like_count = int(
        db.query(func.count(CommentLike.id))
        .filter(CommentLike.commentId == comment_id)
        .scalar() or 0
    )
    liked_by_me = (
        db.query(CommentLike.id)
        .filter(CommentLike.commentId == comment_id, CommentLike.userId == auth.user_id)
        .first() is not None
    )
    return {
        "exists": True,
        "id": comment.id,
        "postId": comment.postId,
        "parentId": comment.parentId,
        "isAnonymous": bool(comment.isAnonymous),
        "isOwnComment": comment.authorId == auth.user_id,
        "likes": like_count,
        "likedByMe": liked_by_me,
        "moderationStatus": comment.moderationStatus.value,
    }


@router.get("/{post_id}/comments")
def list_post_comments_paginated(
    post_id: str,
    limit: int = Query(default=20, ge=1, le=50),
    replyLimit: int = Query(default=2, ge=0, le=10),
    cursor: str | None = Query(default=None),
    parentId: str | None = Query(default=None),
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Bounded keyset-paginated comments endpoint (top-level or replies for one parent)."""
    post = db.query(Post).filter(Post.id == post_id).first()
    if post is None or post.moderationStatus == ModerationStatus.REMOVED:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found.")
    _assert_can_view_post(db, post, auth)
    is_staff = auth.role.upper() in ("SUPER_ADMIN", "ADMIN", "MODERATOR", "COMMUNITY_MODERATOR")
    if post.moderationStatus == ModerationStatus.PENDING_REVIEW and post.authorId != auth.user_id and not is_staff:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You do not have permission to view this post.")
    return _load_bounded_comment_page(
        db,
        post_id,
        auth.user_id,
        limit=limit,
        reply_limit=replyLimit,
        cursor=cursor,
        parent_id=parentId,
    )


@router.get("/{post_id}")
def get_post_detail(
    post_id: str,
    recordView: bool = Query(default=True),
    commentLimit: int | None = Query(default=None, ge=1, le=50),
    replyLimit: int = Query(default=2, ge=0, le=10),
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

    if recordView and post.moderationStatus == ModerationStatus.PUBLISHED and post.authorId != auth.user_id:
        bind = db.get_bind()
        if bind is not None and bind.dialect.name == "postgresql":
            from sqlalchemy.dialects.postgresql import insert as pg_insert
            stmt = (
                pg_insert(PostView)
                .values(id=str(uuid.uuid4()), userId=auth.user_id, postId=post.id)
                .on_conflict_do_nothing(index_elements=["userId", "postId"])
            )
            db.execute(stmt)
            db.commit()
        else:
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
    bookmarked_ids, poll_counts_map, user_poll_votes_map = load_post_viewer_context(
        db, [post], auth.user_id
    )
    if commentLimit is not None:
        paged = _load_bounded_comment_page(
            db,
            post.id,
            auth.user_id,
            limit=commentLimit,
            reply_limit=replyLimit,
        )
        serialized = _serialize_post(
            post,
            auth.user_id,
            post_attachments=post_att_map.get(post.id, []),
            comment_attachments_map={},
            bookmarked_post_ids=bookmarked_ids,
            poll_counts_map=poll_counts_map,
            user_poll_votes_map=user_poll_votes_map,
            preloaded_comments=[],
            comment_likes_map={},
        )
        serialized["comments"] = paged["comments"]
        serialized["commentCount"] = paged["commentCount"]
        serialized["replyCount"] = paged["replyCount"]
        serialized["topLevelCommentCount"] = paged["topLevelCommentCount"]
        serialized["hasMoreComments"] = paged["hasMoreComments"]
        serialized["nextCommentCursor"] = paged["nextCommentCursor"]
        serialized["commentsPaginated"] = True
        return {"post": serialized}

    comments_by_post, comment_likes_map = _load_comments_for_posts(
        db, [post.id], auth.user_id
    )
    post_comments = comments_by_post.get(post.id, [])
    all_comment_ids = [c.id for c in post_comments]
    comment_att_map = load_attachments_map(db, "comment", all_comment_ids)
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


@router.get("/{post_id}/media/{media_id}/access")
async def get_opaque_post_media(post_id: str, media_id: str, request: Request,
    variant: Literal['original','feed','thumb'] = Query(default='original'), creds=Depends(bearer_scheme)):
    def authorize(db):
        auth = authenticate_user_in_session(request, creds, db)
        return asset_read_plan(db, auth, post_id, media_id, variant)
    plan = await run_short_db_tx(authorize, app=request.app)
    content, mime = await read_media_bytes(plan)
    return Response(content, media_type=mime, headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'})


@router.get("/{post_id}/legacy-media/{slot}/access")
async def get_opaque_legacy_post_media(post_id: str, slot: int, request: Request,
    variant: Literal['original','feed','thumb'] = Query(default='original'), creds=Depends(bearer_scheme)):
    def authorize(db):
        auth = authenticate_user_in_session(request, creds, db)
        return legacy_read_plan(db, auth, post_id, slot, variant)
    plan = await run_short_db_tx(authorize, app=request.app)
    content, mime = await read_media_bytes(plan)
    return Response(content, media_type=mime, headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'})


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
        fence = begin_pool_engagement_mutation(db, post_id, "b")
        try:
            db.delete(existing)
            db.commit()
        except Exception:
            db.rollback()
            abort_pool_engagement_mutation(fence)
            raise
        record_pool_engagement_delta(db, post_id, "b", -1, fence=fence)
        invalidate_user_topic_affinities(auth.user_id)
        event_id = _emit_bookmark_update(auth.user_id, post_id, False)
        return {"bookmarked": False, "eventId": event_id}

    post = _get_published_post(db, post_id, auth)
    bookmark = Bookmark(userId=auth.user_id, postId=post.id)
    db.add(bookmark)
    fence = begin_pool_engagement_mutation(db, post.id, "b")
    try:
        db.commit()
    except IntegrityError:
        db.rollback()  # double-tap race: the bookmark already exists
        abort_pool_engagement_mutation(fence)
        existing = db.query(Bookmark).filter(Bookmark.userId == auth.user_id, Bookmark.postId == post_id).first()
        if existing is None:
            raise HTTPException(409, "Bookmark changed concurrently; reconcile its state.") from None
        return {"bookmarked": True, "bookmarkId": existing.id, "bookmarkedAt": existing.createdAt.isoformat()}
    except Exception:
        db.rollback()
        abort_pool_engagement_mutation(fence)
        raise
    record_pool_engagement_delta(db, post.id, "b", 1, fence=fence)
    event_id = _emit_bookmark_update(auth.user_id, post_id, True)
    return {"bookmarked": True, "bookmarkId": bookmark.id, "bookmarkedAt": bookmark.createdAt.isoformat(), "eventId": event_id}


def _emit_bookmark_update(user_id: str, post_id: str, bookmarked: bool):
    event_id = str(uuid.uuid4())
    try:
        emit_realtime_sync("bookmark:updated", {"postId": post_id, "bookmarked": bookmarked, "eventId": event_id}, rooms=[f"user:{user_id}"])
    except Exception:
        logging.getLogger(__name__).warning("Private bookmark synchronization unavailable")
    return event_id


def _post_target_rooms(post: Post) -> list[str]:
    rooms: list[str] = []
    if post.communityId is None or post.isSharedToCampus:
        rooms.append("campus:global")
    if post.communityId:
        rooms.append(f"community:{post.communityId}")
    return rooms


def _post_submission_fingerprint(
    body: CreatePostRequest,
    *,
    shared_to_campus: bool,
    poll_json: dict[str, Any] | None,
) -> str:
    import hashlib
    import json

    canonical = {
        "communityId": body.communityId,
        "category": body.category,
        "isAnonymous": bool(body.isAnonymous),
        "isSharedToCampus": bool(shared_to_campus),
        "confessionTargetName": body.confessionTargetName,
        "title": body.title,
        "content": body.content,
        "mediaIds": list(body.mediaIds),
        "tags": [t.strip().lstrip("#").lower() for t in body.tags if t.strip()],
        "pollJson": poll_json,
    }
    raw = json.dumps(canonical, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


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
    submission_fp = (
        _post_submission_fingerprint(body, shared_to_campus=shared_to_campus, poll_json=poll_json)
        if body.clientSubmissionId
        else None
    )

    if body.clientSubmissionId:
        existing_post = (
            db.query(Post)
            .filter(
                Post.authorId == auth.user_id,
                Post.clientSubmissionId == body.clientSubmissionId,
            )
            .first()
        )
        if existing_post is not None:
            if existing_post.moderationStatus != ModerationStatus.PUBLISHED or existing_post.isArchived:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Previous submission is no longer active.",
                )
            if existing_post.submissionFingerprint != submission_fp:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="clientSubmissionId was already used with a different post payload.",
                )
            author = None if existing_post.isAnonymous else (getattr(request.state, "current_user", None) or db.get(User, auth.user_id))
            existing_atts = protect_attachments(
                load_attachments_map(db, "post", [existing_post.id]).get(existing_post.id, []),
                existing_post.id,
                existing_post.authorId,
                bool(existing_post.isAnonymous or (existing_post.category or "").lower() in {"confession", "confessions"}),
            )
            return {"post": _serialize_new_post(existing_post, author, community_name, existing_atts)}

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
        clientSubmissionId=body.clientSubmissionId,
        submissionFingerprint=submission_fp,
        moderationStatus=decision.status,
        moderationEvidence=decision.evidence,
    )
    try:
        db.add(post)
        if body.tags or claimed_assets or decision.flagged:
            db.flush()
        if body.tags:
            _sync_post_hashtags(db, post, body.tags)
        if claimed_assets:
            attach_media_assets(db, claimed_assets, target_type="post", target_id=post.id)
        if decision.flagged:
            mod_log = record_moderation_flag(
                db,
                content_id=post.id,
                content_type="post",
                author_id=post.authorId,
                raw_text=moderated_text,
                decision=decision,
            )
            if mod_log is not None:
                notify_admins_on_ml_flag(db, mod_log)
        db.commit()
    except IntegrityError:
        db.rollback()
        if body.clientSubmissionId:
            existing_post = (
                db.query(Post)
                .filter(
                    Post.authorId == auth.user_id,
                    Post.clientSubmissionId == body.clientSubmissionId,
                )
                .first()
            )
            if existing_post is not None and existing_post.moderationStatus == ModerationStatus.PUBLISHED and not existing_post.isArchived:
                if existing_post.submissionFingerprint != submission_fp:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="clientSubmissionId was already used with a different post payload.",
                    )
                author = None if existing_post.isAnonymous else (getattr(request.state, "current_user", None) or db.get(User, auth.user_id))
                existing_atts = protect_attachments(
                    load_attachments_map(db, "post", [existing_post.id]).get(existing_post.id, []),
                    existing_post.id,
                    existing_post.authorId,
                    bool(existing_post.isAnonymous or (existing_post.category or "").lower() in {"confession", "confessions"}),
                )
                return {"post": _serialize_new_post(existing_post, author, community_name, existing_atts)}
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Duplicate post submission conflict.",
        )
    serialized_attachments = protect_attachments([serialize_media_asset(a) for a in claimed_assets], post.id, post.authorId, bool(post.isAnonymous or (post.category or "").lower() in {"confession", "confessions"}))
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
    isArchived: bool | None = Query(default=None),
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
    target_state = (not bool(post.isArchived)) if isArchived is None else bool(isArchived)
    changed = bool(post.isArchived) != target_state
    post.isArchived = target_state
    db.commit()
    invalidate_global_for_you_pool()
    invalidate_post_fragments(post.id, db)
    invalidate_comment_fragments(post.id, db)
    target_rooms = list(dict.fromkeys([*_post_target_rooms(post), f"user:{post.authorId}"]))
    version = _next_archive_version(post.id)
    if changed:
        emit_realtime_sync(
            "post:archived",
            {"id": post.id, "isArchived": post.isArchived, "version": version},
            rooms=target_rooms,
        )
    return {"id": post.id, "isArchived": post.isArchived, "version": version}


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
    invalidate_post_fragments(existing.id, db)
    if existing.moderationStatus != ModerationStatus.PUBLISHED:
        invalidate_global_for_you_pool(db)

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
    invalidate_global_for_you_pool(db)
    invalidate_post_fragments(existing.id, db)
    invalidate_comment_fragments(existing.id, db)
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
    if claimed_assets or decision.flagged:
        db.flush()
    if claimed_assets:
        attach_media_assets(db, claimed_assets, target_type="comment", target_id=comment.id)
    if decision.flagged:
        mod_log = record_moderation_flag(
            db,
            content_id=comment.id,
            content_type="comment",
            author_id=comment.authorId,
            raw_text=body.content,
            decision=decision,
        )
        if mod_log is not None:
            notify_admins_on_ml_flag(db, mod_log)
    comment_fence = (
        begin_pool_engagement_mutation(db, post.id, "c")
        if comment.moderationStatus == ModerationStatus.PUBLISHED
        else None
    )
    try:
        db.commit()
    except Exception:
        db.rollback()
        abort_pool_engagement_mutation(comment_fence)
        raise
    serialized_attachments = protect_attachments([serialize_media_asset(a) for a in claimed_assets], post.id, comment.authorId, comment.isAnonymous)
    comment_id_val = comment.id
    comment_status_val = comment.moderationStatus.value
    comment_is_anon_val = comment.isAnonymous
    comment_created_iso = comment.createdAt.isoformat()
    post_id_val = post.id
    if comment.moderationStatus == ModerationStatus.PUBLISHED:
        record_pool_engagement_delta(db, post_id_val, "c", 1, fence=comment_fence)
        invalidate_comment_fragments(post_id_val, db)
        author_obj = None
        if not comment_is_anon_val:
            u = getattr(request.state, "current_user", None) or db.query(User).filter(User.id == auth.user_id).first()
            if u is not None:
                author_obj = _public_author(u)
        target_rooms = _post_target_rooms(post)
        comment_event_payload = {
            "postId": post_id_val,
            "parentId": parent_id,
            "comment": {
                "id": comment_id_val,
                "isAnonymous": comment_is_anon_val,
                "author": author_obj,
                "content": comment.content,
                "createdAt": comment_created_iso,
                "likes": 0,
                "liked": False,
                "attachments": serialized_attachments,
                "replies": [],
            },
        }
        # REVIEW-12A.2C.1 (H04): Release pooled DB connection before Redis pub/sub emit.
        db.close()
        emit_realtime_sync(
            "comment:created",
            comment_event_payload,
            rooms=target_rooms,
        )

    return {
        "comment": {
            "id": comment_id_val,
            "moderationStatus": comment_status_val,
            "isAnonymous": comment_is_anon_val,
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
    was_published_comment = comment.moderationStatus == ModerationStatus.PUBLISHED
    comment.moderationStatus = ModerationStatus.REMOVED
    released_ids = release_attachments_for_target(
        db,
        target_type="comment",
        target_id=comment.id,
        preserve_for_moderation=is_moderation_removal,
    )
    cleanup_ids = prepare_media_cleanup_by_ids(db, released_ids)
    comment_fence = begin_pool_engagement_mutation(db, post.id, "c") if was_published_comment else None
    try:
        db.commit()
    except Exception:
        db.rollback()
        abort_pool_engagement_mutation(comment_fence)
        raise
    if was_published_comment:
        record_pool_engagement_delta(db, post.id, "c", -1, fence=comment_fence)
        invalidate_comment_fragments(post.id, db)
    execute_media_cleanup(db, cleanup_ids)
    emit_realtime_sync(
        "comment:deleted",
        {"postId": post.id, "commentId": comment_id},
        rooms=_post_target_rooms(post),
    )
    return {"ok": True}


@router.get("/{post_id}/reactions")
def list_post_reactions(
    post_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    post = _get_published_post(db, post_id, auth)
    rows = (
        db.query(PostReaction, User)
        .outerjoin(User, User.id == PostReaction.userId)
        .filter(PostReaction.postId == post.id)
        .order_by(PostReaction.createdAt.desc())
        .limit(200)
        .all()
    )
    total = (
        db.query(func.count(PostReaction.id))
        .filter(PostReaction.postId == post.id)
        .scalar()
        or 0
    )
    reactors = [
        {
            "userId": r.userId,
            "type": r.type,
            "displayName": u.displayName if u else "Student",
            "department": u.department if u else "",
            "year": u.year if u else "",
            "avatarId": u.avatarId if u else None,
            "createdAt": r.createdAt.isoformat() if r.createdAt else None,
        }
        for r, u in rows
    ]
    return {"total": int(total), "reactors": reactors}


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
    react_delta = 0
    react_fence = None
    if existing and existing.type == body.type:
        react_fence = begin_pool_engagement_mutation(db, post.id, "r")
        try:
            db.delete(existing)
            db.commit()
        except Exception:
            db.rollback()
            abort_pool_engagement_mutation(react_fence)
            raise
        result_reacted = None
        react_delta = -1
    else:
        if existing:
            existing.type = body.type
            react_delta = 0
        else:
            db.add(PostReaction(postId=post.id, userId=auth.user_id, type=body.type))
            react_delta = 1
            react_fence = begin_pool_engagement_mutation(db, post.id, "r")
        try:
            db.commit()
        except IntegrityError:
            db.rollback()  # concurrent double-tap created the row first
            abort_pool_engagement_mutation(react_fence)
            react_fence = None
            existing = (
                db.query(PostReaction)
                .filter(PostReaction.postId == post.id, PostReaction.userId == auth.user_id)
                .first()
            )
            if existing:
                existing.type = body.type
                db.commit()
            react_delta = 0
        except Exception:
            db.rollback()
            abort_pool_engagement_mutation(react_fence)
            raise

    if react_delta:
        record_pool_engagement_delta(db, post.id, "r", react_delta, fence=react_fence)

    counts_rows = (
        db.query(PostReaction.type, func.count(PostReaction.id))
        .filter(PostReaction.postId == post.id)
        .group_by(PostReaction.type)
        .all()
    )
    counts = {rtype: int(cnt) for rtype, cnt in counts_rows}
    version = _next_reaction_version(post.id)
    total_likes = sum(counts.values())
    invalidate_user_topic_affinities(auth.user_id)
    target_rooms = _post_target_rooms(post)
    db.close()
    emit_realtime_sync(
        "reaction:updated",
        {"postId": post.id, "reactions": counts, "likes": total_likes, "version": version},
        rooms=target_rooms,
    )
    return {"reacted": result_reacted, "reactions": counts, "likes": total_likes, "version": version}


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
    post = db.query(Post).filter(Post.id == post_id).first()
    if post is None or post.moderationStatus != ModerationStatus.PUBLISHED:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found.")
    _assert_can_view_post(db, post, auth)
    if not post.pollJson or not isinstance(post.pollJson, dict):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Post does not have a poll.")

    raw_options = post.pollJson.get("options") or []
    valid_option_ids = {str(opt.get("id", "")) for opt in raw_options}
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

    # Aggregate counts directly in SQL without loading individual PollVote ORM rows.
    counts_rows = (
        db.query(PollVote.optionId, func.count(PollVote.id))
        .filter(PollVote.postId == post.id)
        .group_by(PollVote.optionId)
        .all()
    )
    counts = {str(opt_id): int(cnt) for opt_id, cnt in counts_rows}
    response_poll = _build_poll_payload(
        post, auth.user_id, vote_counts=counts, voted_option_id=body.optionId
    )
    public_poll = {k: v for k, v in (response_poll or {}).items() if k != "votedOptionId"}
    target_rooms = _post_target_rooms(post)
    post_id_val = post.id
    db.close()
    # Emit aggregate results only — never expose private individual voting choices.
    emit_realtime_sync(
        "poll:updated",
        {"postId": post_id_val, "poll": public_poll},
        rooms=target_rooms,
    )
    return {"poll": response_poll}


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
    invalidate_comment_fragments(post.id, db)
    emit_realtime_sync(
        "comment:liked",
        {"postId": post.id, "commentId": comment.id, "likes": total},
        rooms=_post_target_rooms(post),
    )
    return {"liked": liked, "likes": total}
