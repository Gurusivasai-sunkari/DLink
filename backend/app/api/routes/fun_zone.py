import logging
from datetime import datetime, timezone

from typing import Literal

import anyio
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.database.session import get_db, run_short_db_tx
from app.integrations.realtime.socketio_server import emit_realtime_sync
from app.middleware.rate_limit import content_write_rate_limiter
from app.models import (
    CampusBattle,
    CampusBattleVote,
    CampusMeme,
    CampusMemeReaction,
    CreativeEntry,
    CreativeEntryLike,
    CreativeEntryReaction,
    DailyQuestion,
    DailyQuestionReplyReaction,
    DailyQuestionResponse,
    DailyQuestionResponseReaction,
    DailyQuestionResponseReply,
    ModerationStatus,
    User,
    UserRole,
)
from app.moderation.pipeline import moderation_pipeline
from app.services.fun_zone_lifecycle import sync_scheduled_fun_zone
from app.services.media_attachments import (
    MAX_ATTACHMENTS_PER_ITEM,
    attach_media_assets,
    load_attachments_map,
    serialize_media_asset,
    validate_and_claim_media_ids,
)
from app.services.post_media_privacy import (
    fun_zone_asset_read_plan,
    protect_fun_zone_attachments,
    protect_fun_zone_image_url,
    read_media_bytes,
)
from app.security.jwt import AuthPayload
from app.security.rbac import authenticate_user_in_session, bearer_scheme, get_current_user
from app.security.sanitize import clean_text, require_text

router = APIRouter(prefix="/api/fun-zone", tags=["Fun Zone"])


def _emit_published_content(kind: str, item: dict, user_id: str) -> None:
    # Only called after commit. Do not turn an emission outage into a failed
    # response for a durable write; reconnect recovery reads the authoritative list.
    try:
        emit_realtime_sync("fun_zone:content_owned", {"kind": kind, "id": item["id"]}, rooms=[f"user:{user_id}"])
        emit_realtime_sync("fun_zone:content_created", {"kind": kind, "item": item}, rooms=["campus:global"])
    except Exception:
        logging.getLogger(__name__).warning("Fun Zone publication delivery unavailable")



class QotdResponseRequest(BaseModel):
    text: str = Field(min_length=1, max_length=600)
    isAnonymous: bool = False


class QotdReactionRequest(BaseModel):
    type: Literal["like", "fire", "laugh"]


class QotdReplyRequest(BaseModel):
    text: str = Field(min_length=1, max_length=600)
    isAnonymous: bool = False
    parentReplyId: str | None = Field(default=None, max_length=64)


class ReactCreativeRequest(BaseModel):
    type: Literal["laugh", "fire", "skull"]


class SuggestQotdRequest(BaseModel):
    prompt: str = Field(min_length=4, max_length=400)
    isAnonymous: bool = False

    @field_validator("prompt")
    @classmethod
    def _clean_prompt(cls, v: str) -> str:
        cleaned = require_text(v, max_length=400)
        if len(cleaned) < 4:
            raise ValueError("Prompt must be at least 4 characters.")
        return cleaned


class SuggestBattleRequest(BaseModel):
    title: str = Field(default="Which would you pick?", min_length=1, max_length=200)
    leftLabel: str = Field(min_length=1, max_length=120)
    rightLabel: str = Field(min_length=1, max_length=120)
    isAnonymous: bool = False

    @field_validator("title")
    @classmethod
    def _clean_title(cls, v: str) -> str:
        return clean_text(v, max_length=200) or "Which would you pick?"

    @field_validator("leftLabel", "rightLabel")
    @classmethod
    def _clean_label(cls, v: str) -> str:
        return require_text(v, max_length=120)


class CreateMemeRequest(BaseModel):
    tag: str = Field(default="SRM AP Campus Meme", min_length=1, max_length=80)
    caption: str = Field(min_length=1, max_length=600)
    imageUrl: str | None = Field(default=None, max_length=500)
    mediaIds: list[str] = Field(default_factory=list, max_length=MAX_ATTACHMENTS_PER_ITEM)
    isAnonymous: bool = False


class ReactMemeRequest(BaseModel):
    type: Literal["laugh", "fire", "skull"]


class VoteBattleRequest(BaseModel):
    side: Literal["left", "right"]


class CreateCreativeRequest(BaseModel):
    kind: Literal["Poetry", "Story", "Photography", "Artwork", "Creative Writing"]
    title: str = Field(min_length=1, max_length=160)
    content: str = Field(min_length=1, max_length=3000)
    imageUrl: str | None = Field(default=None, max_length=500)
    mediaIds: list[str] = Field(default_factory=list, max_length=MAX_ATTACHMENTS_PER_ITEM)
    isAnonymous: bool = False


def _public_author(u: User | None) -> dict | None:
    if u is None:
        return None
    return {
        "id": u.id,
        "displayName": u.displayName,
        "handle": u.handle,
        "department": u.department,
        "year": u.year,
    }


def _suggested_by_label(is_anonymous: bool, suggester: User | None) -> str:
    if is_anonymous:
        return "Anonymous Student"
    return suggester.displayName if suggester else "Campus Member"


def _ensure_default_qotd(db: Session, avoid_prompt: str | None = None) -> DailyQuestion:
    sync_scheduled_fun_zone(db)
    q = (
        db.query(DailyQuestion)
        .options(selectinload(DailyQuestion.suggestedBy))
        .filter(DailyQuestion.isActive.is_(True))
        .order_by(DailyQuestion.createdAt.desc())
        .first()
    )
    if q is None:
        default_prompt = "If you could add one hidden feature to SRM AP overnight, what would it be?"
        alternate_prompt = "What is one campus tradition you would start at SRM AP?"
        q = DailyQuestion(
            prompt=alternate_prompt if avoid_prompt == default_prompt else default_prompt,
            isActive=True,
            status="live",
            wentLiveAt=datetime.now(timezone.utc),
        )
        db.add(q)
        db.commit()
    return q


def _ensure_default_battles(db: Session) -> list[CampusBattle]:
    sync_scheduled_fun_zone(db)
    battles = (
        db.query(CampusBattle)
        .options(selectinload(CampusBattle.suggestedBy))
        .filter(CampusBattle.isActive.is_(True))
        .order_by(CampusBattle.createdAt.asc())
        .all()
    )
    if not battles:
        now = datetime.now(timezone.utc)
        b1 = CampusBattle(
            title="Which is better?",
            leftLabel="Morning Labs (8:30 AM)",
            rightLabel="Afternoon Labs (2:00 PM)",
            isActive=True,
            status="live",
            wentLiveAt=now,
        )
        b2 = CampusBattle(
            title="Exam Night Fuel?",
            leftLabel="Hostel Maggi + Chai",
            rightLabel="Iced Americano",
            isActive=False,
            status="pending",
        )
        db.add_all([b1, b2])
        db.commit()
        battles = [b1]
    return battles


def _serialize_battle_counts(
    b: CampusBattle,
    left_votes: int,
    right_votes: int,
    my_vote: str,
    suggester: User | None = None,
) -> dict:
    total = left_votes + right_votes
    resolved_suggester = suggester if suggester is not None else b.suggestedBy
    return {
        "id": b.id,
        "title": b.title,
        "left": {
            "label": b.leftLabel,
            "votes": left_votes,
            "percentage": round((left_votes / total) * 100) if total > 0 else 0,
        },
        "right": {
            "label": b.rightLabel,
            "votes": right_votes,
            "percentage": round((right_votes / total) * 100) if total > 0 else 0,
        },
        "totalVotes": total,
        "voted": my_vote,
        "suggestedBy": _suggested_by_label(bool(b.isAnonymous), resolved_suggester),
        "isActive": b.isActive,
        "createdAt": b.createdAt.isoformat(),
    }


def _serialize_battle(b: CampusBattle, user_id: str) -> dict:
    left_votes = sum(1 for v in b.votes if v.side == "left")
    right_votes = sum(1 for v in b.votes if v.side == "right")
    my_vote = next((v.side for v in b.votes if v.userId == user_id), "")
    return _serialize_battle_counts(b, left_votes, right_votes, my_vote)


@router.get("/qotd")
def get_qotd(
    _auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from sqlalchemy import case as _case, literal as _literal, union_all as _union_all
    from sqlalchemy.orm import joinedload

    q = _ensure_default_qotd(db)
    # P04: Use joinedload instead of selectinload to eliminate 2 extra User SELECT round trips,
    # and combine response + reply reaction aggregations into 1 UNION ALL query (7 SQL -> 4 SQL).
    responses = (
        db.query(DailyQuestionResponse)
        .options(joinedload(DailyQuestionResponse.author))
        .filter(
            DailyQuestionResponse.questionId == q.id,
            DailyQuestionResponse.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .order_by(DailyQuestionResponse.createdAt.desc())
        .limit(50)
        .all()
    )
    resp_ids = [r.id for r in responses]
    resp_react_counts: dict[str, dict[str, int]] = {}
    resp_my_reaction: dict[str, str] = {}
    replies_by_resp: dict[str, list[DailyQuestionResponseReply]] = {}
    reply_react_counts: dict[str, dict[str, int]] = {}
    reply_my_reaction: dict[str, str] = {}

    reply_total_counts: dict[str, int] = {}
    if resp_ids:
        reply_rows = (
            db.query(DailyQuestionResponseReply)
            .options(joinedload(DailyQuestionResponseReply.author))
            .filter(
                DailyQuestionResponseReply.responseId.in_(resp_ids),
                DailyQuestionResponseReply.moderationStatus == ModerationStatus.PUBLISHED,
            )
            .order_by(DailyQuestionResponseReply.createdAt.asc(), DailyQuestionResponseReply.id.asc())
            .limit(500)
            .all()
        )
        reply_ids = [rep.id for rep in reply_rows]
        for rep in reply_rows:
            replies_by_resp.setdefault(rep.responseId, []).append(rep)
        if len(reply_rows) == 500:
            for rid, cnt in (
                db.query(DailyQuestionResponseReply.responseId, func.count(DailyQuestionResponseReply.id))
                .filter(
                    DailyQuestionResponseReply.responseId.in_(resp_ids),
                    DailyQuestionResponseReply.moderationStatus == ModerationStatus.PUBLISHED,
                )
                .group_by(DailyQuestionResponseReply.responseId)
                .all()
            ):
                reply_total_counts[rid] = int(cnt)
        else:
            for rid, rlist in replies_by_resp.items():
                reply_total_counts[rid] = len(rlist)

        resp_agg = (
            db.query(
                _literal("resp").label("kind"),
                DailyQuestionResponseReaction.responseId.label("tid"),
                DailyQuestionResponseReaction.type.label("rtype"),
                func.count(DailyQuestionResponseReaction.id).label("cnt"),
                func.max(_case((DailyQuestionResponseReaction.userId == _auth.user_id, 1), else_=0)).label("is_mine"),
            )
            .filter(DailyQuestionResponseReaction.responseId.in_(resp_ids))
            .group_by(DailyQuestionResponseReaction.responseId, DailyQuestionResponseReaction.type)
        )
        if reply_ids:
            reply_agg = (
                db.query(
                    _literal("reply").label("kind"),
                    DailyQuestionReplyReaction.replyId.label("tid"),
                    DailyQuestionReplyReaction.type.label("rtype"),
                    func.count(DailyQuestionReplyReaction.id).label("cnt"),
                    func.max(_case((DailyQuestionReplyReaction.userId == _auth.user_id, 1), else_=0)).label("is_mine"),
                )
                .filter(DailyQuestionReplyReaction.replyId.in_(reply_ids))
                .group_by(DailyQuestionReplyReaction.replyId, DailyQuestionReplyReaction.type)
            )
            combined_rows = db.execute(_union_all(resp_agg.statement, reply_agg.statement)).all()
        else:
            combined_rows = resp_agg.all()

        for kind, tid, rtype, cnt, is_mine in combined_rows:
            if kind == "resp":
                bucket = resp_react_counts.setdefault(tid, {"like": 0, "fire": 0, "laugh": 0})
                if rtype in bucket:
                    bucket[rtype] = int(cnt)
                if is_mine:
                    resp_my_reaction[tid] = rtype
            else:
                bucket = reply_react_counts.setdefault(tid, {"like": 0, "fire": 0, "laugh": 0})
                if rtype in bucket:
                    bucket[rtype] = int(cnt)
                if is_mine:
                    reply_my_reaction[tid] = rtype

    return {
        "question": {
            "id": q.id,
            "prompt": q.prompt,
            "suggestedBy": _suggested_by_label(bool(q.isAnonymous), q.suggestedBy),
            "createdAt": q.createdAt.isoformat(),
        },
        "responseCount": len(responses),
        "responses": [
            {
                "id": r.id,
                "isAnonymous": r.isAnonymous,
                "isOwn": r.authorId == _auth.user_id,
                "authorLabel": "Anonymous Student"
                if r.isAnonymous
                else (r.author.displayName if r.author else "Student"),
                "text": r.text,
                "reactions": resp_react_counts.get(r.id, {"like": 0, "fire": 0, "laugh": 0}),
                "myReaction": resp_my_reaction.get(r.id, ""),
                "replyCount": reply_total_counts.get(r.id, len(replies_by_resp.get(r.id, []))),
                "repliesHasMore": reply_total_counts.get(r.id, len(replies_by_resp.get(r.id, [])))
                > len(replies_by_resp.get(r.id, [])),
                "replies": [
                    {
                        "id": rep.id,
                        "responseId": rep.responseId,
                        "parentReplyId": rep.parentReplyId,
                        "isAnonymous": bool(rep.isAnonymous),
                        "isOwn": rep.authorId == _auth.user_id,
                        "authorLabel": "Anonymous Student"
                        if rep.isAnonymous
                        else (rep.author.displayName if rep.author else "Student"),
                        "author": None if rep.isAnonymous else _public_author(rep.author),
                        "text": rep.text,
                        "reactions": reply_react_counts.get(rep.id, {"like": 0, "fire": 0, "laugh": 0}),
                        "myReaction": reply_my_reaction.get(rep.id, ""),
                        "createdAt": rep.createdAt.isoformat(),
                    }
                    for rep in replies_by_resp.get(r.id, [])
                ],
                "createdAt": r.createdAt.isoformat(),
            }
            for r in responses
        ],
    }


@router.get("/qotd/responses/{response_id}/replies")
def list_qotd_replies(
    response_id: str,
    limit: int = Query(default=50, ge=1, le=100),
    afterCreatedAt: str | None = Query(default=None),
    afterId: str | None = Query(default=None),
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from sqlalchemy import and_, case as _case, or_
    from sqlalchemy.orm import joinedload

    parent = (
        db.query(DailyQuestionResponse.id)
        .filter(
            DailyQuestionResponse.id == response_id,
            DailyQuestionResponse.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .first()
    )
    if parent is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Response not found.")

    base_q = db.query(DailyQuestionResponseReply).filter(
        DailyQuestionResponseReply.responseId == response_id,
        DailyQuestionResponseReply.moderationStatus == ModerationStatus.PUBLISHED,
    )
    total_count = base_q.count()

    q = base_q.options(joinedload(DailyQuestionResponseReply.author))
    if afterCreatedAt and afterId:
        try:
            cursor_dt = datetime.fromisoformat(afterCreatedAt.replace("Z", "+00:00"))
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid afterCreatedAt cursor.")
        q = q.filter(
            or_(
                DailyQuestionResponseReply.createdAt > cursor_dt,
                and_(
                    DailyQuestionResponseReply.createdAt == cursor_dt,
                    DailyQuestionResponseReply.id > afterId,
                ),
            )
        )

    rows = (
        q.order_by(DailyQuestionResponseReply.createdAt.asc(), DailyQuestionResponseReply.id.asc())
        .limit(limit + 1)
        .all()
    )
    has_more = len(rows) > limit
    page = rows[:limit]
    reply_ids = [r.id for r in page]
    counts_by_reply: dict[str, dict[str, int]] = {}
    my_by_reply: dict[str, str] = {}
    if reply_ids:
        for rpid, rtype, cnt, is_mine in (
            db.query(
                DailyQuestionReplyReaction.replyId,
                DailyQuestionReplyReaction.type,
                func.count(DailyQuestionReplyReaction.id),
                func.max(_case((DailyQuestionReplyReaction.userId == auth.user_id, 1), else_=0)),
            )
            .filter(DailyQuestionReplyReaction.replyId.in_(reply_ids))
            .group_by(DailyQuestionReplyReaction.replyId, DailyQuestionReplyReaction.type)
            .all()
        ):
            bucket = counts_by_reply.setdefault(rpid, {"like": 0, "fire": 0, "laugh": 0})
            if rtype in bucket:
                bucket[rtype] = int(cnt)
            if is_mine:
                my_by_reply[rpid] = rtype

    next_cursor = (
        {"afterCreatedAt": page[-1].createdAt.isoformat(), "afterId": page[-1].id}
        if has_more and page
        else None
    )
    return {
        "replies": [
            {
                "id": rep.id,
                "responseId": rep.responseId,
                "parentReplyId": rep.parentReplyId,
                "isAnonymous": bool(rep.isAnonymous),
                "isOwn": rep.authorId == auth.user_id,
                "authorLabel": "Anonymous Student"
                if rep.isAnonymous
                else (rep.author.displayName if rep.author else "Student"),
                "author": None if rep.isAnonymous else _public_author(rep.author),
                "text": rep.text,
                "reactions": counts_by_reply.get(rep.id, {"like": 0, "fire": 0, "laugh": 0}),
                "myReaction": my_by_reply.get(rep.id, ""),
                "createdAt": rep.createdAt.isoformat(),
            }
            for rep in page
        ],
        "hasMore": has_more,
        "nextCursor": next_cursor,
        "totalCount": int(total_count),
    }


@router.post("/qotd/responses", status_code=status.HTTP_201_CREATED, dependencies=[Depends(content_write_rate_limiter)])
def submit_qotd_response(
    body: QotdResponseRequest,
    request: Request,
    response: Response,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    q = _ensure_default_qotd(db)
    decision = moderation_pipeline.evaluate(db, body.text, "qotd_response")
    resp = DailyQuestionResponse(
        questionId=q.id,
        authorId=auth.user_id,
        isAnonymous=body.isAnonymous,
        text=body.text.strip(),
        moderationStatus=decision.status,
        moderationEvidence=decision.evidence,
    )
    db.add(resp)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You have already answered today's Question of the Day.",
        )

    if decision.flagged:
        from app.models import ModerationLog
        db.add(
            ModerationLog(
                contentId=resp.id,
                contentType="qotd_response",
                authorId=auth.user_id,
                rawText=resp.text,
                mlScore=float(getattr(decision, "ml_score", 0.0) or 0.0),
                source=str(getattr(decision, "source", "rule_engine") or "rule_engine"),
                adminDecision="pending",
            )
        )
        response.status_code = status.HTTP_202_ACCEPTED
    db.commit()

    author = None if resp.isAnonymous else (getattr(request.state, "current_user", None) or db.get(User, auth.user_id))
    author_label = "Anonymous Student" if resp.isAnonymous else (author.displayName if author else "Student")
    payload = {
        "id": resp.id,
        "isAnonymous": resp.isAnonymous,
        "authorLabel": author_label,
        "text": resp.text,
        "moderationStatus": resp.moderationStatus.value,
        "createdAt": resp.createdAt.isoformat(),
    }
    question_id = q.id
    is_published = resp.moderationStatus == ModerationStatus.PUBLISHED
    db.close()
    if is_published:
        emit_realtime_sync(
            "fun_zone:response_created",
            {"questionId": question_id, "response": {**payload, "isOwn": False}},
            rooms=["campus:global", "role:admin"],
        )
    else:
        emit_realtime_sync(
            "fun_zone:response_pending",
            {"questionId": question_id, "responseId": payload["id"]},
            rooms=["role:admin"],
        )

    return {
        "response": {**payload, "isOwn": True},
        "heldForReview": decision.flagged,
    }


@router.delete("/qotd/responses/{response_id}")
def delete_qotd_response(
    response_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    resp = (
        db.query(DailyQuestionResponse)
        .filter(DailyQuestionResponse.id == response_id)
        .first()
    )
    if resp is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Response not found.")

    is_staff = auth.role in (UserRole.ADMIN, UserRole.SUPER_ADMIN)
    if resp.authorId != auth.user_id and not is_staff:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only delete your own response.",
        )

    question_id = resp.questionId
    db.delete(resp)
    db.commit()
    db.close()
    emit_realtime_sync(
        "fun_zone:response_deleted",
        {"id": response_id, "questionId": question_id},
        rooms=["campus:global", "role:admin"],
    )
    return {"ok": True}


def _toggle_qotd_response_reaction_counts(db: Session, response_id: str) -> dict[str, int]:
    counts = {"like": 0, "fire": 0, "laugh": 0}
    for rtype, cnt in (
        db.query(DailyQuestionResponseReaction.type, func.count(DailyQuestionResponseReaction.id))
        .filter(DailyQuestionResponseReaction.responseId == response_id)
        .group_by(DailyQuestionResponseReaction.type)
        .all()
    ):
        if rtype in counts:
            counts[rtype] = int(cnt)
    return counts


@router.get("/qotd/responses/{response_id}/reaction-state")
def get_qotd_response_reaction_state(
    response_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """F02: Read-only authoritative viewer reaction state & aggregates after ambiguous mutation outcome."""
    resp = (
        db.query(DailyQuestionResponse.id)
        .filter(
            DailyQuestionResponse.id == response_id,
            DailyQuestionResponse.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .first()
    )
    if resp is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Response not found.")

    from sqlalchemy import case as _case

    counts = {"like": 0, "fire": 0, "laugh": 0}
    my_reaction = ""
    for rtype, cnt, is_mine in (
        db.query(
            DailyQuestionResponseReaction.type,
            func.count(DailyQuestionResponseReaction.id),
            func.max(_case((DailyQuestionResponseReaction.userId == auth.user_id, 1), else_=0)),
        )
        .filter(DailyQuestionResponseReaction.responseId == response_id)
        .group_by(DailyQuestionResponseReaction.type)
        .all()
    ):
        if rtype in counts:
            counts[rtype] = int(cnt)
        if is_mine:
            my_reaction = rtype
    return {"reactions": counts, "myReaction": my_reaction}


@router.post("/qotd/responses/{response_id}/react")
def react_qotd_response(
    response_id: str,
    body: QotdReactionRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    resp = (
        db.query(DailyQuestionResponse)
        .filter(
            DailyQuestionResponse.id == response_id,
            DailyQuestionResponse.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .first()
    )
    if resp is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Response not found.")

    existing = (
        db.query(DailyQuestionResponseReaction)
        .filter(
            DailyQuestionResponseReaction.responseId == resp.id,
            DailyQuestionResponseReaction.userId == auth.user_id,
        )
        .first()
    )
    if existing:
        if existing.type == body.type:
            db.delete(existing)
            my_reaction = ""
        else:
            existing.type = body.type
            my_reaction = body.type
        db.commit()
    else:
        db.add(DailyQuestionResponseReaction(responseId=resp.id, userId=auth.user_id, type=body.type))
        try:
            db.commit()
            my_reaction = body.type
        except IntegrityError:
            db.rollback()
            existing_row = (
                db.query(DailyQuestionResponseReaction)
                .filter(
                    DailyQuestionResponseReaction.responseId == resp.id,
                    DailyQuestionResponseReaction.userId == auth.user_id,
                )
                .first()
            )
            if existing_row:
                if existing_row.type == body.type:
                    db.delete(existing_row)
                    my_reaction = ""
                else:
                    existing_row.type = body.type
                    my_reaction = body.type
                db.commit()
            else:
                my_reaction = body.type

    counts = _toggle_qotd_response_reaction_counts(db, resp.id)
    question_id = resp.questionId
    db.close()
    try:
        emit_realtime_sync(
            "fun_zone:response_reacted",
            {"questionId": question_id, "responseId": response_id, "reactions": counts},
            rooms=["campus:global"],
        )
    except Exception:
        logging.getLogger(__name__).warning("QOTD reaction emit unavailable")
    return {"reactions": counts, "myReaction": my_reaction}


@router.post("/qotd/responses/{response_id}/replies", status_code=status.HTTP_201_CREATED, dependencies=[Depends(content_write_rate_limiter)])
def create_qotd_reply(
    response_id: str,
    body: QotdReplyRequest,
    request: Request,
    response: Response,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    parent_resp = (
        db.query(DailyQuestionResponse)
        .filter(
            DailyQuestionResponse.id == response_id,
            DailyQuestionResponse.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .first()
    )
    if parent_resp is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Response not found.")

    if body.parentReplyId:
        parent_rep = (
            db.query(DailyQuestionResponseReply.id)
            .filter(
                DailyQuestionResponseReply.id == body.parentReplyId,
                DailyQuestionResponseReply.responseId == parent_resp.id,
                DailyQuestionResponseReply.moderationStatus == ModerationStatus.PUBLISHED,
            )
            .first()
        )
        if parent_rep is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Parent reply not found.")

    cleaned_text = require_text(body.text, max_length=600)
    decision = moderation_pipeline.evaluate(db, cleaned_text, "qotd_reply")
    reply = DailyQuestionResponseReply(
        responseId=parent_resp.id,
        parentReplyId=body.parentReplyId,
        authorId=auth.user_id,
        isAnonymous=body.isAnonymous,
        text=cleaned_text,
        moderationStatus=decision.status,
        moderationEvidence=decision.evidence,
    )
    db.add(reply)
    db.flush()
    if decision.flagged:
        from app.models import ModerationLog
        db.add(
            ModerationLog(
                contentId=reply.id,
                contentType="qotd_reply",
                authorId=auth.user_id,
                rawText=reply.text,
                mlScore=float(getattr(decision, "ml_score", 0.0) or 0.0),
                source=str(getattr(decision, "source", "rule_engine") or "rule_engine"),
                adminDecision="pending",
            )
        )
    db.commit()
    db.refresh(reply)

    author = None if reply.isAnonymous else (getattr(request.state, "current_user", None) or db.get(User, auth.user_id))
    author_label = "Anonymous Student" if reply.isAnonymous else (author.displayName if author else "Student")
    question_id = parent_resp.questionId
    payload = {
        "id": reply.id,
        "responseId": reply.responseId,
        "parentReplyId": reply.parentReplyId,
        "isAnonymous": bool(reply.isAnonymous),
        "authorLabel": author_label,
        "author": None if reply.isAnonymous else _public_author(author),
        "text": reply.text,
        "reactions": {"like": 0, "fire": 0, "laugh": 0},
        "myReaction": "",
        "moderationStatus": reply.moderationStatus.value,
        "createdAt": reply.createdAt.isoformat(),
    }
    is_published = reply.moderationStatus == ModerationStatus.PUBLISHED
    db.close()

    if is_published:
        try:
            emit_realtime_sync(
                "fun_zone:reply_created",
                {"questionId": question_id, "responseId": response_id, "reply": {**payload, "isOwn": False}},
                rooms=["campus:global", "role:admin"],
            )
            emit_realtime_sync(
                "fun_zone:reply_owned",
                {"responseId": response_id, "replyId": payload["id"], "isOwn": True},
                rooms=[f"user:{auth.user_id}"],
            )
        except Exception:
            logging.getLogger(__name__).warning("QOTD reply emit unavailable")
    else:
        response.status_code = status.HTTP_202_ACCEPTED
        try:
            emit_realtime_sync(
                "fun_zone:reply_pending",
                {"questionId": question_id, "responseId": response_id, "replyId": payload["id"]},
                rooms=["role:admin"],
            )
        except Exception:
            pass

    return {"reply": {**payload, "isOwn": True}, "heldForReview": decision.flagged}


@router.get("/qotd/replies/{reply_id}/reaction-state")
def get_qotd_reply_reaction_state(
    reply_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """F02: Read-only authoritative viewer reaction state & aggregates for a Daily Pulse reply."""
    reply = (
        db.query(DailyQuestionResponseReply.id)
        .join(
            DailyQuestionResponse,
            DailyQuestionResponse.id == DailyQuestionResponseReply.responseId,
        )
        .filter(
            DailyQuestionResponseReply.id == reply_id,
            DailyQuestionResponseReply.moderationStatus == ModerationStatus.PUBLISHED,
            DailyQuestionResponse.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .first()
    )
    if reply is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Reply not found.")

    from sqlalchemy import case as _case

    counts = {"like": 0, "fire": 0, "laugh": 0}
    my_reaction = ""
    for rtype, cnt, is_mine in (
        db.query(
            DailyQuestionReplyReaction.type,
            func.count(DailyQuestionReplyReaction.id),
            func.max(_case((DailyQuestionReplyReaction.userId == auth.user_id, 1), else_=0)),
        )
        .filter(DailyQuestionReplyReaction.replyId == reply_id)
        .group_by(DailyQuestionReplyReaction.type)
        .all()
    ):
        if rtype in counts:
            counts[rtype] = int(cnt)
        if is_mine:
            my_reaction = rtype
    return {"reactions": counts, "myReaction": my_reaction}


class QotdReplyVisibilityRequest(BaseModel):
    questionId: str = Field(..., min_length=1, max_length=120)
    replyIds: list[str] = Field(default_factory=list, max_length=250)


@router.post("/qotd/replies/visibility")
def check_qotd_reply_visibility(
    body: QotdReplyVisibilityRequest,
    _auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """F03: Batched authoritative visibility verification for loaded deep Daily Pulse replies."""
    unique_ids = list(dict.fromkeys(i.strip() for i in body.replyIds if i and i.strip()))[:250]
    if not unique_ids:
        return {"checkedIds": [], "visibleIds": [], "removedIds": [], "replyCounts": {}}

    question = (
        db.query(DailyQuestion.id)
        .filter(DailyQuestion.id == body.questionId.strip())
        .first()
    )
    if question is None:
        return {
            "checkedIds": unique_ids,
            "visibleIds": [],
            "removedIds": unique_ids,
            "replyCounts": {},
        }

    visible_rows = (
        db.query(DailyQuestionResponseReply.id, DailyQuestionResponseReply.responseId)
        .join(
            DailyQuestionResponse,
            DailyQuestionResponse.id == DailyQuestionResponseReply.responseId,
        )
        .filter(
            DailyQuestionResponseReply.id.in_(unique_ids),
            DailyQuestionResponse.questionId == question[0],
            DailyQuestionResponseReply.moderationStatus == ModerationStatus.PUBLISHED,
            DailyQuestionResponse.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .all()
    )
    visible_ids = [r[0] for r in visible_rows]
    visible_set = set(visible_ids)
    removed_ids = [rid for rid in unique_ids if rid not in visible_set]

    parent_resp_ids = list(
        dict.fromkeys(
            r[0]
            for r in (
                db.query(DailyQuestionResponseReply.responseId)
                .join(
                    DailyQuestionResponse,
                    DailyQuestionResponse.id == DailyQuestionResponseReply.responseId,
                )
                .filter(
                    DailyQuestionResponseReply.id.in_(unique_ids),
                    DailyQuestionResponse.questionId == question[0],
                    DailyQuestionResponse.moderationStatus == ModerationStatus.PUBLISHED,
                )
                .all()
            )
        )
    )
    reply_counts: dict[str, int] = {}
    if parent_resp_ids:
        raw_counts = dict(
            db.query(DailyQuestionResponseReply.responseId, func.count(DailyQuestionResponseReply.id))
            .filter(
                DailyQuestionResponseReply.responseId.in_(parent_resp_ids),
                DailyQuestionResponseReply.moderationStatus == ModerationStatus.PUBLISHED,
            )
            .group_by(DailyQuestionResponseReply.responseId)
            .all()
        )
        reply_counts = {pid: max(0, int(raw_counts.get(pid, 0))) for pid in parent_resp_ids}

    return {
        "checkedIds": unique_ids,
        "visibleIds": visible_ids,
        "removedIds": removed_ids,
        "replyCounts": reply_counts,
    }


@router.post("/qotd/replies/{reply_id}/react")
def react_qotd_reply(
    reply_id: str,
    body: QotdReactionRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    reply = (
        db.query(DailyQuestionResponseReply)
        .filter(
            DailyQuestionResponseReply.id == reply_id,
            DailyQuestionResponseReply.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .first()
    )
    if reply is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Reply not found.")

    existing = (
        db.query(DailyQuestionReplyReaction)
        .filter(
            DailyQuestionReplyReaction.replyId == reply.id,
            DailyQuestionReplyReaction.userId == auth.user_id,
        )
        .first()
    )
    if existing:
        if existing.type == body.type:
            db.delete(existing)
            my_reaction = ""
        else:
            existing.type = body.type
            my_reaction = body.type
        db.commit()
    else:
        db.add(DailyQuestionReplyReaction(replyId=reply.id, userId=auth.user_id, type=body.type))
        try:
            db.commit()
            my_reaction = body.type
        except IntegrityError:
            db.rollback()
            existing_row = (
                db.query(DailyQuestionReplyReaction)
                .filter(
                    DailyQuestionReplyReaction.replyId == reply.id,
                    DailyQuestionReplyReaction.userId == auth.user_id,
                )
                .first()
            )
            if existing_row:
                if existing_row.type == body.type:
                    db.delete(existing_row)
                    my_reaction = ""
                else:
                    existing_row.type = body.type
                    my_reaction = body.type
                db.commit()
            else:
                my_reaction = body.type

    counts = {"like": 0, "fire": 0, "laugh": 0}
    for rtype, cnt in (
        db.query(DailyQuestionReplyReaction.type, func.count(DailyQuestionReplyReaction.id))
        .filter(DailyQuestionReplyReaction.replyId == reply.id)
        .group_by(DailyQuestionReplyReaction.type)
        .all()
    ):
        if rtype in counts:
            counts[rtype] = int(cnt)
    response_id = reply.responseId
    db.close()
    try:
        emit_realtime_sync(
            "fun_zone:reply_reacted",
            {"responseId": response_id, "replyId": reply_id, "reactions": counts},
            rooms=["campus:global"],
        )
    except Exception:
        logging.getLogger(__name__).warning("QOTD reply reaction emit unavailable")
    return {"reactions": counts, "myReaction": my_reaction}


@router.delete("/qotd/replies/{reply_id}")
def delete_qotd_reply(
    reply_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    reply = (
        db.query(DailyQuestionResponseReply)
        .filter(DailyQuestionResponseReply.id == reply_id)
        .first()
    )
    if reply is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Reply not found.")
    is_staff = auth.role in (UserRole.ADMIN, UserRole.SUPER_ADMIN)
    if reply.authorId != auth.user_id and not is_staff:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You can only delete your own reply.")
    was_published = reply.moderationStatus == ModerationStatus.PUBLISHED
    response_id = reply.responseId
    db.delete(reply)
    db.commit()
    db.close()
    if was_published:
        try:
            emit_realtime_sync(
                "fun_zone:reply_deleted",
                {"responseId": response_id, "replyId": reply_id},
                rooms=["campus:global", "role:admin"],
            )
        except Exception:
            pass
    return {"ok": True, "wasPublished": was_published}


@router.post("/qotd/suggest", status_code=status.HTTP_201_CREATED, dependencies=[Depends(content_write_rate_limiter)])
def suggest_qotd(
    body: SuggestQotdRequest,
    request: Request,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    q = DailyQuestion(
        prompt=body.prompt,
        suggestedById=auth.user_id,
        isAnonymous=body.isAnonymous,
        isActive=False,
        status="pending",
    )
    db.add(q)
    db.commit()
    suggester = None if body.isAnonymous else (getattr(request.state, "current_user", None) or db.get(User, auth.user_id))
    suggested_by = _suggested_by_label(body.isAnonymous, suggester)
    item = {
        "id": q.id,
        "prompt": q.prompt,
        "suggestedBy": suggested_by,
        "isActive": q.isActive,
        "responseCount": 0,
        "createdAt": q.createdAt.isoformat(),
    }
    emit_realtime_sync(
        "fun_zone:suggestion_created",
        {"kind": "qotd", "item": item},
        rooms=["role:admin"],
    )
    return {
        "question": {
            "id": q.id,
            "prompt": q.prompt,
            "suggestedBy": suggested_by,
            "isActive": q.isActive,
            "createdAt": item["createdAt"],
        }
    }


@router.get("/memes")
def list_memes(
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from sqlalchemy import case as _case

    rows = (
        db.query(CampusMeme)
        .options(selectinload(CampusMeme.author))
        .filter(CampusMeme.moderationStatus == ModerationStatus.PUBLISHED)
        .order_by(CampusMeme.createdAt.desc())
        .limit(50)
        .all()
    )
    meme_ids = [m.id for m in rows]
    counts_by_meme: dict[str, dict[str, int]] = {}
    my_reaction_by_meme: dict[str, str] = {}
    if meme_ids:
        for mid, rtype, cnt, is_mine in (
            db.query(
                CampusMemeReaction.memeId,
                CampusMemeReaction.type,
                func.count(CampusMemeReaction.id),
                func.max(_case((CampusMemeReaction.userId == auth.user_id, 1), else_=0)),
            )
            .filter(CampusMemeReaction.memeId.in_(meme_ids))
            .group_by(CampusMemeReaction.memeId, CampusMemeReaction.type)
            .all()
        ):
            bucket = counts_by_meme.setdefault(mid, {"laugh": 0, "fire": 0, "skull": 0})
            if rtype in bucket:
                bucket[rtype] = int(cnt)
            if is_mine:
                my_reaction_by_meme[mid] = rtype

    meme_att_map = load_attachments_map(db, "campus_meme", meme_ids)
    items = []
    for m in rows:
        counts = counts_by_meme.get(m.id, {"laugh": 0, "fire": 0, "skull": 0})
        my_reaction = my_reaction_by_meme.get(m.id, "")
        protected_attachments = protect_fun_zone_attachments(
            meme_att_map.get(m.id, []), "memes", m.id, m.authorId, bool(m.isAnonymous)
        )
        protected_image_url = protect_fun_zone_image_url(
            m.imageUrl, protected_attachments, m.authorId, bool(m.isAnonymous)
        )
        items.append(
            {
                "id": m.id,
                "isOwn": m.authorId == auth.user_id,
                "tag": m.tag,
                "caption": m.caption,
                "imageUrl": protected_image_url,
                "attachments": protected_attachments,
                "isAnonymous": m.isAnonymous,
                "authorLabel": "Anonymous Student"
                if m.isAnonymous
                else (m.author.displayName if m.author else "Student"),
                "reactions": counts,
                "myReaction": my_reaction,
                "createdAt": m.createdAt.isoformat(),
            }
        )
    return {"memes": items}


@router.post("/memes", status_code=status.HTTP_201_CREATED, dependencies=[Depends(content_write_rate_limiter)])
def create_meme(
    body: CreateMemeRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    claimed_assets = (
        validate_and_claim_media_ids(db, body.mediaIds, user_id=auth.user_id, target_type="campus_meme")
        if body.mediaIds
        else []
    )
    serialized_attachments = [serialize_media_asset(a) for a in claimed_assets]
    resolved_image_url = body.imageUrl or (
        serialized_attachments[0]["url"] if serialized_attachments else None
    )

    decision = moderation_pipeline.evaluate(db, f"{body.tag} {body.caption}", "campus_meme")
    meme = CampusMeme(
        authorId=auth.user_id,
        isAnonymous=body.isAnonymous,
        tag=body.tag.strip(),
        caption=body.caption.strip(),
        imageUrl=resolved_image_url,
        moderationStatus=decision.status,
        moderationEvidence=decision.evidence,
    )
    db.add(meme)
    if claimed_assets:
        db.flush()
        attach_media_assets(db, claimed_assets, target_type="campus_meme", target_id=meme.id)
    db.commit()
    db.refresh(meme)
    protected_attachments = protect_fun_zone_attachments(
        serialized_attachments, "memes", meme.id, meme.authorId, bool(meme.isAnonymous)
    )
    protected_image_url = protect_fun_zone_image_url(
        meme.imageUrl, protected_attachments, meme.authorId, bool(meme.isAnonymous)
    )
    result = {
        "meme": {
            "id": meme.id,
            "tag": meme.tag,
            "caption": meme.caption,
            "imageUrl": protected_image_url,
            "attachments": protected_attachments,
            "isAnonymous": meme.isAnonymous,
            "authorLabel": "Anonymous Student" if meme.isAnonymous else meme.author.displayName,
            "reactions": {"laugh": 0, "fire": 0, "skull": 0},
            "myReaction": "",
            "moderationStatus": meme.moderationStatus.value,
            "createdAt": meme.createdAt.isoformat(),
        },
        "heldForReview": decision.flagged,
    }
    if meme.moderationStatus == ModerationStatus.PUBLISHED:
        _emit_published_content("meme", result["meme"], auth.user_id)
    return result



@router.post("/memes/{meme_id}/react")
def react_meme(
    meme_id: str,
    body: ReactMemeRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    meme = db.query(CampusMeme).filter(CampusMeme.id == meme_id).first()
    if meme is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Meme not found.")

    existing = (
        db.query(CampusMemeReaction)
        .filter(CampusMemeReaction.memeId == meme.id, CampusMemeReaction.userId == auth.user_id)
        .first()
    )
    if existing:
        existing.type = body.type
        db.commit()
    else:
        db.add(CampusMemeReaction(memeId=meme.id, userId=auth.user_id, type=body.type))
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            existing_row = (
                db.query(CampusMemeReaction)
                .filter(CampusMemeReaction.memeId == meme.id, CampusMemeReaction.userId == auth.user_id)
                .first()
            )
            if existing_row:
                existing_row.type = body.type
                db.commit()

    counts = {"laugh": 0, "fire": 0, "skull": 0}
    for rtype, cnt in (
        db.query(CampusMemeReaction.type, func.count(CampusMemeReaction.id))
        .filter(CampusMemeReaction.memeId == meme.id)
        .group_by(CampusMemeReaction.type)
        .all()
    ):
        if rtype in counts:
            counts[rtype] = int(cnt)
    return {"reactions": counts, "myReaction": body.type}


@router.get("/battles")
def list_battles(
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    battles = _ensure_default_battles(db)
    battle_ids = [b.id for b in battles]
    counts_by_battle: dict[str, dict[str, int]] = {}
    my_votes: dict[str, str] = {}
    if battle_ids:
        from sqlalchemy import case as _case

        for bid, side, cnt, is_mine in (
            db.query(
                CampusBattleVote.battleId,
                CampusBattleVote.side,
                func.count(CampusBattleVote.id),
                func.max(_case((CampusBattleVote.userId == auth.user_id, 1), else_=0)),
            )
            .filter(CampusBattleVote.battleId.in_(battle_ids))
            .group_by(CampusBattleVote.battleId, CampusBattleVote.side)
            .all()
        ):
            counts_by_battle.setdefault(bid, {})[side] = int(cnt)
            if is_mine:
                my_votes[bid] = side

    return {
        "battles": [
            _serialize_battle_counts(
                b,
                counts_by_battle.get(b.id, {}).get("left", 0),
                counts_by_battle.get(b.id, {}).get("right", 0),
                my_votes.get(b.id, ""),
            )
            for b in battles
        ]
    }


@router.post("/battles/suggest", status_code=status.HTTP_201_CREATED, dependencies=[Depends(content_write_rate_limiter)])
def suggest_battle(
    body: SuggestBattleRequest,
    request: Request,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    b = CampusBattle(
        title=body.title,
        leftLabel=body.leftLabel,
        rightLabel=body.rightLabel,
        suggestedById=auth.user_id,
        isAnonymous=body.isAnonymous,
        isActive=False,
        status="pending",
    )
    db.add(b)
    db.commit()
    suggester = None if body.isAnonymous else (getattr(request.state, "current_user", None) or db.get(User, auth.user_id))
    suggested_by = _suggested_by_label(body.isAnonymous, suggester)
    payload = {
        "id": b.id,
        "title": b.title,
        "leftLabel": b.leftLabel,
        "rightLabel": b.rightLabel,
        "suggestedBy": suggested_by,
        "isActive": b.isActive,
        "leftVotes": 0,
        "rightVotes": 0,
        "myVote": None,
        "createdAt": b.createdAt.isoformat(),
    }
    emit_realtime_sync(
        "fun_zone:suggestion_created",
        {
            "kind": "battle",
            "item": {
                **payload,
                "totalVotes": 0,
            },
        },
        rooms=["role:admin"],
    )
    return {"battle": payload}


@router.post("/battles/{battle_id}/vote")
def vote_battle(
    battle_id: str,
    body: VoteBattleRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    battle = (
        db.query(CampusBattle)
        .options(selectinload(CampusBattle.suggestedBy))
        .filter(CampusBattle.id == battle_id)
        .first()
    )
    if battle is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Battle not found.")
    if not battle.isActive:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Battle is no longer active.")

    db.add(CampusBattleVote(battleId=battle.id, userId=auth.user_id, side=body.side))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You have already voted in this Campus Battle.",
        )

    counts = {"left": 0, "right": 0}
    for side, cnt in (
        db.query(CampusBattleVote.side, func.count(CampusBattleVote.id))
        .filter(CampusBattleVote.battleId == battle.id)
        .group_by(CampusBattleVote.side)
        .all()
    ):
        if side in counts:
            counts[side] = int(cnt)

    serialized = _serialize_battle_counts(
        battle,
        counts["left"],
        counts["right"],
        body.side,
    )
    battle_id_val = battle.id
    # REVIEW-12A.2B.2 (S05/S07): Release pooled DB connection before Redis pub/sub emit.
    db.close()
    emit_realtime_sync(
        "fun_zone:battle_voted",
        {
            "id": battle_id_val,
            "left": serialized["left"],
            "right": serialized["right"],
            "totalVotes": serialized["totalVotes"],
        },
        rooms=["campus:global", "role:admin"],
    )
    return {"battle": serialized}


@router.get("/creative")
def list_creative_entries(
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from sqlalchemy import case as _case
    from sqlalchemy.orm import joinedload

    rows = (
        db.query(CreativeEntry)
        .options(joinedload(CreativeEntry.author))
        .filter(CreativeEntry.moderationStatus == ModerationStatus.PUBLISHED)
        .order_by(CreativeEntry.createdAt.desc())
        .limit(50)
        .all()
    )
    entry_ids = [e.id for e in rows]
    reactions_by_entry: dict[str, dict[str, int]] = {}
    my_reaction_by_entry: dict[str, str] = {}
    if entry_ids:
        for eid, rtype, cnt, is_mine in (
            db.query(
                CreativeEntryReaction.entryId,
                CreativeEntryReaction.type,
                func.count(CreativeEntryReaction.id),
                func.max(_case((CreativeEntryReaction.userId == auth.user_id, 1), else_=0)),
            )
            .filter(CreativeEntryReaction.entryId.in_(entry_ids))
            .group_by(CreativeEntryReaction.entryId, CreativeEntryReaction.type)
            .all()
        ):
            bucket = reactions_by_entry.setdefault(eid, {"laugh": 0, "fire": 0, "skull": 0})
            if rtype in bucket:
                bucket[rtype] = int(cnt)
            if is_mine:
                my_reaction_by_entry[eid] = rtype

    creative_att_map = load_attachments_map(db, "creative_entry", entry_ids)
    items = []
    for e in rows:
        protected_attachments = protect_fun_zone_attachments(
            creative_att_map.get(e.id, []), "creative", e.id, e.authorId, bool(e.isAnonymous)
        )
        protected_image_url = protect_fun_zone_image_url(
            e.imageUrl, protected_attachments, e.authorId, bool(e.isAnonymous)
        )
        reacts = reactions_by_entry.get(e.id, {"laugh": 0, "fire": 0, "skull": 0})
        my_react = my_reaction_by_entry.get(e.id, "")
        items.append(
            {
                "id": e.id,
                "isOwn": e.authorId == auth.user_id,
                "kind": e.kind,
                "title": e.title,
                "content": e.content,
                "imageUrl": protected_image_url,
                "attachments": protected_attachments,
                "isAnonymous": e.isAnonymous,
                "author": None if e.isAnonymous else _public_author(e.author),
                "likes": reacts.get("laugh", 0),
                "likedByMe": my_react == "laugh",
                "reactions": reacts,
                "myReaction": my_react,
                "createdAt": e.createdAt.isoformat(),
            }
        )
    return {"entries": items}


@router.post("/creative", status_code=status.HTTP_201_CREATED, dependencies=[Depends(content_write_rate_limiter)])
def create_creative_entry(
    body: CreateCreativeRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    claimed_assets = (
        validate_and_claim_media_ids(db, body.mediaIds, user_id=auth.user_id, target_type="creative_entry")
        if body.mediaIds
        else []
    )
    serialized_attachments = [serialize_media_asset(a) for a in claimed_assets]
    resolved_image_url = body.imageUrl or (
        serialized_attachments[0]["url"] if serialized_attachments else None
    )

    decision = moderation_pipeline.evaluate(db, f"{body.title} {body.content}", "creative_entry")
    entry = CreativeEntry(
        authorId=auth.user_id,
        kind=body.kind,
        title=body.title.strip(),
        content=body.content.strip(),
        imageUrl=resolved_image_url,
        isAnonymous=body.isAnonymous,
        moderationStatus=decision.status,
        moderationEvidence=decision.evidence,
    )
    db.add(entry)
    if claimed_assets:
        db.flush()
        attach_media_assets(db, claimed_assets, target_type="creative_entry", target_id=entry.id)
    db.commit()
    db.refresh(entry)
    protected_attachments = protect_fun_zone_attachments(
        serialized_attachments, "creative", entry.id, entry.authorId, bool(entry.isAnonymous)
    )
    protected_image_url = protect_fun_zone_image_url(
        entry.imageUrl, protected_attachments, entry.authorId, bool(entry.isAnonymous)
    )
    result = {
        "entry": {
            "id": entry.id,
            "kind": entry.kind,
            "title": entry.title,
            "content": entry.content,
            "imageUrl": protected_image_url,
            "attachments": protected_attachments,
            "isAnonymous": entry.isAnonymous,
            "author": None if entry.isAnonymous else _public_author(entry.author),
            "likes": 0,
            "likedByMe": False,
            "moderationStatus": entry.moderationStatus.value,
            "createdAt": entry.createdAt.isoformat(),
        },
        "heldForReview": decision.flagged,
    }
    if entry.moderationStatus == ModerationStatus.PUBLISHED:
        _emit_published_content("creative", result["entry"], auth.user_id)
    return result



@router.get("/creative/{entry_id}/reaction-state")
def get_creative_reaction_state(
    entry_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """F02: Read-only authoritative viewer reaction state & aggregates for Creative / Campus Shot entries."""
    entry = (
        db.query(CreativeEntry.id)
        .filter(
            CreativeEntry.id == entry_id,
            CreativeEntry.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .first()
    )
    if entry is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Creative entry not found.")

    from sqlalchemy import case as _case

    counts = {"laugh": 0, "fire": 0, "skull": 0}
    my_reaction = ""
    for rtype, cnt, is_mine in (
        db.query(
            CreativeEntryReaction.type,
            func.count(CreativeEntryReaction.id),
            func.max(_case((CreativeEntryReaction.userId == auth.user_id, 1), else_=0)),
        )
        .filter(CreativeEntryReaction.entryId == entry_id)
        .group_by(CreativeEntryReaction.type)
        .all()
    ):
        if rtype in counts:
            counts[rtype] = int(cnt)
        if is_mine:
            my_reaction = rtype
    return {
        "reactions": counts,
        "myReaction": my_reaction,
        "likes": counts["laugh"],
        "likedByMe": my_reaction == "laugh",
    }


@router.post("/creative/{entry_id}/like")
def toggle_creative_like(
    entry_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    res = react_creative_entry(entry_id, ReactCreativeRequest(type="laugh"), auth, db)
    return {
        "liked": res["myReaction"] == "laugh",
        "likes": res["reactions"]["laugh"],
    }


@router.post("/creative/{entry_id}/react")
def react_creative_entry(
    entry_id: str,
    body: ReactCreativeRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    entry = (
        db.query(CreativeEntry)
        .filter(
            CreativeEntry.id == entry_id,
            CreativeEntry.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .first()
    )
    if entry is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Creative entry not found.")

    existing = (
        db.query(CreativeEntryReaction)
        .filter(CreativeEntryReaction.entryId == entry.id, CreativeEntryReaction.userId == auth.user_id)
        .first()
    )
    if existing:
        if existing.type == body.type:
            db.delete(existing)
            my_reaction = ""
        else:
            existing.type = body.type
            my_reaction = body.type
    else:
        db.add(CreativeEntryReaction(entryId=entry.id, userId=auth.user_id, type=body.type))
        my_reaction = body.type

    # Keep legacy CreativeEntryLike synchronized with the 'laugh' category (C03).
    existing_like = (
        db.query(CreativeEntryLike)
        .filter(CreativeEntryLike.entryId == entry.id, CreativeEntryLike.userId == auth.user_id)
        .first()
    )
    if my_reaction == "laugh" and existing_like is None:
        db.add(CreativeEntryLike(entryId=entry.id, userId=auth.user_id))
    elif my_reaction != "laugh" and existing_like is not None:
        db.delete(existing_like)

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        existing_row = (
            db.query(CreativeEntryReaction)
            .filter(CreativeEntryReaction.entryId == entry.id, CreativeEntryReaction.userId == auth.user_id)
            .first()
        )
        if existing_row:
            my_reaction = existing_row.type
        else:
            my_reaction = ""

    counts = {"laugh": 0, "fire": 0, "skull": 0}
    for rtype, cnt in (
        db.query(CreativeEntryReaction.type, func.count(CreativeEntryReaction.id))
        .filter(CreativeEntryReaction.entryId == entry.id)
        .group_by(CreativeEntryReaction.type)
        .all()
    ):
        if rtype in counts:
            counts[rtype] = int(cnt)
    db.close()
    try:
        emit_realtime_sync(
            "fun_zone:creative_reacted",
            {"entryId": entry_id, "reactions": counts},
            rooms=["campus:global"],
        )
    except Exception:
        logging.getLogger(__name__).warning("Creative reaction emit unavailable")
    return {"reactions": counts, "myReaction": my_reaction}


@router.get("/{kind}/{item_id}/media/{media_id}/access")
async def get_fun_zone_media_bytes(
    kind: Literal["memes", "creative"],
    item_id: str,
    media_id: str,
    request: Request,
    variant: Literal["original", "feed", "thumb"] = Query(default="original"),
    creds=Depends(bearer_scheme),
):
    def _plan(db: Session):
        auth = authenticate_user_in_session(request, creds, db)
        return fun_zone_asset_read_plan(db, auth, kind, item_id, media_id, variant)

    plan = await run_short_db_tx(_plan, app=request.app)
    data, mime = await read_media_bytes(plan)
    return Response(
        content=data,
        media_type=mime,
        headers={"Cache-Control": "private, no-store"},
    )
