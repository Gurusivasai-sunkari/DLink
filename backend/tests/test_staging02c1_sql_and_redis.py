"""Permanent STAGING-02C.1 behavioural regression tests for:
1. list_experiences UNION ALL aggregation correctness & bounded SQL count.
2. check_redis_readiness() fast-fail bounded timeout without retries or secret leakage.
"""

from __future__ import annotations

import time
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.integrations.redis_client import check_redis_readiness
from app.main import fastapi_app
from app.models import (
    ModerationStatus,
    StudyExperience,
    StudyExperienceLike,
    StudyExperienceReply,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token


@pytest.fixture(autouse=True)
def _env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-key-at-least-32-chars")
    monkeypatch.setenv("ENVIRONMENT", "test")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def _make_user(db, uid: str, name: str = "Student") -> tuple[str, dict[str, str]]:
    u = User(
        id=uid,
        email=f"{uid}@srmap.edu.in",
        collegeEmail=f"{uid}@srmap.edu.in",
        displayName=name,
        handle=uid.replace("-", "_"),
        role=UserRole.STUDENT,
        onboardingCompleted=True,
    )
    db.add(u)
    db.commit()
    return uid, {"Authorization": f"Bearer {sign_auth_token(uid, UserRole.STUDENT)}"}


def test_list_experiences_union_all_correctness_and_sql_budget():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    db = TestingSession()

    def _override_get_db():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()

    fastapi_app.dependency_overrides[get_db] = _override_get_db
    client = TestClient(fastapi_app)
    try:
        u1, h1 = _make_user(db, "s02c1-exp-u1", "Alice")
        u2, h2 = _make_user(db, "s02c1-exp-u2", "Bob")

        # Empty list check
        empty_resp = client.get("/api/study/experiences?category=Exam%20Prep", headers=h1)
        assert empty_resp.status_code == 200
        assert empty_resp.json()["experiences"] == []

        now = datetime.now(timezone.utc)
        # Same timestamp to test deterministic cursor tie-breaker
        e1 = StudyExperience(
            id="s02c1-e1", authorId=u1, category="Exam Prep", title="Exp 1",
            topic="OS", content="Content 1", isAnonymous=False,
            moderationStatus=ModerationStatus.PUBLISHED, createdAt=now,
        )
        e2 = StudyExperience(
            id="s02c1-e2", authorId=u2, category="Exam Prep", title="Exp 2",
            topic="DBMS", content="Content 2", isAnonymous=True,
            moderationStatus=ModerationStatus.PUBLISHED, createdAt=now,
        )
        e3 = StudyExperience(
            id="s02c1-e3", authorId=u1, category="Exam Prep", title="Hidden",
            topic="DSA", content="Pending", isAnonymous=False,
            moderationStatus=ModerationStatus.PENDING_REVIEW, createdAt=now - timedelta(minutes=1),
        )
        e4 = StudyExperience(
            id="s02c1-e4", authorId=u1, category="Exam Prep", title="Exp 4",
            topic="CN", content="No reactions or replies", isAnonymous=False,
            moderationStatus=ModerationStatus.PUBLISHED, createdAt=now - timedelta(minutes=2),
        )
        db.add_all([e1, e2, e3, e4])
        db.flush()

        # Multiple likes on e1 (u1 and u2), 1 like on e2 (u2 only), 0 on e4
        db.add_all([
            StudyExperienceLike(experienceId="s02c1-e1", userId=u1),
            StudyExperienceLike(experienceId="s02c1-e1", userId=u2),
            StudyExperienceLike(experienceId="s02c1-e2", userId=u2),
        ])
        # Replies: 2 published + 1 pending on e1, 1 published on e2, 0 on e4
        db.add_all([
            StudyExperienceReply(experienceId="s02c1-e1", authorId=u2, content="R1", moderationStatus=ModerationStatus.PUBLISHED),
            StudyExperienceReply(experienceId="s02c1-e1", authorId=u1, content="R2", moderationStatus=ModerationStatus.PUBLISHED),
            StudyExperienceReply(experienceId="s02c1-e1", authorId=u2, content="R3-pend", moderationStatus=ModerationStatus.PENDING_REVIEW),
            StudyExperienceReply(experienceId="s02c1-e2", authorId=u1, content="R4", moderationStatus=ModerationStatus.PUBLISHED),
        ])
        db.commit()

        # Capture SQL count for list_experiences
        sqls: list[str] = []

        def _before(_conn, _cursor, statement, _params, _ctx, _many):
            sqls.append(statement)

        event.listen(engine, "before_cursor_execute", _before)
        try:
            r1 = client.get("/api/study/experiences?category=Exam%20Prep&limit=2", headers=h1)
        finally:
            event.remove(engine, "before_cursor_execute", _before)

        assert r1.status_code == 200
        body = r1.json()
        assert body["hasMore"] is True
        assert body["nextCursor"] is not None
        assert len(body["experiences"]) == 2
        # Auth SELECT + Experience SELECT + 1 UNION ALL aggregate SELECT = 3 SQL total
        assert len(sqls) <= 3, f"Expected <= 3 SQL queries, got {len(sqls)}"

        items = {x["id"]: x for x in body["experiences"]}
        assert set(items.keys()) == {"s02c1-e1", "s02c1-e2"}

        # e1: exact counts (no Cartesian multiplication!), viewer=u1 liked, isOwn=True
        assert items["s02c1-e1"]["likes"] == 2
        assert items["s02c1-e1"]["replyCount"] == 2  # pending reply excluded
        assert items["s02c1-e1"]["liked"] is True
        assert items["s02c1-e1"]["isOwn"] is True
        assert items["s02c1-e1"]["author"]["displayName"] == "Alice"

        # e2: anonymous masking, viewer=u1 NOT liked, isOwn=False
        assert items["s02c1-e2"]["likes"] == 1
        assert items["s02c1-e2"]["replyCount"] == 1
        assert items["s02c1-e2"]["liked"] is False
        assert items["s02c1-e2"]["isOwn"] is False
        assert items["s02c1-e2"]["author"] is None

        # Viewer u2 sees liked=True on e2
        r2 = client.get("/api/study/experiences?category=Exam%20Prep&limit=10", headers=h2)
        assert r2.status_code == 200
        items2 = {x["id"]: x for x in r2.json()["experiences"]}
        assert items2["s02c1-e2"]["liked"] is True
        assert items2["s02c1-e4"]["likes"] == 0
        assert items2["s02c1-e4"]["replyCount"] == 0
        assert "s02c1-e3" not in items2  # PENDING_REVIEW hidden

        # Cursor page 2 returns e4 without duplicates
        cur = body["nextCursor"]
        p2 = client.get(
            f"/api/study/experiences?category=Exam%20Prep&limit=2&beforeCreatedAt={cur['beforeCreatedAt']}&beforeId={cur['beforeId']}",
            headers=h1,
        )
        assert p2.status_code == 200
        assert [x["id"] for x in p2.json()["experiences"]] == ["s02c1-e4"]
        assert p2.json()["hasMore"] is False
    finally:
        fastapi_app.dependency_overrides.clear()
        db.close()
        engine.dispose()


def test_check_redis_readiness_fails_fast_when_unreachable(monkeypatch):
    monkeypatch.setenv("REDIS_ENABLED", "true")
    monkeypatch.setenv("REDIS_URL", "redis://127.0.0.1:59999/0")
    get_settings.cache_clear()
    try:
        t0 = time.perf_counter()
        result = check_redis_readiness(timeout_seconds=0.5)
        elapsed = time.perf_counter() - t0
        assert result == "unreachable"
        assert elapsed < 2.0, f"Readiness probe took too long: {elapsed:.2f}s"
    finally:
        get_settings.cache_clear()
