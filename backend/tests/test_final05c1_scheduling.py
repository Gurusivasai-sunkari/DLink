"""Permanent regression tests for FINAL-05C.1 heavy-feed gate and chat protection."""

from __future__ import annotations

from collections.abc import Generator
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.routes import posts as posts_mod
from app.core.config import get_settings
from app.database.session import Base, get_db
from app.main import fastapi_app
from app.models import Community, CommunityCategory, CommunityMember, ModerationStatus, Post, User, UserRole
from app.security.jwt import sign_auth_token


@pytest.fixture()
def sched_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "final05c1-sched-secret-32chars!!")
    monkeypatch.setenv("ENVIRONMENT", "test")
    get_settings.cache_clear()

    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False)

    def _override_db() -> Generator[Session, None, None]:
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    fastapi_app.dependency_overrides[get_db] = _override_db
    try:
        yield TestingSession, TestClient(fastapi_app)
    finally:
        fastapi_app.dependency_overrides.clear()
        engine.dispose()
        get_settings.cache_clear()


def test_heavy_feed_gate_protects_chat_and_latest_when_saturated(sched_env, monkeypatch: pytest.MonkeyPatch) -> None:
    TestingSession, client = sched_env
    now = datetime(2026, 12, 23, 6, 0, 0, tzinfo=timezone.utc)
    with TestingSession() as db:
        u1 = User(id="u1", email="u1@srmap.edu.in", displayName="U1", handle="@u1", department="CSE", role=UserRole.STUDENT, onboardingCompleted=True)
        comm = Community(id="c1", name="Hub", description="d", category=CommunityCategory.CLUB, visibility="PUBLIC", purpose="p")
        db.add_all([u1, comm, CommunityMember(id="m1", userId="u1", communityId="c1", role="MEMBER", status="JOINED")])
        db.add(Post(id="p1", communityId="c1", category="GENERAL", authorId="u1", content="Hello", isSharedToCampus=True, moderationStatus=ModerationStatus.PUBLISHED, createdAt=now))
        db.commit()

    tok = sign_auth_token("u1", UserRole.STUDENT)
    hdrs = {"Authorization": f"Bearer {tok}"}

    class _SaturatedGate:
        def acquire(self, timeout: float = 0.0) -> bool:
            return False

        def release(self) -> None:
            pass

    monkeypatch.setattr(posts_mod, "_HEAVY_FEED_SEMAPHORE", _SaturatedGate())
    monkeypatch.setattr(posts_mod, "_HEAVY_FEED_WAIT_SECONDS", 0.01)

    # Heavy For You feed fails fast with 503 Retry-After: 1
    r_fy = client.get("/api/posts?filter=for-you&page=1&limit=20", headers=hdrs)
    assert r_fy.status_code == 503
    assert r_fy.headers.get("retry-after") == "1"

    # Lightweight endpoints remain completely unaffected
    assert client.get("/api/posts?filter=latest&page=1&limit=20", headers=hdrs).status_code == 200
    assert client.get("/api/users/notifications", headers=hdrs).status_code == 200
    assert client.post(
        "/api/communities/c1/messages",
        headers=hdrs,
        json={"text": "Protected chat", "isAnonymous": False, "clientMessageId": "prot-05c1-0001"},
    ).status_code == 201
