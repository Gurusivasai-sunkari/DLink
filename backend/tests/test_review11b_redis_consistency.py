"""REVIEW-11B G03 regression test: cross-worker Redis engagement delta consistency.

Reproduces the exact scenario where:
1. Worker A holds a valid pool snapshot at epoch N.
2. Worker B refreshes and advances shared Redis snapshot epoch `fys` to N+1.
3. A reaction mutation commits and records its delta against `fyd:N+1`.
4. Worker A reads deltas for epoch N and MUST still observe the committed +1 delta.
"""
from __future__ import annotations

from app.services import feed_cache


class _FakeRedis:
    def __init__(self) -> None:
        self.kv: dict[str, str] = {}
        self.hashes: dict[str, dict[str, str]] = {}

    def get(self, key: str):
        return self.kv.get(key)

    def set(self, key: str, val, *args, **kwargs):
        self.kv[key] = str(val)
        return True

    def hincrby(self, key: str, field: str, amount: int):
        bucket = self.hashes.setdefault(key, {})
        nxt = int(bucket.get(field, "0")) + amount
        bucket[field] = str(nxt)
        return nxt

    def hgetall(self, key: str):
        return dict(self.hashes.get(key, {}))

    def expire(self, key: str, ttl: int):
        return True


def test_cross_worker_delta_consistency_across_fys_epoch_advance(monkeypatch):
    fake = _FakeRedis()
    monkeypatch.setattr(feed_cache, "_get_redis_safe", lambda: fake)
    bkey = "bk_r11b_cw"

    # Worker A loaded snapshot at epoch 10; Worker B advanced shared fys to 11.
    fake.set(feed_cache._redis_snap_key(bkey), 11)
    # Mutation committed during epoch 11 records delta in fyd:11.
    fake.hincrby(feed_cache._redis_delta_key(bkey, 11), "r:post_viral", 1)
    # Earlier mutation in epoch 10 also exists.
    fake.hincrby(feed_cache._redis_delta_key(bkey, 10), "r:post_viral", 2)

    # Worker A reading from epoch 10 must see cumulative delta = 2 + 1 = 3.
    deltas_a = feed_cache._read_deltas_for_gen(bkey, 10)
    assert deltas_a == {"r:post_viral": 3}

    # Worker B reading from epoch 11 sees only post-epoch-11 delta = 1.
    deltas_b = feed_cache._read_deltas_for_gen(bkey, 11)
    assert deltas_b == {"r:post_viral": 1}
