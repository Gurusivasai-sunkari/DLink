"""PERF-08 regression tests: viewer-neutral fragment caches, ranker parity, and isolation."""
from __future__ import annotations

import random
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base, get_db
from app.main import fastapi_app
from app.models import (
    Bookmark,
    Comment,
    CommentLike,
    ModerationStatus,
    Post,
    PostReaction,
    User,
    UserRole,
)
from app.recommendations.ranker import (
    CandidateItem,
    RankingContext,
    diversify_fast_candidates,
    diversify_ranked_items,
)
from app.security.jwt import sign_auth_token
from app.services import feed_cache


@pytest.fixture()
def isolated_env(tmp_path):
    db_file = tmp_path / "perf08_test.sqlite3"
    engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False},
    )
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)

    def _override_get_db():
        db = Session()
        try:
            yield db
        finally:
            db.close()

    prev = fastapi_app.dependency_overrides.get(get_db)
    fastapi_app.dependency_overrides[get_db] = _override_get_db
    feed_cache.clear_fragment_caches()
    feed_cache.invalidate_global_for_you_pool()
    client = TestClient(fastapi_app)
    db = Session()
    try:
        yield client, db
    finally:
        db.close()
        if prev is not None:
            fastapi_app.dependency_overrides[get_db] = prev
        else:
            fastapi_app.dependency_overrides.pop(get_db, None)
        feed_cache.clear_fragment_caches()
        feed_cache.invalidate_global_for_you_pool()
        engine.dispose()


def _auth_headers(user_id: str, role: UserRole = UserRole.STUDENT) -> dict[str, str]:
    tok = sign_auth_token(user_id, role, token_version=0)
    return {"Authorization": f"Bearer {tok}"}


def _seed_user(db, uid: str, *, dept: str = "CSE", role: UserRole = UserRole.STUDENT) -> User:
    u = User(
        id=uid,
        email=f"{uid}@srmapu.edu.in",
        collegeEmail=f"{uid}@srmapu.edu.in",
        handle=f"h_{uid}",
        displayName=f"User {uid}",
        department=dept,
        year="2Y",
        role=role,
        onboardingCompleted=True,
        isSuspended=False,
        interests=["coding", "campus"],
        tokenVersion=0,
    )
    db.add(u)
    return u


def test_fragment_cache_viewer_isolation_and_no_internal_keys(isolated_env):
    """Viewer A and Viewer B must NEVER see each other's viewer-specific flags or internal keys."""
    client, db_session = isolated_env
    now = datetime.now(timezone.utc)
    _seed_user(db_session, "p8_a")
    _seed_user(db_session, "p8_b")
    post_pub = Post(
        id="p8_pub",
        authorId="p8_a",
        category="general",
        title="Public post",
        content="Hello everyone!",
        tags=["coding"],
        isAnonymous=False,
        moderationStatus=ModerationStatus.PUBLISHED,
        isArchived=False,
        createdAt=now - timedelta(minutes=2),
    )
    post_anon = Post(
        id="p8_anon",
        authorId="p8_a",
        category="confession",
        title="Secret",
        content="Confession content",
        tags=["campus"],
        isAnonymous=True,
        moderationStatus=ModerationStatus.PUBLISHED,
        isArchived=False,
        createdAt=now - timedelta(minutes=1),
    )
    db_session.add_all([post_pub, post_anon])
    db_session.add(Bookmark(id="p8_bm_a", postId="p8_pub", userId="p8_a"))
    db_session.add(PostReaction(id="p8_rx_a", postId="p8_pub", userId="p8_a", type="like"))
    cmt = Comment(
        id="p8_cmt_1",
        postId="p8_pub",
        authorId="p8_a",
        content="First comment",
        isAnonymous=False,
        moderationStatus=ModerationStatus.PUBLISHED,
        createdAt=now,
    )
    cmt_anon = Comment(
        id="p8_cmt_anon",
        postId="p8_pub",
        authorId="p8_a",
        content="Anon comment",
        isAnonymous=True,
        moderationStatus=ModerationStatus.PUBLISHED,
        createdAt=now,
    )
    db_session.add_all([cmt, cmt_anon])
    db_session.add(CommentLike(id="p8_cl_a", commentId="p8_cmt_1", userId="p8_a"))
    db_session.commit()

    # Viewer A populates fragment caches.
    res_a = client.get(
        "/api/posts?filter=latest&limit=20&compact=1",
        headers=_auth_headers("p8_a"),
    )
    assert res_a.status_code == 200
    posts_a = {p["id"]: p for p in res_a.json()["posts"]}
    assert posts_a["p8_pub"]["isOwnPost"] is True
    assert posts_a["p8_pub"]["bookmarked"] is True
    assert posts_a["p8_pub"]["myReaction"] == "like"
    assert posts_a["p8_anon"]["isOwnPost"] is True
    assert posts_a["p8_anon"]["author"] is None
    cmts_a = {c["id"]: c for c in posts_a["p8_pub"]["comments"]}
    assert cmts_a["p8_cmt_1"]["isOwnComment"] is True
    assert cmts_a["p8_cmt_1"]["likedByMe"] is True
    assert cmts_a["p8_cmt_anon"]["author"] is None

    # No internal cache keys may leak into JSON.
    for p in posts_a.values():
        for forbidden in ("_authorId", "_isAnon", "_rawImageUrls", "_rawAttachments", "_pollJson"):
            assert forbidden not in p

    # Viewer B hits warm fragment caches and must see ONLY Viewer B's state.
    res_b = client.get(
        "/api/posts?filter=latest&limit=20&compact=1",
        headers=_auth_headers("p8_b"),
    )
    assert res_b.status_code == 200
    posts_b = {p["id"]: p for p in res_b.json()["posts"]}
    assert posts_b["p8_pub"]["isOwnPost"] is False
    assert posts_b["p8_pub"]["bookmarked"] is False
    assert posts_b["p8_pub"]["myReaction"] is None
    assert posts_b["p8_anon"]["isOwnPost"] is False
    assert posts_b["p8_anon"]["author"] is None
    cmts_b = {c["id"]: c for c in posts_b["p8_pub"]["comments"]}
    assert cmts_b["p8_cmt_1"]["isOwnComment"] is False
    assert cmts_b["p8_cmt_1"]["likedByMe"] is False
    assert cmts_b["p8_cmt_1"]["likes"] == 1
    assert cmts_b["p8_cmt_anon"]["author"] is None
    assert cmts_b["p8_cmt_anon"]["isOwnComment"] is False

    stats = feed_cache.get_fragment_cache_stats()
    assert stats["postHits"] >= 2
    assert stats["commentHits"] >= 2


def test_fragment_cache_invalidation_on_edit_archive_and_comment(isolated_env):
    """Edits, archives, deletes, and new comments must be visible immediately."""
    client, db_session = isolated_env
    now = datetime.now(timezone.utc)
    _seed_user(db_session, "p8_ed_u")
    p = Post(
        id="p8_ed_p",
        authorId="p8_ed_u",
        category="general",
        title="Original Title",
        content="Original content",
        tags=["campus"],
        isAnonymous=False,
        moderationStatus=ModerationStatus.PUBLISHED,
        isArchived=False,
        createdAt=now,
    )
    db_session.add(p)
    db_session.commit()

    hdr = _auth_headers("p8_ed_u")
    r1 = client.get("/api/posts?filter=latest&limit=10&compact=1", headers=hdr)
    assert r1.status_code == 200
    item1 = next(x for x in r1.json()["posts"] if x["id"] == "p8_ed_p")
    assert item1["content"] == "Original content"

    # Edit post -> cached fragment must invalidate immediately.
    ed = client.patch(
        "/api/posts/p8_ed_p",
        json={"title": "Edited Title", "content": "Edited fresh content"},
        headers=hdr,
    )
    assert ed.status_code == 200
    r2 = client.get("/api/posts?filter=latest&limit=10&compact=1", headers=hdr)
    item2 = next(x for x in r2.json()["posts"] if x["id"] == "p8_ed_p")
    assert item2["content"] == "Edited fresh content"
    assert item2["commentCount"] == 0

    # Add comment -> comment fragment cache must invalidate immediately.
    cm = client.post(
        "/api/posts/p8_ed_p/comments",
        json={"content": "Brand new comment", "isAnonymous": False},
        headers=hdr,
    )
    assert cm.status_code == 201
    r3 = client.get("/api/posts?filter=latest&limit=10&compact=1", headers=hdr)
    item3 = next(x for x in r3.json()["posts"] if x["id"] == "p8_ed_p")
    assert item3["commentCount"] == 1
    assert any(c["content"] == "Brand new comment" for c in item3["comments"])

    # Archive post -> live visibility check removes it immediately.
    ar = client.patch("/api/posts/p8_ed_p/archive?isArchived=true", headers=hdr)
    assert ar.status_code == 200
    r4 = client.get("/api/posts?filter=latest&limit=10&compact=1", headers=hdr)
    assert all(x["id"] != "p8_ed_p" for x in r4.json()["posts"])


def test_fragment_cache_cross_worker_epoch_invalidation(isolated_env, monkeypatch):
    """Simulated Redis epoch bump must invalidate stale cached fragments across workers."""
    _, db_session = isolated_env
    store: dict[str, int] = {}

    class _FakeRedis:
        def mget(self, *keys):
            return [str(store[k]).encode() if k in store else None for k in keys]

        def incr(self, key):
            store[key] = store.get(key, 0) + 1
            return store[key]

    fake = _FakeRedis()
    monkeypatch.setattr(feed_cache, "_get_redis_safe", lambda: fake)

    feed_cache.set_cached_post_fragments(db_session, {"px1": {"id": "px1", "title": "v1"}})
    hits, _ = feed_cache.get_cached_post_fragments(db_session, ["px1"])
    assert "px1" in hits

    # Another worker bumps epoch via Redis.
    bkey = feed_cache.bind_cache_key(db_session)
    fake.incr(feed_cache._redis_post_epoch_key(bkey))
    hits_after, _ = feed_cache.get_cached_post_fragments(db_session, ["px1"])
    assert "px1" not in hits_after


def test_fragment_cache_concurrent_viewer_isolation(isolated_env):
    """Concurrent requests from different viewers must remain strictly isolated."""
    client, db_session = isolated_env
    now = datetime.now(timezone.utc)
    _seed_user(db_session, "p8_c1")
    _seed_user(db_session, "p8_c2")
    db_session.add(
        Post(
            id="p8_conc_p",
            authorId="p8_c1",
            category="general",
            title="Shared",
            content="Shared body",
            tags=["campus"],
            isAnonymous=False,
            moderationStatus=ModerationStatus.PUBLISHED,
            isArchived=False,
            createdAt=now,
        )
    )
    db_session.add(Bookmark(id="p8_conc_bm", postId="p8_conc_p", userId="p8_c1"))
    db_session.commit()

    h1 = _auth_headers("p8_c1")
    h2 = _auth_headers("p8_c2")

    def _fetch(is_owner: bool):
        r = client.get("/api/posts?filter=latest&limit=10&compact=1", headers=h1 if is_owner else h2)
        assert r.status_code == 200
        item = next(x for x in r.json()["posts"] if x["id"] == "p8_conc_p")
        assert item["isOwnPost"] is is_owner
        assert item["bookmarked"] is is_owner

    with ThreadPoolExecutor(max_workers=6) as ex:
        futs = [ex.submit(_fetch, i % 2 == 0) for i in range(16)]
        for f in futs:
            f.result()


def test_diversify_fast_candidates_matches_reference_1000_trials():
    """Bit-for-bit parity between diversify_fast_candidates and diversify_ranked_items."""
    rng = random.Random(2026)
    base_now = datetime(2026, 12, 28, 12, 0, 0, tzinfo=timezone.utc)
    cats = ["general", "opinion", "opinions", "confession", "campus_voice", "meme", "study"]
    tag_pool = ["coding", "campus", "memes", "hostel", "exams", "music", "sports", "ai", "#python", " Telugu "]
    depts = ["CSE", "ECE", "MECH", "BBA", None, ""]
    comms = ["c0", "c1", "c2", None]

    for _ in range(1000):
        n = rng.choice([0, 1, 2, 5, 10, 20, 40, 100])
        c_dicts, c_items, rmap, cmap, bmap = [], [], {}, {}, {}
        for i in range(n):
            pid = f"p{i}"
            cat = rng.choice(cats)
            tags = [rng.choice(tag_pool) for _ in range(rng.randint(0, 4))]
            comm_id = rng.choice(comms)
            dept = rng.choice(depts)
            is_anon = rng.random() < 0.25
            is_shared = rng.random() < 0.5
            created = base_now - timedelta(minutes=rng.randint(0, 10000))
            if rng.random() < 0.3:
                created = created.replace(tzinfo=None)
            author_id = f"u{rng.randint(0, 15)}"
            r_cnt = rng.randint(0, 15) if rng.random() < 0.7 else 0
            c_cnt = rng.randint(0, 10) if rng.random() < 0.6 else 0
            b_cnt = rng.randint(0, 5) if rng.random() < 0.4 else 0
            if r_cnt:
                rmap[pid] = r_cnt
            if c_cnt:
                cmap[pid] = c_cnt
            if b_cnt:
                bmap[pid] = b_cnt
            c_dicts.append(
                {
                    "id": pid,
                    "communityId": comm_id,
                    "category": cat,
                    "tags": tags,
                    "createdAt": created,
                    "authorId": author_id,
                    "isAnonymous": is_anon,
                    "isSharedToCampus": is_shared,
                    "author_dept": dept,
                    "_cat_l": cat.strip().lower(),
                    "_t_set": frozenset(t.strip().lstrip("#").lower() for t in tags if t.strip()),
                    "_created_ts": (
                        created.replace(tzinfo=timezone.utc) if created.tzinfo is None else created
                    ).timestamp(),
                    "_dept_l": dept.lower() if dept else "",
                }
            )
            c_items.append(
                CandidateItem(
                    id=pid,
                    source_type="post",
                    bucket="home",
                    category=cat,
                    tags=list(tags),
                    community_id=comm_id,
                    department=None if is_anon else dept,
                    engagement_raw=float(r_cnt + c_cnt * 2 + b_cnt * 1.5),
                    created_at=created,
                    author_id=None if is_anon else author_id,
                    is_shared_to_campus=is_shared,
                )
            )
        ctx = RankingContext(
            user_id="u0",
            user_interests=[rng.choice(tag_pool).strip().lstrip("#") for _ in range(rng.randint(0, 4))],
            joined_community_ids=[c for c in comms if c and rng.random() < 0.5],
            user_department=rng.choice(["CSE", "ECE", ""]),
            topic_affinities={
                t.strip().lstrip("#").lower(): rng.uniform(0.0, 5.0)
                for t in rng.sample(tag_pool, rng.randint(0, 4))
            },
            community_interest_tags=[rng.choice(tag_pool).strip().lstrip("#") for _ in range(rng.randint(0, 3))],
        )
        ref = [x.id for x in diversify_ranked_items(c_items, ctx, limit=n)]
        fast = diversify_fast_candidates(c_dicts, rmap, cmap, bmap, ctx, limit=n)
        assert ref == fast
