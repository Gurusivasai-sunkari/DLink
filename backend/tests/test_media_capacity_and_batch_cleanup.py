"""Permanent regression tests for media capacity error classification and S3 batch cleanup."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base
from app.integrations.storage.s3_compatible import S3CompatibleStorageProvider
from app.models import MediaAsset, MediaStatus, User, UserRole
from app.services.image_concurrency import image_processing_gate
from app.services.media_cleanup import perform_cleanup, queue_cleanup


@pytest.mark.anyio
async def test_image_gate_503_includes_machine_readable_error_code(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("IMAGE_PROCESSING_CONCURRENCY", "1")
    monkeypatch.setenv("IMAGE_PROCESSING_MAX_QUEUE", "0")
    get_settings.cache_clear()
    image_processing_gate.reset_for_tests()

    entered = asyncio.Event()
    release = asyncio.Event()

    async def hold_slot():
        async with image_processing_gate.acquire():
            entered.set()
            await release.wait()

    t = asyncio.create_task(hold_slot())
    await entered.wait()
    try:
        with pytest.raises(HTTPException) as exc:
            async with image_processing_gate.acquire():
                pass
        assert exc.value.status_code == 503
        assert exc.value.headers.get("Retry-After") == "3"
        assert exc.value.headers.get("X-DLink-Error-Code") == "IMAGE_PROCESSING_BUSY"
    finally:
        release.set()
        await t
        image_processing_gate.reset_for_tests()
        get_settings.cache_clear()


def test_s3_delete_many_partial_failure_and_empty_list(monkeypatch: pytest.MonkeyPatch):
    provider = S3CompatibleStorageProvider("public")
    fake_client = MagicMock()
    fake_client.delete_objects.return_value = {
        "Deleted": [{"Key": "k1"}, {"Key": "k3"}],
        "Errors": [{"Key": "k2", "Code": "InternalError"}],
    }
    monkeypatch.setattr(provider, "_client_and_bucket", lambda: (fake_client, "test-bucket", ""))

    assert provider.delete_many([]) == []
    fake_client.delete_objects.assert_not_called()

    failed = provider.delete_many(["k1", "k2", "k3", "k1"])
    assert failed == ["k2"]
    call_objs = fake_client.delete_objects.call_args.kwargs["Delete"]["Objects"]
    assert call_objs == [{"Key": "k1"}, {"Key": "k2"}, {"Key": "k3"}]


def test_cleanup_retries_only_failed_keys_and_skips_storage_on_db_commit_failure():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool, future=True)
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)

    with SessionLocal() as db:
        u = User(
            email="batch@srmap.edu.in",
            displayName="Batch User",
            handle="@batchu",
            role=UserRole.STUDENT,
            onboardingCompleted=True,
        )
        db.add(u)
        db.flush()
        asset = MediaAsset(
            ownerId=u.id,
            objectKey="uploads/post_image/u/a.webp",
            mimeType="image/webp",
            extension="webp",
            sizeBytes=1000,
            purpose="post_image",
            mediaKind="image",
            status=MediaStatus.VERIFIED,
            expiresAt=datetime.now(timezone.utc) + timedelta(minutes=5),
            variantsJson={
                "thumbnailKey": "uploads/post_image/u/a_thumb.webp",
                "feedKey": "uploads/post_image/u/a_feed.webp",
            },
        )
        db.add(asset)
        db.commit()
        db.refresh(asset)

        plan = queue_cleanup(asset)
        db.commit()

        calls: list[list[str]] = []

        class _PartialStorage:
            def is_configured(self):
                return True

            def delete_many(self, keys: list[str]) -> list[str]:
                calls.append(list(keys))
                return ["uploads/post_image/u/a_feed.webp"] if len(calls) == 1 else []

        storage = _PartialStorage()
        # First pass: 1 key fails -> cleanupPending stays True, pendingKeys has only failed key
        assert perform_cleanup(db, [plan], lambda _vis: storage) == 0
        db.refresh(asset)
        assert asset.variantsJson["cleanupPending"] is True
        assert asset.variantsJson["pendingKeys"] == ["uploads/post_image/u/a_feed.webp"]
        assert asset.variantsJson["cleanupAttempts"] == 1

        # Second pass: retries ONLY the failed key and clears cleanupPending
        from app.services.media_cleanup import pending_cleanup_plans

        retry_plans = pending_cleanup_plans(db)
        assert len(retry_plans) == 1
        assert retry_plans[0].keys == ("uploads/post_image/u/a_feed.webp",)
        assert perform_cleanup(db, retry_plans, lambda _vis: storage) == 1
        db.refresh(asset)
        assert asset.variantsJson is None or "cleanupPending" not in asset.variantsJson
    engine.dispose()


@pytest.mark.anyio
async def test_cors_exposes_retry_headers_on_503_image_capacity_rejection(monkeypatch: pytest.MonkeyPatch):
    import httpx
    from httpx import ASGITransport

    from app.database.session import get_db
    from app.integrations.storage.base import StorageObjectMetadata
    from app.integrations.storage.registry import set_media_storage_for_tests
    from app.main import fastapi_app
    from app.middleware.rate_limit import upload_rate_limiter
    from app.api.routes.media import complete_rate_limiter
    from app.security.jwt import sign_auth_token

    monkeypatch.setenv("JWT_SECRET", "cors-503-test-secret-32chars-long!!")
    monkeypatch.setenv("ENVIRONMENT", "test")
    monkeypatch.setenv("FRONTEND_URL", "http://localhost:5173")
    monkeypatch.setenv("IMAGE_PROCESSING_CONCURRENCY", "1")
    monkeypatch.setenv("IMAGE_PROCESSING_MAX_QUEUE", "0")
    get_settings.cache_clear()
    upload_rate_limiter._hits.clear()
    complete_rate_limiter._hits.clear()
    image_processing_gate.reset_for_tests()

    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool, future=True)
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False)

    def _override_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    class _FakeStorage:
        def is_configured(self):
            return True

        def get_metadata(self, key: str):
            return StorageObjectMetadata(
                object_key=key,
                content_length=128,
                content_type="image/jpeg",
                etag='"e1"',
                header_bytes=b"\xff\xd8\xff\xe0" + b"\x00" * 12,
            )

    app = fastapi_app
    app.dependency_overrides[get_db] = _override_db
    set_media_storage_for_tests(_FakeStorage())
    entered = asyncio.Event()
    release = asyncio.Event()

    async def _hold_gate():
        async with image_processing_gate.acquire():
            entered.set()
            await release.wait()

    holder = asyncio.create_task(_hold_gate())
    await entered.wait()
    try:
        with TestingSession() as db:
            u = User(
                email="cors503@srmap.edu.in",
                displayName="CORS User",
                handle="@cors503",
                role=UserRole.STUDENT,
                onboardingCompleted=True,
            )
            db.add(u)
            db.flush()
            asset = MediaAsset(
                ownerId=u.id,
                objectKey="uploads/post_image/u/cors.jpg",
                mimeType="image/jpeg",
                extension="jpg",
                sizeBytes=128,
                purpose="post_image",
                mediaKind="image",
                status=MediaStatus.PENDING_UPLOAD,
                expiresAt=datetime.now(timezone.utc) + timedelta(minutes=5),
            )
            db.add(asset)
            db.commit()
            token = sign_auth_token(u.id, u.role)
            media_id = asset.id

        async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
            resp = await client.post(
                f"/api/media/{media_id}/complete",
                headers={"Authorization": f"Bearer {token}", "Origin": "http://localhost:5173"},
            )
            assert resp.status_code == 503
            assert resp.headers.get("X-DLink-Error-Code") == "IMAGE_PROCESSING_BUSY"
            assert resp.headers.get("Retry-After") == "3"
            assert resp.headers.get("Access-Control-Allow-Origin") == "http://localhost:5173"
            exposed = {
                h.strip().lower()
                for h in (resp.headers.get("Access-Control-Expose-Headers") or "").split(",")
                if h.strip()
            }
            assert "retry-after" in exposed
            assert "x-dlink-error-code" in exposed
            assert "authorization" not in exposed

            # Unauthorized origin must not receive Access-Control-Allow-Origin
            resp_evil = await client.post(
                f"/api/media/{media_id}/complete",
                headers={"Authorization": f"Bearer {token}", "Origin": "https://evil.example"},
            )
            assert resp_evil.status_code == 503
            assert resp_evil.headers.get("Access-Control-Allow-Origin") is None
    finally:
        release.set()
        await holder
        image_processing_gate.reset_for_tests()
        set_media_storage_for_tests(None)
        app.dependency_overrides.clear()
        engine.dispose()
        get_settings.cache_clear()
