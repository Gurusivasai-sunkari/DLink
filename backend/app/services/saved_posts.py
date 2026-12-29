"""Bounded bookmark traversal and the canonical SQL form of post visibility."""
from __future__ import annotations

import base64
from dataclasses import dataclass
from datetime import datetime, timezone
import json
from typing import Any

from fastapi import HTTPException
from sqlalchemy import and_, case, exists, func, literal, or_, select, true, union_all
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


def saved_comment_context(
    db: Session,
    post_ids: list[str],
    viewer: str,
    *,
    use_cache: bool = True,
    skip_viewer_likes: bool = False,
):
    """Three parents and two replies per parent, plus true aggregate counts. No ORM trees.

    Materializes the bounded preview ID lists in Python so PostgreSQL uses exact
    Comment_pkey / Comment_parentId_idx lookups instead of misestimating window
    subquery cardinality and falling back to a 100k-row Seq Scan + JIT compile.

    PERF-08: Uses a bounded, epoch-aware viewer-neutral comment-preview + counts
    fragment cache. Only ``likedByMe`` and ``isOwnComment`` are viewer-specific;
    ``likedByMe`` is resolved live via a single indexed query on preview IDs.
    """
    if not post_ids:
        return {}, {}, {}

    from app.services.feed_cache import (
        get_cached_comment_fragments_with_revs,
        release_fragment_refresh,
        set_cached_comment_fragments,
    )

    comments: dict[str, list[PreviewComment]] = {}
    like_counts: dict[str, int] = {}
    counts: dict[str, dict[str, int]] = {}
    missed_ids: list[str] = []
    cache_epoch: int | None = None
    cache_revs: dict[str, int] | None = None

    if use_cache:
        hits, cache_epoch, cache_revs = get_cached_comment_fragments_with_revs(db, post_ids)
        for pid in post_ids:
            entry = hits.get(pid)
            if entry is not None:
                c_list, lc_map, cnt_entry = entry
                if c_list:
                    comments[pid] = c_list
                if lc_map:
                    like_counts.update(lc_map)
                if cnt_entry:
                    counts[pid] = cnt_entry
            else:
                missed_ids.append(pid)
    else:
        missed_ids = list(post_ids)

    if missed_ids:
        try:
            top_sq = (
                select(
                    Comment.id.label("id"),
                    func.row_number()
                    .over(partition_by=Comment.postId, order_by=(Comment.createdAt.asc(), Comment.id.asc()))
                    .label("n"),
                )
                .where(
                    Comment.postId.in_(missed_ids),
                    Comment.parentId.is_(None),
                    Comment.moderationStatus == ModerationStatus.PUBLISHED,
                )
                .subquery()
            )
            top_ids = [row[0] for row in db.execute(select(top_sq.c.id).where(top_sq.c.n <= 3)).all()]

            reply_ids: list[str] = []
            if top_ids:
                rep_sq = (
                    select(
                        Comment.id.label("id"),
                        func.row_number()
                        .over(partition_by=Comment.parentId, order_by=(Comment.createdAt.asc(), Comment.id.asc()))
                        .label("n"),
                    )
                    .where(
                        Comment.parentId.in_(top_ids),
                        Comment.moderationStatus == ModerationStatus.PUBLISHED,
                    )
                    .subquery()
                )
                reply_ids = [row[0] for row in db.execute(select(rep_sq.c.id).where(rep_sq.c.n <= 2)).all()]

            preview_ids = top_ids + reply_ids
            rows = (
                db.query(
                    Comment.id, Comment.postId, Comment.parentId, Comment.authorId, Comment.isAnonymous,
                    Comment.content, Comment.createdAt, User.id.label("uid"), User.displayName, User.handle,
                    User.department, User.year, User.avatarId,
                )
                .outerjoin(User, User.id == Comment.authorId)
                .filter(Comment.id.in_(preview_ids))
                .order_by(Comment.createdAt.asc(), Comment.id.asc())
                .all()
                if preview_ids
                else []
            )

            miss_comments: dict[str, list[PreviewComment]] = {}
            for row in rows:
                author = None if row.isAnonymous or row.uid is None else {
                    "id": row.uid, "displayName": row.displayName, "handle": row.handle,
                    "department": row.department, "year": row.year, "avatarId": row.avatarId,
                }
                miss_comments.setdefault(row.postId, []).append(PreviewComment(row.id, row.postId, row.parentId,
                    row.authorId, bool(row.isAnonymous), row.content, row.createdAt, author))

            miss_like_counts: dict[str, int] = {}
            if rows:
                for ident, count in (
                    db.query(CommentLike.commentId, func.count(CommentLike.id))
                    .filter(CommentLike.commentId.in_([row.id for row in rows]))
                    .group_by(CommentLike.commentId)
                    .all()
                ):
                    miss_like_counts[ident] = int(count)

            # Avoid correlated EXISTS SubPlan (which triggered 47ms PostgreSQL JIT compilation
            # on 100k-row tables). Combine top-level and reply counts into one union_all round trip.
            from sqlalchemy import literal, union_all as _union_all
            parent = aliased(Comment)
            counts_q = _union_all(
                select(
                    literal("t").label("kind"),
                    Comment.postId.label("post_id"),
                    func.count(Comment.id).label("cnt"),
                )
                .where(
                    Comment.postId.in_(missed_ids),
                    Comment.parentId.is_(None),
                    Comment.moderationStatus == ModerationStatus.PUBLISHED,
                )
                .group_by(Comment.postId),
                select(
                    literal("r").label("kind"),
                    Comment.postId.label("post_id"),
                    func.count(Comment.id).label("cnt"),
                )
                .join(parent, parent.id == Comment.parentId)
                .where(
                    Comment.postId.in_(missed_ids),
                    Comment.parentId.is_not(None),
                    Comment.moderationStatus == ModerationStatus.PUBLISHED,
                    parent.parentId.is_(None),
                    parent.moderationStatus == ModerationStatus.PUBLISHED,
                )
                .group_by(Comment.postId),
            )
            top_counts: dict[str, int] = {}
            reply_counts: dict[str, int] = {}
            for kind, pid, cnt in db.execute(counts_q).all():
                if kind == "t":
                    top_counts[pid] = int(cnt)
                else:
                    reply_counts[pid] = int(cnt)
            miss_counts = {
                pid: {
                    "commentCount": top_counts.get(pid, 0) + reply_counts.get(pid, 0),
                    "replyCount": reply_counts.get(pid, 0),
                }
                for pid in set(top_counts) | set(reply_counts)
            }

            if use_cache:
                to_cache: dict[str, tuple[list[Any], dict[str, int], dict[str, int]]] = {}
                for pid in missed_ids:
                    c_list = miss_comments.get(pid, [])
                    lc_for_post = {c.id: miss_like_counts[c.id] for c in c_list if c.id in miss_like_counts}
                    cnt_entry = miss_counts.get(pid, {})
                    to_cache[pid] = (c_list, lc_for_post, cnt_entry)
                set_cached_comment_fragments(db, to_cache, epoch=cache_epoch, revs=cache_revs)

            comments.update(miss_comments)
            like_counts.update(miss_like_counts)
            counts.update(miss_counts)
        except Exception:
            if use_cache:
                release_fragment_refresh(db, missed_ids, is_comment=True)
            raise

    all_preview_ids = [c.id for c_list in comments.values() for c in c_list]
    liked_by_me: set[str] = set()
    if all_preview_ids and not skip_viewer_likes:
        liked_by_me = {
            row[0]
            for row in db.query(CommentLike.commentId)
            .filter(CommentLike.userId == viewer, CommentLike.commentId.in_(all_preview_ids))
            .all()
        }
    likes = {
        cid: (like_counts.get(cid, 0), cid in liked_by_me)
        for cid in set(like_counts) | liked_by_me
    }
    return comments, likes, counts


def load_compact_viewer_context_batch(
    db: Session,
    post_ids: list[str],
    viewer: str,
    *,
    poll_post_ids: list[str] | None = None,
    comment_ids: list[str] | None = None,
):
    """Fetch bookmark, reaction, optional poll, and optional comment-like viewer state
    in a single UNION ALL round trip with zero Cartesian multiplication (REVIEW-10C.1).
    """
    bookmarked_ids: set[str] = set()
    reaction_counts: dict[str, dict[str, int]] = {}
    my_reactions: dict[str, str] = {}
    poll_counts: dict[str, dict[str, int]] = {}
    user_poll_votes: dict[str, str] = {}
    liked_comment_ids: set[str] = set()
    if not post_ids:
        return (
            bookmarked_ids,
            reaction_counts,
            my_reactions,
            poll_counts,
            user_poll_votes,
            liked_comment_ids,
        )

    branches = [
        db.query(
            literal("bm").label("kind"),
            Bookmark.postId.label("eid"),
            literal("").label("sub"),
            literal(0).label("cnt"),
            literal(1).label("own"),
        ).filter(Bookmark.userId == viewer, Bookmark.postId.in_(post_ids)).statement,
        db.query(
            literal("rx").label("kind"),
            PostReaction.postId.label("eid"),
            PostReaction.type.label("sub"),
            func.count(PostReaction.id).label("cnt"),
            func.max(case((PostReaction.userId == viewer, 1), else_=0)).label("own"),
        ).filter(PostReaction.postId.in_(post_ids)).group_by(PostReaction.postId, PostReaction.type).statement,
    ]
    if poll_post_ids:
        from app.models import PollVote

        branches.append(
            db.query(
                literal("pv").label("kind"),
                PollVote.postId.label("eid"),
                PollVote.optionId.label("sub"),
                func.count(PollVote.id).label("cnt"),
                func.max(case((PollVote.userId == viewer, 1), else_=0)).label("own"),
            ).filter(PollVote.postId.in_(poll_post_ids)).group_by(PollVote.postId, PollVote.optionId).statement
        )
    if comment_ids:
        branches.append(
            db.query(
                literal("cl").label("kind"),
                CommentLike.commentId.label("eid"),
                literal("").label("sub"),
                literal(0).label("cnt"),
                literal(1).label("own"),
            ).filter(CommentLike.userId == viewer, CommentLike.commentId.in_(comment_ids)).statement
        )

    combined = union_all(*branches)
    for kind, eid, sub, cnt, own in db.execute(combined).all():
        if kind == "bm":
            bookmarked_ids.add(eid)
        elif kind == "rx":
            reaction_counts.setdefault(eid, {})[sub] = int(cnt)
            if own:
                my_reactions[eid] = sub
        elif kind == "pv":
            poll_counts.setdefault(eid, {})[sub] = int(cnt)
            if own:
                user_poll_votes[eid] = sub
        elif kind == "cl":
            liked_comment_ids.add(eid)

    return (
        bookmarked_ids,
        reaction_counts,
        my_reactions,
        poll_counts,
        user_poll_votes,
        liked_comment_ids,
    )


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
