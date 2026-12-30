"""REVIEW-12A B02: Deterministic two-phase mutation fence & Redis delta consistency tests."""
from __future__ import annotations

import threading
import time
from unittest.mock import MagicMock, patch

import app.services.feed_cache as fc


class DeterministicFakeRedis:
    """Thread-safe fake Redis supporting Lua delta publish, ZSET leases, and pipelines."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.kv: dict[str, str] = {}
        self.hashes: dict[str, dict[str, str]] = {}
        self.zsets: dict[str, dict[str, float]] = {}
        self.fail_writes = False
        self.fail_reads = False

    def get(self, k: str):
        with self._lock:
            if self.fail_reads:
                raise ConnectionError("redis read timeout")
            return self.kv.get(k)

    def set(self, k: str, v, nx: bool = False, ex: int | None = None):
        with self._lock:
            if self.fail_writes:
                raise ConnectionError("redis write timeout")
            if nx and k in self.kv:
                return False
            self.kv[k] = str(v)
            return True

    def incr(self, k: str, amount: int = 1) -> int:
        with self._lock:
            if self.fail_writes:
                raise ConnectionError("redis write timeout")
            v = int(self.kv.get(k, 0)) + amount
            self.kv[k] = str(v)
            return v

    def hincrby(self, k: str, field: str, amount: int = 1) -> int:
        with self._lock:
            if self.fail_writes:
                raise ConnectionError("redis write timeout")
            h = self.hashes.setdefault(k, {})
            v = int(h.get(field, 0)) + amount
            h[field] = str(v)
            return v

    def hset(self, k: str, field: str, value) -> int:
        with self._lock:
            if self.fail_writes:
                raise ConnectionError("redis write timeout")
            self.hashes.setdefault(k, {})[field] = str(value)
            return 1

    def hgetall(self, k: str) -> dict[str, str]:
        with self._lock:
            if self.fail_reads:
                raise ConnectionError("redis read timeout")
            return dict(self.hashes.get(k, {}))

    def zadd(self, k: str, mapping: dict[str, float]) -> int:
        with self._lock:
            if self.fail_writes:
                raise ConnectionError("redis write timeout")
            z = self.zsets.setdefault(k, {})
            for member, score in mapping.items():
                z[str(member)] = float(score)
            return len(mapping)

    def zrem(self, k: str, member: str) -> int:
        with self._lock:
            z = self.zsets.get(k)
            if not z:
                return 0
            return 1 if z.pop(str(member), None) is not None else 0

    def zremrangebyscore(self, k: str, min_s, max_s) -> int:
        with self._lock:
            z = self.zsets.get(k)
            if not z:
                return 0
            hi = float(max_s)
            lo = float("-inf") if min_s == "-inf" else float(min_s)
            drop = [m for m, s in z.items() if lo <= s <= hi]
            for m in drop:
                z.pop(m, None)
            return len(drop)

    def zcard(self, k: str) -> int:
        with self._lock:
            return len(self.zsets.get(k, {}))

    def expire(self, k: str, ttl: int) -> bool:
        return True

    def eval(self, script: str, numkeys: int, *args):
        with self._lock:
            if self.fail_writes:
                raise ConnectionError("redis lua write failed")
            if numkeys == 1:
                key, token = args[0], args[1]
                if self.kv.get(key) == str(token):
                    self.kv.pop(key, None)
                    return 1
                return 0
            if numkeys == 3:
                skey, mkey, pkey = args[0], args[1], args[2]
                default_snap, dkey_prefix, field, delta_s, marker, _ttl, fence_tok = args[3:]
                snap = self.kv.get(skey, default_snap)
                dkey = f"{dkey_prefix}{snap}"
                h = self.hashes.setdefault(dkey, {})
                h[field] = str(int(h.get(field, 0)) + int(delta_s))
                h[marker] = "1"
                self.kv[mkey] = str(int(self.kv.get(mkey, 0)) + 1)
                if fence_tok and pkey in self.zsets:
                    self.zsets[pkey].pop(str(fence_tok), None)
                return snap
            if numkeys == 4:
                skey, mkey, pkey, gkey = args[0], args[1], args[2], args[3]
                default_snap, dkey_prefix, field, delta_s, marker, _ttl, fence_tok, now_ms_s = args[4:]
                if fence_tok:
                    score = self.zsets.get(pkey, {}).get(str(fence_tok))
                    if score is None or score <= float(now_ms_s):
                        self.zsets.get(pkey, {}).pop(str(fence_tok), None)
                        self.kv[gkey] = str(int(self.kv.get(gkey, 0)) + 1)
                        return "EXPIRED"
                snap = self.kv.get(skey, default_snap)
                dkey = f"{dkey_prefix}{snap}"
                h = self.hashes.setdefault(dkey, {})
                h[field] = str(int(h.get(field, 0)) + int(delta_s))
                h[marker] = "1"
                self.kv[mkey] = str(int(self.kv.get(mkey, 0)) + 1)
                if fence_tok and pkey in self.zsets:
                    self.zsets[pkey].pop(str(fence_tok), None)
                return snap
            raise NotImplementedError

    def flushall(self) -> None:
        with self._lock:
            self.kv.clear()
            self.hashes.clear()
            self.zsets.clear()

    def pipeline(self, transaction: bool = False):
        r = self

        class _Pipe:
            def __init__(self):
                self.ops = []

            def get(self, k): self.ops.append(("get", k))
            def incr(self, k, a=1): self.ops.append(("incr", k, a))
            def hincrby(self, k, f, a=1): self.ops.append(("hincrby", k, f, a))
            def hset(self, k, f, v): self.ops.append(("hset", k, f, v))
            def hgetall(self, k): self.ops.append(("hgetall", k))
            def zadd(self, k, m): self.ops.append(("zadd", k, m))
            def zrem(self, k, m): self.ops.append(("zrem", k, m))
            def zremrangebyscore(self, k, lo, hi): self.ops.append(("zremrangebyscore", k, lo, hi))
            def zcard(self, k): self.ops.append(("zcard", k))
            def expire(self, k, t): self.ops.append(("expire", k, t))

            def execute(self):
                out = []
                for op in self.ops:
                    name = op[0]
                    if name == "get": out.append(r.get(op[1]))
                    elif name == "incr": out.append(r.incr(op[1], op[2]))
                    elif name == "hincrby": out.append(r.hincrby(op[1], op[2], op[3]))
                    elif name == "hset": out.append(r.hset(op[1], op[2], op[3]))
                    elif name == "hgetall": out.append(r.hgetall(op[1]))
                    elif name == "zadd": out.append(r.zadd(op[1], op[2]))
                    elif name == "zrem": out.append(r.zrem(op[1], op[2]))
                    elif name == "zremrangebyscore": out.append(r.zremrangebyscore(op[1], op[2], op[3]))
                    elif name == "zcard": out.append(r.zcard(op[1]))
                    elif name == "expire": out.append(r.expire(op[1], op[2]))
                return out

        return _Pipe()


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


def _make_db(name: str) -> MagicMock:
    db = MagicMock()
    db.get_bind.return_value.url = f"sqlite:///b02_{name}.db"
    return db


def test_b02_commit_before_delta_publish_never_double_counts() -> None:
    """Exact reproduced REVIEW-12A race: DB commits +1, Worker B loads before delta publish,
    Worker A then publishes +1. With two-phase fence, effective count MUST equal 1, NEVER 2."""
    _reset_pool()
    redis = DeterministicFakeRedis()
    db_state = {"r": 0}
    db = _make_db("double_count")

    def sql_loader():
        return ([{"id": "p1"}], {"p1": db_state["r"]}, {}, {})

    with patch.object(fc, "_get_redis_safe", return_value=redis):
        # 1. Worker A opens pre-commit fence and commits DB reaction=1
        fence = fc.begin_pool_engagement_mutation(db, "p1", "r")
        db_state["r"] = 1

        # 2. Worker B loads snapshot while fence is in-flight (sees DB=1)
        _c, r_b, _cm, _bm, d_b = fc.get_or_load_global_for_you_pool_with_deltas(db, sql_loader)
        assert r_b["p1"] + d_b.get("r:p1", 0) == 1
        assert fc.get_global_for_you_pool_stats()["raceSkippedPublish"] == 1

        # 3. Worker A publishes delta +1 and closes fence
        fc.record_pool_engagement_delta(db, "p1", "r", 1, fence=fence)

        # 4. Subsequent feed read MUST match authoritative DB (1), NEVER 2
        _c2, r_c, _cm2, _bm2, d_c = fc.get_or_load_global_for_you_pool_with_deltas(db, sql_loader)
        assert r_c.get("p1", 0) + d_c.get("r:p1", 0) == db_state["r"] == 1
    _reset_pool()


def test_b02_rollback_aborts_fence_with_zero_effect() -> None:
    """Rolled-back mutation emits zero delta and leaves pool consistent."""
    _reset_pool()
    redis = DeterministicFakeRedis()
    db_state = {"r": 3}
    db = _make_db("rollback")

    def sql_loader():
        return ([{"id": "p1"}], {"p1": db_state["r"]}, {}, {})

    with patch.object(fc, "_get_redis_safe", return_value=redis):
        # Seed snapshot at 3
        fc.get_or_load_global_for_you_pool_with_deltas(db, sql_loader)
        fence = fc.begin_pool_engagement_mutation(db, "p1", "r")
        # Simulate IntegrityError / rollback
        fc.abort_pool_engagement_mutation(fence)

        _c, r, _cm, _bm, d = fc.get_or_load_global_for_you_pool_with_deltas(db, sql_loader)
        assert r.get("p1", 0) + d.get("r:p1", 0) == 3
        assert fc._pool_local_inflight == {}
    _reset_pool()


def test_b02_redis_write_failure_after_commit_invalidates_unverified_cache() -> None:
    """If Redis fails while recording delta after commit, local cache is dropped (never stale)."""
    _reset_pool()
    redis = DeterministicFakeRedis()
    db_state = {"r": 1}
    db = _make_db("redis_fail")

    def sql_loader():
        return ([{"id": "p1"}], {"p1": db_state["r"]}, {}, {})

    with patch.object(fc, "_get_redis_safe", return_value=redis):
        fc.get_or_load_global_for_you_pool_with_deltas(db, sql_loader)
        fence = fc.begin_pool_engagement_mutation(db, "p1", "r")
        db_state["r"] = 2
        redis.fail_writes = True
        fc.record_pool_engagement_delta(db, "p1", "r", 1, fence=fence)
        assert fc.get_global_for_you_pool_stats()["deltaWriteFailures"] == 1

        # Redis recovers; next read MUST observe authoritative DB=2
        redis.fail_writes = False
        _c, r, _cm, _bm, d = fc.get_or_load_global_for_you_pool_with_deltas(db, sql_loader)
        assert r.get("p1", 0) + d.get("r:p1", 0) == 2
    _reset_pool()


def test_b02_add_remove_cycles_end_at_net_zero() -> None:
    """Rapid +1 / -1 cycles across reactions, comments, bookmarks match authoritative DB."""
    _reset_pool()
    redis = DeterministicFakeRedis()
    db_state = {"r": 5, "c": 2, "b": 1}
    db = _make_db("cycles")

    def sql_loader():
        return ([{"id": "p1"}], {"p1": db_state["r"]}, {"p1": db_state["c"]}, {"p1": db_state["b"]})

    with patch.object(fc, "_get_redis_safe", return_value=redis):
        fc.get_or_load_global_for_you_pool_with_deltas(db, sql_loader)
        for kind in ("r", "c", "b"):
            for delta in (1, -1, 1, -1):
                f = fc.begin_pool_engagement_mutation(db, "p1", kind)
                db_state[kind] += delta
                fc.record_pool_engagement_delta(db, "p1", kind, delta, fence=f)
        _c, r, cm, bm, d = fc.get_or_load_global_for_you_pool_with_deltas(db, sql_loader)
        assert r.get("p1", 0) + d.get("r:p1", 0) == 5
        assert cm.get("p1", 0) + d.get("c:p1", 0) == 2
        assert bm.get("p1", 0) + d.get("b:p1", 0) == 1
    _reset_pool()


def test_b02_redis_restart_epoch_zero_forces_reload() -> None:
    """If Redis is wiped (flushall) while local cache holds epoch 0, next read reloads."""
    _reset_pool()
    redis = DeterministicFakeRedis()
    db_state = {"r": 1}
    db = _make_db("redis_reset_zero")

    def sql_loader():
        return ([{"id": "p1"}], {"p1": db_state["r"]}, {}, {})

    with patch.object(fc, "_get_redis_safe", return_value=redis):
        _c, r1, _, _, d1 = fc.get_or_load_global_for_you_pool_with_deltas(db, sql_loader)
        assert r1["p1"] == 1
        # Simulate Redis restart + DB updated
        redis.flushall()
        db_state["r"] = 9
        _c2, r2, _, _, d2 = fc.get_or_load_global_for_you_pool_with_deltas(db, sql_loader)
        assert r2.get("p1", 0) + d2.get("r:p1", 0) == 9
        assert fc.get_global_for_you_pool_stats()["deltaFallbacks"] >= 1
    _reset_pool()
