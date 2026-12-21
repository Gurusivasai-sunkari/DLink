from __future__ import annotations

import concurrent.futures
import io
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import get_settings
from app.database.session import Base, get_db, reset_engine_cache
from app.integrations.storage.base import MediaStorageProvider, PresignedUploadResult, StorageObjectMetadata
from app.integrations.storage.s3_compatible import (
    S3CompatibleStorageProvider,
    close_s3_clients,
    get_s3_client_init_count,
)
from app.main import fastapi_app
from app.models import (
    CampusMeme,
    Comment,
    Community,
    CommunityMember,
    CommunityMessage,
    CreativeEntry,
    MediaAsset,
    MediaAttachment,
    MediaStatus,
    Post,
    StudyNote,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token
from app.services.media_cleanup import (
    execute_media_cleanup,
    is_asset_still_referenced,
    prepare_media_cleanup,
    prepare_media_cleanup_by_ids,
    retry_pending_deleted_media_cleanup,
)


def _make_png_bytes() -> bytes:
    img = Image.new("RGB", (64, 64), (10, 120, 200))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


class _FakeStorage(MediaStorageProvider):
    def __init__(self, visibility: str = "public", fail_prefix: str | None = None):
        self.visibility = visibility
        self.objects: dict[str, bytes] = {}
        self.deleted_keys: list[str] = []
        self.fail_prefix = fail_prefix

    @property
    def provider_name(self) -> str:
        return "fake"

    def is_configured(self) -> bool:
        return True

    def upload(self, object_key: str, data: bytes, mime_type: str) -> str:
        self.objects[object_key] = data
        return f"https://cdn.test/{object_key}"

    def create_presigned_upload_url(
        self, object_key: str, mime_type: str, size_bytes: int, expires_in_seconds: int = 300
    ) -> PresignedUploadResult:
        return PresignedUploadResult(
            upload_url=f"https://upload.test/{object_key}",
            object_key=object_key,
            expires_at=datetime.now(timezone.utc) + timedelta(seconds=expires_in_seconds),
            required_headers={"Content-Type": mime_type},
        )

    def get_metadata(self, object_key: str) -> StorageObjectMetadata | None:
        data = self.objects.get(object_key)
        if data is None:
            return None
        return StorageObjectMetadata(
            object_key=object_key,
            content_length=len(data),
            content_type="image/png",
            etag='"e1"',
            header_bytes=data[:32],
        )

    def download_bytes(self, object_key: str, max_bytes: int) -> bytes:
        return self.objects[object_key][:max_bytes]

    def delete(self, object_key: str) -> None:
        if self.fail_prefix and self.fail_prefix in object_key:
            raise RuntimeError("simulated storage delete failure")
        self.deleted_keys.append(object_key)
        self.objects.pop(object_key, None)

    def generate_access_url(self, object_key: str, expires_in_seconds: int = 3600) -> str:
        return f"https://cdn.test/{object_key}"


@pytest.fixture()
def sqlite_db(tmp_path):
    db_path = tmp_path / "bug1f.db"
    engine = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)

    def _override_get_db():
        db = SessionLocal()
        try:
            yield db
        finally:
            db.close()

    fastapi_app.dependency_overrides[get_db] = _override_get_db
    try:
        yield SessionLocal
    finally:
        fastapi_app.dependency_overrides.pop(get_db, None)
        engine.dispose()


def _seed_user(db, role=UserRole.STUDENT) -> User:
    uid = str(uuid.uuid4())
    u = User(
        id=uid,
        registrationNumber=f"REG-{uid[:8]}",
        email=f"{uid[:8]}@srmap.edu.in",
        passwordHash="h",
        displayName="Test User",
        handle=f"h_{uid[:8]}",
        department="CSE",
        semester="Sem 5",
        year="3rd",
        bio="",
        interests=[],
        skills=[],
        role=role,
        onboardingCompleted=True,
    )
    db.add(u)
    db.commit()
    return u


# --- 1. S3 Client Reuse & Shutdown ---

def test_s3_client_reuse_separation_concurrency_and_shutdown(monkeypatch):
    close_s3_clients()
    monkeypatch.setenv("MEDIA_STORAGE_PROVIDER", "s3_compatible")
    monkeypatch.setenv("S3_ENDPOINT_URL", "http://127.0.0.1:4999")
    monkeypatch.setenv("S3_REGION", "auto")
    monkeypatch.setenv("S3_ACCESS_KEY_ID", "ak1")
    monkeypatch.setenv("S3_SECRET_ACCESS_KEY", "sk1")
    monkeypatch.setenv("S3_PUBLIC_BUCKET_NAME", "pub-bkt")
    monkeypatch.setenv("S3_PRIVATE_BUCKET_NAME", "priv-bkt")
    get_settings.cache_clear()

    created_clients: list[object] = []

    class _DummyClient:
        def __init__(self):
            self.closed = False

        def close(self):
            self.closed = True

    class _DummySession:
        def client(self, *args, **kwargs):
            c = _DummyClient()
            created_clients.append(c)
            return c

    monkeypatch.setattr("app.integrations.storage.s3_compatible.boto3.session.Session", _DummySession)

    before = get_s3_client_init_count()
    pub = S3CompatibleStorageProvider("public")
    priv = S3CompatibleStorageProvider("private")

    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        list(ex.map(lambda _: pub._client_and_bucket(), range(12)))
    assert get_s3_client_init_count() == before + 1

    c_pub, b_pub, _ = pub._client_and_bucket()
    c_priv, b_priv, _ = priv._client_and_bucket()
    assert b_pub == "pub-bkt" and b_priv == "priv-bkt"
    assert c_pub is not c_priv
    assert get_s3_client_init_count() == before + 2

    # Config change must invalidate/create a new client
    monkeypatch.setenv("S3_SECRET_ACCESS_KEY", "sk2")
    get_settings.cache_clear()
    c_pub2, _, _ = pub._client_and_bucket()
    assert c_pub2 is not c_pub
    assert get_s3_client_init_count() == before + 3

    close_s3_clients()
    assert all(c.closed for c in created_clients)
    get_settings.cache_clear()


# --- 2. Shared Media Protection & Durable Cleanup ---

def test_shared_media_survives_first_delete_and_cleans_on_final_delete(sqlite_db, monkeypatch):
    SessionLocal = sqlite_db
    pub_storage = _FakeStorage("public")
    monkeypatch.setattr("app.services.media_cleanup.get_media_storage", lambda vis="public": pub_storage)

    with SessionLocal() as db:
        u = _seed_user(db)
        aid = str(uuid.uuid4())
        orig_key = f"posts/{u.id}/shared.png"
        thumb_key = f"posts/{u.id}/shared_thumb.webp"
        feed_key = f"posts/{u.id}/shared_feed.webp"
        for k in (orig_key, thumb_key, feed_key):
            pub_storage.objects[k] = b"img"
        asset = MediaAsset(
            id=aid,
            ownerId=u.id,
            objectKey=orig_key,
            mimeType="image/png",
            extension="png",
            sizeBytes=3,
            purpose="post_image",
            mediaKind="image",
            status=MediaStatus.VERIFIED,
            publicUrl=f"https://cdn.test/{orig_key}",
            variantsJson={
                "thumbnailUrl": f"https://cdn.test/{thumb_key}",
                "feedUrl": f"https://cdn.test/{feed_key}",
                "thumbnailKey": thumb_key,
                "feedKey": feed_key,
            },
            expiresAt=datetime.now(timezone.utc) + timedelta(minutes=5),
        )
        p1 = Post(
            id=str(uuid.uuid4()),
            authorId=u.id,
            category="Opinion",
            content="Post 1",
            imageUrls=[f"https://cdn.test/{feed_key}"],
        )
        p2 = Post(
            id=str(uuid.uuid4()),
            authorId=u.id,
            category="Opinion",
            content="Post 2",
            imageUrls=[f"https://cdn.test/{feed_key}"],
        )
        db.add_all([asset, p1, p2])
        db.commit()

        # Delete first post -> shared asset and all 3 keys must survive
        c1 = prepare_media_cleanup(db, p1.imageUrls, exclude_post_id=p1.id)
        assert c1 == []
        assert is_asset_still_referenced(db, asset, exclude_post_id=p1.id) is True
        db.delete(p1)
        db.commit()
        execute_media_cleanup(db, c1)
        assert pub_storage.deleted_keys == []
        assert all(k in pub_storage.objects for k in (orig_key, thumb_key, feed_key))

        # Delete final post -> all 3 keys cleaned
        c2 = prepare_media_cleanup(db, p2.imageUrls, exclude_post_id=p2.id)
        assert c2 == [aid]
        db.delete(p2)
        db.commit()
        assert execute_media_cleanup(db, c2) == 1
        assert set(pub_storage.deleted_keys) == {orig_key, thumb_key, feed_key}


def test_prepare_media_cleanup_by_ids_persists_durable_retry_state(sqlite_db, monkeypatch):
    SessionLocal = sqlite_db
    failing_storage = _FakeStorage("public", fail_prefix="_feed.webp")
    monkeypatch.setattr("app.services.media_cleanup.get_media_storage", lambda vis="public": failing_storage)

    with SessionLocal() as db:
        u = _seed_user(db)
        aid = str(uuid.uuid4())
        orig_key = f"posts/{u.id}/durable.png"
        thumb_key = f"posts/{u.id}/durable_thumb.webp"
        feed_key = f"posts/{u.id}/durable_feed.webp"
        for k in (orig_key, thumb_key, feed_key):
            failing_storage.objects[k] = b"img"
        asset = MediaAsset(
            id=aid,
            ownerId=u.id,
            objectKey=orig_key,
            mimeType="image/png",
            extension="png",
            sizeBytes=3,
            purpose="post_image",
            mediaKind="image",
            status=MediaStatus.VERIFIED,
            variantsJson={"thumbnailKey": thumb_key, "feedKey": feed_key},
            expiresAt=datetime.now(timezone.utc) + timedelta(minutes=5),
        )
        db.add(asset)
        db.commit()

        # Before execute_media_cleanup runs, durable cleanupPending must already be committed
        ids = prepare_media_cleanup_by_ids(db, [aid])
        assert ids == [aid]
        db.commit()
        db.refresh(asset)
        assert asset.status == MediaStatus.DELETED
        assert asset.variantsJson["cleanupPending"] is True
        assert set(asset.variantsJson["pendingKeys"]) == {orig_key, thumb_key, feed_key}

        # Partial failure leaves only failed key in pendingKeys
        execute_media_cleanup(db, ids)
        db.refresh(asset)
        assert asset.variantsJson["cleanupPending"] is True
        assert asset.variantsJson["pendingKeys"] == [feed_key]
        assert asset.variantsJson["cleanupAttempts"] == 1

        # Recovery retry succeeds when storage recovers
        failing_storage.fail_prefix = None
        stats = retry_pending_deleted_media_cleanup(db)
        db.commit()
        assert stats == {"retried": 1, "succeeded": 1}
        db.refresh(asset)
        assert not (asset.variantsJson or {}).get("cleanupPending")


# --- 3. Short-Transaction Media Completion & Abandoned Reservation Quota ---

def test_abandoned_expired_pending_upload_excluded_from_quota(sqlite_db, monkeypatch):
    SessionLocal = sqlite_db
    pub_storage = _FakeStorage("public")
    monkeypatch.setattr("app.api.routes.media.get_media_storage", lambda vis="public": pub_storage)
    monkeypatch.setenv("JWT_SECRET", "bug1f-test-jwt-secret-at-least-32-chars!!")
    monkeypatch.setenv("MEDIA_MAX_USER_BYTES", "1000")
    get_settings.cache_clear()

    with SessionLocal() as db:
        u = _seed_user(db)
        expired_pending = MediaAsset(
            id=str(uuid.uuid4()),
            ownerId=u.id,
            objectKey=f"posts/{u.id}/expired.png",
            mimeType="image/png",
            extension="png",
            sizeBytes=950,
            purpose="post_image",
            mediaKind="image",
            status=MediaStatus.PENDING_UPLOAD,
            expiresAt=datetime.now(timezone.utc) - timedelta(minutes=10),
        )
        db.add(expired_pending)
        db.commit()
        tok = sign_auth_token(u.id, UserRole.STUDENT)

    with TestClient(fastapi_app) as client:
        r = client.post(
            "/api/media/presign",
            headers={"Authorization": f"Bearer {tok}"},
            json={"fileName": "ok.png", "mimeType": "image/png", "sizeBytes": 500, "purpose": "post_image"},
        )
        assert r.status_code == 201, r.text
    get_settings.cache_clear()


@pytest.mark.parametrize("partial_failure", [False, True])
def test_complete_media_concurrent_delete_does_not_resurrect_asset(tmp_path, monkeypatch, partial_failure):
    db_path = tmp_path / "bug1f_complete.db"
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path}")
    monkeypatch.setenv("JWT_SECRET", "bug1f-test-jwt-secret-at-least-32-chars!!")
    get_settings.cache_clear()
    reset_engine_cache()

    from app.database.session import get_engine
    eng = get_engine()
    Base.metadata.create_all(bind=eng)
    SessionLocal = sessionmaker(bind=eng, autoflush=False, autocommit=False, expire_on_commit=False)

    pub_storage = _FakeStorage("public")
    monkeypatch.setattr("app.api.routes.media.get_media_storage", lambda vis="public": pub_storage)
    monkeypatch.setattr("app.services.image_processor.get_media_storage", lambda vis="public": pub_storage)

    with SessionLocal() as db:
        u = _seed_user(db)
        mid = str(uuid.uuid4())
        key = f"posts/{u.id}/race.png"
        pub_storage.objects[key] = _make_png_bytes()
        db.add(
            MediaAsset(
                id=mid,
                ownerId=u.id,
                objectKey=key,
                mimeType="image/png",
                extension="png",
                sizeBytes=len(pub_storage.objects[key]),
                purpose="post_image",
                mediaKind="image",
                status=MediaStatus.PENDING_UPLOAD,
                expiresAt=datetime.now(timezone.utc) + timedelta(minutes=5),
            )
        )
        db.commit()
        tok = sign_auth_token(u.id, UserRole.STUDENT)

    # Simulate asset being deleted while image processing runs
    import app.api.routes.media as media_mod
    orig_piv = media_mod.process_image_variants

    def _piv_then_delete(raw, base_key, *, visibility="public"):
        res = orig_piv(raw, base_key, visibility=visibility)
        with SessionLocal() as db2:
            row = db2.query(MediaAsset).filter(MediaAsset.id == mid).first()
            row.status = MediaStatus.DELETED
            db2.commit()
        if partial_failure:
            raise ValueError("late processor failure")
        return res

    monkeypatch.setattr(media_mod, "process_image_variants", _piv_then_delete)

    with TestClient(fastapi_app) as client:
        r = client.post(f"/api/media/{mid}/complete", headers={"Authorization": f"Bearer {tok}"})
        assert r.status_code == 404

    with SessionLocal() as db:
        row = db.query(MediaAsset).filter(MediaAsset.id == mid).first()
        assert row.status == MediaStatus.DELETED
        assert not pub_storage.objects
    reset_engine_cache()
    get_settings.cache_clear()


@pytest.mark.parametrize("case,expected", [
    ("size", 400), ("signature", 400), ("corrupt", 400), ("expired", 410),
    ("commit", 500), ("winner", 200), ("interrupted", 400),
])
def test_rejected_upload_cleanup_boundary(sqlite_db, monkeypatch, case, expected):
    from sqlalchemy import event
    from sqlalchemy.orm import Session
    from app.services.media_cleanup import pending_cleanup_plans, perform_cleanup

    engine = sqlite_db.kw["bind"]
    checked_out = set()
    event.listen(engine, "checkout", lambda conn, record, proxy: checked_out.add(id(record)))
    event.listen(engine, "checkin", lambda conn, record: checked_out.discard(id(record)))
    storage = _FakeStorage()
    monkeypatch.setattr("app.api.routes.media.get_media_storage", lambda vis: storage)
    key = "posts/synthetic/test.png"
    storage.objects[key] = {"size": b"", "corrupt": b"\x89PNG\r\n\x1a\ninvalid"}.get(case, b"wrong signature")
    with sqlite_db() as db:
        user = _seed_user(db)
        token = sign_auth_token(user.id, user.role)
        mid = str(uuid.uuid4())
        db.add(MediaAsset(id=mid, ownerId=user.id, objectKey=key, mimeType="image/png",
                          extension="png", sizeBytes=30, purpose="post_image", mediaKind="image",
                          status=MediaStatus.PENDING_UPLOAD,
                          expiresAt=datetime.now(timezone.utc) + timedelta(minutes=-5 if case == "expired" else 5)))
        db.commit()

    if case == "commit":
        original_commit = Session.commit
        def fail_commit(db):
            if any(isinstance(a, MediaAsset) and a.status == MediaStatus.DELETED for a in db.dirty):
                raise RuntimeError("injected failed commit")
            return original_commit(db)
        monkeypatch.setattr(Session, "commit", fail_commit)
    if case == "winner":
        original_metadata = storage.get_metadata
        def metadata(k):
            with sqlite_db.begin() as db:
                db.get(MediaAsset, mid).status = MediaStatus.VERIFIED
            return original_metadata(k)
        monkeypatch.setattr(storage, "get_metadata", metadata)

    boundary = []
    def delete_many(keys):
        boundary.append(len(checked_out))
        with sqlite_db() as observer:
            row = observer.get(MediaAsset, mid)
            assert row.status == MediaStatus.DELETED
            assert set(row.variantsJson["pendingKeys"]) == set(keys)
        if case == "interrupted":
            raise RuntimeError("unavailable")
        return []

    monkeypatch.setattr(storage, "delete_many", delete_many)
    with TestClient(fastapi_app, raise_server_exceptions=False) as client:
        response = client.post(f"/api/media/{mid}/complete", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == expected, response.text
    assert boundary == ([] if case in ("commit", "winner") else [0])
    with sqlite_db() as db:
        row = db.get(MediaAsset, mid)
        if case == "commit":
            assert row.status == MediaStatus.PENDING_UPLOAD
        elif case == "winner":
            assert row.status == MediaStatus.VERIFIED
        elif case == "interrupted":
            assert row.variantsJson["cleanupPending"]
            plans = pending_cleanup_plans(db)
            db.commit()
            monkeypatch.setattr(storage, "delete_many", lambda keys: [])
            assert perform_cleanup(db, plans, lambda vis: storage) == 1
        else:
            assert not (row.variantsJson or {}).get("cleanupPending")


def test_cancelled_cleanup_is_recoverable(sqlite_db, monkeypatch):
    import asyncio
    import threading
    from fastapi import Request
    from fastapi.security import HTTPAuthorizationCredentials
    from app.api.routes.media import complete_media_upload
    from app.services.media_cleanup import pending_cleanup_plans, perform_cleanup, queue_cleanup, reconcile_cleanup

    with sqlite_db() as db:
        owner = _seed_user(db)
        token = sign_auth_token(owner.id, owner.role)
        mid = str(uuid.uuid4())
        db.add(MediaAsset(id=mid, ownerId=owner.id, objectKey="test/expired.png",
                          mimeType="image/png", extension="png", sizeBytes=10, purpose="post_image",
                          mediaKind="image", status=MediaStatus.PENDING_UPLOAD,
                          expiresAt=datetime.now(timezone.utc) - timedelta(minutes=1)))
        db.commit()
    storage = _FakeStorage()
    monkeypatch.setattr("app.api.routes.media.get_media_storage", lambda vis: storage)
    async def exercise():
        loop = asyncio.get_running_loop()
        entered, done = asyncio.Event(), asyncio.Event()
        gate = threading.Event()
        def blocking_delete(keys):
            loop.call_soon_threadsafe(entered.set)
            try:
                assert gate.wait(5)
                return []
            finally:
                loop.call_soon_threadsafe(done.set)
        monkeypatch.setattr(storage, "delete_many", blocking_delete)
        request = Request({"type": "http", "app": fastapi_app})
        credentials = HTTPAuthorizationCredentials(scheme="Bearer", credentials=token)
        task = asyncio.create_task(complete_media_upload(mid, request, credentials))
        try:
            await asyncio.wait_for(entered.wait(), 3)
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
        finally:
            gate.set()
        await asyncio.wait_for(done.wait(), 3)
    asyncio.run(exercise())
    with sqlite_db() as db:
        old, = pending_cleanup_plans(db)
        # A processor finishing late queued the same keys again. Old completion
        # must not acknowledge the newer durable obligation.
        current = queue_cleanup(db.get(MediaAsset, mid))
        db.commit()
        assert not reconcile_cleanup(db, old, set())
        monkeypatch.setattr(storage, "delete_many", lambda keys: [])
        assert perform_cleanup(db, [current], lambda _: storage) == 1
        assert pending_cleanup_plans(db) == []
