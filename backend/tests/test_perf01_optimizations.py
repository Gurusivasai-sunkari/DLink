"""Regression tests for PERFORMANCE-01 backend optimizations."""
from __future__ import annotations

import asyncio
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.metrics import RuntimeMetrics
from app.moderation.pipeline import HybridModerationClassifier
from app.services import feed_cache


def test_ml_moderation_warmup_loads_once(monkeypatch, tmp_path):
    fake_model_path = tmp_path / "model.joblib"
    fake_model_path.write_bytes(b"placeholder")

    load_calls = 0
    predict_calls = 0

    class FakeModel:
        def predict_proba(self, texts):
            nonlocal predict_calls
            predict_calls += 1
            return [[0.9, 0.1] for _ in texts]

    fake_joblib = SimpleNamespace()

    def fake_load(_path):
        nonlocal load_calls
        load_calls += 1
        return FakeModel()

    fake_joblib.load = fake_load
    monkeypatch.setitem(__import__("sys").modules, "joblib", fake_joblib)

    clf = HybridModerationClassifier(model_path=fake_model_path)
    assert clf.warmup() is True
    assert load_calls == 1
    assert predict_calls == 1

    # Second warmup reuses loaded model without reloading from disk.
    assert clf.warmup() is True
    assert load_calls == 1
    assert predict_calls == 2


def test_ml_moderation_warmup_missing_artifact_returns_false(tmp_path):
    clf = HybridModerationClassifier(model_path=tmp_path / "does_not_exist.joblib")
    assert clf.warmup() is False


def test_feed_cache_isolates_binds_and_invalidates():
    e1 = create_engine("sqlite:///:memory:")
    e2 = create_engine("sqlite:///file::memory:?cache=shared", connect_args={"uri": True})
    s1 = sessionmaker(bind=e1)()
    s2 = sessionmaker(bind=e2)()
    try:
        feed_cache.invalidate_user_topic_affinities()
        feed_cache.invalidate_user_joined_communities()
        feed_cache.invalidate_global_highlights()

        feed_cache.set_cached_topic_affinities(s1, "u1", {"dsa": 2.5})
        assert feed_cache.get_cached_topic_affinities(s1, "u1") == {"dsa": 2.5}
        assert feed_cache.get_cached_topic_affinities(s2, "u1") is None

        feed_cache.invalidate_user_topic_affinities("u1")
        assert feed_cache.get_cached_topic_affinities(s1, "u1") is None

        feed_cache.set_cached_joined_communities(s1, "u1", ["c1"], ["ai"])
        assert feed_cache.get_cached_joined_communities(s1, "u1") == (["c1"], ["ai"])
        feed_cache.invalidate_user_joined_communities("u1")
        assert feed_cache.get_cached_joined_communities(s1, "u1") is None

        feed_cache.set_cached_global_highlights(s1, [{"src": "study_doubt", "item_id": "d1"}])
        assert len(feed_cache.get_cached_global_highlights(s1) or []) == 1
        feed_cache.invalidate_global_highlights()
        assert feed_cache.get_cached_global_highlights(s1) is None
    finally:
        s1.close()
        s2.close()
        e1.dispose()
        e2.dispose()


def test_runtime_metrics_tracks_route_percentiles_and_503_codes():
    m = RuntimeMetrics()
    for ms in (10.0, 20.0, 30.0, 40.0, 200.0):
        m.record_request(200, ms, route_key="GET /api/posts")
    m.record_request(503, 750.0, route_key="GET /api/posts", error_code="FEED_CAPACITY_BUSY")
    snap = m.snapshot()
    assert snap["totalRequests"] == 6
    assert snap["statusCounts"]["503"] == 1
    assert snap["statusCounts"]["5xx"] == 1
    assert snap["errorCodes"]["FEED_CAPACITY_BUSY"] == 1
    route = snap["routes"]["GET /api/posts"]
    assert route["count"] == 6
    assert route["status503"] == 1
    assert route["p95Ms"] >= 200.0


def test_socket_revalidation_batches_users(monkeypatch):
    from app.integrations.realtime import socketio_server as ss

    total_users = ss._REVALIDATE_BATCH_SIZE * 2 + 15
    sids = [f"sid-{i}" for i in range(total_users)]
    sessions = {
        f"sid-{i}": {"user_id": f"u-{i}", "expires_at": None, "token_version": 1, "session_id": f"s-{i}"}
        for i in range(total_users)
    }

    fake_manager = MagicMock()
    fake_manager.get_participants.return_value = [(sid, None) for sid in sids]
    fake_manager.get_rooms.side_effect = lambda sid, _ns: [sid, "campus:global", f"community:c-{sid[-1]}"]

    async def fake_get_session(sid):
        return sessions[sid]

    fake_sio = SimpleNamespace(
        manager=fake_manager,
        get_session=fake_get_session,
        disconnect=MagicMock(),
    )
    monkeypatch.setattr(ss, "sio", fake_sio)

    batch_sizes: list[int] = []

    def fake_find_revoked(uids, _pairs, _sess):
        batch_sizes.append(len(uids))
        return ([], [], [])

    monkeypatch.setattr(ss, "_find_revoked_state", fake_find_revoked)

    revoked_users, revoked_rooms = asyncio.run(ss.revalidate_local_sockets())
    assert revoked_users == 0
    assert revoked_rooms == 0
    assert len(batch_sizes) == 3
    assert all(size <= ss._REVALIDATE_BATCH_SIZE for size in batch_sizes)
    assert sum(batch_sizes) == total_users


def test_ml_moderation_concurrent_init_waits_for_load(monkeypatch, tmp_path):
    import threading

    fake_model_path = tmp_path / "model_concurrent.joblib"
    fake_model_path.write_bytes(b"placeholder")
    started_load = threading.Event()
    release_load = threading.Event()
    load_count = 0

    class FakeModel:
        def predict_proba(self, texts):
            return [[0.85, 0.15] for _ in texts]

    def slow_load(_path):
        nonlocal load_count
        load_count += 1
        started_load.set()
        release_load.wait(timeout=5.0)
        return FakeModel()

    monkeypatch.setitem(__import__("sys").modules, "joblib", SimpleNamespace(load=slow_load))
    clf = HybridModerationClassifier(model_path=fake_model_path)
    assert clf.model_state == "idle"

    results = []

    def worker():
        results.append(clf._get_model())

    t1 = threading.Thread(target=worker)
    t2 = threading.Thread(target=worker)
    t1.start()
    assert started_load.wait(timeout=2.0)
    assert clf.model_state == "loading"
    t2.start()
    # Give thread 2 a moment to hit _get_model() while thread 1 is still loading.
    threading.Event().wait(0.05)
    assert results == [], "Concurrent caller must wait instead of returning None while loading"
    release_load.set()
    t1.join(timeout=3.0)
    t2.join(timeout=3.0)

    assert len(results) == 2
    assert all(r is not None for r in results)
    assert load_count == 1
    assert clf.model_state == "ready"
