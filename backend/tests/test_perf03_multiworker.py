"""Regression tests for PERFORMANCE-03 multi-worker correctness and safety."""
from __future__ import annotations

import json
import os
from unittest.mock import MagicMock, patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.main import fastapi_app
from app.models import ModerationStatus, Post, User, UserRole
from app.security.jwt import sign_auth_token
from app.services.feed_session import decode_cursor, feed_session_store, make_scope_key


@pytest.fixture()
def test_db(tmp_path):
    os.environ.setdefault("ENVIRONMENT", "test")
    db_file = tmp_path / "perf03_test.sqlite3"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    session = TestingSessionLocal()

    def _override_get_db():
        s = TestingSessionLocal()
        try:
            yield s
        finally:
            s.close()

    fastapi_app.dependency_overrides[get_db] = _override_get_db
    try:
        yield session
    finally:
        session.close()
        fastapi_app.dependency_overrides.pop(get_db, None)
        engine.dispose()


def _make_user(db, uid: str) -> User:
    u = User(
        id=uid,
        email=f"{uid}@test.local",
        collegeEmail=f"{uid}@srmap.edu.in",
        registrationNumber=f"AP23{uid.upper()}",
        displayName=f"User {uid}",
        handle=f"@{uid}",
        role=UserRole.STUDENT,
        department="CSE",
        semester="Sem 5",
        year="3 Year",
        interests=["campus"],
        onboardingCompleted=True,
        isSuspended=False,
        tokenVersion=0,
    )
    db.add(u)
    return u


def _auth_header(user: User) -> dict[str, str]:
    return {"Authorization": f"Bearer {sign_auth_token(user.id, user.role)}"}


def test_feed_session_cross_worker_redis_sharing(test_db):
    """Simulate Worker 1 creating a session and Worker 2 reading it via shared Redis."""
    fake_kv: dict[str, str] = {}
    mock_redis = MagicMock()
    mock_redis.set.side_effect = lambda k, v, ex=None: fake_kv.__setitem__(k, v)
    mock_redis.get.side_effect = lambda k: fake_kv.get(k)

    scope = make_scope_key(filter_norm="for_you", community_id=None, category=None, tag_slug=None)
    ordered = [f"post-{i}" for i in range(40)]

    with patch("app.services.feed_session.get_redis_client", return_value=mock_redis):
        # Worker 1 creates session
        snap_w1 = feed_session_store.create(test_db, user_id="u_cross", scope_key=scope, ordered_post_ids=ordered)
        cursor_p2 = feed_session_store.next_cursor(snap_w1, 20)
        assert cursor_p2 is not None

        # Clear process-local store to prove Worker 2 cannot rely on Worker 1 memory
        feed_session_store.clear()

        # Worker 2 decodes cursor and retrieves exact same session from Redis
        decoded = decode_cursor(cursor_p2, user_id="u_cross", expected_scope_key=scope)
        assert decoded == (snap_w1.session_id, 20)
        snap_w2 = feed_session_store.get(test_db, session_id=decoded[0], user_id="u_cross", scope_key=scope)
        assert snap_w2 is not None
        assert snap_w2.ordered_post_ids == tuple(ordered)

        # Foreign viewer is rejected even with valid Redis entry
        assert feed_session_store.get(test_db, session_id=decoded[0], user_id="u_other", scope_key=scope) is None

    # Verify Redis payload stores ONLY minimal IDs, never private post content
    assert len(fake_kv) == 1
    stored_obj = json.loads(next(iter(fake_kv.values())))
    assert set(stored_obj.keys()) == {"u", "s", "ids"}


def test_feed_session_redis_failure_falls_back_gracefully(test_db):
    """If Redis throws during create/get, in-process fallback prevents 500s."""
    broken_redis = MagicMock()
    broken_redis.set.side_effect = RuntimeError("redis connection lost")
    broken_redis.get.side_effect = RuntimeError("redis connection lost")

    scope = make_scope_key(filter_norm="for_you", community_id=None, category=None, tag_slug=None)
    with patch("app.services.feed_session.get_redis_client", return_value=broken_redis):
        snap = feed_session_store.create(test_db, user_id="u_fb", scope_key=scope, ordered_post_ids=["a", "b"])
        got = feed_session_store.get(test_db, session_id=snap.session_id, user_id="u_fb", scope_key=scope)
        assert got is not None and got.ordered_post_ids == ("a", "b")


def test_reaction_version_uses_redis_atomic_counter_when_enabled(test_db):
    """Two independent workers sharing Redis produce strictly increasing reaction versions."""
    from app.api.routes.posts import _next_reaction_version

    counter = {"v": 0}
    mock_redis = MagicMock()

    def _incr(key):
        counter["v"] += 1
        return counter["v"]

    mock_redis.incr.side_effect = _incr
    with patch("app.integrations.redis_client.get_redis_client", return_value=mock_redis):
        v1 = _next_reaction_version("p_multi_rx")
        v2 = _next_reaction_version("p_multi_rx")
        assert v2 > v1
        assert (v2 & 0x3FF) == 2


def test_cursor_page_bypasses_heavy_feed_admission_gate(test_db):
    """Cursor page 2+ on for_you skips the heavy ranking gate and returns 200 without a lease."""
    feed_session_store.clear()
    u = _make_user(test_db, "p3_cur_gate")
    for i in range(10):
        test_db.add(
            Post(
                id=f"p3-cg-{i:02d}",
                authorId=u.id,
                category="campus_voice",
                content=f"Cursor gate post {i}",
                moderationStatus=ModerationStatus.PUBLISHED,
            )
        )
    test_db.commit()

    client = TestClient(fastapi_app)
    r1 = client.get("/api/posts?filter=for_you&page=1&limit=5&compact=true", headers=_auth_header(u))
    assert r1.status_code == 200
    cur = r1.json()["cursor"]
    r2 = client.get(
        f"/api/posts?filter=for_you&page=2&limit=5&compact=true&cursor={cur}",
        headers=_auth_header(u),
    )
    assert r2.status_code == 200
    assert len(r2.json()["posts"]) == 5
    assert r2.json()["responseVersion"] == 2
