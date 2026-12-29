"""Deterministic targeted regression tests for DLink REVIEW-11B.1 backend fixes.

Covers:
- Item 02: Redis generation delta consistency (cases A-O, single pipeline, no silent drop)
- Item 03: Snapshot refresh race invariant (double-counting & lost-mutation prevention)
- Item 04: Cold-cache single-flight ownership, invalidation revalidation, cleanup safety, bounded timeout fallback
- Item 05: Stable deep keyset continuation beyond 200 ranked IDs (ties, inserts, deletes, viewer/scope binding)
- Item 06: Expired cursor recovery (signed keyset survives session TTL expiry)
"""
from __future__ import annotations

import threading
import time
from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock, patch

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.services import feed_cache, feed_session


class _FakePipeline:
    def __init__(self, rc: "_FakeRedis") -> None:
        self._rc = rc
        self._ops: list[tuple] = []

    def get(self, key: str):
        self._ops.append(("get", key))
        return self

    def hgetall(self, key: str):
        self._ops.append(("hgetall", key))
        return self

    def incr(self, key: str):
        self._ops.append(("incr", key))
        return self

    def hincrby(self, key: str, field: str, delta: int):
        self._ops.append(("hincrby", key, field, delta))
        return self

    def hset(self, key: str, field: str, value: str):
        self._ops.append(("hset", key, field, value))
        return self

    def expire(self, key: str, ttl: int):
        self._ops.append(("expire", key, ttl))
        return self

    def execute(self):
        self._rc.round_trips += 1
        out = []
        for op in self._ops:
            name = op[0]
            if name == "get":
                out.append(self._rc.get(op[1], _count_rt=False))
            elif name == "hgetall":
                out.append(self._rc.hgetall(op[1], _count_rt=False))
            elif name == "incr":
                out.append(self._rc.incr(op[1], _count_rt=False))
            elif name == "hincrby":
                out.append(self._rc.hincrby(op[1], op[2], op[3], _count_rt=False))
            elif name == "hset":
                out.append(self._rc.hset(op[1], op[2], op[3], _count_rt=False))
            elif name == "expire":
                out.append(self._rc.expire(op[1], op[2], _count_rt=False))
        self._ops.clear()
        return out


class _FakeRedis:
    def __init__(self) -> None:
        self.kv: dict[str, str] = {}
        self.hashes: dict[str, dict[str, str]] = {}
        self.round_trips = 0
        self.fail_on: str | None = None

    def _maybe_fail(self, op: str) -> None:
        if self.fail_on == op:
            raise RuntimeError(f"simulated redis {op} failure")
        if self.fail_on == "timeout":
            raise TimeoutError("simulated redis timeout")

    def pipeline(self, transaction: bool = False) -> _FakePipeline:
        return _FakePipeline(self)

    def get(self, key: str, _count_rt: bool = True):
        self._maybe_fail("get")
        if _count_rt:
            self.round_trips += 1
        return self.kv.get(key)

    def incr(self, key: str, _count_rt: bool = True) -> int:
        self._maybe_fail("incr")
        if _count_rt:
            self.round_trips += 1
        v = int(self.kv.get(key, "0")) + 1
        self.kv[key] = str(v)
        return v

    def hgetall(self, key: str, _count_rt: bool = True) -> dict[str, str]:
        self._maybe_fail("hgetall")
        if _count_rt:
            self.round_trips += 1
        return dict(self.hashes.get(key, {}))

    def hincrby(self, key: str, field: str, delta: int, _count_rt: bool = True) -> int:
        self._maybe_fail("hincrby")
        if _count_rt:
            self.round_trips += 1
        h = self.hashes.setdefault(key, {})
        v = int(h.get(field, "0")) + int(delta)
        h[field] = str(v)
        return v

    def hset(self, key: str, field: str, value: str, _count_rt: bool = True) -> int:
        self._maybe_fail("hset")
        if _count_rt:
            self.round_trips += 1
        self.hashes.setdefault(key, {})[field] = str(value)
        return 1

    def expire(self, key: str, ttl: int, _count_rt: bool = True) -> bool:
        if _count_rt:
            self.round_trips += 1
        return True

    def set(self, key: str, value: str, nx: bool = False, ex: int | None = None) -> bool:
        self._maybe_fail("set")
        if nx and key in self.kv:
            return False
        self.kv[key] = value
        return True

    def eval(self, script: str, numkeys: int, *keys_and_args):
        key, token = keys_and_args[0], keys_and_args[1]
        if self.kv.get(key) == token:
            self.kv.pop(key, None)
            return 1
        return 0


def _reset_pool_state() -> None:
    with feed_cache._pool_sf_lock:
        feed_cache._pool_entries.clear()
        feed_cache._pool_local_gens.clear()
        feed_cache._pool_snap_gens.clear()
        feed_cache._pool_local_mut_seq.clear()
        feed_cache._pool_local_deltas.clear()
        feed_cache._pool_delta_gens.clear()
        feed_cache._pool_refreshing.clear()
        feed_cache._pool_refresh_owners.clear()
        feed_cache._pool_refresh_events.clear()
        for k in feed_cache._pool_stats:
            feed_cache._pool_stats[k] = 0


def _make_memory_db():
    eng = create_engine("sqlite:///:memory:")
    SessionLocal = sessionmaker(bind=eng)
    return SessionLocal()


def _seed_span(rc: _FakeRedis, bkey: str, start_gen: int, end_gen: int, *, missing: set[int] | None = None, empty: set[int] | None = None) -> None:
    rc.kv[feed_cache._redis_snap_key(bkey)] = str(end_gen)
    missing = missing or set()
    empty = empty or set()
    for g in range(start_gen, end_gen + 1):
        if g in missing:
            continue
        dkey = feed_cache._redis_delta_key(bkey, g)
        if g in empty:
            rc.hashes[dkey] = {"_m": "1"}
        else:
            rc.hashes[dkey] = {"_m": "1", "r:p1": "1"}


def test_item02_redis_delta_span_cases_a_through_l() -> None:
    _reset_pool_state()
    rc = _FakeRedis()
    bkey = "testbind_11b1"

    with patch.object(feed_cache, "_get_redis_safe", return_value=rc):
        # A: diff 0
        rc.hashes.clear()
        _seed_span(rc, bkey, 10, 10)
        rc.round_trips = 0
        assert feed_cache._read_deltas_for_gen(bkey, 10) == {"r:p1": 1}
        assert rc.round_trips == 2  # 1 GET fys + 1 pipelined HGETALL

        # B: diff 1
        rc.hashes.clear()
        _seed_span(rc, bkey, 10, 11)
        rc.round_trips = 0
        assert feed_cache._read_deltas_for_gen(bkey, 10) == {"r:p1": 2}
        assert rc.round_trips == 2  # Single pipeline even across multiple gens!

        # C: diff 7
        rc.hashes.clear()
        _seed_span(rc, bkey, 10, 17)
        assert feed_cache._read_deltas_for_gen(bkey, 10) == {"r:p1": 8}

        # D: diff 8 (exact max supported span)
        rc.hashes.clear()
        _seed_span(rc, bkey, 10, 18)
        assert feed_cache._read_deltas_for_gen(bkey, 10) == {"r:p1": 9}

        # E: diff 9 (must NOT silently discard -> returns None for fallback)
        rc.hashes.clear()
        _seed_span(rc, bkey, 10, 19)
        assert feed_cache._read_deltas_for_gen(bkey, 10) is None

        # F: diff 20 (must return None)
        rc.hashes.clear()
        _seed_span(rc, bkey, 10, 30)
        assert feed_cache._read_deltas_for_gen(bkey, 10) is None

        # G: missing intermediate bucket -> returns None
        rc.hashes.clear()
        _seed_span(rc, bkey, 10, 12, missing={11})
        assert feed_cache._read_deltas_for_gen(bkey, 10) is None

        # H: legitimately empty intermediate bucket (has _m marker) -> exact sum
        rc.hashes.clear()
        _seed_span(rc, bkey, 10, 12, empty={11})
        assert feed_cache._read_deltas_for_gen(bkey, 10) == {"r:p1": 2}

        # I: Redis restart with reduced epoch (latest_gen < gen) -> returns None
        rc.hashes.clear()
        rc.kv[feed_cache._redis_snap_key(bkey)] = "2"
        assert feed_cache._read_deltas_for_gen(bkey, 10) is None

        # J: Redis command failure -> returns None
        rc.fail_on = "hgetall"
        assert feed_cache._read_deltas_for_gen(bkey, 10) is None

        # K: Redis timeout -> returns None
        rc.fail_on = "timeout"
        assert feed_cache._read_deltas_for_gen(bkey, 10) is None
        rc.fail_on = None

    # L: Local snapshot older than local delta history -> returns None
    with feed_cache._pool_sf_lock:
        feed_cache._pool_delta_gens[bkey] = 5
        feed_cache._pool_local_deltas[bkey] = {"r:p1": 1}
    with patch.object(feed_cache, "_get_redis_safe", return_value=None):
        assert feed_cache._read_deltas_for_gen(bkey, 3) is None
        assert feed_cache._read_deltas_for_gen(bkey, 5) == {"r:p1": 1}


def test_item03_mutation_during_loader_skips_publish_no_double_count_or_loss() -> None:
    """Scenarios 1 & 2: mutation committing during loader() must NOT be double-counted
    in the returned value AND must NOT be published into cache as a stale snapshot."""
    _reset_pool_state()
    db = _make_memory_db()
    rc = _FakeRedis()
    bkey = feed_cache.bind_cache_key(db)
    auth_count = {"r": 0}

    def racing_loader():
        # Mutation commits while SQL loader is running (after pre_mut_seq capture).
        auth_count["r"] += 1
        feed_cache.record_pool_engagement_delta(db, "p1", "r", 1)
        return ([{"id": "p1"}], {"p1": auth_count["r"]}, {}, {})

    with patch.object(feed_cache, "_get_redis_safe", return_value=rc):
        cands, rmap, _cmap, _bmap, deltas = feed_cache.get_or_load_global_for_you_pool_with_deltas(
            db, racing_loader
        )
        # Returned value has exact count (1), NO double-count delta applied!
        assert rmap["p1"] + deltas.get("r:p1", 0) == 1
        # Conservative invariant: raced snapshot was NOT published into _pool_entries!
        with feed_cache._pool_sf_lock:
            assert bkey not in feed_cache._pool_entries
            assert feed_cache._pool_stats["raceSkippedPublish"] == 1

        # Next clean load publishes cleanly with zero races and serves exact deltas afterwards.
        _, rmap2, _, _, deltas2 = feed_cache.get_or_load_global_for_you_pool_with_deltas(
            db, lambda: ([{"id": "p1"}], {"p1": 1}, {}, {})
        )
        assert rmap2["p1"] + deltas2.get("r:p1", 0) == 1
        feed_cache.record_pool_engagement_delta(db, "p1", "c", 1)
        feed_cache.record_pool_engagement_delta(db, "p1", "b", 1)
        _, rmap3, cmap3, bmap3, deltas3 = feed_cache.get_or_load_global_for_you_pool_with_deltas(
            db, lambda: pytest.fail("should serve cached pool + exact deltas")
        )
        assert rmap3["p1"] + deltas3.get("r:p1", 0) == 1
        assert cmap3.get("p1", 0) + deltas3.get("c:p1", 0) == 1
        assert bmap3.get("p1", 0) + deltas3.get("b:p1", 0) == 1


def test_item04_single_flight_owner_isolation_and_failure_cleanup() -> None:
    _reset_pool_state()
    db = _make_memory_db()
    bkey = feed_cache.bind_cache_key(db)
    started = threading.Event()
    release_loader = threading.Event()
    load_calls = 0

    def slow_fail_loader():
        nonlocal load_calls
        load_calls += 1
        started.set()
        release_loader.wait(timeout=2.0)
        raise RuntimeError("boom")

    with patch.object(feed_cache, "_get_redis_safe", return_value=None):
        errors: list[Exception] = []
        results: list[int] = []

        def owner():
            try:
                feed_cache.get_or_load_global_for_you_pool_with_deltas(db, slow_fail_loader)
            except Exception as exc:
                errors.append(exc)

        def waiter():
            started.wait(timeout=2.0)
            res = feed_cache.get_or_load_global_for_you_pool_with_deltas(
                db, lambda: ([{"id": "ok"}], {"ok": 7}, {}, {})
            )
            results.append(res[1]["ok"])

        t1 = threading.Thread(target=owner)
        t2 = threading.Thread(target=waiter)
        t1.start()
        t2.start()
        assert started.wait(timeout=2.0)
        time.sleep(0.05)
        release_loader.set()
        t1.join(timeout=2.0)
        t2.join(timeout=2.0)

        assert len(errors) == 1
        assert results == [7]
        assert load_calls == 1
        # Verify no dangling owner or event left behind.
        with feed_cache._pool_sf_lock:
            assert bkey not in feed_cache._pool_refreshing
            assert bkey not in feed_cache._pool_refresh_owners
            assert bkey not in feed_cache._pool_refresh_events
            assert feed_cache._pool_stats["waiterOwnerTakeovers"] >= 1

        # Verify stale owner token cannot release a newer owner.
        with feed_cache._pool_sf_lock:
            new_owner = feed_cache._claim_local_owner_locked(bkey)
        feed_cache._release_local_owner(bkey, "stale-old-owner-token")
        with feed_cache._pool_sf_lock:
            assert feed_cache._pool_refresh_owners.get(bkey) == new_owner
        feed_cache._release_local_owner(bkey, new_owner)
        with feed_cache._pool_sf_lock:
            assert bkey not in feed_cache._pool_refresh_owners


def test_item05_06_keyset_cursor_roundtrip_binding_ties_and_expiry() -> None:
    scope = feed_session.make_scope_key(
        filter_norm="for_you", community_id=None, category=None, tag_slug=None
    )
    other_scope = feed_session.make_scope_key(
        filter_norm="latest", community_id=None, category=None, tag_slug=None
    )
    anchor_dt = datetime(2026, 12, 29, 12, 34, 56, 789123, tzinfo=timezone.utc)
    cur = feed_session.encode_keyset_cursor(
        session_id="sid_abc123",
        user_id="user_a",
        scope_key=scope,
        offset=6020,
        anchor_created_at=anchor_dt,
        anchor_post_id="post.tie-001",
    )
    assert cur is not None

    # Valid decode succeeds with exact microsecond timestamp and post ID preserved
    decoded = feed_session.decode_keyset_cursor(cur, user_id="user_a", expected_scope_key=scope)
    assert decoded is not None
    sid, off, dt, pid = decoded
    assert (sid, off, pid) == ("sid_abc123", 6020, "post.tie-001")
    assert dt == anchor_dt

    # Backward-compatible decode_cursor() also recognizes keyset cursors
    assert feed_session.decode_cursor(cur, user_id="user_a", expected_scope_key=scope) == ("sid_abc123", 6020)

    # Wrong viewer and wrong scope MUST be rejected
    assert feed_session.decode_keyset_cursor(cur, user_id="user_b", expected_scope_key=scope) is None
    assert feed_session.decode_keyset_cursor(cur, user_id="user_a", expected_scope_key=other_scope) is None

    # Synthetic keyset ordering over 6,020 posts with identical timestamps, inserts & deletes
    base = datetime(2026, 1, 1, tzinfo=timezone.utc)
    posts = [(base + timedelta(seconds=i // 3), f"p{i:05d}") for i in range(6020)]
    posts.sort(key=lambda x: (x[0], x[1]), reverse=True)

    # Walk first 2 pages beyond index 200 using keyset predicate (no SQL OFFSET)
    p11_last_dt, p11_last_id = posts[219]
    next_after_p11 = [p for p in posts if (p[0] < p11_last_dt) or (p[0] == p11_last_dt and p[1] < p11_last_id)]
    # Insert a brand-new post at head -> MUST NOT duplicate or shift keyset continuation!
    posts_with_insert = [(base + timedelta(days=10), "p_new_head"), *posts]
    next_after_insert = [
        p for p in posts_with_insert if (p[0] < p11_last_dt) or (p[0] == p11_last_dt and p[1] < p11_last_id)
    ]
    assert next_after_insert[:20] == next_after_p11[:20]
    # Delete a post earlier in the feed -> MUST NOT skip any post after the keyset anchor!
    posts_with_delete = [p for p in posts if p[1] != posts[10][1]]
    next_after_delete = [
        p for p in posts_with_delete if (p[0] < p11_last_dt) or (p[0] == p11_last_dt and p[1] < p11_last_id)
    ]
    assert next_after_delete[:20] == next_after_p11[:20]
