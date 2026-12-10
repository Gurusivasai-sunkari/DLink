from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.main import fastapi_app
from app.middleware.rate_limit import auth_rate_limiter, content_write_rate_limiter
from app.models import Comment, ModerationStatus, Post, PostReaction, User, UserRole
from app.security.jwt import sign_auth_token


@pytest.fixture(autouse=True)
def _p72_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "phase72-perf-test-jwt-secret-32chars!")
    monkeypatch.setenv("ENVIRONMENT", "test")
    auth_rate_limiter._hits.clear()
    content_write_rate_limiter._hits.clear()
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture()
def p72_db():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    Base.metadata.create_all(bind=engine)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    fastapi_app.dependency_overrides[get_db] = override_get_db
    db = TestingSessionLocal()
    try:
        yield db, engine
    finally:
        db.close()
        fastapi_app.dependency_overrides.clear()


def test_feed_pagination_stability_filters_and_query_bounds(p72_db):
    db, engine = p72_db
    student = User(
        id="p72-u1",
        email="p72@gmail.com",
        displayName="PerfStudent",
        handle="@perfstudent",
        role=UserRole.STUDENT,
        onboardingCompleted=True,
        interests=["coding"],
    )
    db.add(student)
    db.commit()

    # Create 12 posts, including 4 sharing the exact same createdAt timestamp
    same_ts = datetime(2026, 12, 10, 12, 0, 0, tzinfo=timezone.utc)
    for i in range(12):
        ts = same_ts if i < 4 else datetime(2026, 12, 10, 12, i, 0, tzinfo=timezone.utc)
        p = Post(
            id=f"p72-post-{i:02d}",
            category="opinion" if i % 3 == 0 else "campus",
            isAnonymous=False,
            authorId=student.id,
            title=f"Post {i}",
            content=f"Body {i}",
            tags=["coding"] if i == 1 else [],
            moderationStatus=ModerationStatus.PUBLISHED,
            createdAt=ts,
            updatedAt=ts,
        )
        db.add(p)
    db.commit()

    # Add reactions & comment to test popular/trending + hydration
    db.add(PostReaction(postId="p72-post-02", userId=student.id, type="like"))
    db.add(
        Comment(
            id="p72-c1",
            postId="p72-post-05",
            authorId=student.id,
            isAnonymous=False,
            content="Nice post!",
            moderationStatus=ModerationStatus.PUBLISHED,
        )
    )
    db.commit()

    token = sign_auth_token(student.id, UserRole.STUDENT)
    headers = {"Authorization": f"Bearer {token}"}
    client = TestClient(fastapi_app)

    # 1. Verify zero duplicates and zero missing posts across pages (latest)
    seen_ids: list[str] = []
    for page in (1, 2, 3):
        res = client.get(f"/api/posts?filter=latest&page={page}&limit=5", headers=headers)
        assert res.status_code == 200
        seen_ids.extend(p["id"] for p in res.json()["posts"])
    assert len(seen_ids) == 12
    assert len(set(seen_ids)) == 12

    # 2. Verify popular & trending ordering + hydrated comments/reactions
    pop = client.get("/api/posts?filter=popular&page=1&limit=5", headers=headers).json()["posts"]
    assert pop[0]["id"] == "p72-post-02"
    assert len(pop[0]["reactions"]) == 1

    tr = client.get("/api/posts?filter=trending&page=1&limit=5", headers=headers).json()["posts"]
    assert tr[0]["id"] == "p72-post-05"
    assert len(tr[0]["comments"]) == 1

    op = client.get("/api/posts?filter=opinions&page=1&limit=10", headers=headers).json()["posts"]
    assert all(p["category"] == "opinion" for p in op)

    fy = client.get("/api/posts?filter=for_you&page=1&limit=5", headers=headers).json()["posts"]
    assert fy[0]["id"] == "p72-post-01"

    # 3. Measure SQL query count on empty page (should skip all selectinload queries)
    executed: list[str] = []

    def _count_sql(_conn, _cursor, statement, _params, _ctx, _executemany):
        executed.append(statement)

    event.listen(engine, "before_cursor_execute", _count_sql)
    try:
        empty_res = client.get("/api/posts?filter=latest&page=99&limit=5", headers=headers)
        assert empty_res.status_code == 200
        assert empty_res.json()["posts"] == []
        # Auth user lookup + Post.id query only (<= 3 queries)
        assert len(executed) <= 3

        executed.clear()
        page_res = client.get("/api/posts?filter=latest&page=1&limit=5", headers=headers)
        assert page_res.status_code == 200
        assert len(page_res.json()["posts"]) == 5
        assert len(executed) <= 13
    finally:
        event.remove(engine, "before_cursor_execute", _count_sql)
