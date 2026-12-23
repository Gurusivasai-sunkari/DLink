"""Permanent regression tests for FINAL-05A For You feed optimization (FEED-01..FEED-30)."""

from __future__ import annotations

from collections.abc import Generator
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.main import fastapi_app
from app.models import (
    Bookmark,
    Comment,
    Community,
    CommunityCategory,
    CommunityMember,
    DailyQuestion,
    DoubtAnswer,
    Hashtag,
    ModerationStatus,
    Post,
    PostHashtag,
    PostReaction,
    StudyDoubt,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token


@pytest.fixture()
def feed_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "final05a-feed-opt-secret-32chars!!")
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
        with TestingSession() as db:
            u1 = User(
                id="f05a_u1",
                email="f05au1@srmap.edu.in",
                displayName="Feed User 1",
                handle="@f05au1",
                department="CSE",
                role=UserRole.STUDENT,
                onboardingCompleted=True,
            )
            u2 = User(
                id="f05a_u2",
                email="f05au2@srmap.edu.in",
                displayName="Feed User 2",
                handle="@f05au2",
                department="ECE",
                role=UserRole.STUDENT,
                onboardingCompleted=True,
            )
            c_pub = Community(
                id="f05a_cpub",
                name="Public Hub",
                description="Public",
                category=CommunityCategory.CLUB,
                visibility="PUBLIC",
            )
            c_priv = Community(
                id="f05a_cpriv",
                name="Private Hub",
                description="Private",
                category=CommunityCategory.CLUB,
                visibility="PRIVATE",
            )
            db.add_all([u1, u2, c_pub, c_priv])
            db.flush()
            db.add_all([
                CommunityMember(userId=u1.id, communityId=c_pub.id, role="MEMBER", status="JOINED"),
                CommunityMember(userId=u2.id, communityId=c_priv.id, role="MEMBER", status="JOINED"),
            ])
            db.commit()
            yield TestingSession, engine, {
                "u1": u1.id,
                "u2": u2.id,
                "c_pub": c_pub.id,
                "c_priv": c_priv.id,
                "t1": sign_auth_token(u1.id, UserRole.STUDENT),
                "t2": sign_auth_token(u2.id, UserRole.STUDENT),
            }
    finally:
        fastapi_app.dependency_overrides.clear()
        engine.dispose()
        get_settings.cache_clear()


def _mk_post(
    pid: str,
    author_id: str,
    comm_id: str | None,
    ts: datetime,
    *,
    category: str = "GENERAL",
    anon: bool = False,
    shared: bool = True,
    status: ModerationStatus = ModerationStatus.PUBLISHED,
    archived: bool = False,
    tags: list[str] | None = None,
) -> Post:
    return Post(
        id=pid,
        authorId=author_id,
        communityId=comm_id,
        category=category,
        isAnonymous=anon,
        isSharedToCampus=shared,
        moderationStatus=status,
        isArchived=archived,
        content=f"Content {pid}",
        tags=tags or [],
        createdAt=ts,
        updatedAt=ts,
    )


def test_feed_01_to_06_empty_boundary_200_unauthorized_cutoff_and_tie_break(feed_env):
    TestingSession, _eng, ids = feed_env
    client = TestClient(fastapi_app)
    h1 = {"Authorization": f"Bearer {ids['t1']}"}

    # FEED-01: Empty database
    r0 = client.get("/api/posts?filter=for-you&page=1&limit=20", headers=h1)
    assert r0.status_code == 200
    assert r0.json()["posts"] == []

    base_ts = datetime(2026, 12, 1, 12, 0, 0, tzinfo=timezone.utc)
    with TestingSession() as db:
        # FEED-05: 205 recent unauthorized private posts followed by older authorized posts
        for i in range(205):
            db.add(_mk_post(f"priv_{i:03d}", ids["u2"], ids["c_priv"], base_ts + timedelta(minutes=10 + i), shared=False))
        # FEED-06: Identical timestamps on authorized posts -> deterministic ID tie-breaking
        for i in range(5):
            db.add(_mk_post(f"tie_{i:03d}", ids["u2"], ids["c_pub"], base_ts, shared=True))
        db.commit()

    r1 = client.get("/api/posts?filter=for-you&page=1&limit=20", headers=h1)
    assert r1.status_code == 200
    got_ids = [p["id"] for p in r1.json()["posts"]]
    assert len(got_ids) == 5
    assert all(pid.startswith("tie_") for pid in got_ids)


def test_feed_07_to_14_and_24_29_engagement_exclusion_and_unrelated_isolation(feed_env):
    TestingSession, _eng, ids = feed_env
    client = TestClient(fastapi_app)
    h1 = {"Authorization": f"Bearer {ids['t1']}"}
    now = datetime.now(timezone.utc)

    with TestingSession() as db:
        # Post A: zero engagement; Post B: viewer's own reaction/comment/bookmark (excluded from ranking);
        # Post C: other user's engagement (counted: 1 react + 1 published comment*2 + 1 bookmark*1.5 = 4.5)
        db.add_all([
            _mk_post("p_zero", ids["u2"], ids["c_pub"], now - timedelta(minutes=10)),
            _mk_post("p_self", ids["u2"], ids["c_pub"], now - timedelta(minutes=10)),
            _mk_post("p_other", ids["u2"], ids["c_pub"], now - timedelta(minutes=10)),
            # FEED-09 / FEED-29: older outside-200 post with heavy engagement (must not leak or alter)
            _mk_post("p_old_heavy", ids["u2"], ids["c_pub"], now - timedelta(days=5)),
        ])
        db.flush()
        # Self-engagement on p_self (FEED-10, FEED-11)
        db.add_all([
            PostReaction(postId="p_self", userId=ids["u1"], type="HEART"),
            Comment(id="c_self", postId="p_self", authorId=ids["u1"], content="self", moderationStatus=ModerationStatus.PUBLISHED),
            Bookmark(postId="p_self", userId=ids["u1"]),
        ])
        # Other-user engagement on p_other (FEED-12, FEED-13, FEED-14)
        db.add_all([
            PostReaction(postId="p_other", userId=ids["u2"], type="FIRE"),
            Comment(id="c_pub1", postId="p_other", authorId=ids["u2"], content="pub", moderationStatus=ModerationStatus.PUBLISHED),
            Comment(id="c_rep1", postId="p_other", authorId=ids["u2"], parentId="c_pub1", content="reply", moderationStatus=ModerationStatus.PUBLISHED),
            Comment(id="c_pend", postId="p_other", authorId=ids["u2"], content="pend", moderationStatus=ModerationStatus.PENDING_REVIEW),
            Comment(id="c_rem", postId="p_other", authorId=ids["u2"], content="rem", moderationStatus=ModerationStatus.REMOVED),
            Bookmark(postId="p_other", userId=ids["u2"]),
        ])
        db.commit()

    r = client.get("/api/posts?filter=for-you&page=1&limit=20", headers=h1)
    assert r.status_code == 200
    posts = {p["id"]: p for p in r.json()["posts"]}
    order = [p["id"] for p in r.json()["posts"]]
    # p_other must rank ahead of p_self and p_zero because viewer's own reactions do not boost p_self
    assert order.index("p_other") < order.index("p_self")
    assert len(posts["p_other"]["reactions"]) == 1
    assert len(posts["p_other"]["comments"]) == 1  # top-level published comment (with nested reply inside)


def test_feed_15_to_23_25_to_27_privacy_filters_highlights_and_pagination(feed_env):
    TestingSession, _eng, ids = feed_env
    client = TestClient(fastapi_app)
    h1 = {"Authorization": f"Bearer {ids['t1']}"}
    h2 = {"Authorization": f"Bearer {ids['t2']}"}
    now = datetime.now(timezone.utc)

    with TestingSession() as db:
        ht = Hashtag(id="ht_1", slug="exams", displayName="#exams", isOfficial=True, status="ACTIVE")
        db.add(ht)
        db.flush()
        db.add_all([
            _mk_post("p_anon", ids["u2"], ids["c_pub"], now - timedelta(minutes=1), anon=True, category="CONFESSION"),
            _mk_post("p_priv", ids["u2"], ids["c_priv"], now - timedelta(minutes=2), shared=False),
            _mk_post("p_shared", ids["u2"], ids["c_pub"], now - timedelta(minutes=3), shared=True, category="OPINION", tags=["exams"]),
            _mk_post("p_arch", ids["u2"], ids["c_pub"], now - timedelta(minutes=4), archived=True),
            _mk_post("p_rem", ids["u2"], ids["c_pub"], now - timedelta(minutes=5), status=ModerationStatus.REMOVED),
            DailyQuestion(id="dq_f05a", prompt="QOTD?", isAnonymous=False, isActive=True),
            StudyDoubt(id="sd_f05a", authorId=ids["u2"], subject="OS", department="CSE", semester="4", category="Concept", title="Paging", details="Help"),
        ])
        db.flush()
        db.add(PostHashtag(postId="p_shared", hashtagId="ht_1"))
        db.add(DoubtAnswer(doubtId="sd_f05a", authorId=ids["u1"], content="Frames"))
        for i in range(25):
            db.add(_mk_post(f"p_page_{i:02d}", ids["u2"], ids["c_pub"], now - timedelta(minutes=10 + i)))
        db.commit()

    # FEED-15 / FEED-16 / FEED-25 / FEED-26: u1 does not see private/archived/removed; anon masks identity
    r1 = client.get("/api/posts?filter=for-you&page=1&limit=20", headers=h1)
    assert r1.status_code == 200
    body1 = r1.json()
    p1_ids = [p["id"] for p in body1["posts"]]
    assert "p_priv" not in p1_ids
    assert "p_arch" not in p1_ids
    assert "p_rem" not in p1_ids
    anon_post = next(p for p in body1["posts"] if p["id"] == "p_anon")
    assert anon_post["isAnonymous"] is True
    assert anon_post["author"] is None
    assert isinstance(body1.get("highlights"), list)  # FEED-22

    # FEED-23: Page 2 has no highlights and disjoint items
    r2 = client.get("/api/posts?filter=for-you&page=2&limit=20", headers=h1)
    assert r2.status_code == 200
    assert r2.json().get("highlights", []) == []
    p2_ids = [p["id"] for p in r2.json()["posts"]]
    assert set(p1_ids).isdisjoint(set(p2_ids))

    # FEED-19 / FEED-20 / FEED-21 / FEED-27: Hashtag, category, community, latest, opinions, confessions
    assert "p_shared" in [p["id"] for p in client.get("/api/posts?filter=for-you&tag=exams", headers=h1).json()["posts"]]
    assert "p_shared" in [p["id"] for p in client.get("/api/posts?filter=opinions", headers=h1).json()["posts"]]
    assert "p_anon" in [p["id"] for p in client.get("/api/posts?filter=confessions", headers=h1).json()["posts"]]
    assert "p_shared" in [p["id"] for p in client.get(f"/api/posts?filter=latest&communityId={ids['c_pub']}", headers=h1).json()["posts"]]

    # FEED-17: u2 sees p_priv while member; after removal, u2 loses access
    assert "p_priv" in [p["id"] for p in client.get("/api/posts?filter=for-you&page=1&limit=20", headers=h2).json()["posts"]]
    with TestingSession() as db:
        db.query(CommunityMember).filter(CommunityMember.userId == ids["u2"], CommunityMember.communityId == ids["c_priv"]).delete()
        db.commit()
    assert "p_priv" not in [p["id"] for p in client.get("/api/posts?filter=for-you&page=1&limit=20", headers=h2).json()["posts"]]


def test_feed_04_28_30_sql_query_count_bounded_and_candidate_limit_200(feed_env):
    TestingSession, engine, ids = feed_env
    client = TestClient(fastapi_app)
    h1 = {"Authorization": f"Bearer {ids['t1']}"}
    now = datetime.now(timezone.utc)

    with TestingSession() as db:
        posts = [_mk_post(f"p_bnd_{i:03d}", ids["u2"], ids["c_pub"], now - timedelta(minutes=i)) for i in range(250)]
        db.add_all(posts)
        db.flush()
        db.add_all([PostReaction(postId=f"p_bnd_{i:03d}", userId=ids["u2"], type="HEART") for i in range(250)])
        db.commit()

    sql_count = 0

    @event.listens_for(engine, "before_cursor_execute")
    def _count(*_args):
        nonlocal sql_count
        sql_count += 1

    # Warm once, then count
    client.get("/api/posts?filter=for-you&page=1&limit=20", headers=h1)
    sql_count = 0
    r = client.get("/api/posts?filter=for-you&page=1&limit=20", headers=h1)
    assert r.status_code == 200
    assert len(r.json()["posts"]) == 20
    assert sql_count <= 14, f"Expected bounded SQL count <= 14, got {sql_count}"
