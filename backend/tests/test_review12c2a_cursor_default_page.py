from __future__ import annotations

import uuid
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
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    db = TestingSession()

    def _override_get_db():
        try:
            yield db
        finally:
            pass

    fastapi_app.dependency_overrides[get_db] = _override_get_db
    try:
        with TestClient(fastapi_app) as client:
            yield db, client
    finally:
        fastapi_app.dependency_overrides.clear()
        db.close()
        engine.dispose()


def test_for_you_cursor_continuation_with_default_page_1_no_500(
    db_and_client: tuple[Session, TestClient],
):
    """Regression: omitting page=2 (default page=1) with a valid For You cursor must not crash with UnboundLocalError."""
    db, client = db_and_client
    user = User(
        id=f"u-{uuid.uuid4().hex[:8]}",
        email=f"r12c2a-{uuid.uuid4().hex[:6]}@dlink.test",
        collegeEmail=f"r12c2a-{uuid.uuid4().hex[:6]}@college.test",
        displayName="R12C2A Tester",
        handle=f"r12c2a_{uuid.uuid4().hex[:6]}",
        role=UserRole.STUDENT,
        onboardingCompleted=True,
    )
    db.add(user)
    now = datetime.now(timezone.utc)
    for i in range(25):
        db.add(
            Post(
                id=f"r12c2a-p-{i:02d}",
                authorId=user.id,
                category="General",
                content=f"REVIEW-12C.2A pagination test post #{i}",
                isAnonymous=False,
                imageUrls=[],
                tags=["campus"],
                isAnnouncement=False,
                moderationStatus=ModerationStatus.PUBLISHED,
                isArchived=False,
                isSharedToCampus=True,
                createdAt=now - timedelta(minutes=i),
                updatedAt=now - timedelta(minutes=i),
            )
        )
    db.commit()

    token = sign_auth_token(user_id=user.id, role=user.role)
    headers = {"Authorization": f"Bearer {token}"}

    r1 = client.get("/api/posts?filter=for_you&limit=10&compact=1", headers=headers)
    assert r1.status_code == 200, r1.text
    j1 = r1.json()
    assert len(j1["posts"]) == 10
    cursor = j1.get("cursor")
    assert cursor, "Expected page 1 cursor for 25 seeded posts"

    # Intentionally omit page=2 so FastAPI defaults page=1
    r2 = client.get(f"/api/posts?filter=for_you&limit=10&compact=1&cursor={cursor}", headers=headers)
    assert r2.status_code == 200, r2.text
    j2 = r2.json()
    assert len(j2["posts"]) == 10
    assert j2["highlights"] == []

    ids1 = {p["id"] for p in j1["posts"]}
    ids2 = {p["id"] for p in j2["posts"]}
    assert ids1.isdisjoint(ids2), f"Duplicate posts across cursor pages: {ids1 & ids2}"
