from __future__ import annotations

from typing import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.routes import posts as posts_route
from app.core.config import get_settings
from app.database.session import Base, get_db
from app.main import fastapi_app
from app.middleware.rate_limit import auth_rate_limiter, content_write_rate_limiter
from app.models import (
    Bookmark,
    CampusBattle,
    CampusBattleVote,
    CampusMeme,
    Community,
    CommunityCategory,
    CommunityMember,
    DoubtAnswer,
    ModerationStatus,
    Post,
    StudyDoubt,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token


@pytest.fixture(autouse=True)
def _test_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-key-at-least-32-chars")
    monkeypatch.setenv("ENVIRONMENT", "test")
    get_settings.cache_clear()
    auth_rate_limiter._hits.clear()
    content_write_rate_limiter._hits.clear()
    yield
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


def test_d01_saved_count_matches_visible_saved_after_private_community_removal(db_and_client):
    db, client = db_and_client
    author, _ = _seed_user(db, "d01auth")
    viewer, vh = _seed_user(db, "d01view")

    priv_comm = Community(
        id="c-d01-priv",
        name="Secret Club",
        description="Private",
        category=CommunityCategory.CLUB,
        visibility="PRIVATE",
    )
    db.add(priv_comm)
    member = CommunityMember(communityId=priv_comm.id, userId=viewer.id, status="JOINED", role="MEMBER")
    db.add(member)

    p_public = Post(
        id="p-d01-pub",
        authorId=author.id,
        title="Public",
        content="Visible to all",
        category="General",
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    p_priv = Post(
        id="p-d01-priv",
        authorId=author.id,
        communityId=priv_comm.id,
        isSharedToCampus=False,
        title="Private",
        content="Members only",
        category="General",
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    p_arch = Post(
        id="p-d01-arch",
        authorId=author.id,
        title="Archived",
        content="Hidden",
        category="General",
        isArchived=True,
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    db.add_all([p_public, p_priv, p_arch])
    db.add_all([
        Bookmark(userId=viewer.id, postId=p_public.id),
        Bookmark(userId=viewer.id, postId=p_priv.id),
        Bookmark(userId=viewer.id, postId=p_arch.id),
    ])
    db.commit()

    # While a member: public + private visible (2), archived excluded.
    s_before = client.get("/api/users/me/stats", headers=vh).json()["stats"]
    assert s_before["savedCount"] == 2

    # Remove membership -> private saved post MUST no longer be counted!
    db.delete(member)
    db.commit()
    s_after = client.get("/api/users/me/stats", headers=vh).json()["stats"]
    assert s_after["savedCount"] == 1


def test_d03_fun_zone_battle_single_query_and_meme_grouped_reaction_parity(db_and_client):
    db, client = db_and_client
    u1, h1 = _seed_user(db, "d03u1")
    u2, _ = _seed_user(db, "d03u2")

    battle = CampusBattle(
        id="b-d03",
        title="Coffee vs Chai",
        leftLabel="Coffee",
        rightLabel="Chai",
        isActive=True,
        status="live",
    )
    meme = CampusMeme(
        id="m-d03",
        authorId=u1.id,
        caption="Exam week mood",
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    db.add_all([battle, meme])
    db.add_all([
        CampusBattleVote(battleId=battle.id, userId=u1.id, side="left"),
        CampusBattleVote(battleId=battle.id, userId=u2.id, side="left"),
    ])
    db.commit()

    b_res = client.get("/api/fun-zone/battles", headers=h1)
    assert b_res.status_code == 200
    b_item = next(b for b in b_res.json()["battles"] if b["id"] == battle.id)
    assert b_item["left"]["votes"] == 2
    assert b_item["right"]["votes"] == 0
    assert b_item["voted"] == "left"

    m_res = client.post(f"/api/fun-zone/memes/{meme.id}/react", json={"type": "laugh"}, headers=h1)
    assert m_res.status_code == 200
    assert m_res.json()["reactions"] == {"laugh": 1, "fire": 0, "skull": 0}
    assert m_res.json()["myReaction"] == "laugh"

    # list_memes aggregate parity (no ORM reaction entity hydration)
    memes_res = client.get("/api/fun-zone/memes", headers=h1)
    assert memes_res.status_code == 200
    m_item = next(m for m in memes_res.json()["memes"] if m["id"] == meme.id)
    assert m_item["reactions"] == {"laugh": 1, "fire": 0, "skull": 0}
    assert m_item["myReaction"] == "laugh"


def test_d04_study_upvote_increments_and_returns_updated_count(db_and_client):
    db, client = db_and_client
    u1, h1 = _seed_user(db, "d04u1")
    doubt = StudyDoubt(
        id="d-d04",
        authorId=u1.id,
        subject="DBMS",
        department="CSE",
        semester="5",
        category="Programming",
        title="MVCC Question",
        details="How does snapshot isolation work?",
    )
    ans = DoubtAnswer(id="a-d04", doubtId=doubt.id, authorId=u1.id, content="Uses versioned tuples.")
    db.add_all([doubt, ans])
    db.commit()

    r1 = client.post(f"/api/study/doubts/{doubt.id}/answers/{ans.id}/upvote", headers=h1)
    r2 = client.post(f"/api/study/doubts/{doubt.id}/answers/{ans.id}/upvote", headers=h1)
    assert r1.status_code == 200 and r1.json()["answer"]["upvotes"] == 1
    assert r2.status_code == 200 and r2.json()["answer"]["upvotes"] == 2


def test_d07_rxver_and_arver_set_ttl_on_first_allocation(monkeypatch: pytest.MonkeyPatch):
    calls: list[tuple] = []

    class _FakeRedis:
        def __init__(self):
            self.counts: dict[str, int] = {}

        def incr(self, key: str):
            self.counts[key] = self.counts.get(key, 0) + 1
            return self.counts[key]

        def expire(self, key: str, ttl: int):
            calls.append(("expire", key, ttl))
            return True

    fake = _FakeRedis()
    monkeypatch.setattr("app.integrations.redis_client.get_redis_client", lambda: fake)

    posts_route._next_reaction_version("p-ttl-1")
    posts_route._next_reaction_version("p-ttl-1")
    posts_route._next_archive_version("p-ttl-1")
    posts_route._next_archive_version("p-ttl-1")

    # EXPIRE must be set ONCE per key on first allocation (seq == 1), zero overhead thereafter.
    assert len(calls) == 2
    assert all(ttl == posts_route._VERSION_KEY_TTL_SECONDS for _, _, ttl in calls)
