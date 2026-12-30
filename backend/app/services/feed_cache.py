"""Bounded, thread-safe TTL caches for high-traffic read-path metadata.

All keys are scoped by a short hash of the SQLAlchemy bind URL so isolated test
databases never share entries. Never caches serialized user-specific post lists
or private content across accounts.
"""
from __future__ import annotations

import hashlib
import random
import threading
import time
from collections import OrderedDict
from typing import Any, Callable

from sqlalchemy.orm import Session

_DEFAULT_MAX_USERS = 2048
_DEFAULT_MAX_BINDS = 16


_bind_key_cache: dict[str, str] = {}
_bind_key_lock = threading.Lock()


def bind_cache_key(db: Session) -> str:
    bind = db.get_bind()
    raw_url = str(bind.url)
    # Ephemeral in-memory SQLite engines share the same URL string across isolated
    # test databases; include engine identity so tests never share cached fragments.
    if ":memory:" in raw_url or raw_url.rstrip("/") == "sqlite:":
        return f"mem:{id(bind):x}"
    cached = _bind_key_cache.get(raw_url)
    if cached is not None:
        return cached
    digest = hashlib.sha256(raw_url.encode("utf-8")).hexdigest()[:16]
    with _bind_key_lock:
        if len(_bind_key_cache) >= 64:
            _bind_key_cache.clear()
        _bind_key_cache[raw_url] = digest
    return digest


class _BoundedTTLCache:
    def __init__(self, *, max_entries: int, ttl_seconds: float) -> None:
        self._max_entries = max_entries
        self._ttl_seconds = ttl_seconds
        self._lock = threading.Lock()
        self._data: OrderedDict[Any, tuple[float, Any]] = OrderedDict()

    def get(self, key: Any) -> Any:
        now = time.monotonic()
        with self._lock:
            entry = self._data.get(key)
            if entry is None:
                return None
            ts, value = entry
            if (now - ts) >= self._ttl_seconds:
                self._data.pop(key, None)
                return None
            self._data.move_to_end(key)
            return value

    def set(self, key: Any, value: Any) -> None:
        now = time.monotonic()
        with self._lock:
            self._data[key] = (now, value)
            self._data.move_to_end(key)
            while len(self._data) > self._max_entries:
                self._data.popitem(last=False)

    def delete(self, key: Any) -> None:
        with self._lock:
            self._data.pop(key, None)

    def delete_where(self, predicate: Any) -> None:
        with self._lock:
            for k in [k for k in self._data if predicate(k)]:
                self._data.pop(k, None)

    def clear(self) -> None:
        with self._lock:
            self._data.clear()


_topic_affinity_cache = _BoundedTTLCache(max_entries=_DEFAULT_MAX_USERS, ttl_seconds=30.0)
_joined_communities_cache = _BoundedTTLCache(max_entries=_DEFAULT_MAX_USERS, ttl_seconds=20.0)
_global_highlights_cache = _BoundedTTLCache(max_entries=_DEFAULT_MAX_BINDS, ttl_seconds=15.0)
_public_community_ids_cache = _BoundedTTLCache(max_entries=_DEFAULT_MAX_BINDS, ttl_seconds=30.0)
_global_for_you_pool_cache = _BoundedTTLCache(max_entries=_DEFAULT_MAX_BINDS, ttl_seconds=10.0)

# Single-flight + stale-while-revalidate + exact engagement delta ledger for the
# global For You candidate pool. Eliminates correlated thundering-herd stampedes
# while preserving exact V1 self-excluded engagement totals across mutations and
# multiple workers (when Redis is enabled).
_POOL_FRESH_TTL_BASE = 10.0
_POOL_JITTER_RANGE = 1.5
_POOL_SWR_GRACE_SECONDS = 15.0
_POOL_DELTA_TTL_SECONDS = 60
_POOL_DELTA_MAX_SPAN = 8
_POOL_DELTA_MARKER_FIELD = "_m"
_POOL_WAITER_TIMEOUT_SECONDS = 3.0
_POOL_FALLBACK_ACQUIRE_TIMEOUT_SECONDS = 0.5
_POOL_INFLIGHT_TTL_SECONDS = 15.0
_pool_timeout_fallback_sem = threading.BoundedSemaphore(2)
_pool_sf_lock = threading.Lock()
# bind_key -> (fresh_until, swr_until, generation, value)
_pool_entries: dict[str, tuple[float, float, int, Any]] = {}
_pool_local_gens: dict[str, int] = {}
_pool_snap_gens: dict[str, int] = {}
_pool_local_mut_seq: dict[str, int] = {}
# bind_key -> {lease_token: monotonic_expiry} for active DB-commit-to-delta fences
_pool_local_inflight: dict[str, dict[str, float]] = {}
# Tracks binds that have published a Redis snapshot epoch so a wiped Redis (None at gen 0) is detected.
_pool_seen_redis_snap: set[str] = set()
# bind_key -> {field: delta}
_pool_local_deltas: dict[str, dict[str, int]] = {}
_pool_delta_gens: dict[str, int] = {}
_pool_refreshing: set[str] = set()
_pool_refresh_owners: dict[str, str] = {}
_pool_refresh_events: dict[str, threading.Event] = {}
_pool_stats: dict[str, int] = {
    "hits": 0,
    "swrServed": 0,
    "misses": 0,
    "regenerations": 0,
    "deltasApplied": 0,
    "deltaFallbacks": 0,
    "raceSkippedPublish": 0,
    "mutationRaceFallbacks": 0,
    "deltaWriteFailures": 0,
    "deltaAmbiguousInvalidations": 0,
    "expiredFenceInvalidations": 0,
    "invalidationFailures": 0,
    "redisFailures": 0,
    "waiterTimeouts": 0,
    "waiterOwnerTakeovers": 0,
    "fallbackWaiters": 0,
    "fallbackExecuted": 0,
    "fallbackExhausted": 0,
    "fallbackCacheReused": 0,
    "lastDeltaRedisCommands": 0,
    "lastDeltaRoundTrips": 0,
    "lastDeltaPayloadBytes": 0,
}


class FeedCapacityBusyError(RuntimeError):
    """Raised when no valid cache entry exists and all fallback loader permits are exhausted."""


class EngagementMutationFence:
    """Two-phase lease tracking a DB engagement mutation across commit -> Redis delta publish."""

    __slots__ = ("bkey", "post_id", "kind", "token", "expires_mono", "expires_ms", "redis_failed", "closed")

    def __init__(
        self,
        bkey: str,
        post_id: str,
        kind: str,
        token: str,
        expires_mono: float,
        expires_ms: int,
        redis_failed: bool = False,
    ) -> None:
        self.bkey = bkey
        self.post_id = post_id
        self.kind = kind
        self.token = token
        self.expires_mono = expires_mono
        self.expires_ms = expires_ms
        self.redis_failed = redis_failed
        self.closed = False

    def is_expired(self, *, now_mono: float | None = None, now_ms: int | None = None) -> bool:
        nm = time.monotonic() if now_mono is None else now_mono
        nms = int(time.time() * 1000) if now_ms is None else now_ms
        return nm >= self.expires_mono or nms >= self.expires_ms


def _get_redis_safe():
    try:
        from app.integrations.redis_client import get_redis_client
        return get_redis_client()
    except Exception:
        return None


def _redis_prefix() -> str:
    try:
        from app.core.config import get_settings
        return get_settings().effective_redis_prefix
    except Exception:
        return "dlink:local"


def _redis_gen_key(bkey: str) -> str:
    return f"{_redis_prefix()}:fyg:{bkey}"


def _redis_snap_key(bkey: str) -> str:
    """Separate snapshot epoch key for delta isolation so routine TTL refreshes
    on Worker 1 NEVER invalidate Worker 2 (fixes 2-worker ping-pong loop)."""
    return f"{_redis_prefix()}:fys:{bkey}"


def _redis_mut_seq_key(bkey: str) -> str:
    """Monotonic engagement mutation counter used to detect SQL snapshot vs delta races."""
    return f"{_redis_prefix()}:fym:{bkey}"


def _redis_inflight_key(bkey: str) -> str:
    """Lease-based ZSET of in-flight engagement mutations between pre-commit and delta publish."""
    return f"{_redis_prefix()}:fyp:{bkey}"


_REDIS_RECORD_DELTA_LUA = (
    "if ARGV[7] ~= '' then "
    "  local score = redis.call('zscore', KEYS[3], ARGV[7]) "
    "  if (not score) or (tonumber(score) <= tonumber(ARGV[8])) then "
    "    redis.call('zrem', KEYS[3], ARGV[7]) "
    "    redis.call('incr', KEYS[4]) "
    "    return 'EXPIRED' "
    "  end "
    "end "
    "local snap = redis.call('get', KEYS[1]) or ARGV[1] "
    "local dkey = ARGV[2] .. snap "
    "redis.call('hincrby', dkey, ARGV[3], tonumber(ARGV[4])) "
    "redis.call('hset', dkey, ARGV[5], '1') "
    "redis.call('expire', dkey, tonumber(ARGV[6])) "
    "redis.call('incr', KEYS[2]) "
    "if ARGV[7] ~= '' then redis.call('zrem', KEYS[3], ARGV[7]) end "
    "return snap"
)


def _redis_delta_key(bkey: str, gen: int) -> str:
    return f"{_redis_prefix()}:fyd:{bkey}:{gen}"


def _redis_lock_key(bkey: str) -> str:
    return f"{_redis_prefix()}:fyl:{bkey}"


def _read_remote_gen(bkey: str) -> int | None:
    rc = _get_redis_safe()
    if rc is None:
        return None
    try:
        raw = rc.get(_redis_gen_key(bkey))
        return int(raw) if raw is not None else 0
    except Exception:
        return None


def _prune_local_inflight_locked(bkey: str, now_mono: float) -> int:
    leases = _pool_local_inflight.get(bkey)
    if not leases:
        return 0
    expired = [tok for tok, exp in leases.items() if exp <= now_mono]
    for tok in expired:
        leases.pop(tok, None)
    if not leases:
        _pool_local_inflight.pop(bkey, None)
        return 0
    return len(leases)


def _read_mut_seq(bkey: str, rc=None) -> tuple[int, int | None]:
    """Return (local_mut_seq, remote_mut_seq_or_None). Retained for backward compatibility."""
    local_seq, _local_inf, remote_seq, _remote_inf = _read_mut_state(bkey, rc=rc)
    return local_seq, remote_seq


def _read_mut_state(bkey: str, rc=None) -> tuple[int, int, int | None, int]:
    """Return (local_mut_seq, local_inflight, remote_mut_seq_or_None, remote_inflight).

    When remote_mut_seq is -1, Redis failed and callers MUST treat snapshot publication as ambiguous.
    """
    now_mono = time.monotonic()
    with _pool_sf_lock:
        local_seq = _pool_local_mut_seq.get(bkey, 0)
        local_inflight = _prune_local_inflight_locked(bkey, now_mono)
    if rc is None:
        rc = _get_redis_safe()
    if rc is None:
        return local_seq, local_inflight, None, 0
    mkey = _redis_mut_seq_key(bkey)
    pkey = _redis_inflight_key(bkey)
    now_ms = int(time.time() * 1000)
    try:
        if hasattr(rc, "pipeline") and hasattr(rc, "zremrangebyscore") and hasattr(rc, "zcard"):
            pipe = rc.pipeline(transaction=False)
            pipe.get(mkey)
            pipe.zremrangebyscore(pkey, "-inf", now_ms)
            pipe.zcard(pkey)
            raw_seq, _removed, raw_inf = pipe.execute()
            return local_seq, local_inflight, (int(raw_seq) if raw_seq is not None else 0), int(raw_inf or 0)
        raw_seq = rc.get(mkey)
        remote_inf = 0
        if hasattr(rc, "zremrangebyscore") and hasattr(rc, "zcard"):
            rc.zremrangebyscore(pkey, "-inf", now_ms)
            remote_inf = int(rc.zcard(pkey) or 0)
        return local_seq, local_inflight, (int(raw_seq) if raw_seq is not None else 0), remote_inf
    except Exception:
        with _pool_sf_lock:
            _pool_stats["redisFailures"] += 1
        return local_seq, local_inflight, -1, 0


def _claim_local_owner_locked(bkey: str) -> str:
    import uuid as _uuid
    owner_token = _uuid.uuid4().hex
    _pool_refreshing.add(bkey)
    _pool_refresh_owners[bkey] = owner_token
    _pool_refresh_events[bkey] = threading.Event()
    return owner_token


def _release_local_owner(bkey: str, owner_token: str) -> None:
    """Release single-flight ownership ONLY if caller still owns it, always waking waiters."""
    with _pool_sf_lock:
        if _pool_refresh_owners.get(bkey) == owner_token:
            _pool_refresh_owners.pop(bkey, None)
            _pool_refreshing.discard(bkey)
            ev = _pool_refresh_events.pop(bkey, None)
            if ev is not None:
                ev.set()


_REDIS_LOCK_RELEASE_LUA = (
    "if redis.call('get', KEYS[1]) == ARGV[1] then "
    "return redis.call('del', KEYS[1]) else return 0 end"
)


def _release_redis_lock(rc, lock_key: str, lock_token: str) -> None:
    """Release a Redis lock atomically via Lua compare-and-delete ONLY (REVIEW-11A D02).

    If Lua evaluation fails on a real Redis client, do NOT fall back to a non-atomic
    GET+DELETE (which could delete a newer owner's lock); allow the bounded lease TTL
    to expire safely instead.
    """
    try:
        rc.eval(_REDIS_LOCK_RELEASE_LUA, 1, lock_key, lock_token)
    except Exception:
        pass


def _bump_gen(bkey: str | None = None) -> None:
    with _pool_sf_lock:
        keys = [bkey] if bkey is not None else list(_pool_entries.keys() | _pool_local_gens.keys())
        for k in keys:
            new_gen = _pool_local_gens.get(k, 0) + 1
            _pool_local_gens[k] = new_gen
            _pool_entries.pop(k, None)
            _pool_local_deltas.pop(k, None)
            _pool_delta_gens[k] = new_gen
    rc = _get_redis_safe()
    if rc is not None:
        try:
            for k in (keys or []):
                rc.incr(_redis_gen_key(k))
        except Exception:
            pass


def get_cached_topic_affinities(db: Session, user_id: str) -> dict[str, float] | None:
    return _topic_affinity_cache.get((bind_cache_key(db), user_id))


def set_cached_topic_affinities(db: Session, user_id: str, value: dict[str, float]) -> None:
    _topic_affinity_cache.set((bind_cache_key(db), user_id), value)


def invalidate_user_topic_affinities(user_id: str | None = None) -> None:
    if user_id is None:
        _topic_affinity_cache.clear()
    else:
        _topic_affinity_cache.delete_where(lambda k: k[1] == user_id)


def get_cached_joined_communities(db: Session, user_id: str) -> tuple[list[str], list[str]] | None:
    return _joined_communities_cache.get((bind_cache_key(db), user_id))


def set_cached_joined_communities(
    db: Session, user_id: str, joined_ids: list[str], interest_tags: list[str]
) -> None:
    _joined_communities_cache.set((bind_cache_key(db), user_id), (joined_ids, interest_tags))


def invalidate_user_joined_communities(user_id: str | None = None) -> None:
    if user_id is None:
        _joined_communities_cache.clear()
    else:
        _joined_communities_cache.delete_where(lambda k: k[1] == user_id)


def get_cached_global_highlights(db: Session) -> list[dict[str, Any]] | None:
    return _global_highlights_cache.get(bind_cache_key(db))


def set_cached_global_highlights(db: Session, rows: list[dict[str, Any]]) -> None:
    _global_highlights_cache.set(bind_cache_key(db), rows)


def invalidate_global_highlights() -> None:
    _global_highlights_cache.clear()


def get_cached_public_community_ids(db: Session) -> frozenset[str] | None:
    return _public_community_ids_cache.get(bind_cache_key(db))


def set_cached_public_community_ids(db: Session, ids: frozenset[str]) -> None:
    _public_community_ids_cache.set(bind_cache_key(db), ids)


def invalidate_public_community_ids() -> None:
    _public_community_ids_cache.clear()


def get_cached_global_for_you_pool(
    db: Session,
) -> tuple[list[dict[str, Any]], dict[str, int], dict[str, int], dict[str, int]] | None:
    return _global_for_you_pool_cache.get(bind_cache_key(db))


def set_cached_global_for_you_pool(
    db: Session,
    candidates: list[dict[str, Any]],
    react_map: dict[str, int],
    comm_map: dict[str, int],
    book_map: dict[str, int],
) -> None:
    _global_for_you_pool_cache.set(
        bind_cache_key(db),
        (candidates, react_map, comm_map, book_map),
    )


def invalidate_global_for_you_pool(db: Session | None = None) -> None:
    _global_for_you_pool_cache.clear()
    _bump_gen(bind_cache_key(db) if db is not None else None)


def _try_read_valid_cached_pool(bkey: str, *, allow_swr: bool = True) -> tuple[Any, dict[str, int]] | None:
    """Re-check local cache entry ownership, generation, TTL/SWR expiry, and delta exactness."""
    cur_remote_gen = _read_remote_gen(bkey)
    now = time.monotonic()
    found_val = None
    found_snap_gen = 0
    with _pool_sf_lock:
        entry = _pool_entries.get(bkey)
        if entry is None:
            return None
        fresh_until, swr_until, entry_gen, val = entry
        local_ok = _pool_local_gens.get(bkey, entry_gen) == entry_gen
        remote_ok = cur_remote_gen is None or cur_remote_gen == entry_gen
        limit_ts = swr_until if allow_swr else fresh_until
        if local_ok and remote_ok and now < limit_ts:
            found_val = val
            found_snap_gen = _pool_snap_gens.get(bkey, entry_gen)
        elif not local_ok or not remote_ok or now >= swr_until:
            _pool_entries.pop(bkey, None)
            return None
        else:
            return None
    deltas = _read_deltas_for_gen(bkey, found_snap_gen) if found_snap_gen >= 0 else {}
    if deltas is None:
        with _pool_sf_lock:
            _pool_entries.pop(bkey, None)
            _pool_stats["deltaFallbacks"] += 1
        return None
    return found_val, deltas


def begin_pool_engagement_mutation(
    db: Session,
    post_id: str,
    kind: str,
) -> EngagementMutationFence | None:
    """Open a pre-commit lease marking an engagement mutation in flight (REVIEW-12A B02).

    MUST be paired with either ``record_pool_engagement_delta(..., fence=fence)`` after a
    successful commit OR ``abort_pool_engagement_mutation(fence)`` on rollback/exception.
    """
    if kind not in ("r", "c", "b") or not post_id:
        return None
    import uuid as _uuid
    bkey = bind_cache_key(db)
    token = _uuid.uuid4().hex
    now_mono = time.monotonic()
    expires_mono = now_mono + _POOL_INFLIGHT_TTL_SECONDS
    exp_ms = int((time.time() + _POOL_INFLIGHT_TTL_SECONDS) * 1000)
    with _pool_sf_lock:
        _pool_local_mut_seq[bkey] = _pool_local_mut_seq.get(bkey, 0) + 1
        leases = _pool_local_inflight.setdefault(bkey, {})
        leases[token] = expires_mono
    redis_failed = False
    rc = _get_redis_safe()
    if rc is not None:
        pkey = _redis_inflight_key(bkey)
        mkey = _redis_mut_seq_key(bkey)
        try:
            if hasattr(rc, "pipeline") and hasattr(rc, "zadd"):
                pipe = rc.pipeline(transaction=False)
                pipe.zadd(pkey, {token: exp_ms})
                pipe.expire(pkey, int(_POOL_INFLIGHT_TTL_SECONDS * 2))
                pipe.incr(mkey)
                pipe.execute()
            else:
                if hasattr(rc, "zadd"):
                    rc.zadd(pkey, {token: exp_ms})
                    if hasattr(rc, "expire"):
                        rc.expire(pkey, int(_POOL_INFLIGHT_TTL_SECONDS * 2))
                rc.incr(mkey)
        except Exception:
            redis_failed = True
            with _pool_sf_lock:
                _pool_stats["redisFailures"] += 1
    return EngagementMutationFence(
        bkey=bkey,
        post_id=post_id,
        kind=kind,
        token=token,
        expires_mono=expires_mono,
        expires_ms=exp_ms,
        redis_failed=redis_failed,
    )


def abort_pool_engagement_mutation(fence: EngagementMutationFence | None) -> None:
    """Release a pre-commit mutation lease after rollback or exception (zero delta emitted)."""
    if fence is None or fence.closed:
        return
    fence.closed = True
    with _pool_sf_lock:
        leases = _pool_local_inflight.get(fence.bkey)
        if leases is not None:
            leases.pop(fence.token, None)
            if not leases:
                _pool_local_inflight.pop(fence.bkey, None)
    rc = _get_redis_safe()
    if rc is not None and hasattr(rc, "zrem"):
        try:
            rc.zrem(_redis_inflight_key(fence.bkey), fence.token)
        except Exception:
            with _pool_sf_lock:
                _pool_stats["redisFailures"] += 1


def record_pool_engagement_delta(
    db: Session,
    post_id: str,
    kind: str,
    delta: int,
    *,
    fence: EngagementMutationFence | None = None,
) -> None:
    """Record an exact engagement count mutation against the active pool snapshot.

    ``kind`` is one of: ``"r"`` (reaction), ``"c"`` (published comment), ``"b"`` (bookmark).
    When ``fence`` from ``begin_pool_engagement_mutation()`` is provided, the delta is
    published and the in-flight lease is cleared atomically (via Lua on Redis) so a
    concurrent SQL loader can neither double-count nor lose the mutation (REVIEW-12A B02).
    """
    if not delta or kind not in ("r", "c", "b") or not post_id:
        if fence is not None:
            abort_pool_engagement_mutation(fence)
        return
    bkey = fence.bkey if fence is not None else bind_cache_key(db)
    field = f"{kind}:{post_id}"
    fence_token = fence.token if fence is not None else ""
    fence_redis_failed = fence.redis_failed if fence is not None else False
    fence_expired = False
    if fence is not None:
        fence.closed = True
        fence_expired = fence.is_expired()

    if fence_expired or fence_redis_failed:
        # REVIEW-12A.1 (R02/R04): A lease that expired before delta publish OR failed during
        # begin() cannot safely emit a delta (another worker may have already pruned the lease
        # and published the post-commit SQL count). Safely invalidate instead — zero double-count.
        with _pool_sf_lock:
            if fence_token:
                leases = _pool_local_inflight.get(bkey)
                if leases is not None:
                    leases.pop(fence_token, None)
                    if not leases:
                        _pool_local_inflight.pop(bkey, None)
            _pool_entries.pop(bkey, None)
            _pool_local_deltas.pop(bkey, None)
            _pool_local_gens[bkey] = _pool_local_gens.get(bkey, 0) + 1
            _pool_local_mut_seq[bkey] = _pool_local_mut_seq.get(bkey, 0) + 1
            _pool_stats["expiredFenceInvalidations"] += 1
        rc = _get_redis_safe()
        if rc is not None:
            try:
                if fence_token and hasattr(rc, "zrem"):
                    rc.zrem(_redis_inflight_key(bkey), fence_token)
                rc.incr(_redis_gen_key(bkey))
            except Exception:
                with _pool_sf_lock:
                    _pool_stats["invalidationFailures"] += 1
                    _pool_stats["redisFailures"] += 1
        return

    with _pool_sf_lock:
        entry = _pool_entries.get(bkey)
        gen = entry[2] if entry is not None else _pool_local_gens.get(bkey, 0)
        _pool_local_mut_seq[bkey] = _pool_local_mut_seq.get(bkey, 0) + 1
        snap_gen = _pool_snap_gens.get(bkey, gen)
        bucket = _pool_local_deltas.setdefault(bkey, {})
        if _pool_delta_gens.get(bkey) != snap_gen:
            bucket.clear()
            _pool_delta_gens[bkey] = snap_gen
        new_val = bucket.get(field, 0) + int(delta)
        if new_val == 0:
            bucket.pop(field, None)
        else:
            bucket[field] = new_val
        if fence_token:
            leases = _pool_local_inflight.get(bkey)
            if leases is not None:
                leases.pop(fence_token, None)
                if not leases:
                    _pool_local_inflight.pop(bkey, None)

    rc = _get_redis_safe()
    if rc is not None:
        try:
            dkey_prefix = f"{_redis_prefix()}:fyd:{bkey}:"
            mkey = _redis_mut_seq_key(bkey)
            skey = _redis_snap_key(bkey)
            pkey = _redis_inflight_key(bkey)
            gkey = _redis_gen_key(bkey)
            now_ms = int(time.time() * 1000)
            if fence_token and hasattr(rc, "eval") and hasattr(rc, "zrem") and not getattr(rc, "_no_delta_lua", False):
                try:
                    lua_res = rc.eval(
                        _REDIS_RECORD_DELTA_LUA,
                        4,
                        skey,
                        mkey,
                        pkey,
                        gkey,
                        str(snap_gen),
                        dkey_prefix,
                        field,
                        str(int(delta)),
                        _POOL_DELTA_MARKER_FIELD,
                        str(_POOL_DELTA_TTL_SECONDS),
                        fence_token,
                        str(now_ms),
                    )
                    if lua_res in ("EXPIRED", b"EXPIRED"):
                        with _pool_sf_lock:
                            _pool_entries.pop(bkey, None)
                            _pool_local_deltas.pop(bkey, None)
                            _pool_local_gens[bkey] = _pool_local_gens.get(bkey, 0) + 1
                            _pool_stats["expiredFenceInvalidations"] += 1
                    return
                except NotImplementedError:
                    pass
            raw_snap = rc.get(skey)
            eff_gen = int(raw_snap) if raw_snap is not None else snap_gen
            dkey = _redis_delta_key(bkey, eff_gen)
            if hasattr(rc, "pipeline"):
                pipe = rc.pipeline(transaction=False)
                pipe.incr(mkey)
                pipe.hincrby(dkey, field, int(delta))
                pipe.hset(dkey, _POOL_DELTA_MARKER_FIELD, "1")
                pipe.expire(dkey, _POOL_DELTA_TTL_SECONDS)
                if fence_token and hasattr(rc, "zrem"):
                    pipe.zrem(pkey, fence_token)
                pipe.execute()
            else:
                rc.incr(mkey)
                rc.hincrby(dkey, field, int(delta))
                if hasattr(rc, "hset"):
                    rc.hset(dkey, _POOL_DELTA_MARKER_FIELD, "1")
                rc.expire(dkey, _POOL_DELTA_TTL_SECONDS)
                if fence_token and hasattr(rc, "zrem"):
                    rc.zrem(pkey, fence_token)
        except Exception:
            # Post-commit Redis write failed or was ambiguous: never retry a non-idempotent
            # HINCRBY delta; drop local cache, bump local gen, and attempt remote invalidation.
            with _pool_sf_lock:
                _pool_stats["deltaWriteFailures"] += 1
                _pool_stats["deltaAmbiguousInvalidations"] += 1
                _pool_stats["redisFailures"] += 1
                _pool_entries.pop(bkey, None)
                _pool_local_deltas.pop(bkey, None)
                _pool_local_gens[bkey] = _pool_local_gens.get(bkey, 0) + 1
            try:
                rc.incr(_redis_gen_key(bkey))
            except Exception:
                with _pool_sf_lock:
                    _pool_stats["invalidationFailures"] += 1


def _read_deltas_for_gen(bkey: str, gen: int) -> dict[str, int] | None:
    """Read cumulative engagement deltas from snapshot epoch ``gen`` through the
    current shared Redis snapshot epoch using a single bounded pipeline.

    Returns ``None`` when exact reconstruction CANNOT be guaranteed:
    - Redis restart / epoch regression (``latest_gen < gen``)
    - Span exceeds ``_POOL_DELTA_MAX_SPAN`` (8 epochs)
    - Missing / expired intermediate delta bucket when ``latest_gen > gen``
    - Redis command failure or timeout
    - Local fallback when local delta history no longer matches ``gen``

    Callers MUST drop the cached entry and perform bounded authoritative fallback
    whenever ``None`` is returned (never silently discard deltas).
    """
    merged: dict[str, int] = {}
    rc = _get_redis_safe()
    if rc is not None:
        cmds = 0
        rts = 0
        payload_bytes = 0
        try:
            raw_snap = rc.get(_redis_snap_key(bkey))
            cmds += 1
            rts += 1
            if raw_snap is None:
                with _pool_sf_lock:
                    seen_before = bkey in _pool_seen_redis_snap
                if gen > 0 or seen_before:
                    # Redis restart or key expiration after snapshot publication — untrusted!
                    return None
                latest_gen = gen
            else:
                latest_gen = int(raw_snap)
            if latest_gen < gen:
                # Redis restart or epoch reset — cannot trust deltas against old snapshot.
                return None
            if (latest_gen - gen) > _POOL_DELTA_MAX_SPAN:
                # Exceeded bounded span — never silently discard intermediate deltas.
                return None
            gen_range = range(gen, latest_gen + 1)
            if hasattr(rc, "pipeline"):
                pipe = rc.pipeline(transaction=False)
                for g in gen_range:
                    pipe.hgetall(_redis_delta_key(bkey, g))
                    cmds += 1
                raw_maps = pipe.execute()
                rts += 1
            else:
                raw_maps = []
                for g in gen_range:
                    raw_maps.append(rc.hgetall(_redis_delta_key(bkey, g)))
                    cmds += 1
                    rts += 1
            for g, raw_map in zip(gen_range, raw_maps):
                if not raw_map:
                    # When epochs have advanced past `gen`, every bucket in [gen..latest_gen]
                    # must exist (at minimum with the `_m` marker) to prove nothing expired.
                    if latest_gen > gen:
                        return None
                    continue
                for k, v in raw_map.items():
                    ks = k.decode("utf-8") if isinstance(k, bytes) else str(k)
                    vs = v.decode("utf-8") if isinstance(v, bytes) else str(v)
                    payload_bytes += len(ks) + len(vs)
                    if ks == _POOL_DELTA_MARKER_FIELD:
                        continue
                    iv = int(vs)
                    if iv:
                        merged[ks] = merged.get(ks, 0) + iv
            with _pool_sf_lock:
                _pool_stats["lastDeltaRedisCommands"] = cmds
                _pool_stats["lastDeltaRoundTrips"] = rts
                _pool_stats["lastDeltaPayloadBytes"] = payload_bytes
            return {k: v for k, v in merged.items() if v}
        except Exception:
            return None
    with _pool_sf_lock:
        delta_gen = _pool_delta_gens.get(bkey)
        if delta_gen is None:
            # Untouched local epoch 0 with zero mutations recorded yet is legitimately empty.
            return {} if gen == 0 else None
        if delta_gen != gen:
            return None
        merged.update(_pool_local_deltas.get(bkey, {}))
    return merged


def get_global_for_you_pool_stats() -> dict[str, int]:
    with _pool_sf_lock:
        return dict(_pool_stats)


def reset_global_for_you_pool_stats() -> None:
    with _pool_sf_lock:
        for k in _pool_stats:
            _pool_stats[k] = 0


def get_or_load_global_for_you_pool_with_deltas(
    db: Session,
    loader: Callable[[], tuple[list[dict[str, Any]], dict[str, int], dict[str, int], dict[str, int]]],
) -> tuple[list[dict[str, Any]], dict[str, int], dict[str, int], dict[str, int], dict[str, int]]:
    """Return global For You candidate pool + exact engagement deltas since snapshot.

    Coordinates across threads (process-local lock with explicit owner tokens) and
    across workers (Redis generation key, monotonic mutation sequence check, pipelined
    delta reads, and atomic Lua lock release) while always degrading safely to bounded
    authoritative fallback when exact reconstruction cannot be guaranteed.
    """
    bkey = bind_cache_key(db)
    now = time.monotonic()
    remote_gen = _read_remote_gen(bkey)
    should_refresh = False
    owner_token = ""
    stale_val: Any = None
    stale_gen = 0
    return_deltas_gen: int | None = None
    return_val: Any = None
    wait_event: threading.Event | None = None

    with _pool_sf_lock:
        entry = _pool_entries.get(bkey)
        if entry is not None:
            fresh_until, swr_until, entry_gen, val = entry
            gen_mismatch = remote_gen is not None and remote_gen != entry_gen
            if not gen_mismatch and now < fresh_until:
                _pool_stats["hits"] += 1
                return_val = val
                return_deltas_gen = _pool_snap_gens.get(bkey, entry_gen)
            elif not gen_mismatch and now < swr_until:
                if bkey in _pool_refreshing:
                    _pool_stats["swrServed"] += 1
                    return_val = val
                    return_deltas_gen = _pool_snap_gens.get(bkey, entry_gen)
                else:
                    owner_token = _claim_local_owner_locked(bkey)
                    should_refresh = True
                    stale_val = val
                    stale_gen = _pool_snap_gens.get(bkey, entry_gen)
            else:
                if bkey in _pool_refreshing and not gen_mismatch:
                    stale_val = None
                    wait_event = _pool_refresh_events.get(bkey)
                else:
                    owner_token = _claim_local_owner_locked(bkey)
                    should_refresh = True
        else:
            if bkey in _pool_refreshing:
                # Bounded cold-cache single-flight — wait for the single owner.
                wait_event = _pool_refresh_events.get(bkey)
                _pool_stats["misses"] += 1
            else:
                owner_token = _claim_local_owner_locked(bkey)
                should_refresh = True
                _pool_stats["misses"] += 1

    if return_val is not None:
        deltas = _read_deltas_for_gen(bkey, return_deltas_gen) if (return_deltas_gen is not None and return_deltas_gen >= 0) else {}
        if deltas is not None:
            if deltas:
                with _pool_sf_lock:
                    _pool_stats["deltasApplied"] += 1
            return (*return_val, deltas)
        # Delta history cannot guarantee exactness (span > 8, missing bucket, Redis reset/error).
        # Drop stale entry and fall through to bounded authoritative refresh.
        with _pool_sf_lock:
            _pool_entries.pop(bkey, None)
            _pool_stats["deltaFallbacks"] += 1
            if bkey in _pool_refreshing:
                wait_event = _pool_refresh_events.get(bkey)
                should_refresh = False
            else:
                owner_token = _claim_local_owner_locked(bkey)
                should_refresh = True

    if not should_refresh:
        # Cold/expired cache currently being populated by a single local owner: wait on Event.
        deadline = time.monotonic() + _POOL_WAITER_TIMEOUT_SECONDS
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                break
            if wait_event is not None:
                wait_event.wait(timeout=min(remaining, 0.25))
            else:
                time.sleep(min(remaining, 0.01))
            found_val = None
            found_snap_gen = 0
            next_event: threading.Event | None = None
            cur_remote_gen = _read_remote_gen(bkey)
            with _pool_sf_lock:
                entry = _pool_entries.get(bkey)
                if entry is not None:
                    fresh_until, swr_until, entry_gen, val = entry
                    now_check = time.monotonic()
                    local_ok = _pool_local_gens.get(bkey, entry_gen) == entry_gen
                    remote_ok = cur_remote_gen is None or cur_remote_gen == entry_gen
                    if local_ok and remote_ok and now_check < swr_until:
                        _pool_stats["hits" if now_check < fresh_until else "swrServed"] += 1
                        found_val = val
                        found_snap_gen = _pool_snap_gens.get(bkey, entry_gen)
                    else:
                        # Waiter observed an invalidated or expired entry — discard and keep waiting or take over.
                        _pool_entries.pop(bkey, None)
                if found_val is None:
                    if bkey not in _pool_refreshing:
                        # Previous owner failed/cancelled without publishing; take over cleanly.
                        owner_token = _claim_local_owner_locked(bkey)
                        _pool_stats["waiterOwnerTakeovers"] += 1
                        should_refresh = True
                        break
                    next_event = _pool_refresh_events.get(bkey)
            if found_val is not None:
                deltas = _read_deltas_for_gen(bkey, found_snap_gen) if found_snap_gen >= 0 else {}
                if deltas is not None:
                    if deltas:
                        with _pool_sf_lock:
                            _pool_stats["deltasApplied"] += 1
                    return (*found_val, deltas)
                with _pool_sf_lock:
                    _pool_entries.pop(bkey, None)
                    _pool_stats["deltaFallbacks"] += 1
            wait_event = next_event
        if not should_refresh:
            with _pool_sf_lock:
                _pool_stats["waiterTimeouts"] += 1
            # REVIEW-12A (B01): Recheck cache state BEFORE consuming a fallback permit.
            reused = _try_read_valid_cached_pool(bkey, allow_swr=True)
            if reused is not None:
                with _pool_sf_lock:
                    _pool_stats["fallbackCacheReused"] += 1
                return (*reused[0], reused[1])

            # Strictly bound concurrent fallback loaders: NEVER execute loader() if acquire() fails!
            with _pool_sf_lock:
                _pool_stats["fallbackWaiters"] += 1
            acquired = _pool_timeout_fallback_sem.acquire(timeout=_POOL_FALLBACK_ACQUIRE_TIMEOUT_SECONDS)
            if not acquired:
                # One final cache recheck in case the original owner finished during the permit wait.
                reused_after = _try_read_valid_cached_pool(bkey, allow_swr=True)
                if reused_after is not None:
                    with _pool_sf_lock:
                        _pool_stats["fallbackCacheReused"] += 1
                    return (*reused_after[0], reused_after[1])
                with _pool_sf_lock:
                    _pool_stats["fallbackExhausted"] += 1
                raise FeedCapacityBusyError("Feed capacity temporarily saturated; please retry.")
            released = False
            try:
                # Recheck cache once permit is held to avoid a redundant DB loader if owner finished.
                reused_held = _try_read_valid_cached_pool(bkey, allow_swr=True)
                if reused_held is not None:
                    with _pool_sf_lock:
                        _pool_stats["fallbackCacheReused"] += 1
                    return (*reused_held[0], reused_held[1])
                with _pool_sf_lock:
                    _pool_stats["fallbackExecuted"] += 1
                return (*loader(), {})
            finally:
                if not released:
                    released = True
                    _pool_timeout_fallback_sem.release()

    rc = _get_redis_safe()
    lock_acquired = False
    lock_token = ""
    lock_key = _redis_lock_key(bkey)
    if rc is not None:
        try:
            import uuid as _uuid
            lock_token = _uuid.uuid4().hex
            lock_acquired = bool(rc.set(lock_key, lock_token, nx=True, ex=10))
        except Exception:
            lock_acquired = False
            lock_token = ""
        if not lock_acquired and stale_val is not None:
            stale_deltas = _read_deltas_for_gen(bkey, stale_gen)
            if stale_deltas is not None:
                # Release local ownership cleanly (waking any waiters!) and serve SWR.
                _release_local_owner(bkey, owner_token)
                with _pool_sf_lock:
                    _pool_stats["swrServed"] += 1
                return (*stale_val, stale_deltas)
            with _pool_sf_lock:
                _pool_stats["deltaFallbacks"] += 1

    try:
        inval_gen = _read_remote_gen(bkey)
        if inval_gen is None:
            with _pool_sf_lock:
                inval_gen = _pool_local_gens.get(bkey, 0) + 1
                _pool_local_gens[bkey] = inval_gen
        snap_gen = inval_gen
        if rc is not None:
            try:
                snap_gen = int(rc.incr(_redis_snap_key(bkey)))
                dkey = _redis_delta_key(bkey, snap_gen)
                if hasattr(rc, "hset"):
                    rc.hset(dkey, _POOL_DELTA_MARKER_FIELD, "1")
                if hasattr(rc, "expire"):
                    rc.expire(dkey, _POOL_DELTA_TTL_SECONDS)
            except Exception:
                pass
        # Capture mutation sequence AND in-flight mutation fence count BEFORE loader() runs
        # so we detect both concurrent mutations AND committed-but-not-yet-published Redis deltas
        # (REVIEW-12A B02). Keep the previous active snapshot's local delta bucket intact during
        # loader() so concurrent SWR waiters continue to read exact deltas without eviction!
        with _pool_sf_lock:
            start_local_gen = _pool_local_gens.get(bkey, 0)
        pre_local_mut, pre_local_inf, pre_remote_mut, pre_remote_inf = _read_mut_state(bkey, rc=rc)

        fresh_val = loader()

        post_remote_gen = _read_remote_gen(bkey)
        post_local_mut, post_local_inf, post_remote_mut, post_remote_inf = _read_mut_state(bkey, rc=rc)
        ttl = _POOL_FRESH_TTL_BASE + random.uniform(-1.0, _POOL_JITTER_RANGE)
        ts = time.monotonic()
        with _pool_sf_lock:
            local_invalidated = _pool_local_gens.get(bkey, 0) != start_local_gen
            remote_invalidated = (post_remote_gen is not None and post_remote_gen != inval_gen)
            mutation_raced = (
                post_local_mut != pre_local_mut
                or pre_local_inf > 0
                or post_local_inf > 0
                or pre_remote_inf > 0
                or post_remote_inf > 0
                or pre_remote_mut == -1
                or post_remote_mut == -1
                or (pre_remote_mut is not None and post_remote_mut != pre_remote_mut)
            )
            still_owner = _pool_refresh_owners.get(bkey) == owner_token
            if still_owner and not local_invalidated and not remote_invalidated and not mutation_raced:
                if len(_pool_entries) >= _DEFAULT_MAX_BINDS:
                    _pool_entries.clear()
                _pool_entries[bkey] = (ts + ttl, ts + ttl + _POOL_SWR_GRACE_SECONDS, inval_gen, fresh_val)
                _pool_local_gens[bkey] = inval_gen
                _pool_snap_gens[bkey] = snap_gen
                _pool_local_deltas[bkey] = {}
                _pool_delta_gens[bkey] = snap_gen
                if rc is not None:
                    _pool_seen_redis_snap.add(bkey)
            elif mutation_raced:
                _pool_stats["raceSkippedPublish"] += 1
                _pool_stats["mutationRaceFallbacks"] += 1
            _pool_stats["regenerations"] += 1
        # Because fresh_val is only published when NO mutation raced with or was in-flight
        # during loader(), fresh_val is authoritative with empty deltas ({}) — zero double-counting!
        return (*fresh_val, {})
    except Exception:
        if stale_val is not None:
            stale_deltas = _read_deltas_for_gen(bkey, stale_gen)
            if stale_deltas is not None:
                with _pool_sf_lock:
                    _pool_stats["swrServed"] += 1
                return (*stale_val, stale_deltas)
        raise
    finally:
        if lock_acquired and rc is not None and lock_token:
            _release_redis_lock(rc, lock_key, lock_token)
        _release_local_owner(bkey, owner_token)


def get_or_load_global_for_you_pool(
    db: Session,
    loader: Callable[[], tuple[list[dict[str, Any]], dict[str, int], dict[str, int], dict[str, int]]],
) -> tuple[list[dict[str, Any]], dict[str, int], dict[str, int], dict[str, int]]:
    """Backward-compatible wrapper returning (candidates, react, comm, book)."""
    cands, rmap, cmap, bmap, _deltas = get_or_load_global_for_you_pool_with_deltas(db, loader)
    return cands, rmap, cmap, bmap


# ---------------------------------------------------------------------------
# Bounded, scoped-revision viewer-neutral PUBLIC fragment caches (PERF-08B)
# ---------------------------------------------------------------------------
# Safety guarantees:
# - NEVER caches viewer-specific fields (isOwnPost, bookmarked, myReaction,
#   votedOptionId, isOwnComment, likedByMe, permissions, or signed/private URLs).
# - NEVER stores author identity in public `author` dict for anonymous posts/comments.
# - ALWAYS paired with a LIVE SQL visibility/authorization check on every read.
# - Per-key randomized TTL jitter assigned on write eliminates synchronized
#   expiration waves across concurrent users.
# - Bounded stale-while-revalidate (SWR) with single-flight per-key ownership
#   prevents refresh stampedes when a fresh TTL expires (never used for
#   invalidated/edited/deleted/archived content).
# - Scoped per-post/comment revisions in Redis hashes (`HMGET` / `HINCRBY`)
#   ensure editing or commenting on ONE post NEVER invalidates unrelated posts.
# - Global epoch bump is reserved exclusively for broad changes (e.g. avatar,
#   display name, or community metadata edits).

_POST_FRAGMENT_MAX = 2048
_POST_FRAGMENT_TTL_BASE = 15.0
_POST_FRAGMENT_JITTER = 3.0
_POST_FRAGMENT_SWR_GRACE = 10.0

_COMMENT_FRAGMENT_MAX = 2048
_COMMENT_FRAGMENT_TTL_BASE = 20.0
_COMMENT_FRAGMENT_JITTER = 4.0
_COMMENT_FRAGMENT_SWR_GRACE = 12.0

_FRAGMENT_REV_TTL_SECONDS = 3600
_LOCAL_REV_MAX = 4096

_frag_lock = threading.Lock()
# (bkey, post_id) -> (fresh_until, swr_until, epoch, rev, value)
_post_fragments: OrderedDict[tuple[str, str], tuple[float, float, int, int, dict[str, Any]]] = OrderedDict()
_post_local_epoch: dict[str, int] = {}
_post_local_revs: dict[str, OrderedDict[str, int]] = {}
_post_refreshing: set[tuple[str, str]] = set()

_comment_fragments: OrderedDict[
    tuple[str, str],
    tuple[float, float, int, int, tuple[Any, dict[str, int], dict[str, int]]],
] = OrderedDict()
_comment_local_epoch: dict[str, int] = {}
_comment_local_revs: dict[str, OrderedDict[str, int]] = {}
_comment_refreshing: set[tuple[str, str]] = set()

_frag_stats: dict[str, int] = {
    "postHits": 0,
    "postSwrServed": 0,
    "postMisses": 0,
    "postExpirations": 0,
    "postRefreshStarts": 0,
    "postRefreshDroppedStale": 0,
    "postInvalidations": 0,
    "postScopedInvalidations": 0,
    "postGlobalInvalidations": 0,
    "commentHits": 0,
    "commentSwrServed": 0,
    "commentMisses": 0,
    "commentExpirations": 0,
    "commentRefreshStarts": 0,
    "commentRefreshDroppedStale": 0,
    "commentInvalidations": 0,
    "commentScopedInvalidations": 0,
    "commentGlobalInvalidations": 0,
    "redisCalls": 0,
}


def _redis_post_epoch_key(bkey: str) -> str:
    return f"{_redis_prefix()}:pfe:{bkey}"


def _redis_comment_epoch_key(bkey: str) -> str:
    return f"{_redis_prefix()}:cfe:{bkey}"


def _redis_post_rev_key(bkey: str) -> str:
    return f"{_redis_prefix()}:pfv:{bkey}"


def _redis_comment_rev_key(bkey: str) -> str:
    return f"{_redis_prefix()}:cfv:{bkey}"


def _bump_local_rev_locked(store: dict[str, OrderedDict[str, int]], bkey: str, post_id: str) -> int:
    bucket = store.setdefault(bkey, OrderedDict())
    nxt = bucket.get(post_id, 0) + 1
    bucket[post_id] = nxt
    bucket.move_to_end(post_id)
    while len(bucket) > _LOCAL_REV_MAX:
        bucket.popitem(last=False)
    return nxt


def _read_epoch_and_revs(
    bkey: str,
    post_ids: list[str],
    *,
    is_comment: bool,
) -> tuple[int, dict[str, int]]:
    """Read (global_epoch, {post_id: rev}) in a single Redis pipeline when enabled."""
    rc = _get_redis_safe()
    if rc is not None and post_ids:
        ekey = _redis_comment_epoch_key(bkey) if is_comment else _redis_post_epoch_key(bkey)
        rkey = _redis_comment_rev_key(bkey) if is_comment else _redis_post_rev_key(bkey)
        try:
            # 1 round trip via pipeline: GET epoch + HMGET scoped post revisions.
            if hasattr(rc, "pipeline"):
                pipe = rc.pipeline(transaction=False)
                pipe.get(ekey)
                pipe.hmget(rkey, post_ids)
                ep_raw, rev_raws = pipe.execute()
                with _frag_lock:
                    _frag_stats["redisCalls"] += 1
                ep = int(ep_raw) if ep_raw is not None else 0
                revs = {
                    pid: (int(rv) if rv is not None else 0)
                    for pid, rv in zip(post_ids, rev_raws or ())
                }
                return ep, revs
            # Fallback for minimal fake Redis clients in unit tests implementing mget only.
            vals = rc.mget(_redis_post_epoch_key(bkey), _redis_comment_epoch_key(bkey))
            with _frag_lock:
                _frag_stats["redisCalls"] += 1
            if vals and len(vals) == 2:
                ep_val = vals[1] if is_comment else vals[0]
                ep = int(ep_val) if ep_val is not None else 0
                return ep, {pid: 0 for pid in post_ids}
        except Exception:
            pass
    with _frag_lock:
        epoch_map = _comment_local_epoch if is_comment else _post_local_epoch
        rev_map = _comment_local_revs if is_comment else _post_local_revs
        bucket = rev_map.get(bkey)
        ep = epoch_map.get(bkey, 0)
        revs = {pid: (bucket.get(pid, 0) if bucket else 0) for pid in post_ids}
        return ep, revs


def _get_fragments_generic(
    db: Session,
    post_ids: list[str],
    *,
    is_comment: bool,
    epoch: int | None = None,
) -> tuple[dict[str, Any], int, dict[str, int]]:
    """Return (hits, active_epoch, active_revs) with jittered TTL + single-flight SWR."""
    if not post_ids:
        return {}, 0, {}
    bkey = bind_cache_key(db)
    if epoch is None:
        eff_epoch, revs = _read_epoch_and_revs(bkey, post_ids, is_comment=is_comment)
    else:
        eff_epoch = epoch
        with _frag_lock:
            rev_map = _comment_local_revs if is_comment else _post_local_revs
            bucket = rev_map.get(bkey)
            revs = {pid: (bucket.get(pid, 0) if bucket else 0) for pid in post_ids}
    now = time.monotonic()
    hits: dict[str, Any] = {}
    miss_count = 0
    swr_count = 0
    exp_count = 0
    refresh_starts = 0
    prefix = "comment" if is_comment else "post"
    with _frag_lock:
        store = _comment_fragments if is_comment else _post_fragments
        refreshing = _comment_refreshing if is_comment else _post_refreshing
        for pid in post_ids:
            k = (bkey, pid)
            cur_rev = revs.get(pid, 0)
            entry = store.get(k)
            if entry is not None:
                fresh_until, swr_until, entry_epoch, entry_rev, val = entry
                if entry_epoch != eff_epoch or entry_rev != cur_rev:
                    # Explicitly invalidated (edit/delete/comment/etc): hard miss!
                    store.pop(k, None)
                    refreshing.discard(k)
                    miss_count += 1
                    continue
                if now < fresh_until:
                    store.move_to_end(k)
                    hits[pid] = val
                    continue
                if now < swr_until:
                    # Safe TTL expiration inside SWR window: if another caller is
                    # already refreshing, serve stale immediately (zero DB stampede!).
                    if k in refreshing:
                        store.move_to_end(k)
                        hits[pid] = val
                        swr_count += 1
                        continue
                    # Otherwise claim single-flight refresh ownership for this key.
                    refreshing.add(k)
                    refresh_starts += 1
                    exp_count += 1
                    miss_count += 1
                    continue
                store.pop(k, None)
                exp_count += 1
            miss_count += 1
        _frag_stats[f"{prefix}Hits"] += len(hits) - swr_count
        _frag_stats[f"{prefix}SwrServed"] += swr_count
        _frag_stats[f"{prefix}Misses"] += miss_count
        _frag_stats[f"{prefix}Expirations"] += exp_count
        _frag_stats[f"{prefix}RefreshStarts"] += refresh_starts
    return hits, eff_epoch, revs


def _set_fragments_generic(
    db: Session,
    fragments: dict[str, Any],
    *,
    is_comment: bool,
    epoch: int | None = None,
    revs: dict[str, int] | None = None,
) -> None:
    if not fragments:
        return
    bkey = bind_cache_key(db)
    ttl_base = _COMMENT_FRAGMENT_TTL_BASE if is_comment else _POST_FRAGMENT_TTL_BASE
    jitter = _COMMENT_FRAGMENT_JITTER if is_comment else _POST_FRAGMENT_JITTER
    swr_grace = _COMMENT_FRAGMENT_SWR_GRACE if is_comment else _POST_FRAGMENT_SWR_GRACE
    max_entries = _COMMENT_FRAGMENT_MAX if is_comment else _POST_FRAGMENT_MAX
    prefix = "comment" if is_comment else "post"

    # Never stamp old SQL data with a freshly re-read post-SQL revision when the
    # caller captured read-time epoch/revs. Re-read only to detect concurrent
    # invalidation (including cross-worker Redis invalidations) and drop stale fills.
    if epoch is not None and revs is not None:
        eff_epoch = epoch
        write_revs = revs
        cur_remote_ep, cur_remote_revs = _read_epoch_and_revs(
            bkey, list(fragments.keys()), is_comment=is_comment
        )
    else:
        cur_ep, cur_revs = _read_epoch_and_revs(
            bkey, list(fragments.keys()), is_comment=is_comment
        )
        eff_epoch = epoch if epoch is not None else cur_ep
        write_revs = revs if revs is not None else cur_revs
        cur_remote_ep = cur_ep
        cur_remote_revs = cur_revs

    now = time.monotonic()
    dropped = 0
    with _frag_lock:
        store = _comment_fragments if is_comment else _post_fragments
        epoch_map = _comment_local_epoch if is_comment else _post_local_epoch
        rev_map = _comment_local_revs if is_comment else _post_local_revs
        refreshing = _comment_refreshing if is_comment else _post_refreshing
        local_ep = epoch_map.get(bkey, 0)
        local_revs = rev_map.get(bkey)
        for pid, val in fragments.items():
            k = (bkey, pid)
            refreshing.discard(k)
            write_rev = write_revs.get(pid, 0)
            # Stale-write guard: never publish if a newer invalidation happened
            # locally or in Redis during the DB load.
            if (
                local_ep > eff_epoch
                or cur_remote_ep > eff_epoch
                or (local_revs is not None and local_revs.get(pid, 0) > write_rev)
                or cur_remote_revs.get(pid, 0) > write_rev
            ):
                dropped += 1
                continue
            ttl = ttl_base + random.uniform(-jitter, jitter)
            fresh_until = now + ttl
            store[k] = (fresh_until, fresh_until + swr_grace, eff_epoch, write_rev, val)
            store.move_to_end(k)
        while len(store) > max_entries:
            store.popitem(last=False)
        if dropped:
            _frag_stats[f"{prefix}RefreshDroppedStale"] += dropped


def release_fragment_refresh(db: Session, post_ids: list[str], *, is_comment: bool) -> None:
    """Exception-safe release of single-flight refresh ownership for missed keys."""
    if not post_ids:
        return
    bkey = bind_cache_key(db)
    with _frag_lock:
        refreshing = _comment_refreshing if is_comment else _post_refreshing
        for pid in post_ids:
            refreshing.discard((bkey, pid))


def get_cached_post_fragments_with_revs(
    db: Session,
    post_ids: list[str],
    *,
    epoch: int | None = None,
) -> tuple[dict[str, dict[str, Any]], int, dict[str, int]]:
    """Return ({post_id: viewer_neutral_fragment}, active_epoch, read_time_revs)."""
    return _get_fragments_generic(db, post_ids, is_comment=False, epoch=epoch)


def get_cached_post_fragments(
    db: Session,
    post_ids: list[str],
    *,
    epoch: int | None = None,
) -> tuple[dict[str, dict[str, Any]], int]:
    """Return ({post_id: viewer_neutral_fragment}, active_epoch) for cache hits."""
    hits, eff_epoch, _revs = _get_fragments_generic(db, post_ids, is_comment=False, epoch=epoch)
    return hits, eff_epoch


def set_cached_post_fragments(
    db: Session,
    fragments: dict[str, dict[str, Any]],
    *,
    epoch: int | None = None,
    revs: dict[str, int] | None = None,
) -> None:
    _set_fragments_generic(db, fragments, is_comment=False, epoch=epoch, revs=revs)


def invalidate_post_fragments(post_id: str | None = None, db: Session | None = None) -> None:
    """Scoped per-post invalidation via Redis hash revision; global epoch only when post_id is None."""
    bkey = bind_cache_key(db) if db is not None else None
    with _frag_lock:
        _frag_stats["postInvalidations"] += 1
        if post_id is not None:
            _frag_stats["postScopedInvalidations"] += 1
            target_bkeys = [bkey] if bkey is not None else list({k[0] for k in _post_fragments} | set(_post_local_revs))
            for bk in target_bkeys:
                k = (bk, post_id)
                _post_fragments.pop(k, None)
                _post_refreshing.discard(k)
                _bump_local_rev_locked(_post_local_revs, bk, post_id)
        else:
            _frag_stats["postGlobalInvalidations"] += 1
            if bkey is not None:
                for k in [k for k in _post_fragments if k[0] == bkey]:
                    _post_fragments.pop(k, None)
                for k in [k for k in _post_refreshing if k[0] == bkey]:
                    _post_refreshing.discard(k)
                _post_local_epoch[bkey] = _post_local_epoch.get(bkey, 0) + 1
            else:
                _post_fragments.clear()
                _post_refreshing.clear()
                for ek in list(_post_local_epoch):
                    _post_local_epoch[ek] += 1
    rc = _get_redis_safe()
    if rc is not None:
        try:
            keys = [bkey] if bkey is not None else list(_post_local_epoch.keys() | _pool_local_gens.keys())
            if post_id is not None:
                for k in keys:
                    if hasattr(rc, "hincrby"):
                        rkey = _redis_post_rev_key(k)
                        rc.hincrby(rkey, post_id, 1)
                        if hasattr(rc, "expire"):
                            rc.expire(rkey, _FRAGMENT_REV_TTL_SECONDS)
            else:
                for k in keys:
                    rc.incr(_redis_post_epoch_key(k))
            with _frag_lock:
                _frag_stats["redisCalls"] += 1
        except Exception:
            pass


def get_cached_comment_fragments_with_revs(
    db: Session,
    post_ids: list[str],
    *,
    epoch: int | None = None,
) -> tuple[dict[str, tuple[list[Any], dict[str, int], dict[str, int]]], int, dict[str, int]]:
    """Return ({post_id: (previews, like_counts, counts_dict)}, active_epoch, read_time_revs)."""
    return _get_fragments_generic(db, post_ids, is_comment=True, epoch=epoch)


def get_cached_comment_fragments(
    db: Session,
    post_ids: list[str],
    *,
    epoch: int | None = None,
) -> tuple[dict[str, tuple[list[Any], dict[str, int], dict[str, int]]], int]:
    """Return ({post_id: (previews, like_counts, counts_dict)}, active_epoch)."""
    hits, eff_epoch, _revs = _get_fragments_generic(db, post_ids, is_comment=True, epoch=epoch)
    return hits, eff_epoch


def set_cached_comment_fragments(
    db: Session,
    fragments: dict[str, tuple[list[Any], dict[str, int], dict[str, int]]],
    *,
    epoch: int | None = None,
    revs: dict[str, int] | None = None,
) -> None:
    _set_fragments_generic(db, fragments, is_comment=True, epoch=epoch, revs=revs)


def invalidate_comment_fragments(post_id: str | None = None, db: Session | None = None) -> None:
    """Scoped per-post comment invalidation via Redis hash revision; global epoch only when post_id is None."""
    bkey = bind_cache_key(db) if db is not None else None
    with _frag_lock:
        _frag_stats["commentInvalidations"] += 1
        if post_id is not None:
            _frag_stats["commentScopedInvalidations"] += 1
            target_bkeys = [bkey] if bkey is not None else list({k[0] for k in _comment_fragments} | set(_comment_local_revs))
            for bk in target_bkeys:
                k = (bk, post_id)
                _comment_fragments.pop(k, None)
                _comment_refreshing.discard(k)
                _bump_local_rev_locked(_comment_local_revs, bk, post_id)
        else:
            _frag_stats["commentGlobalInvalidations"] += 1
            if bkey is not None:
                for k in [k for k in _comment_fragments if k[0] == bkey]:
                    _comment_fragments.pop(k, None)
                for k in [k for k in _comment_refreshing if k[0] == bkey]:
                    _comment_refreshing.discard(k)
                _comment_local_epoch[bkey] = _comment_local_epoch.get(bkey, 0) + 1
            else:
                _comment_fragments.clear()
                _comment_refreshing.clear()
                for ek in list(_comment_local_epoch):
                    _comment_local_epoch[ek] += 1
    rc = _get_redis_safe()
    if rc is not None:
        try:
            keys = [bkey] if bkey is not None else list(_comment_local_epoch.keys() | _pool_local_gens.keys())
            if post_id is not None:
                for k in keys:
                    if hasattr(rc, "hincrby"):
                        rkey = _redis_comment_rev_key(k)
                        rc.hincrby(rkey, post_id, 1)
                        if hasattr(rc, "expire"):
                            rc.expire(rkey, _FRAGMENT_REV_TTL_SECONDS)
            else:
                for k in keys:
                    rc.incr(_redis_comment_epoch_key(k))
            with _frag_lock:
                _frag_stats["redisCalls"] += 1
        except Exception:
            pass


def invalidate_all_content_fragments(db: Session | None = None) -> None:
    """Invalidate all post and comment fragments (e.g. profile/avatar/community updates)."""
    invalidate_post_fragments(post_id=None, db=db)
    invalidate_comment_fragments(post_id=None, db=db)


def get_fragment_cache_stats() -> dict[str, int]:
    with _frag_lock:
        return {
            **_frag_stats,
            "postEntries": len(_post_fragments),
            "postMaxEntries": _POST_FRAGMENT_MAX,
            "postRefreshing": len(_post_refreshing),
            "commentEntries": len(_comment_fragments),
            "commentMaxEntries": _COMMENT_FRAGMENT_MAX,
            "commentRefreshing": len(_comment_refreshing),
        }


def clear_fragment_caches() -> None:
    with _frag_lock:
        _post_fragments.clear()
        _comment_fragments.clear()
        _post_local_epoch.clear()
        _comment_local_epoch.clear()
        _post_local_revs.clear()
        _comment_local_revs.clear()
        _post_refreshing.clear()
        _comment_refreshing.clear()
        for k in _frag_stats:
            _frag_stats[k] = 0
