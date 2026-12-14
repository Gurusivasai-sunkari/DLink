from typing import Any
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy.exc import IntegrityError
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.core.config import get_settings
from app.database.session import get_db
from app.middleware.rate_limit import content_write_rate_limiter, report_rate_limiter
from app.models import (
    Bookmark,
    CampusBattle,
    CampusMeme,
    Comment,
    CommentLike,
    Community,
    CommunityMember,
    DailyQuestion,
    ModerationStatus,
    PollVote,
    Post,
    PostReaction,
    Report,
    StudyDoubt,
    StudyNote,
    User,
    UserRole,
)
from app.moderation.pipeline import moderation_pipeline
from app.services.media_cleanup import execute_media_cleanup, prepare_media_cleanup
from app.recommendations.ranker import (
    CandidateItem,
    RankingContext,
    diversify_ranked_items,
    feed_ranker,
)
from app.security.jwt import AuthPayload
from app.security.rbac import get_current_user
from app.security.sanitize import clean_name, clean_text, require_text, validate_https_url
from app.services.notifications import emit_report_notifications, notify_staff_on_new_report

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
    title: str | None = Field(default=None, max_length=180)
    content: str = Field(min_length=1, max_length=4000)
    imageUrls: list[str] = Field(default_factory=list, max_length=4)
    tags: list[str] = Field(default_factory=list, max_length=6)
    pollJson: PollPayload | None = None

    @field_validator("category")
    @classmethod
    def _clean_category(cls, v: str) -> str:
        return clean_name(v, max_length=40)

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
        for raw in tags:
            tag = clean_name(raw.lstrip("#"), max_length=30, allow_empty=True).lower()
            if tag and tag not in cleaned:
                cleaned.append(tag)
        return cleaned


class EditPostRequest(BaseModel):
    title: str | None = Field(default=None, max_length=180)
    content: str = Field(min_length=1, max_length=4000)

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
    content: str = Field(min_length=1, max_length=1500)
    isAnonymous: bool = False
    parentId: str | None = Field(default=None, max_length=64)

    @field_validator("content")
    @classmethod
    def _clean_content(cls, v: str) -> str:
        return require_text(v, max_length=1500, multiline=True)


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


def _get_published_post(db: Session, post_id: str) -> Post:
    """Single choke point: interactions are only allowed on posts that are visible to everyone."""
    post = (
        db.query(Post)
        .filter(Post.id == post_id, Post.moderationStatus == ModerationStatus.PUBLISHED)
        .first()
    )
    if post is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found.")
    return post


def _build_poll_payload(post: Post, current_user_id: str) -> dict[str, Any] | None:
    if not post.pollJson or not isinstance(post.pollJson, dict):
        return None
    raw_options = post.pollJson.get("options") or []
    counts: dict[str, int] = {}
    voted_option_id: str | None = None
    for v in post.pollVotes:
        counts[v.optionId] = counts.get(v.optionId, 0) + 1
        if v.userId == current_user_id:
            voted_option_id = v.optionId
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
        selectinload(Post.author),
        selectinload(Post.community),
        selectinload(Post.reactions),
        selectinload(Post.bookmarks),
        selectinload(Post.pollVotes),
        selectinload(Post.comments).selectinload(Comment.author),
        selectinload(Post.comments).selectinload(Comment.likes),
        selectinload(Post.comments).selectinload(Comment.replies).selectinload(Comment.author),
        selectinload(Post.comments).selectinload(Comment.replies).selectinload(Comment.likes),
    )


def _serialize_post(p: Post, current_user_id: str) -> dict[str, Any]:
    top_comments = [
        c
        for c in p.comments
        if c.parentId is None and c.moderationStatus == ModerationStatus.PUBLISHED
    ]
    return {
        "id": p.id,
        "communityId": p.communityId,
        "communityName": p.community.name if p.community else None,
        "category": p.category,
        "isAnonymous": p.isAnonymous,
        "isAnnouncement": p.isAnnouncement,
        "isArchived": bool(p.isArchived),
        "moderationStatus": p.moderationStatus.value,
        "isOwnPost": p.authorId == current_user_id,
        "bookmarked": any(b.userId == current_user_id for b in p.bookmarks),
        "author": None if p.isAnonymous else _public_author(p.author),
        "title": p.title,
        "content": p.content,
        "imageUrls": p.imageUrls,
        "tags": p.tags,
        "poll": _build_poll_payload(p, current_user_id),
        "createdAt": p.createdAt.isoformat(),
        "reactions": [{"userId": r.userId, "type": r.type} for r in p.reactions],
        "comments": [
            {
                "id": c.id,
                "postId": c.postId,
                "isAnonymous": c.isAnonymous,
                "author": None if c.isAnonymous else _public_author(c.author),
                "content": c.content,
                "likes": len(c.likes),
                "likedByMe": any(lk.userId == current_user_id for lk in c.likes),
                "createdAt": c.createdAt.isoformat(),
                "replies": [
                    {
                        "id": r.id,
                        "postId": r.postId,
                        "isAnonymous": r.isAnonymous,
                        "author": None if r.isAnonymous else _public_author(r.author),
                        "content": r.content,
                        "likes": len(r.likes),
                        "likedByMe": any(lk.userId == current_user_id for lk in r.likes),
                        "createdAt": r.createdAt.isoformat(),
                    }
                    for r in c.replies
                    if r.moderationStatus == ModerationStatus.PUBLISHED
                ],
            }
            for c in top_comments
        ],
    }


@router.get("")
def list_posts(
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=20, ge=1, le=50),
    communityId: str | None = Query(default=None, max_length=64),
    filter: str = Query(default="latest", max_length=30),
    category: str | None = Query(default=None, max_length=40),
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    start = (page - 1) * limit
    filter_norm = filter.strip().lower()

    def _apply_filters(q):
        q = q.filter(Post.moderationStatus == ModerationStatus.PUBLISHED, Post.isArchived.is_(False))
        if communityId:
            q = q.filter(Post.communityId == communityId)
        else:
            # Exclude private community posts from global Home feeds for non-members
            if auth.role not in {UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MODERATOR}:
                joined_sub = select(CommunityMember.communityId).where(
                    CommunityMember.userId == auth.user_id,
                    CommunityMember.status == "JOINED",
                )
                public_comm_sub = select(Community.id).where(
                    Community.visibility == "PUBLIC",
                    Community.isActive.is_(True),
                    Community.isArchived.is_(False),
                )
                q = q.filter(
                    (Post.communityId.is_(None))
                    | (Post.communityId.in_(joined_sub))
                    | (Post.communityId.in_(public_comm_sub))
                )
        if category:
            q = q.filter(Post.category == category)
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
        bookmark_counts = (
            db.query(Bookmark.postId.label("post_id"), func.count(Bookmark.id).label("cnt"))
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
                    func.coalesce(reaction_counts.c.cnt, 0).label("react_cnt"),
                    func.coalesce(comment_counts.c.cnt, 0).label("comm_cnt"),
                    func.coalesce(bookmark_counts.c.cnt, 0).label("book_cnt"),
                )
                .outerjoin(reaction_counts, Post.id == reaction_counts.c.post_id)
                .outerjoin(comment_counts, Post.id == comment_counts.c.post_id)
                .outerjoin(bookmark_counts, Post.id == bookmark_counts.c.post_id)
            )
            .order_by(Post.createdAt.desc(), Post.id.desc())
            .limit(200)
            .all()
        )
        user_row = db.query(User.interests, User.department).filter(User.id == auth.user_id).first()
        joined_ids = [
            row[0]
            for row in db.query(CommunityMember.communityId)
            .filter(CommunityMember.userId == auth.user_id, CommunityMember.status == "JOINED")
            .all()
        ]
        ctx = RankingContext(
            user_id=auth.user_id,
            user_interests=list(user_row[0]) if user_row and user_row[0] else [],
            joined_community_ids=joined_ids,
            user_department=user_row[1] if user_row and user_row[1] else "",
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
                department=None,
                engagement_raw=float(row.react_cnt + row.comm_cnt * 2 + row.book_cnt * 1.5),
                created_at=row.createdAt,
            )
            for row in candidates_rows
        ]

        highlights_out = []
        if not communityId and not category:
            # Softly include eligible Study & Fun Zone highlights (~20% Study, ~20% Fun Zone)
            doubts = (
                db.query(StudyDoubt)
                .order_by(StudyDoubt.createdAt.desc())
                .limit(10)
                .options(selectinload(StudyDoubt.author), selectinload(StudyDoubt.answers))
                .all()
            )
            for d in doubts:
                pool_items.append(
                    CandidateItem(
                        id=f"study_doubt:{d.id}",
                        source_type="study_doubt",
                        bucket="study",
                        category=d.category,
                        tags=[d.subject, d.department],
                        community_id=None,
                        department=d.department,
                        engagement_raw=float(len(d.answers) * 2),
                        created_at=d.createdAt,
                        payload={
                            "id": d.id,
                            "sourceType": "study_doubt",
                            "targetSection": "study-hub",
                            "title": d.title,
                            "summary": d.details[:200],
                            "category": d.subject,
                            "isAnonymous": d.isAnonymous,
                            "author": None if d.isAnonymous else _public_author(d.author),
                            "createdAt": d.createdAt.isoformat(),
                        },
                    )
                )

            notes = (
                db.query(StudyNote)
                .order_by(StudyNote.createdAt.desc())
                .limit(8)
                .options(selectinload(StudyNote.uploader))
                .all()
            )
            for n in notes:
                pool_items.append(
                    CandidateItem(
                        id=f"study_note:{n.id}",
                        source_type="study_note",
                        bucket="study",
                        category="Study Resource",
                        tags=[n.subject, n.department],
                        community_id=None,
                        department=n.department,
                        engagement_raw=float(n.downloads),
                        created_at=n.createdAt,
                        payload={
                            "id": n.id,
                            "sourceType": "study_note",
                            "targetSection": "study-hub",
                            "title": n.title,
                            "summary": n.description[:200],
                            "category": n.subject,
                            "isAnonymous": False,
                            "author": _public_author(n.uploader),
                            "createdAt": n.createdAt.isoformat(),
                        },
                    )
                )

            qotd = db.query(DailyQuestion).order_by(DailyQuestion.createdAt.desc()).first()
            if qotd is not None:
                pool_items.append(
                    CandidateItem(
                        id=f"daily_question:{qotd.id}",
                        source_type="daily_question",
                        bucket="fun_zone",
                        category="Question of the Day",
                        tags=["qotd", "campus"],
                        community_id=None,
                        department=None,
                        engagement_raw=5.0,
                        created_at=qotd.createdAt,
                        payload={
                            "id": qotd.id,
                            "sourceType": "daily_question",
                            "targetSection": "fun-zone",
                            "title": "Question of the Day",
                            "summary": qotd.prompt,
                            "category": "Fun Zone",
                            "isAnonymous": False,
                            "author": None,
                            "createdAt": qotd.createdAt.isoformat(),
                        },
                    )
                )

            battles = (
                db.query(CampusBattle)
                .filter(CampusBattle.isActive.is_(True))
                .order_by(CampusBattle.createdAt.desc())
                .limit(5)
                .options(selectinload(CampusBattle.votes))
                .all()
            )
            for b in battles:
                pool_items.append(
                    CandidateItem(
                        id=f"campus_battle:{b.id}",
                        source_type="campus_battle",
                        bucket="fun_zone",
                        category="Campus Battle",
                        tags=["battle", "fun"],
                        community_id=None,
                        department=None,
                        engagement_raw=float(len(b.votes)),
                        created_at=b.createdAt,
                        payload={
                            "id": b.id,
                            "sourceType": "campus_battle",
                            "targetSection": "fun-zone",
                            "title": b.title,
                            "summary": f"{b.leftLabel} vs {b.rightLabel}",
                            "category": "Campus Battle",
                            "isAnonymous": False,
                            "author": None,
                            "createdAt": b.createdAt.isoformat(),
                        },
                    )
                )

            memes = (
                db.query(CampusMeme)
                .filter(CampusMeme.moderationStatus == ModerationStatus.PUBLISHED)
                .order_by(CampusMeme.createdAt.desc())
                .limit(6)
                .options(selectinload(CampusMeme.author))
                .all()
            )
            for m in memes:
                pool_items.append(
                    CandidateItem(
                        id=f"campus_meme:{m.id}",
                        source_type="campus_meme",
                        bucket="fun_zone",
                        category=m.tag or "Campus Meme",
                        tags=[m.tag or "meme", "fun"],
                        community_id=None,
                        department=None,
                        engagement_raw=3.0,
                        created_at=m.createdAt,
                        payload={
                            "id": m.id,
                            "sourceType": "campus_meme",
                            "targetSection": "fun-zone",
                            "title": m.tag or "Campus Shot / Meme",
                            "summary": m.caption[:200],
                            "category": "Fun Zone",
                            "isAnonymous": m.isAnonymous,
                            "author": None if m.isAnonymous else _public_author(m.author),
                            "createdAt": m.createdAt.isoformat(),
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

    sanitized = [_serialize_post(p, auth.user_id) for p in sliced]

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
                "author": None if b.post.isAnonymous else _public_author(b.post.author),
                "createdAt": b.post.createdAt.isoformat(),
            }
            for b in rows
            if b.post.moderationStatus == ModerationStatus.PUBLISHED and not b.post.isArchived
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

    return {"post": _serialize_post(post, auth.user_id)}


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

    post = _get_published_post(db, post_id)
    db.add(Bookmark(userId=auth.user_id, postId=post.id))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()  # double-tap race: the bookmark already exists
    return {"bookmarked": True}


@router.post("", status_code=status.HTTP_201_CREATED, dependencies=[Depends(content_write_rate_limiter)])
def create_post(
    body: CreatePostRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    # IDOR: a client-supplied communityId must not let anyone post into a community they
    # have not joined. (Assumes community creators are stored as members.)
    if body.communityId:
        membership = (
            db.query(CommunityMember)
            .filter(
                CommunityMember.userId == auth.user_id,
                CommunityMember.communityId == body.communityId,
            )
            .first()
        )
        if membership is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Join this community before posting in it.",
            )

    poll_json = body.pollJson.model_dump() if body.pollJson else None

    # The poll question and options are user text too; they must go through moderation.
    moderated_text = f"{body.title or ''} {body.content}"
    if poll_json:
        option_text = " ".join(o["text"] for o in poll_json["options"])
        moderated_text = f"{moderated_text} {poll_json['question']} {option_text}"
    decision = moderation_pipeline.evaluate(db, moderated_text, "post")

    post = Post(
        authorId=auth.user_id,
        communityId=body.communityId,
        category=body.category,
        isAnonymous=body.isAnonymous,
        title=body.title,
        content=body.content,
        imageUrls=body.imageUrls,
        tags=body.tags,
        pollJson=poll_json,
        moderationStatus=decision.status,
        moderationEvidence=decision.evidence,
    )
    db.add(post)
    db.commit()
    db.refresh(post)

    return {
        "post": {
            "id": post.id,
            "moderationStatus": post.moderationStatus.value,
            "isAnonymous": post.isAnonymous,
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
    existing.moderationStatus = decision.status
    existing.moderationEvidence = decision.evidence
    db.commit()
    db.refresh(existing)

    return {
        "post": {"id": existing.id, "moderationStatus": existing.moderationStatus.value},
        "heldForReview": decision.flagged,
    }


@router.delete("/{post_id}")
def delete_post(
    post_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    existing = _get_own_live_post(db, post_id, auth.user_id)
    existing.moderationStatus = ModerationStatus.REMOVED
    cleanup_ids = (
        prepare_media_cleanup(db, existing.imageUrls, exclude_post_id=existing.id)
        if existing.imageUrls
        else []
    )
    db.commit()
    execute_media_cleanup(db, cleanup_ids)
    return {"ok": True}


@router.post("/{post_id}/comments", status_code=status.HTTP_201_CREATED, dependencies=[Depends(content_write_rate_limiter)])
def create_comment(
    post_id: str,
    body: CreateCommentRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    post = _get_published_post(db, post_id)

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
    db.commit()
    db.refresh(comment)

    return {
        "comment": {
            "id": comment.id,
            "moderationStatus": comment.moderationStatus.value,
            "isAnonymous": comment.isAnonymous,
        },
        "heldForReview": decision.flagged,
    }


@router.post("/{post_id}/react")
def react_to_post(
    post_id: str,
    body: ReactRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    post = _get_published_post(db, post_id)

    existing = (
        db.query(PostReaction)
        .filter(PostReaction.postId == post.id, PostReaction.userId == auth.user_id)
        .first()
    )
    if existing and existing.type == body.type:
        db.delete(existing)
        db.commit()
        return {"reacted": None}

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
    return {"reacted": body.type}


@router.post("/{post_id}/report", status_code=status.HTTP_201_CREATED, dependencies=[Depends(report_rate_limiter)])
async def report_post(
    post_id: str,
    body: ReportRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    post = _get_published_post(db, post_id)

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
    await emit_report_notifications(report, recipient_ids)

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
    post = _get_published_post(db, post_id)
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

    existing = (
        db.query(CommentLike)
        .filter(CommentLike.commentId == comment.id, CommentLike.userId == auth.user_id)
        .first()
    )
    if existing:
        db.delete(existing)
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
    return {"liked": liked, "likes": total}