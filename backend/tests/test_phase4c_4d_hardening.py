import io
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from PIL import Image

from app.core.config import get_settings
from app.integrations.storage.s3_compatible import S3CompatibleStorageProvider
from app.main import fastapi_app
from app.middleware.rate_limit import SlidingWindowRateLimiter
from app.models.enums import UserRole
from app.security.jwt import sign_auth_token
from app.services.image_processor import process_image_variants


def _fake_request(
    *,
    client_host: str = "10.0.0.1",
    xff: str | None = None,
    token: str | None = None,
):
    headers: dict[str, str] = {}
    if xff is not None:
        headers["x-forwarded-for"] = xff
    if token is not None:
        headers["authorization"] = f"Bearer {token}"
    return SimpleNamespace(
        client=SimpleNamespace(host=client_host),
        headers=headers,
        state=SimpleNamespace(),
    )


def test_rate_limiter_ignores_xff_unless_trust_proxy_headers_enabled(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("TRUST_PROXY_HEADERS", "false")
    get_settings.cache_clear()
    try:
        limiter = SlidingWindowRateLimiter(2, 60, "Too many", prefer_user=False)
        limiter(_fake_request(client_host="10.0.0.5", xff="1.1.1.1"))
        limiter(_fake_request(client_host="10.0.0.5", xff="2.2.2.2"))
        with pytest.raises(HTTPException) as exc:
            limiter(_fake_request(client_host="10.0.0.5", xff="3.3.3.3"))
        assert exc.value.status_code == 429
    finally:
        get_settings.cache_clear()


def test_rate_limiter_uses_rightmost_trusted_xff_and_user_key(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("TRUST_PROXY_HEADERS", "true")
    monkeypatch.setenv("TRUSTED_PROXY_HOPS", "1")
    monkeypatch.setenv("TRUSTED_PROXY_CIDRS", "10.0.0.1/32")
    get_settings.cache_clear()
    try:
        ip_limiter = SlidingWindowRateLimiter(1, 60, "Too many", prefer_user=False)
        # Two different clients behind same proxy IP 10.0.0.1
        ip_limiter(_fake_request(client_host="10.0.0.1", xff="9.9.9.9, 198.51.100.10"))
        ip_limiter(_fake_request(client_host="10.0.0.1", xff="9.9.9.9, 198.51.100.11"))
        # Spoofing left-hand header with same rightmost IP is still blocked
        with pytest.raises(HTTPException) as exc:
            ip_limiter(_fake_request(client_host="10.0.0.1", xff="8.8.8.8, 198.51.100.10"))
        assert exc.value.status_code == 429

        # Authenticated prefer_user limiter isolates users even on identical IP
        user_limiter = SlidingWindowRateLimiter(1, 60, "Too many", prefer_user=True)
        t1 = sign_auth_token("user-a", UserRole.STUDENT)
        t2 = sign_auth_token("user-b", UserRole.STUDENT)
        user_limiter(_fake_request(client_host="10.0.0.1", xff="198.51.100.10", token=t1))
        user_limiter(_fake_request(client_host="10.0.0.1", xff="198.51.100.10", token=t2))
        with pytest.raises(HTTPException) as exc2:
            user_limiter(_fake_request(client_host="10.0.0.1", xff="198.51.100.99", token=t1))
        assert exc2.value.status_code == 429
    finally:
        get_settings.cache_clear()


def test_r2_cache_control_for_public_and_private_variants(monkeypatch: pytest.MonkeyPatch):
    recorded_puts: list[dict] = []

    class FakeS3Client:
        def put_object(self, **kwargs):
            recorded_puts.append(kwargs)

    def _make_provider(visibility: str) -> S3CompatibleStorageProvider:
        prov = S3CompatibleStorageProvider(visibility)  # type: ignore[arg-type]
        monkeypatch.setattr(
            prov,
            "_client_and_bucket",
            lambda: (FakeS3Client(), f"bucket-{visibility}", "https://cdn.example.com" if visibility == "public" else ""),
        )
        if visibility == "private":
            monkeypatch.setattr(prov, "generate_access_url", lambda key, _exp=3600: f"https://signed/{key}")
        return prov

    pub_prov = _make_provider("public")
    priv_prov = _make_provider("private")

    img = Image.new("RGB", (64, 64), color=(10, 20, 30))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    raw = buf.getvalue()

    monkeypatch.setattr(
        "app.services.image_processor.get_media_storage",
        lambda vis="public": pub_prov if vis == "public" else priv_prov,
    )

    process_image_variants(raw, "uploads/post_image/u1/test.png", visibility="public")
    assert len(recorded_puts) == 2
    assert all(p.get("CacheControl") == "public, max-age=31536000, immutable" for p in recorded_puts)

    recorded_puts.clear()
    process_image_variants(raw, "uploads/chat_attachment/u1/test.png", visibility="private")
    assert len(recorded_puts) == 2
    assert all(p.get("CacheControl") == "private, no-store" for p in recorded_puts)

    # Even direct call on private provider with public cache_control forces private, no-store
    recorded_puts.clear()
    priv_prov.upload_with_cache("uploads/chat_attachment/u1/raw.png", b"abc", "image/png", cache_control="public, max-age=999")
    assert recorded_puts[0]["CacheControl"] == "private, no-store"


def test_liveness_and_readiness_endpoints(monkeypatch: pytest.MonkeyPatch):
    db_calls = 0

    def _fake_db_check():
        nonlocal db_calls
        db_calls += 1
        return "connected"

    monkeypatch.setattr("app.main.check_database_readiness", _fake_db_check)
    with TestClient(fastapi_app) as client:
        live = client.get("/api/health/live")
        assert live.status_code == 200
        assert live.json() == {"ok": True, "service": "dlink-fastapi-backend"}
        assert db_calls == 0

        ready = client.get("/api/health/ready")
        assert ready.status_code == 200
        assert ready.json() == {
            "ok": True,
            "service": "dlink-fastapi-backend",
            "database": "connected",
            "schema": "compatible",
        }

        monkeypatch.setattr("app.main.check_database_readiness", lambda: "unreachable")
        not_ready = client.get("/api/health/ready")
        assert not_ready.status_code == 503
        assert not_ready.json()["ok"] is False
        assert "postgres" not in not_ready.text.lower()

        fastapi_app.state.shutting_down = True
        shutting = client.get("/api/health/ready")
        assert shutting.status_code == 503
        assert shutting.json()["status"] == "shutting_down"
        fastapi_app.state.shutting_down = False
