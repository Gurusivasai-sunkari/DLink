from __future__ import annotations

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
from app.models import (
    CampusBattle,
    DailyQuestion,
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


def _seed_user(db: Session, uid: str, role: UserRole = UserRole.STUDENT) -> tuple[User, dict[str, str]]:
    u = User(
        id=uid,
        email=f"{uid}@gmail.com",
        collegeEmail=f"{uid}@srmap.edu.in",
        registrationNumber=f"AP23_{uid.upper()}",
        officialName=f"Official {uid}",
        displayName=f"Public {uid}",
        handle=f"@{uid}",
        department="CSE",
        interests=["coding", "ai"],
        role=role,
        onboardingCompleted=True,
    )
    db.add(u)
    db.commit()
    token = sign_auth_token(u.id, u.role)
    return u, {"Authorization": f"Bearer {token}"}


def test_admin_managed_communities_roles_sorting_and_join_leave(db_and_client):
    db, client = db_and_client
    _admin, admin_h = _seed_user(db, "adm1", UserRole.ADMIN)
    s1, s1_h = _seed_user(db, "stu1", UserRole.STUDENT)
    _s2, s2_h = _seed_user(db, "stu2", UserRole.STUDENT)

    # 1. Ordinary student cannot create community
    forbidden = client.post(
        "/api/communities",
        headers=s1_h,
        json={
            "name": "Student Attempt",
            "description": "Should be rejected",
            "category": "CLUB",
            "visibility": "PUBLIC",
            "purpose": "Test",
            "rules": ["Be kind"],
        },
    )
    assert forbidden.status_code == 403

    # 2. Admin creates two CLUB communities and one PRIVATE HOSTEL community
    c1 = client.post(
        "/api/communities",
        headers=admin_h,
        json={
            "name": "Smaller Club",
            "description": "Club with 1 member",
            "category": "CLUB",
            "visibility": "PUBLIC",
            "purpose": "Robotics",
            "rules": ["Rule 1"],
        },
    )
    assert c1.status_code == 201, c1.text
    c1_id = c1.json()["community"]["id"]

    c2 = client.post(
        "/api/communities",
        headers=admin_h,
        json={
            "name": "Larger Club",
            "description": "Club with 2 members",
            "category": "CLUB",
            "visibility": "PUBLIC",
            "purpose": "Coding",
            "rules": ["Rule 1"],
        },
    )
    assert c2.status_code == 201
    c2_id = c2.json()["community"]["id"]

    priv = client.post(
        "/api/communities",
        headers=admin_h,
        json={
            "name": "Vedavati Hostel Private",
            "description": "Private hostel space",
            "category": "HOSTEL",
            "visibility": "PRIVATE",
            "purpose": "Hostel residents",
            "rules": ["Respect quiet hours"],
        },
    )
    assert priv.status_code == 201
    priv_id = priv.json()["community"]["id"]

    # 3. Join is idempotent and NEVER toggles to leave
    j1 = client.post(f"/api/communities/{c2_id}/join", headers=s1_h)
    assert j1.status_code == 200 and j1.json()["joined"] is True
    j1_repeat = client.post(f"/api/communities/{c2_id}/join", headers=s1_h)
    assert j1_repeat.status_code == 200 and j1_repeat.json()["joined"] is True

    client.post(f"/api/communities/{c2_id}/join", headers=s2_h)
    client.post(f"/api/communities/{c1_id}/join", headers=s1_h)

    # 4. Category sorting by memberCount descending
    clubs = client.get("/api/communities?category=club", headers=s1_h).json()["communities"]
    assert [c["id"] for c in clubs] == [c2_id, c1_id]
    assert clubs[0]["memberCount"] == 2
    assert clubs[1]["memberCount"] == 1

    # 5. Joined Communities returns only user's joined communities
    joined_s2 = client.get("/api/communities?joinedOnly=true", headers=s2_h).json()["communities"]
    assert [c["id"] for c in joined_s2] == [c2_id]

    # 6. Explicit leave works
    leave_res = client.post(f"/api/communities/{c1_id}/leave", headers=s1_h)
    assert leave_res.status_code == 200 and leave_res.json()["joined"] is False

    # 7. Private community: join -> PENDING; non-member blocked from detail & chat
    pj = client.post(f"/api/communities/{priv_id}/join", headers=s1_h)
    assert pj.status_code == 200
    assert pj.json()["membershipStatus"] == "PENDING"
    assert client.get(f"/api/communities/{priv_id}", headers=s1_h).status_code == 403
    assert client.get(f"/api/communities/{priv_id}/messages", headers=s1_h).status_code == 403

    # Admin approves s1 and assigns COMMUNITY_OWNER
    app_res = client.patch(
        f"/api/communities/{priv_id}/members/{s1.id}",
        headers=admin_h,
        json={"status": "JOINED", "role": "COMMUNITY_OWNER"},
    )
    assert app_res.status_code == 200
    detail = client.get(f"/api/communities/{priv_id}", headers=s1_h)
    assert detail.status_code == 200
    assert "Official stu1" not in detail.text
    assert "AP23_STU1" not in detail.text

    # Community owner can post announcement, but still has NO global portal admin permissions
    ann = client.post(
        f"/api/communities/{priv_id}/announcements",
        headers=s1_h,
        json={"title": "Quiet Hours", "content": "Lights out at 11 PM"},
    )
    assert ann.status_code == 201
    assert client.get("/api/admin/overview", headers=s1_h).status_code == 403

    # 8. Deactivated community cannot be joined
    client.patch(f"/api/communities/{c1_id}", headers=admin_h, json={"isActive": False})
    assert client.post(f"/api/communities/{c1_id}/join", headers=s2_h).status_code == 400


def test_home_feed_strict_filters_and_for_you_mix(db_and_client):
    db, client = db_and_client
    s1, s1_h = _seed_user(db, "feed1", UserRole.STUDENT)

    db.add_all(
        [
            Post(id="p_gen", category="campus_voice", authorId=s1.id, content="General campus post", tags=["coding"]),
            Post(id="p_op", category="opinion", authorId=s1.id, content="My opinion post"),
            Post(id="p_conf", category="confession", authorId=s1.id, isAnonymous=True, content="Secret confession"),
            StudyDoubt(
                id="d_1",
                authorId=s1.id,
                subject="Algorithms",
                department="CSE",
                semester="Sem 4",
                category="Programming",
                title="DP vs Greedy",
                details="When to use DP?",
            ),
            DailyQuestion(id="q_1", prompt="Best chai spot on campus?"),
            CampusBattle(id="b_1", title="Library vs Lawn?", leftLabel="Library", rightLabel="Lawn"),
        ]
    )
    db.commit()

    # Latest: regular Home posts newest first (excludes Study & Fun Zone highlights)
    latest = client.get("/api/posts?filter=latest", headers=s1_h).json()
    assert "p_gen" in [p["id"] for p in latest["posts"]]
    assert latest.get("highlights", []) == []

    # Opinions: only opinion posts
    opinions = client.get("/api/posts?filter=opinions", headers=s1_h).json()
    assert [p["id"] for p in opinions["posts"]] == ["p_op"]

    # Confessions: only confession posts, anonymous author hidden
    conf = client.get("/api/posts?filter=confessions", headers=s1_h).json()
    assert [p["id"] for p in conf["posts"]] == ["p_conf"]
    assert conf["posts"][0]["author"] is None

    # For You: mixed Home + Study + Fun Zone highlights, no duplicates
    fy = client.get("/api/posts?filter=for_you", headers=s1_h).json()
    post_ids = [p["id"] for p in fy["posts"]]
    assert len(post_ids) == len(set(post_ids))
    hl_types = {h["sourceType"] for h in fy.get("highlights", [])}
    assert "study_doubt" in hl_types
    assert "daily_question" in hl_types or "campus_battle" in hl_types
