from __future__ import annotations

import asyncio
import time
from types import SimpleNamespace

import pytest

from app.integrations.realtime import socketio_server


def test_s01_and_s02_dormant_socket_disconnected_and_stats_tracked(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(
        socketio_server,
        "get_settings",
        lambda: SimpleNamespace(auth_idle_disconnect_seconds=240, auth_revalidate_interval_seconds=60),
    )

    now = time.time()
    sessions = {
        "sid-active": {"user_id": "u1", "last_activity_at": now - 10, "connected_at": now - 500},
        "sid-dormant": {"user_id": "u2", "last_activity_at": now - 300, "connected_at": now - 500},
    }
    emitted: list[tuple[str, str]] = []
    disconnected: list[str] = []

    class _FakeManager:
        def get_participants(self, _namespace, room):
            if room is None or room == "campus:global":
                return [("sid-active", None), ("sid-dormant", None)]
            return []

        def get_rooms(self, _sid, _namespace):
            return ["campus:global"]

    class _FakeSio:
        manager = _FakeManager()

        async def get_session(self, sid):
            return sessions[sid]

        async def emit(self, event, _payload, to=None):
            emitted.append((event, to))

        async def disconnect(self, sid):
            disconnected.append(sid)

    monkeypatch.setattr(socketio_server, "sio", _FakeSio())
    monkeypatch.setattr(
        socketio_server,
        "_find_revoked_state",
        lambda _uids, _pairs, _sessions: (set(), set(), set()),
    )

    before_idle = socketio_server.get_realtime_stats()["idleDisconnects"]
    revoked_users, revoked_rooms = asyncio.run(socketio_server.revalidate_local_sockets())
    after_idle = socketio_server.get_realtime_stats()["idleDisconnects"]

    assert disconnected == ["sid-dormant"]
    assert ("session:idle_disconnect", "sid-dormant") in emitted
    assert ("session:idle_disconnect", "sid-active") not in emitted
    assert revoked_users == 1
    assert revoked_rooms == 0
    assert after_idle == before_idle + 1
