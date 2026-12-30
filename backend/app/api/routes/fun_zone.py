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
    DailyQuestion,
    DailyQuestionResponse,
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
    q = _ensure_default_qotd(db)
    responses = (
        db.query(DailyQuestionResponse)
        .options(selectinload(DailyQuestionResponse.author))
        .filter(
            DailyQuestionResponse.questionId == q.id,
            DailyQuestionResponse.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .order_by(DailyQuestionResponse.createdAt.desc())
        .limit(50)
        .all()
    )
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
                "createdAt": r.createdAt.isoformat(),
            }
            for r in responses
        ],
    }


@router.post("/qotd/responses", status_code=status.HTTP_201_CREATED, dependencies=[Depends(content_write_rate_limiter)])
def submit_qotd_response(
    body: QotdResponseRequest,
    request: Request,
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
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You have already answered today's Question of the Day.",
        )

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
    if resp.moderationStatus == ModerationStatus.PUBLISHED:
        emit_realtime_sync(
            "fun_zone:response_created",
            {"questionId": q.id, "response": {**payload, "isOwn": False}},
            rooms=["campus:global", "role:admin"],
        )
    else:
        emit_realtime_sync(
            "fun_zone:response_pending",
            {"questionId": q.id, "responseId": resp.id},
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
    emit_realtime_sync(
        "fun_zone:response_deleted",
        {"id": response_id, "questionId": question_id},
        rooms=["campus:global", "role:admin"],
    )
    return {"ok": True}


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

    rows = (
        db.query(CreativeEntry)
        .options(selectinload(CreativeEntry.author))
        .filter(CreativeEntry.moderationStatus == ModerationStatus.PUBLISHED)
        .order_by(CreativeEntry.createdAt.desc())
        .limit(50)
        .all()
    )
    entry_ids = [e.id for e in rows]
    likes_count_map: dict[str, int] = {}
    liked_by_me_set: set[str] = set()
    if entry_ids:
        for eid, cnt, is_mine in (
            db.query(
                CreativeEntryLike.entryId,
                func.count(CreativeEntryLike.id),
                func.max(_case((CreativeEntryLike.userId == auth.user_id, 1), else_=0)),
            )
            .filter(CreativeEntryLike.entryId.in_(entry_ids))
            .group_by(CreativeEntryLike.entryId)
            .all()
        ):
            likes_count_map[eid] = int(cnt)
            if is_mine:
                liked_by_me_set.add(eid)

    creative_att_map = load_attachments_map(db, "creative_entry", entry_ids)
    items = []
    for e in rows:
        protected_attachments = protect_fun_zone_attachments(
            creative_att_map.get(e.id, []), "creative", e.id, e.authorId, bool(e.isAnonymous)
        )
        protected_image_url = protect_fun_zone_image_url(
            e.imageUrl, protected_attachments, e.authorId, bool(e.isAnonymous)
        )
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
                "likes": likes_count_map.get(e.id, 0),
                "likedByMe": e.id in liked_by_me_set,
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



@router.post("/creative/{entry_id}/like")
def toggle_creative_like(
    entry_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    entry = db.query(CreativeEntry).filter(CreativeEntry.id == entry_id).first()
    if entry is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Creative entry not found.")

    existing = (
        db.query(CreativeEntryLike)
        .filter(CreativeEntryLike.entryId == entry.id, CreativeEntryLike.userId == auth.user_id)
        .first()
    )
    if existing:
        db.delete(existing)
        db.commit()
        liked = False
    else:
        db.add(CreativeEntryLike(entryId=entry.id, userId=auth.user_id))
        try:
            db.commit()
            liked = True
        except IntegrityError:
            db.rollback()
            liked = True

    total = db.query(CreativeEntryLike).filter(CreativeEntryLike.entryId == entry.id).count()
    return {"liked": liked, "likes": total}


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
