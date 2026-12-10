from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session, selectinload

from app.database.session import get_db
from app.integrations.realtime.socketio_server import sio
from app.middleware.rate_limit import content_write_rate_limiter
from app.models import (
    AuditLog,
    Community,
    CommunityCategory,
    CommunityMember,
    CommunityMessage,
    ModerationStatus,
    UserRole,
)
from app.moderation.pipeline import moderation_pipeline
from app.security.jwt import AuthPayload
from app.security.rbac import get_current_user, require_roles

router = APIRouter(prefix="/api/communities", tags=["Communities"])


class CreateCommunityRequest(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    description: str = Field(min_length=5, max_length=500)
    category: CommunityCategory
    rules: list[str] | None = None


class SendMessageRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    isAnonymous: bool = False
    imageUrl: str | None = None
    fileName: str | None = Field(default=None, max_length=180)
    replyToId: str | None = None


class ReactMessageRequest(BaseModel):
    emoji: str = Field(default="👍", max_length=8)


@router.get("")
def list_communities(
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(Community)
        .options(selectinload(Community.members))
        .order_by(Community.name.asc())
        .all()
    )
    return {
        "communities": [
            {
                "id": c.id,
                "name": c.name,
                "description": c.description,
                "category": c.category.value.lower(),
                "memberCount": len(c.members),
                "isJoined": any(m.userId == auth.user_id for m in c.members),
                "rules": c.rules,
            }
            for c in rows
        ]
    }


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_roles(UserRole.MODERATOR, UserRole.ADMIN, UserRole.SUPER_ADMIN))],
)
def create_community(
    body: CreateCommunityRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    comm = Community(
        name=body.name.strip(),
        description=body.description.strip(),
        category=body.category,
        rules=body.rules or ["Be respectful to all SRM AP students."],
    )
    db.add(comm)
    db.flush()
    db.add(CommunityMember(userId=auth.user_id, communityId=comm.id, isModerator=True))
    db.commit()
    db.refresh(comm)
    return {"community": {"id": comm.id, "name": comm.name, "category": comm.category.value.lower()}}


@router.get("/{community_id}")
def get_community(
    community_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    comm = (
        db.query(Community)
        .filter(Community.id == community_id)
        .options(
            selectinload(Community.members).selectinload(CommunityMember.user),
            selectinload(Community.posts),
        )
        .first()
    )
    if comm is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Community not found.")

    return {
        "community": {
            "id": comm.id,
            "name": comm.name,
            "description": comm.description,
            "category": comm.category.value.lower(),
            "rules": comm.rules,
            "memberCount": len(comm.members),
            "postCount": len(comm.posts),
            "isJoined": any(m.userId == auth.user_id for m in comm.members),
            "members": [
                {
                    "id": m.user.id,
                    "displayName": m.user.displayName,
                    "handle": m.user.handle,
                    "department": m.user.department,
                    "year": m.user.year,
                    "role": "moderator" if m.isModerator else "member",
                }
                for m in comm.members[:50]
            ],
        }
    }


@router.post("/{community_id}/join")
def toggle_join_community(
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
        return {"joined": False}

    db.add(CommunityMember(userId=auth.user_id, communityId=community_id))
    db.commit()
    return {"joined": True}


def _require_community_access(db: Session, community_id: str, auth: AuthPayload) -> Community:
    comm = db.query(Community).filter(Community.id == community_id).first()
    if comm is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Community not found.")
    if auth.role not in {UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MODERATOR}:
        membership = (
            db.query(CommunityMember)
            .filter(
                CommunityMember.communityId == community_id,
                CommunityMember.userId == auth.user_id,
            )
            .first()
        )
        if membership is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Join this community first.",
            )
    return comm


@router.get("/{community_id}/messages")
def list_community_messages(
    community_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _require_community_access(db, community_id, auth)
    msgs = (
        db.query(CommunityMessage)
        .filter(
            CommunityMessage.communityId == community_id,
            CommunityMessage.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .order_by(CommunityMessage.createdAt.asc())
        .limit(100)
        .options(
            selectinload(CommunityMessage.author),
            selectinload(CommunityMessage.replyTo).selectinload(CommunityMessage.author),
        )
        .all()
    )

    return {
        "messages": [
            {
                "id": m.id,
                "communityId": m.communityId,
                "isAnonymous": m.isAnonymous,
                "author": None
                if m.isAnonymous
                else {"id": m.author.id, "displayName": m.author.displayName},
                "text": m.text,
                "imageUrl": m.imageUrl,
                "fileName": m.fileName,
                "replyTo": (
                    {
                        "id": m.replyTo.id,
                        "authorLabel": "Anonymous Student"
                        if m.replyTo.isAnonymous
                        else m.replyTo.author.displayName,
                        "text": m.replyTo.text[:70],
                    }
                    if m.replyTo
                    else None
                ),
                "reactions": m.reactionsJson,
                "createdAt": m.createdAt.isoformat(),
            }
            for m in msgs
        ]
    }


@router.post(
    "/{community_id}/messages",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(content_write_rate_limiter)],
)
async def send_community_message(
    community_id: str,
    body: SendMessageRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _require_community_access(db, community_id, auth)

    decision = moderation_pipeline.evaluate(db, body.text, "community_message")
    msg = CommunityMessage(
        communityId=community_id,
        authorId=auth.user_id,
        isAnonymous=body.isAnonymous,
        text=body.text,
        imageUrl=body.imageUrl,
        fileName=body.fileName,
        replyToId=body.replyToId,
        moderationStatus=decision.status,
        moderationEvidence=decision.evidence,
    )
    db.add(msg)
    db.commit()
    db.refresh(msg)

    if msg.moderationStatus == ModerationStatus.PUBLISHED:
        await sio.emit(
            "community:message",
            {
                "id": msg.id,
                "communityId": msg.communityId,
                "isAnonymous": msg.isAnonymous,
                "author": None
                if msg.isAnonymous
                else {"id": msg.author.id, "displayName": msg.author.displayName},
                "text": msg.text,
                "imageUrl": msg.imageUrl,
                "fileName": msg.fileName,
                "createdAt": msg.createdAt.isoformat(),
            },
            room=f"community:{community_id}",
        )

    return {"id": msg.id, "heldForReview": decision.flagged}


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
        .first()
    )
    if msg is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found.")

    reactions = dict(msg.reactionsJson or {})
    reactions[body.emoji] = reactions.get(body.emoji, 0) + 1
    msg.reactionsJson = reactions
    db.commit()
    return {"reactions": reactions}


@router.delete(
    "/{community_id}/messages/{message_id}",
    dependencies=[
        Depends(
            require_roles(
                UserRole.COMMUNITY_MODERATOR,
                UserRole.MODERATOR,
                UserRole.ADMIN,
                UserRole.SUPER_ADMIN,
            )
        )
    ],
)
def delete_community_message(
    community_id: str,
    message_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if auth.role == UserRole.COMMUNITY_MODERATOR:
        mod_membership = (
            db.query(CommunityMember)
            .filter(
                CommunityMember.communityId == community_id,
                CommunityMember.userId == auth.user_id,
                CommunityMember.isModerator.is_(True),
            )
            .first()
        )
        if mod_membership is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Community moderator privileges are restricted to assigned communities.",
            )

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

    msg.moderationStatus = ModerationStatus.REMOVED
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="MESSAGE_REMOVED",
            targetId=message_id,
            details="Removed community chat message",
        )
    )
    db.commit()
    return {"ok": True}
