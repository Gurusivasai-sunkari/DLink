from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.database.session import get_db
from app.integrations.realtime.socketio_server import emit_realtime_event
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
from app.security.jwt import AuthPayload
from app.security.rbac import get_current_user
from app.security.sanitize import clean_text, require_text

router = APIRouter(prefix="/api/fun-zone", tags=["Fun Zone"])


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


def _ensure_default_qotd(db: Session) -> DailyQuestion:
    q = (
        db.query(DailyQuestion)
        .filter(DailyQuestion.isActive.is_(True))
        .order_by(DailyQuestion.createdAt.desc())
        .first()
    )
    if q is None:
        q = DailyQuestion(
            prompt="If you could add one hidden feature to SRM AP overnight, what would it be?",
            isActive=True,
        )
        db.add(q)
        db.commit()
        db.refresh(q)
    return q


def _ensure_default_battles(db: Session) -> list[CampusBattle]:
    battles = (
        db.query(CampusBattle)
        .options(selectinload(CampusBattle.votes))
        .filter(CampusBattle.isActive.is_(True))
        .order_by(CampusBattle.createdAt.asc())
        .all()
    )
    if not battles:
        b1 = CampusBattle(
            title="Which is better?",
            leftLabel="Morning Labs (8:30 AM)",
            rightLabel="Afternoon Labs (2:00 PM)",
        )
        b2 = CampusBattle(
            title="Exam Night Fuel?",
            leftLabel="Hostel Maggi + Chai",
            rightLabel="Iced Americano",
        )
        db.add_all([b1, b2])
        db.commit()
        battles = (
            db.query(CampusBattle)
            .options(selectinload(CampusBattle.votes))
            .filter(CampusBattle.isActive.is_(True))
            .order_by(CampusBattle.createdAt.asc())
            .all()
        )
    return battles


def _serialize_battle(b: CampusBattle, user_id: str) -> dict:
    left_votes = sum(1 for v in b.votes if v.side == "left")
    right_votes = sum(1 for v in b.votes if v.side == "right")
    total = left_votes + right_votes
    my_vote = next((v.side for v in b.votes if v.userId == user_id), "")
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
        "isActive": b.isActive,
        "createdAt": b.createdAt.isoformat(),
    }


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
        "question": {"id": q.id, "prompt": q.prompt, "createdAt": q.createdAt.isoformat()},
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
        db.refresh(resp)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You have already answered today's Question of the Day.",
        )

    return {
        "response": {
            "id": resp.id,
            "isAnonymous": resp.isAnonymous,
            "isOwn": True,
            "authorLabel": "Anonymous Student" if resp.isAnonymous else resp.author.displayName,
            "text": resp.text,
            "moderationStatus": resp.moderationStatus.value,
            "createdAt": resp.createdAt.isoformat(),
        },
        "heldForReview": decision.flagged,
    }


@router.delete("/qotd/responses/{response_id}")
async def delete_qotd_response(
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
    await emit_realtime_event(
        "fun_zone:response_deleted",
        {"id": response_id, "questionId": question_id},
        rooms=["campus:global", "role:admin"],
    )
    return {"ok": True}


@router.post("/qotd/suggest", status_code=status.HTTP_201_CREATED, dependencies=[Depends(content_write_rate_limiter)])
async def suggest_qotd(
    body: SuggestQotdRequest,
    _auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    q = DailyQuestion(
        prompt=body.prompt,
        isActive=False,
    )
    db.add(q)
    db.commit()
    item = {
        "id": q.id,
        "prompt": q.prompt,
        "isActive": q.isActive,
        "responseCount": 0,
        "createdAt": q.createdAt.isoformat(),
    }
    await emit_realtime_event(
        "fun_zone:suggestion_created",
        {"kind": "qotd", "item": item},
        rooms=["role:admin"],
    )
    return {
        "question": {
            "id": q.id,
            "prompt": q.prompt,
            "isActive": q.isActive,
            "createdAt": item["createdAt"],
        }
    }


@router.get("/memes")
def list_memes(
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(CampusMeme)
        .options(selectinload(CampusMeme.author), selectinload(CampusMeme.reactions))
        .filter(CampusMeme.moderationStatus == ModerationStatus.PUBLISHED)
        .order_by(CampusMeme.createdAt.desc())
        .limit(50)
        .all()
    )
    items = []
    for m in rows:
        counts = {"laugh": 0, "fire": 0, "skull": 0}
        my_reaction = ""
        for r in m.reactions:
            if r.type in counts:
                counts[r.type] += 1
            if r.userId == auth.user_id:
                my_reaction = r.type
        items.append(
            {
                "id": m.id,
                "tag": m.tag,
                "caption": m.caption,
                "imageUrl": m.imageUrl,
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
    decision = moderation_pipeline.evaluate(db, f"{body.tag} {body.caption}", "campus_meme")
    meme = CampusMeme(
        authorId=auth.user_id,
        isAnonymous=body.isAnonymous,
        tag=body.tag.strip(),
        caption=body.caption.strip(),
        imageUrl=body.imageUrl,
        moderationStatus=decision.status,
        moderationEvidence=decision.evidence,
    )
    db.add(meme)
    db.commit()
    db.refresh(meme)
    return {
        "meme": {
            "id": meme.id,
            "tag": meme.tag,
            "caption": meme.caption,
            "imageUrl": meme.imageUrl,
            "isAnonymous": meme.isAnonymous,
            "authorLabel": "Anonymous Student" if meme.isAnonymous else meme.author.displayName,
            "reactions": {"laugh": 0, "fire": 0, "skull": 0},
            "myReaction": "",
            "moderationStatus": meme.moderationStatus.value,
            "createdAt": meme.createdAt.isoformat(),
        },
        "heldForReview": decision.flagged,
    }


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

    rows = db.query(CampusMemeReaction).filter(CampusMemeReaction.memeId == meme.id).all()
    counts = {"laugh": 0, "fire": 0, "skull": 0}
    for r in rows:
        if r.type in counts:
            counts[r.type] += 1
    return {"reactions": counts, "myReaction": body.type}


@router.get("/battles")
def list_battles(
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    battles = _ensure_default_battles(db)
    return {"battles": [_serialize_battle(b, auth.user_id) for b in battles]}


@router.post("/battles/suggest", status_code=status.HTTP_201_CREATED, dependencies=[Depends(content_write_rate_limiter)])
async def suggest_battle(
    body: SuggestBattleRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    b = CampusBattle(
        title=body.title,
        leftLabel=body.leftLabel,
        rightLabel=body.rightLabel,
        isActive=False,
    )
    db.add(b)
    db.commit()
    payload = {
        "id": b.id,
        "title": b.title,
        "leftLabel": b.leftLabel,
        "rightLabel": b.rightLabel,
        "isActive": b.isActive,
        "leftVotes": 0,
        "rightVotes": 0,
        "myVote": None,
        "createdAt": b.createdAt.isoformat(),
    }
    await emit_realtime_event(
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
        .options(selectinload(CampusBattle.votes))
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

    db.expire(battle, ["votes"])
    db.refresh(battle)
    return {"battle": _serialize_battle(battle, auth.user_id)}


@router.get("/creative")
def list_creative_entries(
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(CreativeEntry)
        .options(selectinload(CreativeEntry.author), selectinload(CreativeEntry.likes))
        .filter(CreativeEntry.moderationStatus == ModerationStatus.PUBLISHED)
        .order_by(CreativeEntry.createdAt.desc())
        .limit(50)
        .all()
    )
    return {
        "entries": [
            {
                "id": e.id,
                "kind": e.kind,
                "title": e.title,
                "content": e.content,
                "imageUrl": e.imageUrl,
                "isAnonymous": e.isAnonymous,
                "author": None if e.isAnonymous else _public_author(e.author),
                "likes": len(e.likes),
                "likedByMe": any(l.userId == auth.user_id for l in e.likes),
                "createdAt": e.createdAt.isoformat(),
            }
            for e in rows
        ]
    }


@router.post("/creative", status_code=status.HTTP_201_CREATED, dependencies=[Depends(content_write_rate_limiter)])
def create_creative_entry(
    body: CreateCreativeRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    decision = moderation_pipeline.evaluate(db, f"{body.title} {body.content}", "creative_entry")
    entry = CreativeEntry(
        authorId=auth.user_id,
        kind=body.kind,
        title=body.title.strip(),
        content=body.content.strip(),
        imageUrl=body.imageUrl,
        isAnonymous=body.isAnonymous,
        moderationStatus=decision.status,
        moderationEvidence=decision.evidence,
    )
    db.add(entry)
    db.commit()
    db.refresh(entry)
    return {
        "entry": {
            "id": entry.id,
            "kind": entry.kind,
            "title": entry.title,
            "content": entry.content,
            "imageUrl": entry.imageUrl,
            "isAnonymous": entry.isAnonymous,
            "author": None if entry.isAnonymous else _public_author(entry.author),
            "likes": 0,
            "likedByMe": False,
            "moderationStatus": entry.moderationStatus.value,
            "createdAt": entry.createdAt.isoformat(),
        },
        "heldForReview": decision.flagged,
    }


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
