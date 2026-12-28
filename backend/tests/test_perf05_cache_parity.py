"""Production-equivalent cache parity, single-flight stampede, and live-filter tests."""
from __future__ import annotations

import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.main import fastapi_app
from app.models import Bookmark, Comment, ModerationStatus, Post, PostReaction, User, UserRole
from app.security.jwt import sign_auth_token
from app.services.feed_cache import (
    _pool_entries,
    _pool_sf_lock,
    bind_cache_key,
    get_global_for_you_pool_stats,
    get_or_load_global_for_you_pool,
    invalidate_global_for_you_pool,
    reset_global_for_you_pool_stats,
)


@pytest.fixture()
def prod_like_db(tmp_path):
    invalidate_global_for_you_pool()
    reset_global_for_you_pool_stats()
    db_file = tmp_path / "perf05_prod_cache.sqlite3"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    session = TestingSession()

    def _override():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()

    fastapi_app.dependency_overrides[get_db] = _override
    try:
        yield session
    finally:
        session.close()
        fastapi_app.dependency_overrides.pop(get_db, None)
        invalidate_global_for_you_pool()
        engine.dispose()


def _user(db, uid: str) -> User:
    u = User(
        id=uid,
        email=f"{uid}@test.local",
        collegeEmail=f"{uid}@srmap.edu.in",
        registrationNumber=f"AP23{uid.upper()}",
        displayName=f"User {uid}",
        handle=f"@{uid}",
        role=UserRole.STUDENT,
        department="CSE",
        semester="Sem 5",
        year="3 Year",
        interests=["campus"],
        onboardingCompleted=True,
        isSuspended=False,
        tokenVersion=0,
    )
    db.add(u)
    return u


def _auth(u: User) -> dict[str, str]:
    return {"Authorization": f"Bearer {sign_auth_token(u.id, u.role)}"}


def test_single_flight_prevents_cache_stampede_under_swr(prod_like_db):
    """16 concurrent callers hitting an expired SWR pool trigger exactly 1 regeneration."""
    invalidate_global_for_you_pool()
    reset_global_for_you_pool_stats()
    bkey = bind_cache_key(prod_like_db)
    now = time.monotonic()
    # Seed an entry that is expired (fresh_until < now) but within SWR grace (swr_until > now)
    with _pool_sf_lock:
        _pool_entries[bkey] = (now - 1.0, now + 10.0, 0, ([{"id": "old"}], {}, {}, {}))

    calls = 0
    calls_lock = threading.Lock()
    barrier = threading.Barrier(16)

    def slow_loader():
        nonlocal calls
        with calls_lock:
            calls += 1
        time.sleep(0.15)
        return ([{"id": "new"}], {}, {}, {})

    def worker(_i: int):
        barrier.wait()
        return get_or_load_global_for_you_pool(prod_like_db, slow_loader)

    with ThreadPoolExecutor(max_workers=16) as pool:
        results = list(pool.map(worker, range(16)))

    assert len(results) == 16
    assert calls == 1, f"Expected single-flight regeneration == 1, got {calls}"
    stats = get_global_for_you_pool_stats()
    assert stats["regenerations"] == 1
    assert stats["swrServed"] == 15


def test_prod_cache_path_restores_exact_v1_self_exclusion_and_live_removal(prod_like_db):
    """With production-like shared pool cache enabled:
    1. Viewer's own reaction, multiple comments, and bookmark are excluded.
    2. Another user's engagement ranks higher than viewer's own identical engagement.
    3. A post removed after caching is immediately excluded on live hydration.
    """
    invalidate_global_for_you_pool()
    viewer = _user(prod_like_db, "p5_v")
    other = _user(prod_like_db, "p5_o")
    ts = datetime.now(timezone.utc)
    p_self = Post(
        id="p5_self", authorId=viewer.id, category="campus_voice", content="Self engaged post",
        moderationStatus=ModerationStatus.PUBLISHED, createdAt=ts, updatedAt=ts,
    )
    p_other = Post(
        id="p5_other", authorId=other.id, category="campus_voice", content="Other engaged post",
        moderationStatus=ModerationStatus.PUBLISHED, createdAt=ts, updatedAt=ts,
    )
    prod_like_db.add_all([p_self, p_other])
    # Viewer engages heavily with p_self (reaction + 3 comments + bookmark)
    prod_like_db.add(PostReaction(id="p5_r1", postId=p_self.id, userId=viewer.id, type="love"))
    for i in range(3):
        prod_like_db.add(Comment(id=f"p5_cs_{i}", postId=p_self.id, authorId=viewer.id, content=f"own {i}", moderationStatus=ModerationStatus.PUBLISHED))
    prod_like_db.add(Bookmark(id="p5_bm1", postId=p_self.id, userId=viewer.id))
    # Other engages with p_other (1 reaction + 1 comment)
    prod_like_db.add(PostReaction(id="p5_r2", postId=p_other.id, userId=other.id, type="fire"))
    prod_like_db.add(Comment(id="p5_co_0", postId=p_other.id, authorId=other.id, content="real", moderationStatus=ModerationStatus.PUBLISHED))
    prod_like_db.commit()

    real_settings = get_settings()
    fake_settings = real_settings.model_copy(update={"environment": "development"})
    client = TestClient(fastapi_app)
    with patch("app.api.routes.posts.get_settings", return_value=fake_settings):
        # Cold cache
        r1 = client.get("/api/posts?filter=for_you&page=1&limit=10&compact=true", headers=_auth(viewer))
        assert r1.status_code == 200
        ids1 = [p["id"] for p in r1.json()["posts"]]
        assert ids1.index("p5_other") < ids1.index("p5_self"), f"Expected self-exclusion on cold cache: {ids1}"

        # Warm cache hit
        r2 = client.get("/api/posts?filter=for_you&page=1&limit=10&compact=true", headers=_auth(viewer))
        assert r2.status_code == 200
        ids2 = [p["id"] for p in r2.json()["posts"]]
        assert ids2 == ids1, "Warm cache changed ranking order!"

        # Remove p_other WITHOUT clearing cache -> live hydration must drop it immediately!
        prod_like_db.get(Post, "p5_other").moderationStatus = ModerationStatus.REMOVED
        prod_like_db.commit()
        r3 = client.get("/api/posts?filter=for_you&page=1&limit=10&compact=true", headers=_auth(viewer))
        assert r3.status_code == 200
        ids3 = [p["id"] for p in r3.json()["posts"]]
        assert "p5_other" not in ids3, "Removed post leaked through warm cache!"
