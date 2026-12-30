from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.main import fastapi_app
from app.middleware.rate_limit import auth_rate_limiter, content_write_rate_limiter
from app.models import ModerationStatus, Post, User, UserRole
from app.security.jwt import sign_auth_token
from app.services import feed_cache
from app.api.routes import posts as posts_route
from app.services.feed_session import feed_session_store


@pytest.fixture(autouse=True)
def _test_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-key-at-least-32-chars")
    monkeypatch.setenv("ENVIRONMENT", "test")
    get_settings.cache_clear()
    auth_rate_limiter._hits.clear()
    content_write_rate_limiter._hits.clear()
    feed_session_store.clear()
    feed_cache.clear_fragment_caches()
    yield
    feed_session_store.clear()
    feed_cache.clear_fragment_caches()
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


def _seed_user(db: Session, uid: str) -> tuple[User, dict[str, str]]:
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
        role=UserRole.STUDENT,
        onboardingCompleted=True,
    )
    db.add(u)
    db.commit()
    token = sign_auth_token(u.id, u.role)
    return u, {"Authorization": f"Bearer {token}"}


def _seed_posts(db: Session, author_id: str, count: int) -> None:
    base = datetime(2026, 12, 1, tzinfo=timezone.utc)
    posts = [
        Post(
            id=f"r3p-{i:04d}",
            authorId=author_id,
            title=f"Post {i}",
            content=f"Content {i}",
            category="General",
            moderationStatus=ModerationStatus.PUBLISHED,
            createdAt=base - timedelta(seconds=i),
        )
        for i in range(count)
    ]
    db.add_all(posts)
    db.commit()


def test_p07_200_id_snapshot_stops_cleanly_at_200(db_and_client):
    db, client = db_and_client
    u, h = _seed_user(db, "p07u200")
    _seed_posts(db, u.id, 200)

    seen: list[str] = []
    cursor = None
    for page in range(1, 15):
        params = {"filter": "for_you", "limit": 20, "page": page}
        if cursor:
            params["cursor"] = cursor
        res = client.get("/api/posts", params=params, headers=h)
        assert res.status_code == 200
        body = res.json()
        seen.extend(p["id"] for p in body["posts"])
        cursor = body.get("cursor")
        if not body.get("hasMore"):
            assert cursor is None
            break

    assert len(seen) == 200
    assert len(set(seen)) == 200


def test_p07_200_id_continuation_returns_all_225_posts_without_duplicates(db_and_client):
    db, client = db_and_client
    u, h = _seed_user(db, "p07u225")
    _seed_posts(db, u.id, 225)

    seen: list[str] = []
    cursor = None
    reached_continuation = False
    for page in range(1, 20):
        params = {"filter": "for_you", "limit": 20, "page": page}
        if cursor:
            params["cursor"] = cursor
        res = client.get("/api/posts", params=params, headers=h)
        assert res.status_code == 200
        body = res.json()
        if page == 10:
            # At offset 200 with 225 eligible posts, server MUST issue a continuation cursor.
            assert body["hasMore"] is True
            assert isinstance(body.get("cursor"), str) and body["cursor"]
            reached_continuation = True
        seen.extend(p["id"] for p in body["posts"])
        cursor = body.get("cursor")
        if not body.get("hasMore"):
            assert cursor is None
            break

    assert reached_continuation is True
    assert len(seen) == 225
    assert len(set(seen)) == 225


def test_p08_expired_cursor_respects_heavy_feed_gate_and_releases_permit(db_and_client):
    """Updated for REVIEW-12A P01 contract:
    - Malformed/invalid cursors return 400 FEED_CURSOR_INVALID without entering the heavy gate.
    - Valid signed cursors whose backing session expired respect the heavy gate:
      503 FEED_CAPACITY_BUSY (+ Retry-After: 1) when exhausted, 200 with full permit release when available.
    """
    from app.services.feed_session import feed_session_store, make_scope_key

    db, client = db_and_client
    u, h = _seed_user(db, "p08u1")
    _seed_posts(db, u.id, 25)

    # 1. Malformed cursor is rejected immediately as 400 FEED_CURSOR_INVALID.
    res_invalid = client.get(
        "/api/posts",
        params={"filter": "for_you", "limit": 20, "cursor": "expired-or-invalid-cursor"},
        headers=h,
    )
    assert res_invalid.status_code == 400
    assert res_invalid.headers.get("x-dlink-error-code") == "FEED_CURSOR_INVALID"

    # 2. Construct a validly signed cursor whose backing session has expired.
    scope = make_scope_key(filter_norm="for_you", community_id=None, category=None, tag_slug=None)
    snap = feed_session_store.create(
        db,
        user_id=u.id,
        scope_key=scope,
        ordered_post_ids=[f"p{i}" for i in range(25)],
    )
    expired_cursor = feed_session_store.next_cursor(snap, 20, allow_continuation=True)
    assert expired_cursor is not None
    feed_session_store.clear()

    gate = posts_route._HEAVY_FEED_SEMAPHORE
    # Exhaust all permits in the heavy-feed gate to prove expired cursor cannot bypass admission.
    acquired = 0
    while gate.acquire(blocking=False):
        acquired += 1
    try:
        res_busy = client.get(
            "/api/posts",
            params={"filter": "for_you", "limit": 20, "cursor": expired_cursor},
            headers=h,
        )
        assert res_busy.status_code == 503
        assert res_busy.headers.get("x-dlink-error-code") == "FEED_CAPACITY_BUSY"
        assert res_busy.headers.get("retry-after") == "1"
    finally:
        for _ in range(acquired):
            gate.release()

    # With capacity available, expired cursor fallback succeeds and releases its permit cleanly.
    res_ok = client.get(
        "/api/posts",
        params={"filter": "for_you", "limit": 20, "cursor": expired_cursor},
        headers=h,
    )
    assert res_ok.status_code == 200
    re_acquired = 0
    while gate.acquire(blocking=False):
        re_acquired += 1
    for _ in range(re_acquired):
        gate.release()
    assert re_acquired == acquired


def test_p12_archive_endpoint_emits_monotonic_archive_version(db_and_client, monkeypatch):
    db, client = db_and_client
    u, h = _seed_user(db, "p12u1")
    _seed_posts(db, u.id, 1)

    emitted: list[tuple[str, dict]] = []
    monkeypatch.setattr(
        "app.api.routes.posts.emit_realtime_sync",
        lambda event, payload, rooms=None: emitted.append((event, payload)),
    )

    r1 = client.patch("/api/posts/r3p-0000/archive?isArchived=true", headers=h)
    r2 = client.patch("/api/posts/r3p-0000/archive?isArchived=false", headers=h)
    assert r1.status_code == 200 and r2.status_code == 200
    v1 = r1.json()["version"]
    v2 = r2.json()["version"]
    assert v2 > v1
    assert [e[1]["version"] for e in emitted if e[0] == "post:archived"] == [v1, v2]
