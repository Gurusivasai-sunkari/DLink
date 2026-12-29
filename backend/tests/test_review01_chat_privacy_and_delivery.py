from __future__ import annotations

from typing import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from datetime import datetime, timedelta, timezone

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.main import fastapi_app
from app.middleware.rate_limit import auth_rate_limiter, content_write_rate_limiter
from app.models import (
    Community,
    CommunityCategory,
    CommunityMember,
    CommunityMessage,
    MediaAsset,
    MediaStatus,
    ModerationStatus,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token


@pytest.fixture(autouse=True)
def _test_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-key-at-least-32-chars")
    monkeypatch.setenv("ENVIRONMENT", "test")
    get_settings.cache_clear()
    auth_rate_limiter._hits.clear()
    content_write_rate_limiter._hits.clear()
    yield
    auth_rate_limiter._hits.clear()
    content_write_rate_limiter._hits.clear()
    get_settings.cache_clear()


@pytest.fixture()
def db_and_client() -> Generator[tuple[Session, TestClient], None, None]:
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    Base.metadata.create_all(bind=engine)
    db = TestingSessionLocal()

    def override_get_db() -> Generator[Session, None, None]:
        session = TestingSessionLocal()
        try:
            yield session
        finally:
            session.close()

    fastapi_app.dependency_overrides[get_db] = override_get_db
    with TestClient(fastapi_app) as client:
        yield db, client
    fastapi_app.dependency_overrides.clear()
    db.close()
    Base.metadata.drop_all(bind=engine)
    engine.dispose()


def _seed_user(db: Session, uid: str, role: UserRole = UserRole.STUDENT) -> tuple[User, dict[str, str]]:
    u = User(
        id=uid,
        email=f"{uid}@gmail.com",
        collegeEmail=f"{uid}@srmap.edu.in",
        registrationNumber=f"AP23_{uid.upper()}",
        officialName=f"Official {uid}",
        displayName=f"Student {uid}",
        handle=f"@{uid}",
        department="CSE",
        interests=["coding"],
        role=role,
        onboardingCompleted=True,
    )
    db.add(u)
    db.commit()
    token = sign_auth_token(u.id, u.role)
    return u, {"Authorization": f"Bearer {token}"}


def _seed_community(db: Session, cid: str, name: str, member_ids: list[str]) -> Community:
    c = Community(
        id=cid,
        name=name,
        description=f"Desc {name}",
        category=CommunityCategory.INTEREST,
    )
    db.add(c)
    for uid in member_ids:
        db.add(CommunityMember(communityId=cid, userId=uid, status="JOINED", role="MEMBER"))
    db.commit()
    return c


def test_p01_reply_rejects_foreign_and_non_published_parents_without_claiming_media(db_and_client, monkeypatch):
    db, client = db_and_client
    u1, h1 = _seed_user(db, "r1u1")
    u2, h2 = _seed_user(db, "r1u2")
    _seed_community(db, "c1", "Room One", [u1.id, u2.id])
    _seed_community(db, "c2", "Room Two", [u1.id, u2.id])

    emitted: list[tuple[str, dict, list[str] | None]] = []
    monkeypatch.setattr(
        "app.api.routes.communities.emit_realtime_sync",
        lambda event, payload, rooms=None: emitted.append((event, payload, rooms)),
    )

    # Create parent in c2 and a removed parent in c1
    p_c2 = CommunityMessage(
        id="p-c2",
        communityId="c2",
        authorId=u2.id,
        text="Secret room two message",
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    p_removed = CommunityMessage(
        id="p-removed",
        communityId="c1",
        authorId=u2.id,
        text="Deleted parent text",
        moderationStatus=ModerationStatus.REMOVED,
    )
    p_pending = CommunityMessage(
        id="p-pending",
        communityId="c1",
        authorId=u2.id,
        text="Held parent text",
        moderationStatus=ModerationStatus.PENDING_REVIEW,
    )
    asset = MediaAsset(
        id="media-r1",
        ownerId=u1.id,
        objectKey="media/r1.jpg",
        mimeType="image/jpeg",
        extension="jpg",
        sizeBytes=1234,
        purpose="community_message",
        status=MediaStatus.VERIFIED,
        expiresAt=datetime.now(timezone.utc) + timedelta(hours=1),
    )
    db.add_all([p_c2, p_removed, p_pending, asset])
    db.commit()

    # Cross-community reply rejected before claiming media
    r_foreign = client.post(
        "/api/communities/c1/messages",
        json={"text": "trying foreign reply", "replyToId": "p-c2", "mediaIds": ["media-r1"]},
        headers=h1,
    )
    assert r_foreign.status_code == 404
    from app.models import MediaAttachment
    assert db.query(MediaAttachment).filter(MediaAttachment.mediaId == "media-r1").first() is None

    # Removed parent rejected
    r_rem = client.post(
        "/api/communities/c1/messages",
        json={"text": "reply to removed", "replyToId": "p-removed", "mediaIds": ["media-r1"]},
        headers=h1,
    )
    assert r_rem.status_code == 404
    assert db.query(MediaAttachment).filter(MediaAttachment.mediaId == "media-r1").first() is None

    # Pending parent rejected
    r_pend = client.post(
        "/api/communities/c1/messages",
        json={"text": "reply to pending", "replyToId": "p-pending"},
        headers=h1,
    )
    assert r_pend.status_code == 404
    assert len(emitted) == 0


def test_p01_anonymous_reply_and_removal_clears_preview_while_child_survives(db_and_client, monkeypatch):
    db, client = db_and_client
    u1, h1 = _seed_user(db, "anonp1")
    u2, h2 = _seed_user(db, "anonp2")
    _seed_community(db, "c_anon", "Anon Room", [u1.id, u2.id])

    emitted: list[tuple[str, dict, list[str] | None]] = []
    monkeypatch.setattr(
        "app.api.routes.communities.emit_realtime_sync",
        lambda event, payload, rooms=None: emitted.append((event, payload, rooms)),
    )

    parent_res = client.post(
        "/api/communities/c_anon/messages",
        json={"text": "Anonymous parent thought", "isAnonymous": True, "clientMessageId": "cid-parent-01"},
        headers=h1,
    )
    assert parent_res.status_code == 201
    parent_id = parent_res.json()["id"]

    # Shared realtime payload must NOT leak clientMessageId or anonymous author
    assert len(emitted) == 1
    assert emitted[0][0] == "community:message"
    assert "clientMessageId" not in emitted[0][1]
    assert emitted[0][1]["author"] is None

    child_res = client.post(
        "/api/communities/c_anon/messages",
        json={"text": "Good point!", "isAnonymous": False, "replyToId": parent_id, "clientMessageId": "cid-child-01"},
        headers=h2,
    )
    assert child_res.status_code == 201
    child_id = child_res.json()["id"]

    # Before removal: reply preview shows Anonymous Student and parent text
    hist_before = client.get("/api/communities/c_anon/messages", headers=h2).json()["messages"]
    child_before = next(m for m in hist_before if m["id"] == child_id)
    assert child_before["replyTo"] == {
        "id": parent_id,
        "authorLabel": "Anonymous Student",
        "text": "Anonymous parent thought",
    }

    # Author deletes parent -> child MUST survive with replyTo = None
    del_res = client.delete(f"/api/communities/c_anon/messages/{parent_id}", headers=h1)
    assert del_res.status_code == 200

    hist_after = client.get("/api/communities/c_anon/messages", headers=h2).json()["messages"]
    ids_after = {m["id"] for m in hist_after}
    assert parent_id not in ids_after
    assert child_id in ids_after
    child_after = next(m for m in hist_after if m["id"] == child_id)
    assert child_after["replyTo"] is None


def test_p01_legacy_cross_community_reply_suppressed_in_history(db_and_client):
    db, client = db_and_client
    u1, h1 = _seed_user(db, "leg1")
    _seed_community(db, "c_leg_1", "Legacy One", [u1.id])
    _seed_community(db, "c_leg_2", "Legacy Two", [u1.id])

    foreign_parent = CommunityMessage(
        id="leg-foreign",
        communityId="c_leg_2",
        authorId=u1.id,
        text="Private to room 2",
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    child = CommunityMessage(
        id="leg-child",
        communityId="c_leg_1",
        authorId=u1.id,
        text="Child in room 1",
        replyToId="leg-foreign",
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    db.add_all([foreign_parent, child])
    db.commit()

    msgs = client.get("/api/communities/c_leg_1/messages", headers=h1).json()["messages"]
    assert len(msgs) == 1
    assert msgs[0]["id"] == "leg-child"
    assert msgs[0]["replyTo"] is None


def test_c01_identical_text_from_two_users_keeps_separate_records_and_ownership(db_and_client):
    db, client = db_and_client
    u1, h1 = _seed_user(db, "dup1")
    u2, h2 = _seed_user(db, "dup2")
    _seed_community(db, "c_dup", "Dup Room", [u1.id, u2.id])

    r1 = client.post(
        "/api/communities/c_dup/messages",
        json={"text": "Same exact text", "clientMessageId": "same-cid"},
        headers=h1,
    )
    r2 = client.post(
        "/api/communities/c_dup/messages",
        json={"text": "Same exact text", "clientMessageId": "same-cid"},
        headers=h2,
    )
    assert r1.status_code == 201 and r2.status_code == 201
    assert r1.json()["id"] != r2.json()["id"]

    u1_view = client.get("/api/communities/c_dup/messages", headers=h1).json()["messages"]
    assert len(u1_view) == 2
    assert sum(1 for m in u1_view if m["isOwnMessage"]) == 1
    assert next(m for m in u1_view if m["id"] == r1.json()["id"])["isOwnMessage"] is True
    assert next(m for m in u1_view if m["id"] == r2.json()["id"])["isOwnMessage"] is False


def test_c02_held_chat_message_flagged_on_initial_and_deduplicated_retry(db_and_client, monkeypatch):
    from app.moderation.pipeline import ModerationDecision

    db, client = db_and_client
    u1, h1 = _seed_user(db, "held1")
    u2, h2 = _seed_user(db, "held2")
    _seed_community(db, "c_held", "Held Room", [u1.id, u2.id])

    emitted: list[tuple[str, dict, list[str] | None]] = []
    monkeypatch.setattr(
        "app.api.routes.communities.emit_realtime_sync",
        lambda event, payload, rooms=None: emitted.append((event, payload, rooms)),
    )
    monkeypatch.setattr(
        "app.api.routes.communities.moderation_pipeline.evaluate",
        lambda _db, _text, _target: ModerationDecision(
            status=ModerationStatus.PENDING_REVIEW,
            flagged=True,
            evidence={"reason": "test_hold"},
        ),
    )

    payload = {"text": "Needs moderation review", "clientMessageId": "held-cid-1"}
    first = client.post("/api/communities/c_held/messages", json=payload, headers=h1)
    assert first.status_code == 201
    assert first.json()["heldForReview"] is True
    assert first.json().get("deduplicated") is None

    retry = client.post("/api/communities/c_held/messages", json=payload, headers=h1)
    assert retry.status_code == 201
    assert retry.json()["heldForReview"] is True
    assert retry.json()["deduplicated"] is True
    assert retry.json()["id"] == first.json()["id"]

    # Held message must NOT broadcast to room or appear in peer history
    assert len(emitted) == 0
    peer_msgs = client.get("/api/communities/c_held/messages", headers=h2).json()["messages"]
    assert peer_msgs == []


def test_c03_reaction_emits_and_returns_monotonic_reaction_revision(db_and_client, monkeypatch):
    db, client = db_and_client
    u1, h1 = _seed_user(db, "react1")
    _seed_community(db, "c_react", "React Room", [u1.id])

    msg_res = client.post(
        "/api/communities/c_react/messages",
        json={"text": "Hot message"},
        headers=h1,
    )
    mid = msg_res.json()["id"]

    emitted: list[tuple[str, dict, list[str] | None]] = []
    monkeypatch.setattr(
        "app.api.routes.communities.emit_realtime_sync",
        lambda event, payload, rooms=None: emitted.append((event, payload, rooms)),
    )

    r1 = client.post(f"/api/communities/c_react/messages/{mid}/react", json={"emoji": "👍"}, headers=h1)
    r2 = client.post(f"/api/communities/c_react/messages/{mid}/react", json={"emoji": "👍"}, headers=h1)
    r3 = client.post(f"/api/communities/c_react/messages/{mid}/react", json={"emoji": "❤️"}, headers=h1)

    assert r1.status_code == 200 and r1.json()["reactionRevision"] == 1
    assert r2.status_code == 200 and r2.json()["reactionRevision"] == 2
    assert r3.status_code == 200 and r3.json()["reactionRevision"] == 3

    revs = [ev[1]["reactionRevision"] for ev in emitted if ev[0] == "community:message:reacted"]
    assert revs == [1, 2, 3]

    hist = client.get("/api/communities/c_react/messages", headers=h1).json()["messages"]
    assert hist[0]["reactionRevision"] == 3
    assert hist[0]["reactions"] == {"👍": 2, "❤️": 1}
