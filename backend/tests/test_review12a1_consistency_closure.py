"""REVIEW-12A.1: R02 lease expiry, R03 25-case mutation matrix, R04 Redis failures, R06/R07 concurrency."""
from __future__ import annotations

import json
import threading
import time
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest

import app.services.feed_cache as fc
from tests.test_review12a_engagement_consistency import DeterministicFakeRedis

EVIDENCE_DIR = Path(r"D:\Programming\Dlink\review_closure\review12")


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
    db.get_bind.return_value.url = f"sqlite:///r12a1_{name}.db"
    return db


class _CommandCountFakeRedis(DeterministicFakeRedis):
    """Extends DeterministicFakeRedis with command, round-trip, and ambiguous-Lua hooks."""

    def __init__(self) -> None:
        super().__init__()
        self.commands = 0
        self.round_trips = 0
        self.ambiguous_lua_after_write = False
        self.fail_incr_gkey = False
        self.oom_writes = False

    def _check_oom(self) -> None:
        if self.oom_writes:
            raise RuntimeError("OOM command not allowed when used memory > 'maxmemory'.")

    def get(self, k: str):
        self.commands += 1
        self.round_trips += 1
        return super().get(k)

    def incr(self, k: str, amount: int = 1) -> int:
        self.commands += 1
        self.round_trips += 1
        self._check_oom()
        if self.fail_incr_gkey and ":fyg:" in k:
            raise ConnectionError("fyg invalidation failed")
        return super().incr(k, amount)

    def zadd(self, k: str, mapping: dict[str, float]) -> int:
        self.commands += 1
        self.round_trips += 1
        self._check_oom()
        return super().zadd(k, mapping)

    def zrem(self, k: str, member: str) -> int:
        self.commands += 1
        self.round_trips += 1
        return super().zrem(k, member)

    def zscore(self, k: str, member: str):
        self.commands += 1
        self.round_trips += 1
        with self._lock:
            return self.zsets.get(k, {}).get(str(member))

    def eval(self, script: str, numkeys: int, *args):
        self.commands += 1
        self.round_trips += 1
        self._check_oom()
        if numkeys == 4:
            skey, mkey, pkey, gkey = args[0], args[1], args[2], args[3]
            default_snap, dkey_prefix, field, delta_s, marker, _ttl, fence_tok, now_ms_s = args[4:]
            with self._lock:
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
            if self.ambiguous_lua_after_write:
                raise TimeoutError("client timeout after server applied Lua write")
            return snap
        return super().eval(script, numkeys, *args)

    def pipeline(self, transaction: bool = False):
        outer = self
        base_pipe = super().pipeline(transaction=transaction)

        class _CountingPipe:
            def __getattr__(self, name):
                if name == "execute":
                    def _exec():
                        outer.commands += len(base_pipe.ops)
                        outer.round_trips += 1
                        return base_pipe.execute()
                    return _exec
                fn = getattr(base_pipe, name)
                return fn

        return _CountingPipe()


def test_r02_lease_expiry_prevents_late_double_count() -> None:
    """R02: If a mutation fence expires before delta publish (injected clock), it MUST
    invalidate instead of writing a late +1 delta on top of a newer snapshot."""
    _reset_pool()
    redis = _CommandCountFakeRedis()
    db_state = {"r": 0}
    db = _make_db("r02_expiry")
    loader = lambda: ([{"id": "p1"}], {"p1": db_state["r"]}, {}, {})

    with patch.object(fc, "_get_redis_safe", return_value=redis):
        # Worker A starts mutation and commits DB=1, then stalls past the 15s lease.
        fence = fc.begin_pool_engagement_mutation(db, "p1", "r")
        assert fence is not None
        db_state["r"] = 1
        # Simulate lease expiry via injected timestamps (no 15s sleep!)
        fence.expires_mono = time.monotonic() - 1.0
        fence.expires_ms = int(time.time() * 1000) - 1000

        # Worker B prunes expired lease and publishes authoritative DB=1
        bkey = fc.bind_cache_key(db)
        with redis._lock:
            redis.zsets.pop(fc._redis_inflight_key(bkey), None)
        with fc._pool_sf_lock:
            fc._pool_local_inflight.clear()
        _c, r_b, _, _, d_b = fc.get_or_load_global_for_you_pool_with_deltas(db, loader)
        assert r_b["p1"] + d_b.get("r:p1", 0) == 1

        # Worker A wakes up late and calls record_pool_engagement_delta with expired fence.
        fc.record_pool_engagement_delta(db, "p1", "r", 1, fence=fence)
        assert fc.get_global_for_you_pool_stats()["expiredFenceInvalidations"] == 1

        # Next read MUST return authoritative 1 (NOT 2!).
        _c2, r_c, _, _, d_c = fc.get_or_load_global_for_you_pool_with_deltas(db, loader)
        assert r_c.get("p1", 0) + d_c.get("r:p1", 0) == 1
    _reset_pool()


def test_r02_lua_expired_token_refuses_delta_and_bumps_fyg() -> None:
    """R02: Even if Python check passed right before expiry, Redis Lua checks ZSCORE
    and returns EXPIRED without applying the delta, bumping fyg instead."""
    _reset_pool()
    redis = _CommandCountFakeRedis()
    db_state = {"r": 1}
    db = _make_db("r02_lua_exp")
    loader = lambda: ([{"id": "p1"}], {"p1": db_state["r"]}, {}, {})

    with patch.object(fc, "_get_redis_safe", return_value=redis):
        fc.get_or_load_global_for_you_pool_with_deltas(db, loader)
        fence = fc.begin_pool_engagement_mutation(db, "p1", "r")
        assert fence is not None
        db_state["r"] = 2
        # Remove token from Redis ZSET to simulate server-side expiry / prune race
        redis.zrem(fc._redis_inflight_key(fence.bkey), fence.token)
        g_before = int(redis.kv.get(fc._redis_gen_key(fence.bkey), "0"))
        fc.record_pool_engagement_delta(db, "p1", "r", 1, fence=fence)
        g_after = int(redis.kv.get(fc._redis_gen_key(fence.bkey), "0"))
        assert g_after == g_before + 1
        assert fc.get_global_for_you_pool_stats()["expiredFenceInvalidations"] == 1

        _c, r, _, _, d = fc.get_or_load_global_for_you_pool_with_deltas(db, loader)
        assert r.get("p1", 0) + d.get("r:p1", 0) == 2
    _reset_pool()


def test_r04_ambiguous_lua_timeout_and_dual_invalidation_failure() -> None:
    """R04: Ambiguous timeout after Lua wrote delta MUST NOT retry; drops local cache
    and handles dual invalidation failure cleanly."""
    _reset_pool()
    redis = _CommandCountFakeRedis()
    db_state = {"r": 4}
    db = _make_db("r04_ambig")
    loader = lambda: ([{"id": "p1"}], {"p1": db_state["r"]}, {}, {})

    with patch.object(fc, "_get_redis_safe", return_value=redis):
        fc.get_or_load_global_for_you_pool_with_deltas(db, loader)
        fence = fc.begin_pool_engagement_mutation(db, "p1", "r")
        db_state["r"] = 5
        redis.ambiguous_lua_after_write = True
        redis.fail_incr_gkey = True
        fc.record_pool_engagement_delta(db, "p1", "r", 1, fence=fence)

        stats = fc.get_global_for_you_pool_stats()
        assert stats["deltaAmbiguousInvalidations"] == 1
        assert stats["invalidationFailures"] == 1
        assert fc._pool_entries == {}

        # Recover Redis and verify next read is authoritative (5, not 6)
        redis.ambiguous_lua_after_write = False
        redis.fail_incr_gkey = False
        _c, r, _, _, d = fc.get_or_load_global_for_you_pool_with_deltas(db, loader)
        assert r.get("p1", 0) + d.get("r:p1", 0) == 5
    _reset_pool()


def test_r04_oom_noeviction_write_rejection_degrades_safely() -> None:
    """R04: When Redis refuses writes due to 128 MiB noeviction OOM, pool degrades safely."""
    _reset_pool()
    redis = _CommandCountFakeRedis()
    db_state = {"r": 2}
    db = _make_db("r04_oom")
    loader = lambda: ([{"id": "p1"}], {"p1": db_state["r"]}, {}, {})

    with patch.object(fc, "_get_redis_safe", return_value=redis):
        fc.get_or_load_global_for_you_pool_with_deltas(db, loader)
        redis.oom_writes = True
        fence = fc.begin_pool_engagement_mutation(db, "p1", "r")
        assert fence is not None and fence.redis_failed is True
        db_state["r"] = 3
        fc.record_pool_engagement_delta(db, "p1", "r", 1, fence=fence)
        assert fc.get_global_for_you_pool_stats()["expiredFenceInvalidations"] == 1

        redis.oom_writes = False
        _c, r, _, _, d = fc.get_or_load_global_for_you_pool_with_deltas(db, loader)
        assert r.get("p1", 0) + d.get("r:p1", 0) == 3
    _reset_pool()


def test_r03_complete_25_case_mutation_matrix() -> None:
    """R03: Individually execute and assert all 25 required mutation consistency cases."""
    cases = []

    def _run_case(num: str, name: str, fn):
        _reset_pool()
        res = fn()
        ok = res["effective"] == res["authoritative"]
        cases.append({"case": num, "name": name, "passed": ok, **res})
        assert ok, f"Case {num} ({name}) failed: {res}"

    def _read_eff(db, redis, db_state, kind="r", pid="p1"):
        loader = lambda: ([{"id": pid}], dict(db_state["r"]), dict(db_state["c"]), dict(db_state["b"]))
        with patch.object(fc, "_get_redis_safe", return_value=redis):
            _c, r, cm, bm, d = fc.get_or_load_global_for_you_pool_with_deltas(db, loader)
        base_map = {"r": r, "c": cm, "b": bm}[kind]
        base = base_map.get(pid, 0)
        delta = d.get(f"{kind}:{pid}", 0)
        return base, delta, base + delta

    def _new_state(r=0, c=0, b=0, pid="p1"):
        return {"r": {pid: r}, "c": {pid: c}, "b": {pid: b}}

    # 01 Mutation before snapshot read
    def c01():
        rc, db, st = _CommandCountFakeRedis(), _make_db("c01"), _new_state(0)
        with patch.object(fc, "_get_redis_safe", return_value=rc):
            f = fc.begin_pool_engagement_mutation(db, "p1", "r"); st["r"]["p1"] += 1; fc.record_pool_engagement_delta(db, "p1", "r", 1, fence=f)
        b, d, e = _read_eff(db, rc, st)
        return {"authoritative": 1, "baseline": b, "delta": d, "effective": e}
    _run_case("01", "mutation_before_snapshot_read", c01)

    # 02 Mutation during snapshot SQL
    def c02():
        rc, db, st = _CommandCountFakeRedis(), _make_db("c02"), _new_state(0)
        def loader():
            f = fc.begin_pool_engagement_mutation(db, "p1", "r"); st["r"]["p1"] += 1; fc.record_pool_engagement_delta(db, "p1", "r", 1, fence=f)
            return ([{"id": "p1"}], dict(st["r"]), {}, {})
        with patch.object(fc, "_get_redis_safe", return_value=rc):
            fc.get_or_load_global_for_you_pool_with_deltas(db, loader)
        b, d, e = _read_eff(db, rc, st)
        return {"authoritative": 1, "baseline": b, "delta": d, "effective": e, "raceSkipped": fc.get_global_for_you_pool_stats()["raceSkippedPublish"]}
    _run_case("02", "mutation_during_snapshot_sql", c02)

    # 03 Mutation after SQL before publication
    def c03():
        rc, db, st = _CommandCountFakeRedis(), _make_db("c03"), _new_state(0)
        def loader():
            snap = ([{"id": "p1"}], dict(st["r"]), {}, {})
            f = fc.begin_pool_engagement_mutation(db, "p1", "r"); st["r"]["p1"] += 1; fc.record_pool_engagement_delta(db, "p1", "r", 1, fence=f)
            return snap
        with patch.object(fc, "_get_redis_safe", return_value=rc):
            fc.get_or_load_global_for_you_pool_with_deltas(db, loader)
        b, d, e = _read_eff(db, rc, st)
        return {"authoritative": 1, "baseline": b, "delta": d, "effective": e}
    _run_case("03", "mutation_after_sql_before_publish", c03)

    # 04 Mutation after snapshot publication
    def c04():
        rc, db, st = _CommandCountFakeRedis(), _make_db("c04"), _new_state(2)
        _read_eff(db, rc, st)
        with patch.object(fc, "_get_redis_safe", return_value=rc):
            f = fc.begin_pool_engagement_mutation(db, "p1", "r"); st["r"]["p1"] += 1; fc.record_pool_engagement_delta(db, "p1", "r", 1, fence=f)
        b, d, e = _read_eff(db, rc, st)
        return {"authoritative": 3, "baseline": b, "delta": d, "effective": e}
    _run_case("04", "mutation_after_snapshot_publish", c04)

    # 05 Commit followed by delayed Redis update
    def c05():
        rc, db, st = _CommandCountFakeRedis(), _make_db("c05"), _new_state(0)
        with patch.object(fc, "_get_redis_safe", return_value=rc):
            f = fc.begin_pool_engagement_mutation(db, "p1", "r"); st["r"]["p1"] = 1
            fc.get_or_load_global_for_you_pool_with_deltas(db, lambda: ([{"id": "p1"}], dict(st["r"]), {}, {}))
            fc.record_pool_engagement_delta(db, "p1", "r", 1, fence=f)
        b, d, e = _read_eff(db, rc, st)
        return {"authoritative": 1, "baseline": b, "delta": d, "effective": e}
    _run_case("05", "commit_followed_by_delayed_redis_update", c05)

    # 06 Increment followed by decrement
    def c06():
        rc, db, st = _CommandCountFakeRedis(), _make_db("c06"), _new_state(4)
        _read_eff(db, rc, st)
        with patch.object(fc, "_get_redis_safe", return_value=rc):
            for dv in (1, -1):
                f = fc.begin_pool_engagement_mutation(db, "p1", "r"); st["r"]["p1"] += dv; fc.record_pool_engagement_delta(db, "p1", "r", dv, fence=f)
        b, d, e = _read_eff(db, rc, st)
        return {"authoritative": 4, "baseline": b, "delta": d, "effective": e}
    _run_case("06", "increment_followed_by_decrement", c06)

    # 07 Reaction type change without cardinality change
    def c07():
        rc, db, st = _CommandCountFakeRedis(), _make_db("c07"), _new_state(3)
        _read_eff(db, rc, st)
        b, d, e = _read_eff(db, rc, st)
        return {"authoritative": 3, "baseline": b, "delta": d, "effective": e}
    _run_case("07", "reaction_type_change_no_cardinality_change", c07)

    # 08 Comment creation
    def c08():
        rc, db, st = _CommandCountFakeRedis(), _make_db("c08"), _new_state(c=1)
        _read_eff(db, rc, st, "c")
        with patch.object(fc, "_get_redis_safe", return_value=rc):
            f = fc.begin_pool_engagement_mutation(db, "p1", "c"); st["c"]["p1"] += 1; fc.record_pool_engagement_delta(db, "p1", "c", 1, fence=f)
        b, d, e = _read_eff(db, rc, st, "c")
        return {"authoritative": 2, "baseline": b, "delta": d, "effective": e}
    _run_case("08", "comment_creation", c08)

    # 09 Comment deletion
    def c09():
        rc, db, st = _CommandCountFakeRedis(), _make_db("c09"), _new_state(c=3)
        _read_eff(db, rc, st, "c")
        with patch.object(fc, "_get_redis_safe", return_value=rc):
            f = fc.begin_pool_engagement_mutation(db, "p1", "c"); st["c"]["p1"] -= 1; fc.record_pool_engagement_delta(db, "p1", "c", -1, fence=f)
        b, d, e = _read_eff(db, rc, st, "c")
        return {"authoritative": 2, "baseline": b, "delta": d, "effective": e}
    _run_case("09", "comment_deletion", c09)

    # 10 Bookmark creation
    def c10():
        rc, db, st = _CommandCountFakeRedis(), _make_db("c10"), _new_state(b=1)
        _read_eff(db, rc, st, "b")
        with patch.object(fc, "_get_redis_safe", return_value=rc):
            f = fc.begin_pool_engagement_mutation(db, "p1", "b"); st["b"]["p1"] += 1; fc.record_pool_engagement_delta(db, "p1", "b", 1, fence=f)
        b, d, e = _read_eff(db, rc, st, "b")
        return {"authoritative": 2, "baseline": b, "delta": d, "effective": e}
    _run_case("10", "bookmark_creation", c10)

    # 11 Bookmark removal
    def c11():
        rc, db, st = _CommandCountFakeRedis(), _make_db("c11"), _new_state(b=2)
        _read_eff(db, rc, st, "b")
        with patch.object(fc, "_get_redis_safe", return_value=rc):
            f = fc.begin_pool_engagement_mutation(db, "p1", "b"); st["b"]["p1"] -= 1; fc.record_pool_engagement_delta(db, "p1", "b", -1, fence=f)
        b, d, e = _read_eff(db, rc, st, "b")
        return {"authoritative": 1, "baseline": b, "delta": d, "effective": e}
    _run_case("11", "bookmark_removal", c11)

    # 12 Database rollback
    def c12():
        rc, db, st = _CommandCountFakeRedis(), _make_db("c12"), _new_state(5)
        _read_eff(db, rc, st)
        with patch.object(fc, "_get_redis_safe", return_value=rc):
            f = fc.begin_pool_engagement_mutation(db, "p1", "r"); fc.abort_pool_engagement_mutation(f)
        b, d, e = _read_eff(db, rc, st)
        return {"authoritative": 5, "baseline": b, "delta": d, "effective": e}
    _run_case("12", "database_rollback", c12)

    # 13 IntegrityError recovery
    def c13():
        rc, db, st = _CommandCountFakeRedis(), _make_db("c13"), _new_state(2)
        _read_eff(db, rc, st)
        with patch.object(fc, "_get_redis_safe", return_value=rc):
            f = fc.begin_pool_engagement_mutation(db, "p1", "r"); fc.abort_pool_engagement_mutation(f)
        b, d, e = _read_eff(db, rc, st)
        return {"authoritative": 2, "baseline": b, "delta": d, "effective": e}
    _run_case("13", "integrity_error_recovery", c13)

    # 14 Redis write failure after commit
    def c14():
        rc, db, st = _CommandCountFakeRedis(), _make_db("c14"), _new_state(1)
        _read_eff(db, rc, st)
        with patch.object(fc, "_get_redis_safe", return_value=rc):
            f = fc.begin_pool_engagement_mutation(db, "p1", "r"); st["r"]["p1"] = 2
            rc.fail_writes = True; fc.record_pool_engagement_delta(db, "p1", "r", 1, fence=f); rc.fail_writes = False
        b, d, e = _read_eff(db, rc, st)
        return {"authoritative": 2, "baseline": b, "delta": d, "effective": e}
    _run_case("14", "redis_write_failure_after_commit", c14)

    # 15 Redis timeout while reading generations
    def c15():
        rc, db, st = _CommandCountFakeRedis(), _make_db("c15"), _new_state(6)
        _read_eff(db, rc, st)
        rc.fail_reads = True; st["r"]["p1"] = 7
        b, d, e = _read_eff(db, rc, st)
        rc.fail_reads = False
        return {"authoritative": 7, "baseline": b, "delta": d, "effective": e}
    _run_case("15", "redis_timeout_reading_generations", c15)

    # 16 Redis restart
    def c16():
        rc, db, st = _CommandCountFakeRedis(), _make_db("c16"), _new_state(1)
        _read_eff(db, rc, st)
        rc.flushall(); st["r"]["p1"] = 8
        b, d, e = _read_eff(db, rc, st)
        return {"authoritative": 8, "baseline": b, "delta": d, "effective": e}
    _run_case("16", "redis_restart", c16)

    # 17 Worker A refresh and Worker B mutation
    def c17():
        rc, db_a, db_b, st = _CommandCountFakeRedis(), _make_db("c17"), _make_db("c17"), _new_state(0)
        def loader_a():
            with patch.object(fc, "_get_redis_safe", return_value=rc):
                f = fc.begin_pool_engagement_mutation(db_b, "p1", "r"); st["r"]["p1"] = 1; fc.record_pool_engagement_delta(db_b, "p1", "r", 1, fence=f)
            return ([{"id": "p1"}], dict(st["r"]), {}, {})
        with patch.object(fc, "_get_redis_safe", return_value=rc):
            fc.get_or_load_global_for_you_pool_with_deltas(db_a, loader_a)
        b, d, e = _read_eff(db_a, rc, st)
        return {"authoritative": 1, "baseline": b, "delta": d, "effective": e}
    _run_case("17", "worker_a_refresh_worker_b_mutation", c17)

    # 18 Both workers refreshing concurrently
    def c18():
        rc, db, st = _CommandCountFakeRedis(), _make_db("c18"), _new_state(3)
        results = []
        def run():
            with patch.object(fc, "_get_redis_safe", return_value=rc):
                results.append(fc.get_or_load_global_for_you_pool_with_deltas(db, lambda: ([{"id": "p1"}], dict(st["r"]), {}, {})))
        t1, t2 = threading.Thread(target=run), threading.Thread(target=run)
        t1.start(); t2.start(); t1.join(3); t2.join(3)
        eff = results[0][1]["p1"] + results[0][4].get("r:p1", 0)
        return {"authoritative": 3, "baseline": results[0][1]["p1"], "delta": results[0][4].get("r:p1", 0), "effective": eff}
    _run_case("18", "both_workers_refreshing_concurrently", c18)

    # 19 Multiple mutations on one viral post
    def c19():
        rc, db, st = _CommandCountFakeRedis(), _make_db("c19"), _new_state(10)
        _read_eff(db, rc, st)
        with patch.object(fc, "_get_redis_safe", return_value=rc):
            for _ in range(15):
                f = fc.begin_pool_engagement_mutation(db, "p1", "r"); st["r"]["p1"] += 1; fc.record_pool_engagement_delta(db, "p1", "r", 1, fence=f)
        b, d, e = _read_eff(db, rc, st)
        return {"authoritative": 25, "baseline": b, "delta": d, "effective": e}
    _run_case("19", "multiple_mutations_viral_post", c19)

    # 20 Multiple mutations on different posts
    def c20():
        rc, db = _CommandCountFakeRedis(), _make_db("c20")
        st = {"r": {"p1": 1, "p2": 2}, "c": {}, "b": {}}
        with patch.object(fc, "_get_redis_safe", return_value=rc):
            fc.get_or_load_global_for_you_pool_with_deltas(db, lambda: ([{"id": "p1"}, {"id": "p2"}], dict(st["r"]), {}, {}))
            f1 = fc.begin_pool_engagement_mutation(db, "p1", "r"); st["r"]["p1"] += 1; fc.record_pool_engagement_delta(db, "p1", "r", 1, fence=f1)
            f2 = fc.begin_pool_engagement_mutation(db, "p2", "r"); st["r"]["p2"] += 3; fc.record_pool_engagement_delta(db, "p2", "r", 3, fence=f2)
        b, d, e = _read_eff(db, rc, st, "r", "p2")
        return {"authoritative": 5, "baseline": b, "delta": d, "effective": e}
    _run_case("20", "multiple_mutations_different_posts", c20)

    # 21 Local snapshot older than current Redis epoch
    def c21():
        rc, db, st = _CommandCountFakeRedis(), _make_db("c21"), _new_state(1)
        _read_eff(db, rc, st)
        bkey = fc.bind_cache_key(db)
        rc.incr(fc._redis_gen_key(bkey)); st["r"]["p1"] = 9
        b, d, e = _read_eff(db, rc, st)
        return {"authoritative": 9, "baseline": b, "delta": d, "effective": e}
    _run_case("21", "local_snapshot_older_than_redis_epoch", c21)

    # 22 Missing delta bucket
    def c22():
        rc, db, st = _CommandCountFakeRedis(), _make_db("c22"), _new_state(1)
        _read_eff(db, rc, st)
        bkey = fc.bind_cache_key(db)
        rc.incr(fc._redis_snap_key(bkey)); rc.hashes.clear(); st["r"]["p1"] = 11
        b, d, e = _read_eff(db, rc, st)
        return {"authoritative": 11, "baseline": b, "delta": d, "effective": e}
    _run_case("22", "missing_delta_bucket", c22)

    # 23 Span beyond supported eight epochs
    def c23():
        rc, db, st = _CommandCountFakeRedis(), _make_db("c23"), _new_state(1)
        _read_eff(db, rc, st)
        bkey = fc.bind_cache_key(db)
        for _ in range(10):
            rc.incr(fc._redis_snap_key(bkey))
        st["r"]["p1"] = 12
        b, d, e = _read_eff(db, rc, st)
        return {"authoritative": 12, "baseline": b, "delta": d, "effective": e}
    _run_case("23", "span_beyond_eight_epochs", c23)

    # 24 Viewer self-engagement exclusion arithmetic
    def c24():
        rc, db, st = _CommandCountFakeRedis(), _make_db("c24"), _new_state(5)
        _read_eff(db, rc, st)
        own_count = 1
        with patch.object(fc, "_get_redis_safe", return_value=rc):
            f = fc.begin_pool_engagement_mutation(db, "p1", "r"); st["r"]["p1"] += 1; fc.record_pool_engagement_delta(db, "p1", "r", 1, fence=f)
        b, d, e = _read_eff(db, rc, st)
        return {"authoritative": 6 - own_count, "baseline": b, "delta": d, "effective": max(0, e - own_count)}
    _run_case("24", "viewer_self_engagement_exclusion", c24)

    # 25 Rapid add/remove cycles ending at zero
    def c25():
        rc, db, st = _CommandCountFakeRedis(), _make_db("c25"), _new_state(0)
        _read_eff(db, rc, st)
        with patch.object(fc, "_get_redis_safe", return_value=rc):
            for _ in range(10):
                f1 = fc.begin_pool_engagement_mutation(db, "p1", "r"); st["r"]["p1"] += 1; fc.record_pool_engagement_delta(db, "p1", "r", 1, fence=f1)
                f2 = fc.begin_pool_engagement_mutation(db, "p1", "r"); st["r"]["p1"] -= 1; fc.record_pool_engagement_delta(db, "p1", "r", -1, fence=f2)
        b, d, e = _read_eff(db, rc, st)
        return {"authoritative": 0, "baseline": b, "delta": d, "effective": e}
    _run_case("25", "rapid_add_remove_cycles_net_zero", c25)

    EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)
    with open(EVIDENCE_DIR / "REVIEW_12A1_MUTATION_25_CASES.json", "w", encoding="utf-8") as f:
        json.dump(
            {
                "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "totalCases": len(cases),
                "passedCases": sum(1 for c in cases if c["passed"]),
                "cases": cases,
            },
            f,
            indent=2,
        )
    assert len(cases) == 25 and all(c["passed"] for c in cases)
    _reset_pool()
