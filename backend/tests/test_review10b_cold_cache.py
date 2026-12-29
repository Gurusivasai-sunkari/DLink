"""REVIEW-10B R10-01 regression tests: cold-cache single-flight & generation safety."""
from __future__ import annotations

import threading
import time
from types import SimpleNamespace

import pytest

from app.services import feed_cache


class _FakeDB:
    def __init__(self, tag: str) -> None:
        self._bind = SimpleNamespace(url=f"sqlite:///review10b_{tag}.db")

    def get_bind(self):
        return self._bind


@pytest.mark.parametrize("callers", [1, 6, 16, 32, 64])
def test_cold_cache_single_flight_exactly_one_loader(callers: int):
    db = _FakeDB(f"sf_{callers}_{time.monotonic_ns()}")
    feed_cache.invalidate_global_for_you_pool(db)
    calls = 0
    lock = threading.Lock()
    barrier = threading.Barrier(callers)

    def loader():
        nonlocal calls
        with lock:
            calls += 1
        time.sleep(0.05)
        return ([{"id": "p1"}], {"p1": 1}, {}, {})

    results = []
    res_lock = threading.Lock()

    def worker():
        barrier.wait()
        out = feed_cache.get_or_load_global_for_you_pool_with_deltas(db, loader)
        with res_lock:
            results.append(out[0][0]["id"])

    threads = [threading.Thread(target=worker) for _ in range(callers)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=10)

    assert calls == 1, f"Expected 1 loader execution for {callers} cold callers, got {calls}"
    assert len(results) == callers
    assert all(r == "p1" for r in results)


def test_cold_cache_owner_exception_wakes_waiter_without_deadlock():
    db = _FakeDB(f"exc_{time.monotonic_ns()}")
    feed_cache.invalidate_global_for_you_pool(db)
    attempts = 0
    lock = threading.Lock()
    entered = threading.Event()
    proceed = threading.Event()

    def loader():
        nonlocal attempts
        with lock:
            attempts += 1
            a = attempts
        if a == 1:
            entered.set()
            proceed.wait(timeout=2.0)
            raise RuntimeError("transient db error")
        return ([{"id": "recovered"}], {"recovered": 2}, {}, {})

    errors = []
    successes = []

    def owner():
        try:
            feed_cache.get_or_load_global_for_you_pool_with_deltas(db, loader)
        except RuntimeError as exc:
            errors.append(str(exc))

    def waiter():
        entered.wait(timeout=2.0)
        out = feed_cache.get_or_load_global_for_you_pool_with_deltas(db, loader)
        successes.append(out[0][0]["id"])

    t1 = threading.Thread(target=owner)
    t2 = threading.Thread(target=waiter)
    t1.start()
    t2.start()
    entered.wait(timeout=2.0)
    time.sleep(0.05)
    proceed.set()
    t1.join(timeout=5)
    t2.join(timeout=5)

    assert errors == ["transient db error"]
    assert successes == ["recovered"]
    bkey = feed_cache.bind_cache_key(db)
    assert bkey not in feed_cache._pool_refreshing
    assert bkey not in feed_cache._pool_refresh_events


def test_cold_cache_mutation_during_loader_does_not_publish_stale():
    db = _FakeDB(f"inval_{time.monotonic_ns()}")
    feed_cache.invalidate_global_for_you_pool(db)
    bkey = feed_cache.bind_cache_key(db)

    def loader():
        feed_cache.invalidate_global_for_you_pool(db)
        return ([{"id": "stale"}], {}, {}, {})

    feed_cache.get_or_load_global_for_you_pool_with_deltas(db, loader)
    assert bkey not in feed_cache._pool_entries
