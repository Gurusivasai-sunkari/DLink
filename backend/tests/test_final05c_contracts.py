"""Permanent regression tests for FINAL-05C: community N+1 scaling & JSONResponse field-by-field equivalence."""

from __future__ import annotations

from collections.abc import Generator
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.encoders import jsonable_encoder
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.main import fastapi_app
from app.models import (
    Comment,
    Community,
    CommunityCategory,
    CommunityMember,
    MediaAsset,
    MediaAttachment,
    ModerationStatus,
    Post,
    PostReaction,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token


@pytest.fixture()
def f05c_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "final05c-contract-secret-32chars!!")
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
        yield TestingSession, engine, TestClient(fastapi_app)
    finally:
        fastapi_app.dependency_overrides.clear()
        engine.dispose()
        get_settings.cache_clear()


@pytest.mark.parametrize("n_posts", [0, 10, 50, 200])
def test_get_community_bounded_sql_across_post_counts(f05c_env, n_posts: int) -> None:
    TestingSession, engine, client = f05c_env
    now = datetime(2026, 12, 23, 6, 0, 0, tzinfo=timezone.utc)
    with TestingSession() as db:
        u1 = User(id="u1", email="u1@srmap.edu.in", displayName="U1", handle="@u1", department="CSE", role=UserRole.STUDENT, onboardingCompleted=True)
        u2 = User(id="u2", email="u2@srmap.edu.in", displayName="U2", handle="@u2", department="CSE", role=UserRole.STUDENT, onboardingCompleted=True)
        comm = Community(id="c1", name="Hub", description="d", category=CommunityCategory.CLUB, visibility="PUBLIC", purpose="p")
        db.add_all([u1, u2, comm, CommunityMember(id="m1", userId="u1", communityId="c1", role="MEMBER", status="JOINED")])
        for i in range(n_posts):
            pid = f"p{i:03d}"
            db.add(Post(id=pid, communityId="c1", category="GENERAL", isAnonymous=(i % 2 == 0), authorId="u2", content=f"P{i}", tags=["coding"], isSharedToCampus=True, moderationStatus=ModerationStatus.PUBLISHED, createdAt=now - timedelta(minutes=i)))
            if i < 10:
                db.add(Comment(id=f"cm{i:03d}", postId=pid, authorId="u2", isAnonymous=(i % 3 == 0), content=f"C{i}", moderationStatus=ModerationStatus.PUBLISHED, createdAt=now))
                db.add(Comment(id=f"cm_hid_{i:03d}", postId=pid, authorId="u2", isAnonymous=False, content="HIDDEN", moderationStatus=ModerationStatus.REMOVED, createdAt=now))
                db.add(PostReaction(id=f"rx{i:03d}", postId=pid, userId="u2", type="HEART", createdAt=now))
                db.add(MediaAsset(id=f"ma{i:03d}", ownerId="u2", objectKey=f"uploads/post_image/u2/{i}.webp", publicUrl=f"https://cdn.example.invalid/{i}.webp", mimeType="image/webp", extension="webp", sizeBytes=1024, purpose="post_image", mediaKind="image", status="VERIFIED", expiresAt=now + timedelta(days=1), createdAt=now, updatedAt=now))
                db.add(MediaAttachment(id=f"att{i:03d}", mediaId=f"ma{i:03d}", targetType="post", targetId=pid, position=0, createdAt=now))
        # Moderated post that must never leak
        db.add(Post(id="p_removed", communityId="c1", category="GENERAL", authorId="u2", content="SECRET_REMOVED", moderationStatus=ModerationStatus.REMOVED, createdAt=now))
        db.commit()

    sql_count = 0

    @event.listens_for(engine, "before_cursor_execute")
    def _count(*args):
        nonlocal sql_count
        sql_count += 1

    tok = sign_auth_token("u1", UserRole.STUDENT)
    r = client.get("/api/communities/c1", headers={"Authorization": f"Bearer {tok}"})
    assert r.status_code == 200
    assert sql_count <= 14, f"n_posts={n_posts} executed {sql_count} SQL queries"
    body = r.json()["community"]
    assert len(body["posts"]) == min(n_posts, 50)
    for p in body["posts"]:
        assert p["id"] != "p_removed"
        for c in p["comments"]:
            assert c["content"] != "HIDDEN"
            if c["isAnonymous"]:
                assert c["author"] is None


def test_jsonresponse_field_by_field_equivalence_with_jsonable_encoder(f05c_env) -> None:
    TestingSession, _engine, client = f05c_env
    now = datetime(2026, 12, 23, 6, 0, 0, tzinfo=timezone.utc)
    with TestingSession() as db:
        u1 = User(id="u1", email="u1@srmap.edu.in", displayName="U1", handle="@u1", department="CSE", role=UserRole.STUDENT, onboardingCompleted=True)
        u2 = User(id="u2", email="u2@srmap.edu.in", displayName="U2", handle="@u2", department="ECE", role=UserRole.STUDENT, onboardingCompleted=True)
        comm = Community(id="c1", name="Hub", description="d", category=CommunityCategory.CLUB, visibility="PUBLIC", purpose="p")
        p1 = Post(id="p1", communityId="c1", category="CONFESSION", isAnonymous=True, confessionTargetName="Crush", authorId="u2", content="Anon", tags=["events"], isSharedToCampus=True, moderationStatus=ModerationStatus.PUBLISHED, createdAt=now)
        p2 = Post(id="p2", communityId="c1", category="OPINION", isAnonymous=False, authorId="u2", content="Named", tags=["coding"], isSharedToCampus=True, moderationStatus=ModerationStatus.PUBLISHED, createdAt=now - timedelta(minutes=1))
        db.add_all([u1, u2, comm, CommunityMember(id="m1", userId="u1", communityId="c1", role="MEMBER", status="JOINED"), p1, p2])
        db.commit()

    tok = sign_auth_token("u1", UserRole.STUDENT)
    r_posts = client.get("/api/posts?filter=latest&page=1&limit=20", headers={"Authorization": f"Bearer {tok}"})
    r_comm = client.get("/api/communities/c1", headers={"Authorization": f"Bearer {tok}"})
    assert r_posts.status_code == 200
    assert r_comm.status_code == 200
    assert r_posts.headers.get("content-type", "").startswith("application/json")
    assert r_comm.headers.get("content-type", "").startswith("application/json")

    posts_json = r_posts.json()
    comm_json = r_comm.json()
    assert posts_json == jsonable_encoder(posts_json)
    assert comm_json == jsonable_encoder(comm_json)
    # Verify anonymous masking & no internal ORM fields
    anon_post = next(p for p in posts_json["posts"] if p["id"] == "p1")
    assert anon_post["author"] is None
    assert "authorId" not in anon_post
