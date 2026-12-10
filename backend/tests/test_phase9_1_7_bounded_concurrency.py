import asyncio
import io
from datetime import datetime, timedelta, timezone

import anyio
from fastapi import HTTPException
import httpx
from PIL import Image
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.integrations.storage.base import MediaStorageProvider, PresignedUploadResult, StorageObjectMetadata
from app.integrations.storage.registry import set_media_storage_for_tests
from app.main import fastapi_app
from app.middleware.rate_limit import upload_rate_limiter
from app.models import MediaAsset, MediaStatus, User, UserRole
from app.security.jwt import sign_auth_token
from app.services.image_concurrency import image_processing_gate
from app.api.routes.media import complete_rate_limiter


@pytest.fixture(autouse=True)
def _p917_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "phase917-bounded-img-secret-32chars!!")
    monkeypatch.setenv("ENVIRONMENT", "test")
    monkeypatch.setenv("IMAGE_PROCESSING_CONCURRENCY", "1")
    monkeypatch.setenv("IMAGE_PROCESSING_MAX_QUEUE", "2")
    monkeypatch.setenv("IMAGE_PROCESSING_ACQUIRE_TIMEOUT_SECONDS", "5.0")
    upload_rate_limiter._hits.clear()
    complete_rate_limiter._hits.clear()
    image_processing_gate.reset_for_tests()
    get_settings.cache_clear()
    yield
    image_processing_gate.reset_for_tests()
    get_settings.cache_clear()


@pytest.mark.anyio
async def test_bounded_gate_serializes_and_rejects_excess(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("IMAGE_PROCESSING_CONCURRENCY", "1")
    monkeypatch.setenv("IMAGE_PROCESSING_MAX_QUEUE", "1")
    get_settings.cache_clear()
    image_processing_gate.reset_for_tests()

    max_active = 0
    started = asyncio.Event()
    release_first = asyncio.Event()

    async def worker(idx: int):
        nonlocal max_active
        async with image_processing_gate.acquire():
            max_active = max(max_active, image_processing_gate.active)
            if idx == 0:
                started.set()
                await release_first.wait()
            else:
                await asyncio.sleep(0.01)

    t0 = asyncio.create_task(worker(0))
    await started.wait()
    t1 = asyncio.create_task(worker(1))
    await asyncio.sleep(0.02)

    # Queue is full (1 active + 1 waiting = 2). 3rd request must get 503 immediately.
    with pytest.raises(HTTPException) as exc_info:
        async with image_processing_gate.acquire():
            pass
    assert exc_info.value.status_code == 503
    assert exc_info.value.headers.get("Retry-After") == "3"

    release_first.set()
    await asyncio.gather(t0, t1)
    assert max_active == 1
    assert image_processing_gate.active == 0
    assert image_processing_gate.in_flight == 0


@pytest.mark.anyio
async def test_bounded_gate_releases_slot_on_exception_and_cancellation():
    with pytest.raises(RuntimeError):
        async with image_processing_gate.acquire():
            raise RuntimeError("boom")
    assert image_processing_gate.active == 0
    assert image_processing_gate.in_flight == 0

    started = asyncio.Event()

    async def cancellable():
        async with image_processing_gate.acquire():
            started.set()
            await asyncio.sleep(10)

    task = asyncio.create_task(cancellable())
    await started.wait()
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task

    assert image_processing_gate.active == 0
    assert image_processing_gate.in_flight == 0


class _SlowImageStorage(MediaStorageProvider):
    def __init__(self, image_bytes: bytes):
        self.image_bytes = image_bytes
        self.uploaded: dict[str, bytes] = {}

    @property
    def provider_name(self) -> str:
        return "mock-slow"

    def is_configured(self) -> bool:
        return True

    def upload(self, object_key: str, data: bytes, mime_type: str) -> str:
        self.uploaded[object_key] = data
        return f"https://cdn.example.com/{object_key}"

    def create_presigned_upload_url(self, object_key: str, mime_type: str, size_bytes: int, expires_in_seconds: int = 300) -> PresignedUploadResult:
        raise NotImplementedError

    def get_metadata(self, object_key: str) -> StorageObjectMetadata | None:
        return StorageObjectMetadata(
            object_key=object_key,
            content_length=len(self.image_bytes),
            header_bytes=self.image_bytes[:16],
        )

    def download_bytes(self, object_key: str, max_bytes: int) -> bytes:
        import time
        time.sleep(0.08)
        return self.image_bytes

    def delete(self, object_key: str) -> None:
        self.uploaded.pop(object_key, None)

    def generate_access_url(self, object_key: str, expires_in_seconds: int = 3600) -> str:
        return f"https://cdn.example.com/{object_key}"


@pytest.mark.anyio
async def test_complete_media_upload_bounded_concurrency_and_health_responsive(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("IMAGE_PROCESSING_CONCURRENCY", "1")
    monkeypatch.setenv("IMAGE_PROCESSING_MAX_QUEUE", "1")
    get_settings.cache_clear()
    image_processing_gate.reset_for_tests()

    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    Base.metadata.create_all(bind=engine)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    fastapi_app.dependency_overrides[get_db] = override_get_db

    buf = io.BytesIO()
    Image.new("RGB", (800, 600), (80, 120, 160)).save(buf, format="JPEG")
    store = _SlowImageStorage(buf.getvalue())
    set_media_storage_for_tests(store)

    db = TestingSessionLocal()
    try:
        user = User(
            id="u-img-1",
            email="img@gmail.com",
            displayName="ImgUser",
            handle="@imguser",
            role=UserRole.STUDENT,
            onboardingCompleted=True,
        )
        db.add(user)
        asset_ids = []
        for i in range(4):
            aid = f"asset-{i}"
            asset_ids.append(aid)
            db.add(
                MediaAsset(
                    id=aid,
                    ownerId=user.id,
                    purpose="post_image",
                    objectKey=f"uploads/post_image/{user.id}/img_{i}.jpg",
                    mimeType="image/jpeg",
                    extension="jpg",
                    sizeBytes=len(buf.getvalue()),
                    status=MediaStatus.PENDING_UPLOAD,
                    expiresAt=datetime.now(timezone.utc) + timedelta(minutes=10),
                )
            )
        db.commit()
        headers = {"Authorization": f"Bearer {sign_auth_token(user.id, user.role)}"}

        transport = httpx.ASGITransport(app=fastapi_app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            responses = await asyncio.gather(
                *[client.post(f"/api/media/{aid}/complete", headers=headers) for aid in asset_ids],
                client.get("/api/health"),
            )
            complete_statuses = sorted(r.status_code for r in responses[:4])
            health_res = responses[4]
            assert health_res.status_code == 200
            # With concurrency=1 & max_queue=1 (capacity=2), at most 2 complete simultaneously and excess get 503
            assert 200 in complete_statuses
            assert 503 in complete_statuses
            assert image_processing_gate.active == 0
            assert image_processing_gate.in_flight == 0
    finally:
        db.close()
        set_media_storage_for_tests(None)
        fastapi_app.dependency_overrides.clear()
