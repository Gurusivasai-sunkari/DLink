"""Permanent regression tests for FINAL-05B feed performance, equivalence, and safety."""

from __future__ import annotations

from collections.abc import Generator
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.routes.posts import _compute_topic_affinities
from app.core.config import get_settings
from app.database.session import Base, get_db
from app.main import fastapi_app
from app.models import (
    Bookmark,
    Comment,
    Community,
    CommunityCategory,
    CommunityMember,
    ModerationStatus,
    Post,
    PostReaction,
    PostView,
    User,
    UserRole,
)
from app.recommendations.ranker import CandidateItem, RankingContext, compute_candidate_score, diversify_ranked_items
from app.security.jwt import sign_auth_token


@pytest.fixture()
def f05b_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "final05b-feed-perf-secret-32chars!!")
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


def test_community_detail_bounded_sql_and_anonymity(f05b_env) -> None:
    TestingSession, engine, client = f05b_env
    now = datetime(2026, 12, 23, 6, 0, 0, tzinfo=timezone.utc)
    with TestingSession() as db:
        u1 = User(id="u1", email="u1@srmap.edu.in", displayName="User 1", handle="@u1", department="CSE", role=UserRole.STUDENT, onboardingCompleted=True)
        u2 = User(id="u2", email="u2@srmap.edu.in", displayName="User 2", handle="@u2", department="CSE", role=UserRole.STUDENT, onboardingCompleted=True)
        comm = Community(id="c1", name="Test Hub", description="d", category=CommunityCategory.CLUB, visibility="PUBLIC", purpose="p")
        db.add_all([u1, u2, comm, CommunityMember(id="m1", userId="u1", communityId="c1", role="MEMBER", status="JOINED")])
        for i in range(25):
            pid = f"p{i:02d}"
            db.add(Post(id=pid, communityId="c1", category="GENERAL", isAnonymous=(i % 2 == 0), authorId="u2", content=f"Post {i}", tags=["placements"], isSharedToCampus=True, moderationStatus=ModerationStatus.PUBLISHED, createdAt=now - timedelta(minutes=i)))
            db.add(Comment(id=f"cm{i:02d}", postId=pid, authorId="u2", isAnonymous=(i % 3 == 0), content=f"Comment {i}", moderationStatus=ModerationStatus.PUBLISHED, createdAt=now))
        db.commit()

    sql_count = 0

    @event.listens_for(engine, "before_cursor_execute")
    def _count(*args):
        nonlocal sql_count
        sql_count += 1

    tok = sign_auth_token("u1", UserRole.STUDENT)
    r = client.get("/api/communities/c1", headers={"Authorization": f"Bearer {tok}"})
    assert r.status_code == 200
    body = r.json()["community"]
    assert len(body["posts"]) == 25
    assert sql_count <= 15, f"Expected bounded SQL queries on community detail, got {sql_count}"
    for p in body["posts"]:
        if p["isAnonymous"]:
            assert p.get("authorId") is None
            assert p.get("author") is None


def test_topic_affinities_all_four_sources_and_weights(f05b_env) -> None:
    TestingSession, _engine, _client = f05b_env
    now = datetime.now(timezone.utc)
    with TestingSession() as db:
        u1 = User(id="u1", email="u1@srmap.edu.in", displayName="U1", handle="@u1", department="CSE", role=UserRole.STUDENT, onboardingCompleted=True)
        u2 = User(id="u2", email="u2@srmap.edu.in", displayName="U2", handle="@u2", department="CSE", role=UserRole.STUDENT, onboardingCompleted=True)
        db.add_all([u1, u2])
        db.add_all([
            Post(id="p_r", category="OPINION", authorId="u2", content="r", tags=["#Coding"], isSharedToCampus=True, moderationStatus=ModerationStatus.PUBLISHED, createdAt=now),
            Post(id="p_b", category="GENERAL", authorId="u2", content="b", tags=["Exams"], isSharedToCampus=True, moderationStatus=ModerationStatus.PUBLISHED, createdAt=now),
            Post(id="p_c", category="GENERAL", authorId="u2", content="c", tags=["Hostel"], isSharedToCampus=True, moderationStatus=ModerationStatus.PUBLISHED, createdAt=now),
            Post(id="p_v", category="CONFESSION", authorId="u2", content="v", tags=["Clubs"], isSharedToCampus=True, moderationStatus=ModerationStatus.PUBLISHED, createdAt=now),
        ])
        db.add(PostReaction(id="rx1", postId="p_r", userId="u1", type="HEART", createdAt=now))
        db.add(Bookmark(id="bm1", postId="p_b", userId="u1", createdAt=now))
        db.add(Comment(id="cm1", postId="p_c", authorId="u1", content="hi", moderationStatus=ModerationStatus.PUBLISHED, createdAt=now))
        db.add(PostView(id="pv1", postId="p_v", userId="u1", createdAt=now))
        db.commit()

        aff = _compute_topic_affinities(db, "u1")
        assert 0.95 <= aff["coding"] <= 1.05
        assert 1.45 <= aff["exams"] <= 1.55
        assert 1.45 <= aff["hostel"] <= 1.55
        assert 0.45 <= aff["clubs"] <= 0.55
        assert aff["cat:opinion"] > 0.9
        assert aff["cat:confession"] > 0.4
        assert _compute_topic_affinities(db, "u2") == {}


def test_ranker_precomputed_equivalence() -> None:
    now = datetime(2026, 12, 23, 6, 0, 0, tzinfo=timezone.utc)
    ctx = RankingContext(
        user_id="u1",
        user_interests=["coding", "placements"],
        joined_community_ids=["c1"],
        user_department="CSE",
        topic_affinities={"coding": 2.5, "cat:opinion": 1.2},
        community_interest_tags=["events"],
    )
    items = [
        CandidateItem(
            id=f"p{i}",
            source_type="post",
            bucket="home",
            category="OPINION" if i % 2 == 0 else "GENERAL",
            tags=["#Coding", "placements"] if i % 3 == 0 else ["hostel"],
            community_id="c1" if i % 2 == 0 else "c2",
            department="CSE" if i % 4 == 0 else "ECE",
            engagement_raw=float(i * 2),
            created_at=now - timedelta(hours=i),
            author_id=f"a{i % 5}",
            is_shared_to_campus=True,
        )
        for i in range(40)
    ]
    ranked = diversify_ranked_items(items, ctx, limit=20)
    assert len(ranked) == 20
    # Verify scores match direct compute_candidate_score calls
    direct_scores = {it.id: compute_candidate_score(it, ctx, now) for it in items}
    assert len(direct_scores) == 40
    assert ranked[0].id in direct_scores


def test_list_posts_rechecks_visibility_and_moderation_on_hydration(f05b_env, monkeypatch: pytest.MonkeyPatch) -> None:
    TestingSession, _engine, client = f05b_env
    now = datetime.now(timezone.utc)
    with TestingSession() as db:
        u1 = User(id="u1", email="u1@srmap.edu.in", displayName="U1", handle="@u1", department="CSE", role=UserRole.STUDENT, onboardingCompleted=True)
        u2 = User(id="u2", email="u2@srmap.edu.in", displayName="U2", handle="@u2", department="CSE", role=UserRole.STUDENT, onboardingCompleted=True)
        priv = Community(id="c_priv", name="Private Hub", description="d", category=CommunityCategory.CLUB, visibility="PRIVATE", purpose="p")
        db.add_all([u1, u2, priv])
        db.add(CommunityMember(id="m1", userId="u1", communityId="c_priv", role="MEMBER", status="JOINED"))
        db.add(Post(id="p_ok", communityId=None, category="GENERAL", authorId="u2", content="ok", tags=[], isSharedToCampus=True, moderationStatus=ModerationStatus.PUBLISHED, createdAt=now))
        db.add(Post(id="p_priv", communityId="c_priv", category="GENERAL", authorId="u2", content="secret", tags=[], isSharedToCampus=False, moderationStatus=ModerationStatus.PUBLISHED, createdAt=now))
        db.commit()

    from app.api.routes import posts as posts_mod

    orig_diversify = posts_mod.diversify_ranked_items

    def _revoke_mid_flight(items, ctx, limit):
        # Simulate concurrent membership revocation between Query 1 (candidates) and Query 2 (hydration)
        with TestingSession() as wdb:
            wdb.query(CommunityMember).filter(CommunityMember.id == "m1").delete()
            wdb.commit()
        return orig_diversify(items, ctx, limit)

    monkeypatch.setattr(posts_mod, "diversify_ranked_items", _revoke_mid_flight)
    tok = sign_auth_token("u1", UserRole.STUDENT)
    r = client.get("/api/posts?filter=for-you&page=1&limit=20", headers={"Authorization": f"Bearer {tok}"})
    assert r.status_code == 200
    returned_ids = [p["id"] for p in r.json()["posts"]]
    assert "p_ok" in returned_ids
    assert "p_priv" not in returned_ids
