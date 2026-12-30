"""REVIEW-12A B01: Permanent regression tests for fallback semaphore permit ownership."""
from __future__ import annotations

import threading
import time
from unittest.mock import MagicMock, patch

import pytest

import app.services.feed_cache as fc


def _reset_pool_state() -> None:
    with fc._pool_sf_lock:
        fc._pool_entries.clear()
        fc._pool_local_gens.clear()
        fc._pool_snap_gens.clear()
        fc._pool_local_mut_seq.clear()
        fc._pool_local_inflight.clear()
        fc._pool_seen_redis_snap.clear()
        fc._pool_local_deltas.clear()
        fc._pool_delta_gens.clear()
        fc._pool_refreshing.clear()
        fc._pool_refresh_owners.clear()
        fc._pool_refresh_events.clear()
        for k in fc._pool_stats:
            fc._pool_stats[k] = 0


def _drain_and_verify_permits_restored() -> None:
    assert fc._pool_timeout_fallback_sem.acquire(blocking=False) is True
    assert fc._pool_timeout_fallback_sem.acquire(blocking=False) is True
    assert fc._pool_timeout_fallback_sem.acquire(blocking=False) is False
    fc._pool_timeout_fallback_sem.release()
    fc._pool_timeout_fallback_sem.release()


def _make_mock_db(tag: str) -> MagicMock:
    db = MagicMock()
    db.get_bind.return_value.url = f"sqlite:///b01_{tag}.db"
    return db


@pytest.mark.parametrize("total_callers", [1, 6, 16, 32, 64])
def test_b01_bounded_fallback_loader_concurrency(total_callers: int) -> None:
    """1 blocked owner + (N-1) waiting callers MUST never exceed 1 owner + 2 fallback loaders."""
    _reset_pool_state()
    orig_wt = fc._POOL_WAITER_TIMEOUT_SECONDS
    orig_ft = fc._POOL_FALLBACK_ACQUIRE_TIMEOUT_SECONDS
    fc._POOL_WAITER_TIMEOUT_SECONDS = 0.15
    fc._POOL_FALLBACK_ACQUIRE_TIMEOUT_SECONDS = 0.15
    db = _make_mock_db(f"n{total_callers}")

    lock = threading.Lock()
    active = 0
    max_active = 0
    busy_errors = 0
    succeeded = 0
    owner_entered = threading.Event()
    release_loaders = threading.Event()

    def loader(is_owner: bool):
        nonlocal active, max_active
        with lock:
            active += 1
            if active > max_active:
                max_active = active
        if is_owner:
            owner_entered.set()
        release_loaders.wait(timeout=4.0)
        with lock:
            active -= 1
        return ([{"id": "p1"}], {"p1": 1}, {}, {})

    def run_caller(is_owner: bool):
        nonlocal busy_errors, succeeded
        try:
            res = fc.get_or_load_global_for_you_pool_with_deltas(db, lambda: loader(is_owner))
            assert res[0] == [{"id": "p1"}]
            with lock:
                succeeded += 1
        except fc.FeedCapacityBusyError:
            with lock:
                busy_errors += 1

    try:
        with patch.object(fc, "_get_redis_safe", return_value=None):
            t_owner = threading.Thread(target=run_caller, args=(True,))
            t_owner.start()
            assert owner_entered.wait(timeout=2.0)

            waiters = [threading.Thread(target=run_caller, args=(False,)) for _ in range(total_callers - 1)]
            for t in waiters:
                t.start()

            if total_callers > 1:
                time.sleep(0.55)
            with lock:
                observed_max = max_active
            release_loaders.set()
            t_owner.join(timeout=4.0)
            for t in waiters:
                t.join(timeout=4.0)

        assert observed_max <= min(3, total_callers), (
            f"Expected max concurrent loaders <= {min(3, total_callers)}, got {observed_max}"
        )
        assert succeeded + busy_errors == total_callers
        if total_callers > 3:
            assert busy_errors >= 1
        stats = fc.get_global_for_you_pool_stats()
        if total_callers > 3:
            assert stats["fallbackExhausted"] >= 1
        _drain_and_verify_permits_restored()
    finally:
        fc._POOL_WAITER_TIMEOUT_SECONDS = orig_wt
        fc._POOL_FALLBACK_ACQUIRE_TIMEOUT_SECONDS = orig_ft
        _reset_pool_state()


def test_b01_owner_completes_while_fallback_waits_reuses_cache() -> None:
    """When original owner publishes while a timed-out waiter waits for a permit, cache is reused."""
    _reset_pool_state()
    orig_wt = fc._POOL_WAITER_TIMEOUT_SECONDS
    orig_ft = fc._POOL_FALLBACK_ACQUIRE_TIMEOUT_SECONDS
    fc._POOL_WAITER_TIMEOUT_SECONDS = 0.1
    fc._POOL_FALLBACK_ACQUIRE_TIMEOUT_SECONDS = 0.5
    db = _make_mock_db("owner_finishes")

    owner_entered = threading.Event()
    allow_owner_finish = threading.Event()
    fallback_loader_calls = 0

    def owner_loader():
        owner_entered.set()
        allow_owner_finish.wait(timeout=3.0)
        return ([{"id": "owner_val"}], {"owner_val": 7}, {}, {})

    def fallback_loader():
        nonlocal fallback_loader_calls
        fallback_loader_calls += 1
        return ([{"id": "fallback_val"}], {}, {}, {})

    # Hold both permits initially so waiter blocks on permit acquisition
    assert fc._pool_timeout_fallback_sem.acquire(blocking=False)
    assert fc._pool_timeout_fallback_sem.acquire(blocking=False)
    try:
        with patch.object(fc, "_get_redis_safe", return_value=None):
            t_owner = threading.Thread(
                target=lambda: fc.get_or_load_global_for_you_pool_with_deltas(db, owner_loader)
            )
            t_owner.start()
            assert owner_entered.wait(timeout=2.0)

            waiter_result = []
            t_waiter = threading.Thread(
                target=lambda: waiter_result.append(
                    fc.get_or_load_global_for_you_pool_with_deltas(db, fallback_loader)
                )
            )
            t_waiter.start()
            # Let waiter timeout on owner event and enter permit wait
            time.sleep(0.2)
            # Now owner completes and populates cache before waiter's permit acquire finishes
            allow_owner_finish.set()
            t_owner.join(timeout=3.0)
            t_waiter.join(timeout=3.0)

        assert fallback_loader_calls == 0
        assert waiter_result and waiter_result[0][0] == [{"id": "owner_val"}]
        assert fc.get_global_for_you_pool_stats()["fallbackCacheReused"] >= 1
    finally:
        fc._pool_timeout_fallback_sem.release()
        fc._pool_timeout_fallback_sem.release()
        fc._POOL_WAITER_TIMEOUT_SECONDS = orig_wt
        fc._POOL_FALLBACK_ACQUIRE_TIMEOUT_SECONDS = orig_ft
        _drain_and_verify_permits_restored()
        _reset_pool_state()


def test_b01_owner_exception_wakes_waiter_and_permits_restore() -> None:
    """Owner failure cleans ownership, wakes waiter, and leaves all permits usable."""
    _reset_pool_state()
    db = _make_mock_db("owner_exc")
    owner_entered = threading.Event()
    fail_now = threading.Event()

    def failing_owner():
        owner_entered.set()
        fail_now.wait(timeout=2.0)
        raise RuntimeError("boom")

    errors = []
    results = []
    with patch.object(fc, "_get_redis_safe", return_value=None):
        t_owner = threading.Thread(
            target=lambda: _capture(lambda: fc.get_or_load_global_for_you_pool_with_deltas(db, failing_owner), errors)
        )
        t_owner.start()
        assert owner_entered.wait(timeout=2.0)
        t_waiter = threading.Thread(
            target=lambda: results.append(
                fc.get_or_load_global_for_you_pool_with_deltas(db, lambda: ([{"id": "ok"}], {}, {}, {}))
            )
        )
        t_waiter.start()
        time.sleep(0.05)
        fail_now.set()
        t_owner.join(timeout=3.0)
        t_waiter.join(timeout=3.0)

    assert len(errors) == 1
    assert results and results[0][0] == [{"id": "ok"}]
    assert fc._pool_refreshing == set()
    assert fc._pool_refresh_owners == {}
    _drain_and_verify_permits_restored()
    _reset_pool_state()


def _capture(fn, errors):
    try:
        fn()
    except Exception as exc:
        errors.append(exc)
