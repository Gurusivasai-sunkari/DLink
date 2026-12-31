from __future__ import annotations

import uuid
from typing import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.main import fastapi_app
from app.middleware.rate_limit import content_write_rate_limiter
from app.models import User, UserRole
from app.security.jwt import sign_auth_token


@pytest.fixture(autouse=True)
def _env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-key-at-least-32-chars")
    monkeypatch.setenv("ENVIRONMENT", "test")
    get_settings.cache_clear()
    content_write_rate_limiter._hits.clear()
    yield
    content_write_rate_limiter._hits.clear()
    get_settings.cache_clear()


@pytest.fixture()
def db_and_client() -> Generator[tuple[Session, TestClient], None, None]:
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    db = TestingSession()

    def _override():
        req_db = TestingSession()
        try:
            yield req_db
        finally:
            req_db.close()

    fastapi_app.dependency_overrides[get_db] = _override
    try:
        with TestClient(fastapi_app) as client:
            yield db, client
    finally:
        fastapi_app.dependency_overrides.clear()
        db.close()
        engine.dispose()


def _make_user(db: Session, role: UserRole = UserRole.STUDENT, label: str = "u"):
    u = User(
        id=f"{label}-{uuid.uuid4().hex[:8]}",
        email=f"{label}-{uuid.uuid4().hex[:6]}@dlink.test",
        collegeEmail=f"{label}-{uuid.uuid4().hex[:6]}@college.test",
        displayName=f"User {label}",
        handle=f"{label}_{uuid.uuid4().hex[:6]}",
        role=role,
        onboardingCompleted=True,
    )
    db.add(u)
    db.commit()
    tok = sign_auth_token(user_id=u.id, role=u.role)
    return u, {"Authorization": f"Bearer {tok}"}


def test_study_experience_shared_persistence_and_anonymous_privacy(db_and_client):
    db, client = db_and_client
    ua, ha = _make_user(db, UserRole.STUDENT, "a")
    ub, hb = _make_user(db, UserRole.STUDENT, "b")

    # Blank submission rejected
    r_blank = client.post("/api/study/experiences", json={"category": "Exam Tips", "title": "   ", "content": "   "}, headers=ha)
    assert r_blank.status_code == 400

    # Student A creates anonymous experience
    r_create = client.post(
        "/api/study/experiences",
        json={
            "category": "Exam Tips",
            "title": "DBMS Mid-Sem Strategy",
            "topic": "CS-301",
            "content": "Focus on B+ trees, normalization, and transactions.",
            "isAnonymous": True,
        },
        headers=ha,
    )
    assert r_create.status_code == 201, r_create.text
    exp = r_create.json()["experience"]
    assert exp["isOwn"] is True
    assert exp["isAnonymous"] is True
    assert exp["author"] is None
    assert "authorId" not in exp
    eid = exp["id"]

    # Student B sees it across accounts with zero identity leakage
    r_list = client.get("/api/study/experiences?limit=20", headers=hb)
    assert r_list.status_code == 200
    items = r_list.json()["experiences"]
    assert len(items) == 1
    b_view = items[0]
    assert b_view["id"] == eid
    assert b_view["isOwn"] is False
    assert b_view["author"] is None
    assert "authorId" not in b_view
    assert ua.id not in str(b_view)
    assert ua.displayName not in str(b_view)

    # Like toggle is duplicate-safe
    l1 = client.post(f"/api/study/experiences/{eid}/like", headers=hb)
    assert l1.status_code == 200 and l1.json() == {"id": eid, "liked": True, "likes": 1}
    l2 = client.post(f"/api/study/experiences/{eid}/like", headers=hb)
    assert l2.status_code == 200 and l2.json() == {"id": eid, "liked": False, "likes": 0}

    # Anonymous reply privacy + unauthorized delete denied
    rep = client.post(
        f"/api/study/experiences/{eid}/replies",
        json={"content": "Very helpful!", "isAnonymous": True},
        headers=hb,
    )
    assert rep.status_code == 201
    rid = rep.json()["reply"]["id"]
    rep_list_a = client.get(f"/api/study/experiences/{eid}/replies", headers=ha).json()["replies"]
    assert len(rep_list_a) == 1
    assert rep_list_a[0]["author"] is None
    assert rep_list_a[0]["isOwn"] is False
    assert "authorId" not in rep_list_a[0]

    assert client.delete(f"/api/study/experiences/{eid}", headers=hb).status_code == 403
    assert client.delete(f"/api/study/experiences/{eid}/replies/{rid}", headers=ha).status_code == 403
    assert client.delete(f"/api/study/experiences/{eid}/replies/{rid}", headers=hb).status_code == 200
    assert client.delete(f"/api/study/experiences/{eid}", headers=ha).status_code == 200
    assert client.get(f"/api/study/experiences/{eid}", headers=hb).status_code == 404


def test_study_experience_keyset_pagination_no_duplicates(db_and_client):
    db, client = db_and_client
    _ua, ha = _make_user(db, UserRole.STUDENT, "pg")
    for i in range(5):
        r = client.post(
            "/api/study/experiences",
            json={"category": "General", "title": f"Exp #{i}", "content": f"Detailed content #{i}"},
            headers=ha,
        )
        assert r.status_code == 201

    p1 = client.get("/api/study/experiences?limit=2", headers=ha).json()
    assert len(p1["experiences"]) == 2
    assert p1["hasMore"] is True
    cur = p1["nextCursor"]
    p2 = client.get(
        f"/api/study/experiences?limit=2&beforeCreatedAt={cur['beforeCreatedAt']}&beforeId={cur['beforeId']}",
        headers=ha,
    ).json()
    assert len(p2["experiences"]) == 2
    ids1 = {e["id"] for e in p1["experiences"]}
    ids2 = {e["id"] for e in p2["experiences"]}
    assert ids1.isdisjoint(ids2)
