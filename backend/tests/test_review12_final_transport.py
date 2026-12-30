from __future__ import annotations

from app.core.config import get_settings
from app.integrations.realtime.socketio_server import create_socketio_server


def test_production_socketio_transport_defaults_to_websocket_only(monkeypatch):
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-key-at-least-32-chars")
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("FRONTEND_URL", "https://dlink.example.test")
    monkeypatch.delenv("SOCKETIO_TRANSPORTS", raising=False)
    get_settings.cache_clear()
    try:
        settings = get_settings()
        assert settings.effective_socketio_transports == ["websocket"]
        sio = create_socketio_server()
        assert list(sio.eio.transports) == ["websocket"]
    finally:
        get_settings.cache_clear()


def test_single_worker_test_socketio_transport_preserves_polling(monkeypatch):
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-key-at-least-32-chars")
    monkeypatch.setenv("ENVIRONMENT", "test")
    monkeypatch.delenv("SOCKETIO_TRANSPORTS", raising=False)
    get_settings.cache_clear()
    try:
        settings = get_settings()
        assert settings.effective_socketio_transports == ["websocket", "polling"]
        sio = create_socketio_server()
        assert list(sio.eio.transports) == ["websocket", "polling"]
    finally:
        get_settings.cache_clear()
