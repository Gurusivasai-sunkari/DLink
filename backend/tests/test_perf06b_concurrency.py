"""PERFORMANCE-06B concurrency, deadlock, delta double-count, and Redis lock-ownership tests."""
from __future__ import annotations

import threading
import time
from concurrent.futures import ThreadPoolExecutor

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database.session import Base
from app.services import feed_cache


def _mem_session(tmp_path):
    db_file = tmp_path / "perf06b_cache.sqlite3"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    return Session(), engine


def test_ttl_refresh_does_not_double_count_prior_deltas(tmp_path):
    """Deltas from an expired snapshot MUST NOT be double-counted after loader() reloads DB totals."""
    db, engine = _mem_session(tmp_path)
    try:
        feed_cache.invalidate_global_for_you_pool()
        feed_cache.reset_global_for_you_pool_stats()

        # Snapshot 1: p1 has 10 reactions.
        feed_cache.get_or_load_global_for_you_pool_with_deltas(
            db, lambda: ([{"id": "p1"}], {"p1": 10}, {}, {})
        )
        # During TTL window, 3 reactions happen -> delta = +3 (live DB now has 13).
        feed_cache.record_pool_engagement_delta(db, "p1", "r", 1)
        feed_cache.record_pool_engagement_delta(db, "p1", "r", 1)
        feed_cache.record_pool_engagement_delta(db, "p1", "r", 1)

        # Force TTL expiry without bumping invalidation generation.
        bkey = feed_cache.bind_cache_key(db)
        with feed_cache._pool_sf_lock:
            fresh_u, swr_u, gen, val = feed_cache._pool_entries[bkey]
            feed_cache._pool_entries[bkey] = (time.monotonic() - 1.0, swr_u, gen, val)

        # Refresh loads fresh DB total = 13. Deltas MUST be 0 (not +3 -> 16!).
        _, rmap, _, _, deltas = feed_cache.get_or_load_global_for_you_pool_with_deltas(
            db, lambda: ([{"id": "p1"}], {"p1": 13}, {}, {})
        )
        assert rmap["p1"] + deltas.get("r:p1", 0) == 13, (
            f"Double-counted delta! base={rmap['p1']} delta={deltas.get('r:p1', 0)}"
        )
    finally:
        feed_cache.invalidate_global_for_you_pool()
        db.close()
        engine.dispose()


def test_bounded_deadlock_check_under_concurrent_hits_deltas_and_invalidations(tmp_path):
    """32 concurrent threads mixing cache hits, deltas, invalidations, and refreshes must never deadlock."""
    db, engine = _mem_session(tmp_path)
    try:
        feed_cache.invalidate_global_for_you_pool()
        errors: list[BaseException] = []
        done = threading.Event()

        def task(idx: int):
            try:
                for step in range(40):
                    if (idx + step) % 11 == 0:
                        feed_cache.invalidate_global_for_you_pool(db)
                    elif (idx + step) % 3 == 0:
                        feed_cache.record_pool_engagement_delta(db, f"p{step % 5}", "r", 1 if step % 2 == 0 else -1)
                    else:
                        feed_cache.get_or_load_global_for_you_pool_with_deltas(
                            db, lambda: ([{"id": "p0"}], {"p0": 10}, {}, {})
                        )
            except BaseException as exc:
                errors.append(exc)

        def runner():
            with ThreadPoolExecutor(max_workers=16) as pool:
                futs = [pool.submit(task, i) for i in range(32)]
                for f in futs:
                    f.result(timeout=10.0)
            done.set()

        t = threading.Thread(target=runner, daemon=True)
        t.start()
        assert done.wait(timeout=15.0), "DEADLOCK detected in feed_cache concurrent access!"
        assert not errors, f"Concurrent errors: {errors!r}"
    finally:
        feed_cache.invalidate_global_for_you_pool()
        db.close()
        engine.dispose()


def test_redis_lock_release_verifies_ownership():
    """Releasing a lock must NOT delete a lock owned by another worker."""
    class FakeRedis:
        def __init__(self):
            self.store = {}
            self.deleted = []

        def eval(self, _script, _numkeys, key, expected):
            if self.store.get(key) == expected:
                del self.store[key]
                self.deleted.append(key)
                return 1
            return 0

        def get(self, key):
            return self.store.get(key)

        def delete(self, key):
            self.store.pop(key, None)
            self.deleted.append(key)

    r = FakeRedis()
    r.store["lock:a"] = "worker-2-token"
    feed_cache._release_redis_lock(r, "lock:a", "worker-1-expired-token")
    assert r.store.get("lock:a") == "worker-2-token", "Must NOT delete another worker's lock"
    assert r.deleted == []

    feed_cache._release_redis_lock(r, "lock:a", "worker-2-token")
    assert "lock:a" not in r.store, "Owner MUST release its own lock"
    assert r.deleted == ["lock:a"]
