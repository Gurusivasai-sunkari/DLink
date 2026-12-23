"""Bounded bookmark traversal and the canonical SQL form of post visibility."""
from __future__ import annotations

import base64
from dataclasses import dataclass
from datetime import datetime, timezone
import json

from fastapi import HTTPException
from sqlalchemy import and_, case, exists, func, or_, select, true, union_all
from sqlalchemy.orm import Session, aliased

from app.models import Bookmark, Comment, CommentLike, Community, CommunityMember, ModerationStatus, Post, PostReaction, User, UserRole
from app.security.jwt import AuthPayload


def post_visibility_condition(auth: AuthPayload):
    """Exactly the author/admin, active-community and JOINED policy used by post detail."""
    if auth.role in {UserRole.ADMIN, UserRole.SUPER_ADMIN}:
        return true()
    joined = exists(select(CommunityMember.id).where(
        CommunityMember.communityId == Post.communityId,
        CommunityMember.userId == auth.user_id, CommunityMember.status == "JOINED",
    )).correlate(Post)
    active_community = exists(select(Community.id).where(
        Community.id == Post.communityId, Community.isActive.is_(True), Community.isArchived.is_(False),
        or_(and_(Post.isSharedToCampus.is_(True), Community.visibility == "PUBLIC"), joined),
    )).correlate(Post)
    return or_(Post.authorId == auth.user_id, Post.communityId.is_(None), active_community)


def published_visible(auth: AuthPayload):
    return and_(Post.moderationStatus == ModerationStatus.PUBLISHED, Post.isArchived.is_(False), post_visibility_condition(auth))


def _utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def encode_cursor(auth: AuthPayload, created: datetime, bookmark_id: str) -> str:
    raw = json.dumps({"v": 1, "u": auth.user_id, "t": _utc(created).isoformat(), "b": bookmark_id}, separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def decode_cursor(cursor: str | None, auth: AuthPayload):
    if cursor is None:
        return None
    try:
        if not cursor or len(cursor) > 768:
            raise ValueError()
        raw = base64.b64decode(cursor + "=" * (-len(cursor) % 4), altchars=b"-_", validate=True)
        data = json.loads(raw)
        if not isinstance(data, dict) or set(data) != {"v", "u", "t", "b"} or type(data["v"]) is not int or data["v"] != 1 or data["u"] != auth.user_id:
            raise ValueError()
        if not isinstance(data["b"], str) or not 1 <= len(data["b"]) <= 36 or not data["b"].isprintable():
            raise ValueError()
        if not isinstance(data["t"], str) or len(data["t"]) > 40:
            raise ValueError()
        created = datetime.fromisoformat(data["t"])
        if created.tzinfo is None:
            raise ValueError()
        return _utc(created), data["b"]
    except (ValueError, TypeError, KeyError, UnicodeError, OverflowError):
        raise HTTPException(400, "Invalid or incompatible bookmark cursor.", headers={"X-DLink-Error-Code": "INVALID_BOOKMARK_CURSOR"}) from None


def _after(query, anchor):
    if anchor is not None:
        created, ident = anchor
        query = query.filter(or_(Bookmark.createdAt < created, and_(Bookmark.createdAt == created, Bookmark.id < ident)))
    return query


def select_saved_page(db: Session, auth: AuthPayload, limit: int, cursor: str | None, load_options, revalidate=None):
    """Filter before LIMIT, recheck on hydration, refill boundedly if access changes mid-read.

    Static traversal has no empty intermediate pages. Under concurrent revocation, at most four
    batches are examined; a continuation can be returned without exposing any hidden post data.
    Cursor fields are untrusted positions, never authorization. Every query binds the live viewer.
    """
    anchor = decode_cursor(cursor, auth)
    collected = []
    last_scanned = anchor
    exhausted = False
    for _ in range(4):
        remaining = limit + 1 - len(collected)
        candidates = _after(db.query(Bookmark.id, Bookmark.createdAt, Bookmark.postId)
            .join(Post, Post.id == Bookmark.postId)
            .filter(Bookmark.userId == auth.user_id, published_visible(auth)), last_scanned)
        rows = candidates.order_by(Bookmark.createdAt.desc(), Bookmark.id.desc()).limit(remaining).all()
        if not rows:
            exhausted = True
            break
        last_scanned = (rows[-1].createdAt, rows[-1].id)
        if revalidate is not None:
            auth = revalidate()
        hydrated = (db.query(Post).join(Bookmark, Bookmark.postId == Post.id)
            .filter(Bookmark.userId == auth.user_id, Bookmark.id.in_([r.id for r in rows]), published_visible(auth))
            .options(*load_options()).populate_existing().all())
        by_id = {post.id: post for post in hydrated}
        collected.extend((row, by_id[row.postId]) for row in rows if row.postId in by_id)
        if len(collected) > limit:
            break
        if len(rows) < remaining:
            exhausted = True
            break
    has_more = len(collected) > limit
    selected = collected[:limit]
    if not has_more and not exhausted and last_scanned is not None:
        has_more = _after(db.query(Bookmark.id).join(Post, Post.id == Bookmark.postId)
            .filter(Bookmark.userId == auth.user_id, published_visible(auth)), last_scanned).first() is not None
    next_anchor = (selected[-1][0].createdAt, selected[-1][0].id) if selected else last_scanned
    next_cursor = encode_cursor(auth, *next_anchor) if has_more and next_anchor is not None else None
    return selected, next_cursor, has_more


@dataclass(slots=True)
class PreviewComment:
    id: str
    postId: str
    parentId: str | None
    authorId: str
    isAnonymous: bool
    content: str
    createdAt: datetime
    author: dict | None
    moderationStatus: ModerationStatus = ModerationStatus.PUBLISHED


def saved_comment_context(db: Session, post_ids: list[str], viewer: str):
    """Three parents and two replies per parent, plus true aggregate counts. No ORM trees."""
    if not post_ids:
        return {}, {}, {}
    top = select(Comment.id.label("id"), func.row_number().over(partition_by=Comment.postId,
        order_by=(Comment.createdAt.asc(), Comment.id.asc())).label("n")).where(
        Comment.postId.in_(post_ids), Comment.parentId.is_(None), Comment.moderationStatus == ModerationStatus.PUBLISHED).subquery()
    top_ids = select(top.c.id).where(top.c.n <= 3)
    replies = select(Comment.id.label("id"), func.row_number().over(partition_by=Comment.parentId,
        order_by=(Comment.createdAt.asc(), Comment.id.asc())).label("n")).where(
        Comment.parentId.in_(top_ids), Comment.moderationStatus == ModerationStatus.PUBLISHED).subquery()
    ids = union_all(top_ids, select(replies.c.id).where(replies.c.n <= 2))
    rows = (db.query(Comment.id, Comment.postId, Comment.parentId, Comment.authorId, Comment.isAnonymous,
        Comment.content, Comment.createdAt, User.id.label("uid"), User.displayName, User.handle,
        User.department, User.year, User.avatarId)
        .outerjoin(User, User.id == Comment.authorId).filter(Comment.id.in_(ids))
        .order_by(Comment.createdAt.asc(), Comment.id.asc()).all())
    comments = {}
    for row in rows:
        author = None if row.isAnonymous or row.uid is None else {
            "id": row.uid, "displayName": row.displayName, "handle": row.handle,
            "department": row.department, "year": row.year, "avatarId": row.avatarId,
        }
        comments.setdefault(row.postId, []).append(PreviewComment(row.id, row.postId, row.parentId,
            row.authorId, bool(row.isAnonymous), row.content, row.createdAt, author))
    likes = {}
    if rows:
        for ident, count, own in (db.query(CommentLike.commentId, func.count(CommentLike.id),
            func.max(case((CommentLike.userId == viewer, 1), else_=0)))
            .filter(CommentLike.commentId.in_([row.id for row in rows])).group_by(CommentLike.commentId)):
            likes[ident] = (int(count), bool(own))
    parent = aliased(Comment)
    visible_parent = exists(select(parent.id).where(parent.id == Comment.parentId,
        parent.parentId.is_(None), parent.moderationStatus == ModerationStatus.PUBLISHED)).correlate(Comment)
    counts = {ident: {"commentCount": int(count), "replyCount": int(reply_count or 0)}
        for ident, count, reply_count in db.query(Comment.postId, func.count(Comment.id),
            func.sum(case((Comment.parentId.is_not(None), 1), else_=0)))
            .filter(Comment.postId.in_(post_ids), Comment.moderationStatus == ModerationStatus.PUBLISHED,
                    or_(Comment.parentId.is_(None), visible_parent))
            .group_by(Comment.postId)}
    return comments, likes, counts


def saved_reaction_context(db: Session, post_ids: list[str], viewer: str):
    counts, mine = {}, {}
    if post_ids:
        for ident, kind, count, own in (db.query(PostReaction.postId, PostReaction.type, func.count(PostReaction.id),
            func.max(case((PostReaction.userId == viewer, 1), else_=0)))
            .filter(PostReaction.postId.in_(post_ids)).group_by(PostReaction.postId, PostReaction.type)):
            counts.setdefault(ident, {})[kind] = int(count)
            if own:
                mine[ident] = kind
    return counts, mine


def bookmark_states(db: Session, auth: AuthPayload, post_ids: list[str]):
    ids = list(dict.fromkeys(post_ids))
    rows = db.query(Post.id, Post.authorId, Post.moderationStatus, Post.isArchived).filter(
        Post.id.in_(ids), post_visibility_condition(auth)).all()
    staff = auth.role in {UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MODERATOR, UserRole.COMMUNITY_MODERATOR}
    visible = {row.id for row in rows if row.moderationStatus != ModerationStatus.REMOVED and
        (row.moderationStatus == ModerationStatus.PUBLISHED or row.authorId == auth.user_id or staff)}
    eligible = {row.id for row in rows if row.id in visible and row.moderationStatus == ModerationStatus.PUBLISHED and not row.isArchived}
    bookmarks = {row.postId: row for row in db.query(Bookmark.id, Bookmark.postId, Bookmark.createdAt)
        .filter(Bookmark.userId == auth.user_id, Bookmark.postId.in_(ids))}
    return [{"postId": ident, "bookmarked": ident in bookmarks, "available": ident in visible, "eligible": ident in eligible,
             "bookmarkId": bookmarks[ident].id if ident in bookmarks else None,
             "bookmarkedAt": _utc(bookmarks[ident].createdAt).isoformat() if ident in bookmarks else None} for ident in ids]
