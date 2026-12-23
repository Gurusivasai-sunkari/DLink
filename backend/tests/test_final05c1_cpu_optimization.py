"""Permanent regression tests for FINAL-05C.1 tuple-projected CPU optimizations."""

from __future__ import annotations

from collections.abc import Generator
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.main import fastapi_app
from app.models import (
    Comment,
    CommentLike,
    Community,
    CommunityCategory,
    CommunityMember,
    ModerationStatus,
    Post,
    PostReaction,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token


@pytest.fixture()
def c1_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "final05c1-cpu-opt-secret-32chars!!")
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


def test_batch_feed_matches_single_post_detail_and_preserves_anonymity(c1_env) -> None:
    TestingSession, client = c1_env
    now = datetime(2026, 12, 23, 6, 0, 0, tzinfo=timezone.utc)
    with TestingSession() as db:
        u1 = User(id="u1", email="u1@srmap.edu.in", displayName="Viewer", handle="@u1", department="CSE", role=UserRole.STUDENT, onboardingCompleted=True)
        u2 = User(id="u2", email="u2@srmap.edu.in", displayName="Author", handle="@u2", department="ECE", role=UserRole.STUDENT, onboardingCompleted=True)
        comm = Community(id="c1", name="Hub", description="d", category=CommunityCategory.CLUB, visibility="PUBLIC", purpose="p")
        p1 = Post(id="p1", communityId="c1", category="OPINION", isAnonymous=False, authorId="u2", content="Named post", tags=["coding"], isSharedToCampus=True, moderationStatus=ModerationStatus.PUBLISHED, createdAt=now)
        p2 = Post(id="p2", communityId="c1", category="CONFESSION", isAnonymous=True, confessionTargetName="Library", authorId="u2", content="Anon post", tags=["events"], isSharedToCampus=True, moderationStatus=ModerationStatus.PUBLISHED, createdAt=now - timedelta(minutes=1))
        c1 = Comment(id="c1", postId="p1", authorId="u2", isAnonymous=False, content="Top comment", moderationStatus=ModerationStatus.PUBLISHED, createdAt=now)
        c2 = Comment(id="c2", postId="p1", parentId="c1", authorId="u1", isAnonymous=True, content="Anon reply", moderationStatus=ModerationStatus.PUBLISHED, createdAt=now + timedelta(seconds=5))
        c_mod = Comment(id="c3", postId="p1", authorId="u2", isAnonymous=False, content="Moderated", moderationStatus=ModerationStatus.REMOVED, createdAt=now)
        rx1 = PostReaction(id="rx1", postId="p1", userId="u2", type="HEART", createdAt=now)
        lk1 = CommentLike(id="lk1", commentId="c1", userId="u1", createdAt=now)
        db.add_all([u1, u2, comm, CommunityMember(id="m1", userId="u1", communityId="c1", role="MEMBER", status="JOINED"), p1, p2, c1, c2, c_mod, rx1, lk1])
        db.commit()

    tok = sign_auth_token("u1", UserRole.STUDENT)
    hdrs = {"Authorization": f"Bearer {tok}"}

    feed_r = client.get("/api/posts?filter=latest&page=1&limit=20", headers=hdrs)
    detail_r = client.get("/api/posts/p1", headers=hdrs)
    assert feed_r.status_code == 200
    assert detail_r.status_code == 200

    posts = feed_r.json()["posts"]
    assert [p["id"] for p in posts] == ["p1", "p2"]
    feed_p1 = posts[0]
    detail_p1 = detail_r.json()["post"]

    assert feed_p1["reactions"] == detail_p1["reactions"] == [{"userId": "u2", "type": "HEART"}]
    assert feed_p1["comments"] == detail_p1["comments"]
    assert len(feed_p1["comments"]) == 1
    assert feed_p1["comments"][0]["likes"] == 1
    assert feed_p1["comments"][0]["likedByMe"] is True
    assert feed_p1["comments"][0]["replies"][0]["author"] is None
    assert posts[1]["author"] is None
    assert posts[1]["confessionTargetName"] == "Library"
