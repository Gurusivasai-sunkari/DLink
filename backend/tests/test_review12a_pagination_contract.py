"""REVIEW-12A P01: Pagination contract, error codes, and 50k continuation bound tests."""
from __future__ import annotations

from datetime import datetime, timezone

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.routes import posts as posts_routes
from app.database.session import Base, get_db
from app.main import fastapi_app as app
from app.models import ModerationStatus, Post, User, UserRole
from app.security.jwt import AuthPayload
from app.security.rbac import get_current_user
from app.services.feed_session import (
    _MAX_CONTINUATION_OFFSET,
    decode_cursor,
    encode_keyset_cursor,
    feed_session_store,
    make_scope_key,
)


def _setup_isolated_client():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    db = TestingSession()
    user = User(
        id="u_p01_student",
        registrationNumber="22P01001",
        collegeEmail="p01@example.edu",
        email="p01@gmail.com",
        displayName="P01 Student",
        handle="p01_student",
        department="CSE",
        year="3rd",
        role=UserRole.STUDENT,
        onboardingCompleted=True,
    )
    db.add(user)
    db.commit()

    def _override_db():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()

    def _override_auth():
        return AuthPayload(
            user_id=user.id,
            role=user.role,
            session_id="sess_p01",
        )

    old_overrides = dict(app.dependency_overrides)
    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_current_user] = _override_auth
    headers = {"Authorization": "Bearer test-token-p01"}
    client = TestClient(app)

    def _cleanup():
        app.dependency_overrides.clear()
        app.dependency_overrides.update(old_overrides)
        db.close()
        engine.dispose()
        feed_session_store.clear()

    return client, db, user, headers, _cleanup


def test_p01_continuation_bound_consistent_at_50000() -> None:
    """Generator and decoder agree strictly on _MAX_CONTINUATION_OFFSET."""
    now = datetime(2026, 12, 29, 12, 0, 0, 123456, tzinfo=timezone.utc)
    scope = make_scope_key(filter_norm="for_you", community_id=None, category=None, tag_slug=None)

    cur_ok = encode_keyset_cursor(
        session_id="sid123",
        user_id="u1",
        scope_key=scope,
        offset=_MAX_CONTINUATION_OFFSET,
        anchor_created_at=now,
        anchor_post_id="p_at_limit",
    )
    assert cur_ok is not None
    assert decode_cursor(cur_ok, user_id="u1", expected_scope_key=scope) == ("sid123", _MAX_CONTINUATION_OFFSET)

    cur_over = encode_keyset_cursor(
        session_id="sid123",
        user_id="u1",
        scope_key=scope,
        offset=_MAX_CONTINUATION_OFFSET + 1,
        anchor_created_at=now,
        anchor_post_id="p_over_limit",
    )
    assert cur_over is None


def test_p01_invalid_cursor_returns_400_feed_cursor_invalid() -> None:
    """Malformed/tampered cursor MUST return 400 with X-DLink-Error-Code: FEED_CURSOR_INVALID."""
    client, _db, _user, headers, cleanup = _setup_isolated_client()
    try:
        r = client.get("/api/posts?filter=for_you&cursor=not_a_valid_cursor", headers=headers)
        assert r.status_code == 400, r.text
        assert r.headers.get("x-dlink-error-code") == "FEED_CURSOR_INVALID"
    finally:
        cleanup()


def test_p01_expired_legacy_cursor_admission_busy_returns_503() -> None:
    """When heavy semaphore is exhausted on an expired legacy cursor, return 503 FEED_CAPACITY_BUSY."""
    client, db, user, headers, cleanup = _setup_isolated_client()
    acquired = 0
    try:
        scope = make_scope_key(filter_norm="for_you", community_id=None, category=None, tag_slug=None)
        snap = feed_session_store.create(
            db,
            user_id=user.id,
            scope_key=scope,
            ordered_post_ids=[f"p{i}" for i in range(200)],
        )
        expired_cursor = feed_session_store.next_cursor(snap, 200, allow_continuation=True)
        assert expired_cursor is not None
        feed_session_store.clear()

        while posts_routes._HEAVY_FEED_SEMAPHORE.acquire(blocking=False):
            acquired += 1
        r = client.get(f"/api/posts?filter=for_you&page=11&cursor={expired_cursor}", headers=headers)
        assert r.status_code == 503, r.text
        assert r.headers.get("x-dlink-error-code") == "FEED_CAPACITY_BUSY"
        assert r.headers.get("retry-after") == "1"
    finally:
        for _ in range(acquired):
            posts_routes._HEAVY_FEED_SEMAPHORE.release()
        cleanup()


def test_p01_expired_legacy_deep_cursor_returns_409_feed_session_expired() -> None:
    """Expired legacy deep cursor (start >= 200) returns 409 FEED_SESSION_EXPIRED."""
    client, db, user, headers, cleanup = _setup_isolated_client()
    try:
        db.add(Post(authorId=user.id, category="general", content="hello", moderationStatus=ModerationStatus.PUBLISHED))
        db.commit()

        scope = make_scope_key(filter_norm="for_you", community_id=None, category=None, tag_slug=None)
        snap = feed_session_store.create(
            db,
            user_id=user.id,
            scope_key=scope,
            ordered_post_ids=[f"p{i}" for i in range(200)],
        )
        expired_cursor = feed_session_store.next_cursor(snap, 200, allow_continuation=True)
        assert expired_cursor is not None
        feed_session_store.clear()

        r = client.get(f"/api/posts?filter=for_you&page=11&cursor={expired_cursor}", headers=headers)
        assert r.status_code == 409, r.text
        assert r.headers.get("x-dlink-error-code") == "FEED_SESSION_EXPIRED"
    finally:
        cleanup()
