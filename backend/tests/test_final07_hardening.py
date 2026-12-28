"""FINAL-07 permanent regression tests for auth join, profile N+1 fixes, poll query, and chat reply realtime."""
from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.main import fastapi_app
from app.models import (
    Comment,
    Community,
    CommunityCategory,
    CommunityMember,
    ModerationStatus,
    PollVote,
    Post,
    PostReaction,
    User,
    UserRole,
    UserSession,
)
from app.security.jwt import sign_auth_token


@pytest.fixture()
def final07_env(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "test")
    monkeypatch.setenv("JWT_SECRET", "final07-regression-secret-key-at-least-32-chars")
    monkeypatch.setenv("REQUIRE_SESSION_CLAIMS", "true")
    get_settings.cache_clear()

    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)

    def _override_db():
        db = SessionLocal()
        try:
            yield db
        finally:
            db.close()

    fastapi_app.dependency_overrides[get_db] = _override_db
    try:
        with TestClient(fastapi_app) as client:
            yield client, engine, SessionLocal
    finally:
        fastapi_app.dependency_overrides.pop(get_db, None)
        engine.dispose()
        get_settings.cache_clear()


def _make_user_and_token(db, role: UserRole = UserRole.STUDENT, suffix: str = "1", *, token_version: int = 0):
    u = User(
        id=f"u-f07-reg-{suffix}",
        email=f"reg{suffix}@gmail.com",
        collegeEmail=f"reg{suffix}@srmap.edu.in",
        registrationNumber=f"AP23REG{suffix.upper()}",
        displayName=f"Reg User {suffix}",
        handle=f"@reguser{suffix}",
        role=role,
        department="CSE",
        year="3rd Year",
        semester="Sem 5",
        onboardingCompleted=True,
        isSuspended=False,
        discoverable=True,
        tokenVersion=token_version,
    )
    db.add(u)
    sid = f"sid-reg-{uuid.uuid4().hex[:16]}"
    db.add(
        UserSession(
            id=sid,
            userId=u.id,
            expiresAt=datetime.now(timezone.utc) + timedelta(hours=2),
            revokedAt=None,
        )
    )
    db.commit()
    token = sign_auth_token(u.id, role, token_version=token_version, session_id=sid)
    return u, sid, token


def test_rbac_single_query_session_auth_lifecycle(final07_env):
    client, engine, SessionLocal = final07_env
    with SessionLocal() as db:
        u, sid, token = _make_user_and_token(db, suffix="auth1")
        legacy_tok = sign_auth_token(u.id, UserRole.STUDENT)

    # Valid session-bound token executes exactly 1 SQL query for auth/me
    qcount = 0

    def _count(_conn, _cur, _stmt, _params, _ctx, _exec):
        nonlocal qcount
        qcount += 1

    event.listen(engine, "before_cursor_execute", _count)
    try:
        r = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
        assert r.status_code == 200
        assert r.json()["user"]["id"] == u.id
        assert qcount == 1, f"Expected 1 LEFT OUTER JOIN auth query, got {qcount}"
    finally:
        event.remove(engine, "before_cursor_execute", _count)

    # Missing session claims rejected when REQUIRE_SESSION_CLAIMS=true
    r_leg = client.get("/api/auth/me", headers={"Authorization": f"Bearer {legacy_tok}"})
    assert r_leg.status_code == 401

    # Revoked session rejected
    with SessionLocal() as db:
        s = db.get(UserSession, sid)
        s.revokedAt = datetime.now(timezone.utc)
        db.commit()
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code == 401

    # Expired session rejected
    with SessionLocal() as db:
        s = db.get(UserSession, sid)
        s.revokedAt = None
        s.expiresAt = datetime.now(timezone.utc) - timedelta(seconds=5)
        db.commit()
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code == 401

    # tokenVersion mismatch rejected
    with SessionLocal() as db:
        s = db.get(UserSession, sid)
        s.expiresAt = datetime.now(timezone.utc) + timedelta(hours=2)
        db_u = db.get(User, u.id)
        db_u.tokenVersion = 1
        db.commit()
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code == 401


def test_profile_posts_no_n_plus_one_and_poll_aggregation(final07_env):
    client, engine, SessionLocal = final07_env
    with SessionLocal() as db:
        owner, _, owner_tok = _make_user_and_token(db, suffix="prof1")
        viewer, _, viewer_tok = _make_user_and_token(db, suffix="prof2")
        for i in range(6):
            is_anon = i == 0
            p = Post(
                id=f"p-prof-{i}",
                authorId=owner.id,
                category="confession" if is_anon else "campus_voice",
                confessionTargetName="Someone" if is_anon else None,
                isAnonymous=is_anon,
                isSharedToCampus=True,
                content=f"Profile post {i}",
                pollJson={
                    "question": "Pick one",
                    "endsIn": "24h",
                    "options": [{"id": "a", "text": "A"}, {"id": "b", "text": "B"}],
                }
                if i == 1
                else None,
                moderationStatus=ModerationStatus.PUBLISHED,
            )
            db.add(p)
            db.flush()
            db.add(PostReaction(postId=p.id, userId=viewer.id, type="like"))
            db.add(Comment(postId=p.id, authorId=viewer.id, content=f"Comment {i}", moderationStatus=ModerationStatus.PUBLISHED))
            if i == 1:
                db.add(PollVote(postId=p.id, userId=owner.id, optionId="a"))
                db.add(PollVote(postId=p.id, userId=viewer.id, optionId="b"))
        db.commit()

    qcount = 0

    def _count(_conn, _cur, _stmt, _params, _ctx, _exec):
        nonlocal qcount
        qcount += 1

    event.listen(engine, "before_cursor_execute", _count)
    try:
        r_me = client.get("/api/users/me/posts?limit=20", headers={"Authorization": f"Bearer {owner_tok}"})
        assert r_me.status_code == 200
        assert qcount <= 10, f"Expected bounded batch queries on /me/posts, got {qcount}"
        me_posts = r_me.json()["posts"]
        assert "p-prof-0" in {p["id"] for p in me_posts}
        poll_post = next(p for p in me_posts if p["id"] == "p-prof-1")
        assert poll_post["poll"]["totalVotes"] == 2
        assert poll_post["poll"]["votedOptionId"] == "a"

        qcount = 0
        r_pub = client.get(f"/api/users/{owner.id}/public?limit=20", headers={"Authorization": f"Bearer {viewer_tok}"})
        assert r_pub.status_code == 200
        assert qcount <= 10, f"Expected bounded batch queries on /public, got {qcount}"
        pub_ids = {p["id"] for p in r_pub.json()["posts"]}
        assert "p-prof-0" not in pub_ids
        assert "p-prof-1" in pub_ids
    finally:
        event.remove(engine, "before_cursor_execute", _count)


def test_community_members_projection_and_reply_realtime_payload(final07_env):
    client, _engine, SessionLocal = final07_env
    with SessionLocal() as db:
        u1, _, t1 = _make_user_and_token(db, suffix="cm1")
        u2, _, _t2 = _make_user_and_token(db, suffix="cm2")
        comm = Community(
            id="c-f07-reg",
            name="Reg Community",
            description="Testing projection and replyTo",
            category=CommunityCategory.DEPARTMENT,
            visibility="PUBLIC",
            purpose="Testing",
            rules=["Be respectful"],
        )
        db.add(comm)
        db.add(CommunityMember(userId=u1.id, communityId=comm.id, status="JOINED"))
        db.add(CommunityMember(userId=u2.id, communityId=comm.id, status="JOINED"))
        db.commit()

    rm = client.get("/api/communities/c-f07-reg/members", headers={"Authorization": f"Bearer {t1}"})
    assert rm.status_code == 200
    members = rm.json()["members"]
    assert len(members) == 2
    assert {"id", "displayName", "handle", "department", "year", "role", "status", "joinedAt"} <= set(members[0].keys())

    emitted: list[tuple[str, dict]] = []

    def _capture_emit(event_name, payload, *, rooms):
        emitted.append((event_name, payload))

    with patch("app.api.routes.communities.emit_realtime_sync", side_effect=_capture_emit):
        r_parent = client.post(
            "/api/communities/c-f07-reg/messages",
            headers={"Authorization": f"Bearer {t1}"},
            json={"text": "Anonymous secret message", "isAnonymous": True},
        )
        assert r_parent.status_code == 201
        parent_id = r_parent.json()["id"]

        r_reply = client.post(
            "/api/communities/c-f07-reg/messages",
            headers={"Authorization": f"Bearer {t1}"},
            json={"text": "Replying to anon", "isAnonymous": False, "replyToId": parent_id},
        )
        assert r_reply.status_code == 201

    assert len(emitted) == 2
    assert emitted[0][0] == "community:message"
    assert emitted[0][1]["author"] is None
    assert emitted[1][1]["replyTo"] == {
        "id": parent_id,
        "authorLabel": "Anonymous Student",
        "text": "Anonymous secret message",
    }
