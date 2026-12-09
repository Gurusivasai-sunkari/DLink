from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError
from sqlalchemy import func
from sqlalchemy.orm import Session, selectinload

from app.database.session import get_db
from app.middleware.rate_limit import content_write_rate_limiter, report_rate_limiter
from app.models import (
    Bookmark,
    Comment,
    CommentLike,
    CommunityMember,
    ModerationStatus,
    PollVote,
    Post,
    PostReaction,
    Report,
    User,
)
from app.moderation.pipeline import moderation_pipeline
from app.recommendations.ranker import RankingContext, feed_ranker
from app.security.jwt import AuthPayload
from app.security.rbac import get_current_user

router = APIRouter(prefix="/api/posts", tags=["Posts"])


class CreatePostRequest(BaseModel):
    communityId: str | None = None
    category: str = Field(min_length=1, max_length=40)
    isAnonymous: bool = False
    title: str | None = Field(default=None, max_length=180)
    content: str = Field(min_length=1, max_length=4000)
    imageUrls: list[str] = Field(default_factory=list, max_length=4)
    tags: list[str] = Field(default_factory=list, max_length=6)
    pollJson: dict[str, Any] | None = None


class EditPostRequest(BaseModel):
    title: str | None = Field(default=None, max_length=180)
    content: str = Field(min_length=1, max_length=4000)


class CreateCommentRequest(BaseModel):
    content: str = Field(min_length=1, max_length=1500)
    isAnonymous: bool = False
    parentId: str | None = None


class ReactRequest(BaseModel):
    type: str = Field(default="like", max_length=30)


class ReportRequest(BaseModel):
    reason: str = Field(min_length=1, max_length=500)


class PollVoteRequest(BaseModel):
    optionId: str = Field(min_length=1, max_length=80)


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
    }


@router.get("")
def list_posts(
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=20, ge=1, le=50),
    communityId: str | None = None,
    filter: str = Query(default="latest"),
    category: str | None = None,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    query = (
        db.query(Post)
        .filter(Post.moderationStatus == ModerationStatus.PUBLISHED)
        .options(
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
    )

    if communityId:
        query = query.filter(Post.communityId == communityId)
    if category:
        query = query.filter(Post.category == category)
    filter_norm = filter.strip().lower()
    if filter_norm == "opinions":
        query = query.filter(func.lower(Post.category).in_(["opinion", "opinions", "confession"]))

    all_posts = query.order_by(Post.createdAt.desc()).limit(200).all()

    user = db.query(User).filter(User.id == auth.user_id).first()
    joined_ids = [
        m.communityId
        for m in db.query(CommunityMember).filter(CommunityMember.userId == auth.user_id).all()
    ]
    ranked = feed_ranker.rank(
        all_posts,
        RankingContext(
            user_id=auth.user_id,
            user_interests=user.interests if user else [],
            joined_community_ids=joined_ids,
            filter_mode=filter_norm,
        ),
    )

    start = (page - 1) * limit
    sliced = ranked[start : start + limit]

    sanitized = []
    for p in sliced:
        top_comments = [
            c
            for c in p.comments
            if c.parentId is None and c.moderationStatus == ModerationStatus.PUBLISHED
        ]
        sanitized.append(
            {
                "id": p.id,
                "communityId": p.communityId,
                "communityName": p.community.name if p.community else None,
                "category": p.category,
                "isAnonymous": p.isAnonymous,
                "isAnnouncement": p.isAnnouncement,
                "moderationStatus": p.moderationStatus.value,
                "isOwnPost": p.authorId == auth.user_id,
                "bookmarked": any(b.userId == auth.user_id for b in p.bookmarks),
                "author": None if p.isAnonymous else _public_author(p.author),
                "title": p.title,
                "content": p.content,
                "imageUrls": p.imageUrls,
                "tags": p.tags,
                "poll": _build_poll_payload(p, auth.user_id),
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
                        "likedByMe": any(lk.userId == auth.user_id for lk in c.likes),
                        "createdAt": c.createdAt.isoformat(),
                        "replies": [
                            {
                                "id": r.id,
                                "postId": r.postId,
                                "isAnonymous": r.isAnonymous,
                                "author": None if r.isAnonymous else _public_author(r.author),
                                "content": r.content,
                                "likes": len(r.likes),
                                "likedByMe": any(lk.userId == auth.user_id for lk in r.likes),
                                "createdAt": r.createdAt.isoformat(),
                            }
                            for r in c.replies
                            if r.moderationStatus == ModerationStatus.PUBLISHED
                        ],
                    }
                    for c in top_comments
                ],
            }
        )

    return {"posts": sanitized, "page": page, "limit": limit}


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
            if b.post.moderationStatus == ModerationStatus.PUBLISHED
        ]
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
        db.delete(existing)
        db.commit()
        return {"bookmarked": False}

    db.add(Bookmark(userId=auth.user_id, postId=post_id))
    db.commit()
    return {"bookmarked": True}


@router.post("", status_code=status.HTTP_201_CREATED, dependencies=[Depends(content_write_rate_limiter)])
def create_post(
    body: CreatePostRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    decision = moderation_pipeline.evaluate(
        db,
        f"{body.title or ''} {body.content}",
        "post",
    )

    post = Post(
        authorId=auth.user_id,
        communityId=body.communityId,
        category=body.category,
        isAnonymous=body.isAnonymous,
        title=body.title,
        content=body.content,
        imageUrls=body.imageUrls,
        tags=body.tags,
        pollJson=body.pollJson,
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


@router.patch("/{post_id}", dependencies=[Depends(content_write_rate_limiter)])
def edit_post(
    post_id: str,
    body: EditPostRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    existing = db.query(Post).filter(Post.id == post_id).first()
    if existing is None or existing.authorId != auth.user_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the post author can edit this post.",
        )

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
    existing = db.query(Post).filter(Post.id == post_id).first()
    if existing is None or existing.authorId != auth.user_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the post author can delete this post.",
        )
    existing.moderationStatus = ModerationStatus.REMOVED
    db.commit()
    return {"ok": True}


@router.post("/{post_id}/comments", status_code=status.HTTP_201_CREATED, dependencies=[Depends(content_write_rate_limiter)])
def create_comment(
    post_id: str,
    body: CreateCommentRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    target_type = "reply" if body.parentId else "comment"
    decision = moderation_pipeline.evaluate(db, body.content, target_type)

    comment = Comment(
        postId=post_id,
        authorId=auth.user_id,
        parentId=body.parentId,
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
    existing = (
        db.query(PostReaction)
        .filter(PostReaction.postId == post_id, PostReaction.userId == auth.user_id)
        .first()
    )
    if existing and existing.type == body.type:
        db.delete(existing)
        db.commit()
        return {"reacted": None}

    if existing:
        existing.type = body.type
    else:
        db.add(PostReaction(postId=post_id, userId=auth.user_id, type=body.type))
    db.commit()
    return {"reacted": body.type}


@router.post("/{post_id}/report", status_code=status.HTTP_201_CREATED, dependencies=[Depends(report_rate_limiter)])
def report_post(
    post_id: str,
    body: ReportRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    post = db.query(Post).filter(Post.id == post_id).first()
    if post is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found.")

    report = Report(
        reporterId=auth.user_id,
        targetType="Post",
        targetId=post.id,
        snippet=post.content[:120],
        reason=body.reason.strip(),
    )
    db.add(report)
    try:
        db.commit()
        db.refresh(report)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You have already reported this post.",
        )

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
    if post is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found.")
    if post.moderationStatus != ModerationStatus.PUBLISHED:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot vote on an unpublished poll.")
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
    comment = (
        db.query(Comment)
        .filter(Comment.id == comment_id, Comment.postId == post_id)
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
