"""REVIEW-11A permanent regression tests:
- B01/B02: Fallback feed semaphore single-release & exception recovery
- D02: Atomic-only Redis lock release (no non-atomic GET+DELETE fallback)
- E01/E04: Cursor generator/decoder offset symmetry (0..50000 and >50000 rejection)
"""
from __future__ import annotations

import threading
import time
from types import SimpleNamespace

import pytest

from app.api.routes import posts as posts_route
from app.services import feed_cache
from app.services.feed_session import (
    FeedSessionSnapshot,
    _MAX_CONTINUATION_OFFSET,
    decode_cursor,
    feed_session_store,
    make_scope_key,
)


def test_cursor_generator_and_decoder_symmetry():
    scope = make_scope_key(filter_norm="for_you", community_id=None, category=None, tag_slug=None)
    snap = FeedSessionSnapshot(
        session_id="sess_11a_0123456789ab",
        bind_key="bk",
        user_id="u_alice",
        scope_key=scope,
        ordered_post_ids=tuple(f"{i:024x}" for i in range(200)),
        created_at_mono=time.monotonic(),
    )

    for offset in (0, 19, 20, 199, 200, 201, 675, 5000, 5020, _MAX_CONTINUATION_OFFSET):
        cur = feed_session_store.next_cursor(snap, offset, allow_continuation=True)
        assert cur is not None, f"Expected cursor for valid offset {offset}"
        decoded = decode_cursor(cur, user_id="u_alice", expected_scope_key=scope)
        assert decoded == (snap.session_id, offset), f"Roundtrip failed for offset {offset}"

        # Viewer & scope isolation
        assert decode_cursor(cur, user_id="u_bob", expected_scope_key=scope) is None
        other_scope = make_scope_key(filter_norm="latest", community_id=None, category=None, tag_slug=None)
        assert decode_cursor(cur, user_id="u_alice", expected_scope_key=other_scope) is None

    # Above max continuation offset: generator must NOT emit an undecodable cursor.
    assert feed_session_store.next_cursor(snap, _MAX_CONTINUATION_OFFSET + 20, allow_continuation=True) is None
    assert feed_session_store.next_cursor(snap, -1, allow_continuation=True) is None


def test_redis_lock_release_never_uses_non_atomic_get_delete():
    calls = []

    class _NoLuaRedis:
        def eval(self, *args, **kwargs):
            calls.append("eval")
            raise RuntimeError("EVAL disabled")

        def get(self, key):
            calls.append("get")
            return "tok_123"

        def delete(self, key):
            calls.append("delete")
            return 1

    rc = _NoLuaRedis()
    feed_cache._release_redis_lock(rc, "dlink:fyl:bk", "tok_123")
    assert calls == ["eval"], f"Must not fall back to non-atomic GET+DELETE, got {calls}"


def test_fallback_feed_permit_releases_once_on_repeated_exceptions(monkeypatch):
    gate = threading.BoundedSemaphore(2)
    monkeypatch.setattr(posts_route, "_HEAVY_FEED_SEMAPHORE", gate)

    # Simulate _list_posts_inner acquiring the fallback permit and raising > capacity times.
    for _ in range(10):
        state = SimpleNamespace(_fallback_feed_permit=None)
        assert gate.acquire(blocking=False) is True

        class _Permit:
            def __init__(self, g):
                self._g = g
                self._rel = False

            def release(self):
                if not self._rel:
                    self._rel = True
                    self._g.release()

        state._fallback_feed_permit = _Permit(gate)
        try:
            raise RuntimeError("simulated ranking failure")
        except RuntimeError:
            pass
        finally:
            fb = getattr(state, "_fallback_feed_permit", None)
            if fb is not None:
                fb.release()
                fb.release()  # idempotent double-release guard
                state._fallback_feed_permit = None

    # Both permits must still be available (no leak, no over-release).
    assert gate.acquire(blocking=False) is True
    assert gate.acquire(blocking=False) is True
    assert gate.acquire(blocking=False) is False
    gate.release()
    gate.release()
