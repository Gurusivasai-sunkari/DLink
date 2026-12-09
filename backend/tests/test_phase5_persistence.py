from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.main import fastapi_app
from app.middleware.rate_limit import auth_rate_limiter, content_write_rate_limiter
from app.models import User, UserRole
from app.security.jwt import sign_auth_token


@pytest.fixture(autouse=True)
def _p5_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "phase5-persistence-jwt-secret-32chars")
    monkeypatch.setenv("ENVIRONMENT", "test")
    auth_rate_limiter._hits.clear()
    content_write_rate_limiter._hits.clear()
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture()
def p5_db(tmp_path):
    db_file = tmp_path / "p5_test.db"
    engine = create_engine(
        f"sqlite:///{db_file.as_posix()}",
        connect_args={"check_same_thread": False},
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
        yield db
    finally:
        db.close()
        fastapi_app.dependency_overrides.clear()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()


def _seed_p5_users(db):
    s1 = User(email="p5.s1@srmapu.edu.in", displayName="S1", handle="@p5s1", role=UserRole.STUDENT, onboardingCompleted=True)
    s2 = User(email="p5.s2@srmapu.edu.in", displayName="S2", handle="@p5s2", role=UserRole.STUDENT, onboardingCompleted=True)
    susp = User(email="p5.susp@srmapu.edu.in", displayName="Susp", handle="@p5susp", role=UserRole.STUDENT, isSuspended=True, onboardingCompleted=True)
    mod = User(email="p5.mod@srmapu.edu.in", displayName="Mod", handle="@p5mod", role=UserRole.MODERATOR, onboardingCompleted=True)
    db.add_all([s1, s2, susp, mod])
    db.commit()
    for u in (s1, s2, susp, mod):
        db.refresh(u)
    return s1, s2, susp, mod


def _hdr(u: User) -> dict[str, str]:
    return {"Authorization": f"Bearer {sign_auth_token(u.id, u.role)}"}


def test_poll_voting_duplicate_concurrent_and_comment_likes(p5_db):
    s1, s2, susp, _ = _seed_p5_users(p5_db)
    client = TestClient(fastapi_app)

    post_res = client.post(
        "/api/posts",
        headers=_hdr(s1),
        json={
            "category": "poll",
            "content": "Best hostel mess item?",
            "pollJson": {
                "question": "Best breakfast?",
                "endsIn": "24h",
                "options": [
                    {"id": "opt1", "text": "Dosa", "votes": 0},
                    {"id": "opt2", "text": "Idli", "votes": 0},
                ],
            },
        },
    )
    assert post_res.status_code == 201
    post_id = post_res.json()["post"]["id"]

    # Invalid option -> 400; suspended -> 403; unauth -> 401
    assert client.post(f"/api/posts/{post_id}/poll/vote", json={"optionId": "opt1"}).status_code == 401
    assert client.post(f"/api/posts/{post_id}/poll/vote", headers=_hdr(susp), json={"optionId": "opt1"}).status_code == 403
    assert client.post(f"/api/posts/{post_id}/poll/vote", headers=_hdr(s1), json={"optionId": "invalid"}).status_code == 400

    # Concurrent vote attempts from s1 -> exactly one 200 and one 409
    def cast_s1():
        return client.post(f"/api/posts/{post_id}/poll/vote", headers=_hdr(s1), json={"optionId": "opt1"}).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        codes = sorted(list(pool.map(lambda _: cast_s1(), range(2))))
    assert codes == [200, 409]

    # s2 votes opt2 -> 50% / 50%
    v2 = client.post(f"/api/posts/{post_id}/poll/vote", headers=_hdr(s2), json={"optionId": "opt2"})
    assert v2.status_code == 200
    poll = v2.json()["poll"]
    assert poll["totalVotes"] == 2
    assert poll["options"][0]["percentage"] == 50
    assert poll["options"][1]["percentage"] == 50

    # Comment like & unlike
    c_res = client.post(f"/api/posts/{post_id}/comments", headers=_hdr(s1), json={"content": "Dosa wins!"})
    c_id = c_res.json()["comment"]["id"]

    lk1 = client.post(f"/api/posts/{post_id}/comments/{c_id}/like", headers=_hdr(s2))
    assert lk1.status_code == 200 and lk1.json() == {"liked": True, "likes": 1}

    feed = client.get("/api/posts", headers=_hdr(s2)).json()["posts"]
    comment_item = next(p for p in feed if p["id"] == post_id)["comments"][0]
    assert comment_item["likes"] == 1 and comment_item["likedByMe"] is True

    lk2 = client.post(f"/api/posts/{post_id}/comments/{c_id}/like", headers=_hdr(s2))
    assert lk2.status_code == 200 and lk2.json() == {"liked": False, "likes": 0}

    # Deleted/unpublished poll cannot be voted on (400)
    assert client.delete(f"/api/posts/{post_id}", headers=_hdr(s1)).status_code == 200
    assert (
        client.post(f"/api/posts/{post_id}/poll/vote", headers=_hdr(s2), json={"optionId": "opt1"}).status_code
        == 400
    )


def test_doubt_solved_permissions_and_fun_zone_persistence(p5_db):
    s1, s2, susp, mod = _seed_p5_users(p5_db)
    client = TestClient(fastapi_app)

    # Doubt solved permissions
    d = client.post(
        "/api/study/doubts",
        headers=_hdr(s1),
        json={
            "subject": "OS",
            "department": "CSE",
            "semester": "Sem 4",
            "category": "Theory",
            "title": "Deadlock conditions?",
            "details": "What are Coffman's 4 conditions?",
        },
    )
    assert d.status_code == 201
    doubt_id = d.json()["doubt"]["id"]

    # Non-author student forbidden (403)
    assert client.patch(f"/api/study/doubts/{doubt_id}/solved", headers=_hdr(s2)).status_code == 403
    # Author toggles solved=True
    t1 = client.patch(f"/api/study/doubts/{doubt_id}/solved", headers=_hdr(s1))
    assert t1.status_code == 200 and t1.json()["solved"] is True
    # Moderator can toggle solved=False
    t2 = client.patch(f"/api/study/doubts/{doubt_id}/solved", headers=_hdr(mod))
    assert t2.status_code == 200 and t2.json()["solved"] is False

    # Fun Zone: QOTD (anonymous privacy + duplicate prevention)
    qotd = client.get("/api/fun-zone/qotd", headers=_hdr(s1))
    assert qotd.status_code == 200
    qr = client.post(
        "/api/fun-zone/qotd/responses",
        headers=_hdr(s1),
        json={"text": "24/7 coffee machine in library!", "isAnonymous": True},
    )
    assert qr.status_code == 201
    assert qr.json()["response"]["authorLabel"] == "Anonymous Student"
    assert (
        client.post(
            "/api/fun-zone/qotd/responses",
            headers=_hdr(s1),
            json={"text": "Duplicate answer", "isAnonymous": False},
        ).status_code
        == 409
    )

    # Fun Zone: Campus Memes + Reactions
    meme = client.post(
        "/api/fun-zone/memes",
        headers=_hdr(s1),
        json={"caption": "Exam tomorrow, opening syllabus now", "isAnonymous": False},
    )
    assert meme.status_code == 201
    meme_id = meme.json()["meme"]["id"]
    react = client.post(f"/api/fun-zone/memes/{meme_id}/react", headers=_hdr(s2), json={"type": "fire"})
    assert react.status_code == 200 and react.json()["reactions"]["fire"] == 1
    with ThreadPoolExecutor(max_workers=2) as pool:
        r_codes = list(
            pool.map(
                lambda _: client.post(
                    f"/api/fun-zone/memes/{meme_id}/react", headers=_hdr(s2), json={"type": "laugh"}
                ).status_code,
                range(2),
            )
        )
    assert all(code == 200 for code in r_codes)
    assert len(client.get("/api/fun-zone/memes", headers=_hdr(s2)).json()["memes"]) == 1

    # Fun Zone: Campus Battles + duplicate prevention
    battles = client.get("/api/fun-zone/battles", headers=_hdr(s1)).json()["battles"]
    battle_id = battles[0]["id"]
    bv = client.post(f"/api/fun-zone/battles/{battle_id}/vote", headers=_hdr(s1), json={"side": "right"})
    assert bv.status_code == 200 and bv.json()["battle"]["right"]["percentage"] == 100
    assert client.post(f"/api/fun-zone/battles/{battle_id}/vote", headers=_hdr(s1), json={"side": "left"}).status_code == 409

    # Fun Zone: Creative Corner (anonymous privacy + like toggle + suspended rejection)
    cr = client.post(
        "/api/fun-zone/creative",
        headers=_hdr(s1),
        json={"kind": "Poetry", "title": "Monsoon Hostel", "content": "Rain on concrete...", "isAnonymous": True},
    )
    assert cr.status_code == 201
    cr_id = cr.json()["entry"]["id"]
    entries = client.get("/api/fun-zone/creative", headers=_hdr(s2)).json()["entries"]
    assert entries[0]["author"] is None
    assert client.post(f"/api/fun-zone/creative/{cr_id}/like", headers=_hdr(s2)).json() == {"liked": True, "likes": 1}
    assert client.post(f"/api/fun-zone/creative/{cr_id}/like", headers=_hdr(susp)).status_code == 403
