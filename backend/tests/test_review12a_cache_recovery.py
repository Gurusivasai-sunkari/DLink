"""REVIEW-12A B03: Single-flight waiter SWR/freshness expiry & lock cleanup tests."""
from __future__ import annotations

import threading
import time
from unittest.mock import MagicMock, patch

import app.services.feed_cache as fc


def _reset_pool() -> None:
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


def test_b03_waiter_never_serves_entry_past_swr_grace() -> None:
    """Waiter MUST discard an expired entry even if its generation still matches."""
    _reset_pool()
    db = MagicMock()
    db.get_bind.return_value.url = "sqlite:///b03_swr_expiry.db"
    bkey = fc.bind_cache_key(db)

    past = time.monotonic() - 10.0
    fc._pool_entries[bkey] = (past, past, 0, ([{"id": "expired"}], {}, {}, {}))
    fc._pool_local_gens[bkey] = 0
    fc._pool_snap_gens[bkey] = 0
    ev = threading.Event()
    fc._pool_refreshing.add(bkey)
    fc._pool_refresh_owners[bkey] = "owner1"
    fc._pool_refresh_events[bkey] = ev

    def finish_owner_without_publish():
        time.sleep(0.05)
        fc._release_local_owner(bkey, "owner1")

    t = threading.Thread(target=finish_owner_without_publish)
    t.start()
    with patch.object(fc, "_get_redis_safe", return_value=None):
        c, _, _, _, _ = fc.get_or_load_global_for_you_pool_with_deltas(
            db, lambda: ([{"id": "fresh"}], {}, {}, {})
        )
    t.join(timeout=2.0)

    assert c == [{"id": "fresh"}]
    assert fc._pool_refreshing == set()
    _reset_pool()


def test_b03_old_owner_cannot_release_new_owners_event() -> None:
    """Stale owner token release is a no-op when a newer owner holds the key."""
    _reset_pool()
    bkey = "test_bind_owner"
    with fc._pool_sf_lock:
        tok1 = fc._claim_local_owner_locked(bkey)
        tok2 = fc._claim_local_owner_locked(bkey)
    fc._release_local_owner(bkey, tok1)
    assert fc._pool_refresh_owners.get(bkey) == tok2
    assert bkey in fc._pool_refreshing
    fc._release_local_owner(bkey, tok2)
    assert bkey not in fc._pool_refreshing
    assert bkey not in fc._pool_refresh_owners
    _reset_pool()


def test_b03_redis_lock_release_never_falls_back_to_non_atomic_delete() -> None:
    """If Lua eval fails, lock release MUST NOT issue non-atomic GET+DELETE."""
    rc = MagicMock()
    rc.eval.side_effect = RuntimeError("NOSCRIPT / EVAL disabled")
    fc._release_redis_lock(rc, "dlink:fyl:b1", "tok1")
    rc.get.assert_not_called()
    rc.delete.assert_not_called()
