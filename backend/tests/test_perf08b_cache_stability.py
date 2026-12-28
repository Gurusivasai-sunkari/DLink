"""PERF-08B regression tests: TTL jitter, SWR single-flight, scoped invalidation, stale-write guard, own_q parity."""
from __future__ import annotations

import time
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base
from app.models import (
    Bookmark,
    Comment,
    ModerationStatus,
    Post,
    PostReaction,
    User,
    UserRole,
)
from app.services import feed_cache


@pytest.fixture()
def db(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'p08b.sqlite3'}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    feed_cache.clear_fragment_caches()
    s = Session()
    try:
        yield s
    finally:
        s.close()
        feed_cache.clear_fragment_caches()
        engine.dispose()


class _FakePipeline:
    def __init__(self, r):
        self._r = r
        self._ops = []

    def get(self, key):
        self._ops.append(("get", key))
        return self

    def hmget(self, key, fields):
        self._ops.append(("hmget", key, list(fields)))
        return self

    def execute(self):
        out = []
        for op in self._ops:
            if op[0] == "get":
                v = self._r.kv.get(op[1])
                out.append(str(v).encode() if v is not None else None)
            elif op[0] == "hmget":
                h = self._r.hashes.get(op[1], {})
                out.append([str(h[f]).encode() if f in h else None for f in op[2]])
        return out


class _FakeRedis:
    def __init__(self):
        self.kv: dict[str, int] = {}
        self.hashes: dict[str, dict[str, int]] = {}
        self.global_incrs = 0
        self.hash_incrs = 0

    def pipeline(self, transaction=False):
        return _FakePipeline(self)

    def incr(self, key):
        self.global_incrs += 1
        self.kv[key] = self.kv.get(key, 0) + 1
        return self.kv[key]

    def hincrby(self, key, field, amount):
        self.hash_incrs += 1
        h = self.hashes.setdefault(key, {})
        h[field] = h.get(field, 0) + amount
        return h[field]

    def expire(self, key, seconds):
        return True


def test_scoped_invalidation_does_not_wipe_unrelated_posts(db, monkeypatch):
    """Editing or commenting on p1 must NEVER invalidate p2..p20 or bump global Redis epoch."""
    fake = _FakeRedis()
    monkeypatch.setattr(feed_cache, "_get_redis_safe", lambda: fake)

    frags = {f"p{i}": {"id": f"p{i}", "title": f"Post {i}"} for i in range(1, 21)}
    feed_cache.set_cached_post_fragments(db, frags)

    # Scoped invalidation of ONLY p1
    feed_cache.invalidate_post_fragments("p1", db)
    assert fake.global_incrs == 0
    assert fake.hash_incrs == 1

    hits, _ = feed_cache.get_cached_post_fragments(db, [f"p{i}" for i in range(1, 21)])
    assert "p1" not in hits
    assert len(hits) == 19
    for i in range(2, 21):
        assert f"p{i}" in hits


def test_scoped_comment_invalidation_preserves_other_threads(db, monkeypatch):
    """New comment on p1 must NOT invalidate cached comment previews for p2..p10."""
    fake = _FakeRedis()
    monkeypatch.setattr(feed_cache, "_get_redis_safe", lambda: fake)

    cfrags = {f"p{i}": ([], {}, {"commentCount": i, "replyCount": 0}) for i in range(1, 11)}
    feed_cache.set_cached_comment_fragments(db, cfrags)

    feed_cache.invalidate_comment_fragments("p1", db)
    assert fake.global_incrs == 0
    assert fake.hash_incrs == 1

    hits, _ = feed_cache.get_cached_comment_fragments(db, [f"p{i}" for i in range(1, 11)])
    assert "p1" not in hits
    assert len(hits) == 9


def test_per_key_ttl_jitter_spreads_expirations(db, monkeypatch):
    """Assigned TTLs for batch-written keys must lie within [12, 18]s post / [16, 24]s comment and vary."""
    monkeypatch.setattr(feed_cache, "_get_redis_safe", lambda: None)
    bkey = feed_cache.bind_cache_key(db)
    t_before = time.monotonic()
    feed_cache.set_cached_post_fragments(db, {f"jp{i}": {"id": f"jp{i}"} for i in range(50)})
    feed_cache.set_cached_comment_fragments(db, {f"jc{i}": ([], {}, {}) for i in range(50)})

    post_ttls = [feed_cache._post_fragments[(bkey, f"jp{i}")][0] - t_before for i in range(50)]
    cmt_ttls = [feed_cache._comment_fragments[(bkey, f"jc{i}")][0] - t_before for i in range(50)]

    assert min(post_ttls) >= 11.9 and max(post_ttls) <= 18.2
    assert (max(post_ttls) - min(post_ttls)) >= 2.0  # genuinely jittered
    assert min(cmt_ttls) >= 15.9 and max(cmt_ttls) <= 24.2
    assert (max(cmt_ttls) - min(cmt_ttls)) >= 3.0


def test_swr_single_flight_prevents_duplicate_refresh_on_expiry(db, monkeypatch):
    """When a key crosses fresh_until inside SWR window, 1st caller owns refresh, 2nd serves stale."""
    monkeypatch.setattr(feed_cache, "_get_redis_safe", lambda: None)
    feed_cache.set_cached_post_fragments(db, {"swr1": {"id": "swr1", "v": 1}})
    bkey = feed_cache.bind_cache_key(db)
    # Force entry into SWR window (fresh_until in past, swr_until in future)
    now = time.monotonic()
    _, _, ep, rv, val = feed_cache._post_fragments[(bkey, "swr1")]
    feed_cache._post_fragments[(bkey, "swr1")] = (now - 1.0, now + 9.0, ep, rv, val)

    # First caller claims single-flight refresh ownership -> miss
    h1, _ = feed_cache.get_cached_post_fragments(db, ["swr1"])
    assert "swr1" not in h1
    # Second concurrent caller sees refresh in flight -> serves stale immediately
    h2, _ = feed_cache.get_cached_post_fragments(db, ["swr1"])
    assert h2["swr1"]["v"] == 1

    # Exception-safe release restores eligibility
    feed_cache.release_fragment_refresh(db, ["swr1"], is_comment=False)
    stats = feed_cache.get_fragment_cache_stats()
    assert stats["postSwrServed"] == 1
    assert stats["postRefreshStarts"] == 1
    assert stats["postRefreshing"] == 0


def test_stale_write_guard_drops_older_generation_publication(db, monkeypatch):
    """An in-flight loader from rev=0 MUST NOT overwrite after invalidation bumped rev=1."""
    monkeypatch.setattr(feed_cache, "_get_redis_safe", lambda: None)
    feed_cache.set_cached_post_fragments(db, {"race1": {"id": "race1", "title": "v0"}})
    # Simulate edit happening while another loader had snapshotted epoch=0, rev=0
    feed_cache.invalidate_post_fragments("race1", db)
    feed_cache.set_cached_post_fragments(db, {"race1": {"id": "race1", "title": "STALE_v0"}}, epoch=0, revs={"race1": 0})

    hits, _ = feed_cache.get_cached_post_fragments(db, ["race1"])
    assert "race1" not in hits
    assert feed_cache.get_fragment_cache_stats()["postRefreshDroppedStale"] == 1


def test_own_q_timestamp_condition_matches_direct_in_list(db):
    """Verify own_q createdAt >= oldest_ts deduction matches direct postId IN cids for normal timestamps."""
    now = datetime.now(timezone.utc)
    u = User(
        id="oq_u", email="oq@srmapu.edu.in", collegeEmail="oq@srmapu.edu.in",
        handle="@oq", displayName="OQ", department="CSE", year="2Y",
        role=UserRole.STUDENT, onboardingCompleted=True, isSuspended=False,
        interests=[], tokenVersion=0,
    )
    db.add(u)
    p_new = Post(
        id="oq_new", authorId="oq_u", category="general", content="new",
        tags=[], isAnonymous=False, moderationStatus=ModerationStatus.PUBLISHED,
        isArchived=False, createdAt=now - timedelta(hours=1),
    )
    p_old = Post(
        id="oq_old", authorId="oq_u", category="general", content="old",
        tags=[], isAnonymous=False, moderationStatus=ModerationStatus.PUBLISHED,
        isArchived=False, createdAt=now - timedelta(days=5),
    )
    db.add_all([p_new, p_old])
    db.add(PostReaction(id="oq_r1", postId="oq_new", userId="oq_u", type="like", createdAt=now - timedelta(minutes=30)))
    db.add(PostReaction(id="oq_r2", postId="oq_old", userId="oq_u", type="like", createdAt=now - timedelta(days=4)))
    db.add(Comment(id="oq_c1", postId="oq_new", authorId="oq_u", content="hi", isAnonymous=False, moderationStatus=ModerationStatus.PUBLISHED, createdAt=now - timedelta(minutes=20)))
    db.add(Bookmark(id="oq_b1", postId="oq_new", userId="oq_u", createdAt=now - timedelta(minutes=10)))
    db.commit()

    cids_set = {"oq_new"}
    oldest_ts = p_new.createdAt
    # Direct IN reference
    ref_r = db.query(PostReaction.postId).filter(PostReaction.userId == "oq_u", PostReaction.postId.in_(cids_set)).all()
    # Timestamp-bounded scan filtered by cids_set
    opt_r = [r for r in db.query(PostReaction.postId).filter(PostReaction.userId == "oq_u", PostReaction.createdAt >= oldest_ts).all() if r[0] in cids_set]
    assert sorted(ref_r) == sorted(opt_r) == [("oq_new",)]
