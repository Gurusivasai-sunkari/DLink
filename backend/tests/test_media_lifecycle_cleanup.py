import io
from datetime import datetime, timedelta, timezone
from typing import Generator

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base, get_db
from app.integrations.storage.base import (
    MediaStorageProvider,
    PresignedUploadResult,
    StorageObjectMetadata,
)
from app.integrations.storage.registry import set_media_storage_for_tests
from app.main import fastapi_app
from app.models import (
    AuditLog,
    Community,
    CommunityCategory,
    CommunityMember,
    MediaAsset,
    MediaStatus,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token
from app.services.image_processor import variant_object_keys


class _RetryFakeStorage(MediaStorageProvider):
    def __init__(self, bucket_label: str, *, is_public: bool):
        self.bucket_label = bucket_label
        self._is_public = is_public
        self.objects: dict[str, StorageObjectMetadata] = {}
        self.raw_data: dict[str, bytes] = {}
        self.deleted_keys: list[str] = []
        self.fail_deletes = False

    @property
    def provider_name(self) -> str:
        return f"fake-{self.bucket_label}"

    def is_configured(self) -> bool:
        return True

    def upload(self, object_key: str, data: bytes, mime_type: str) -> str:
        self.raw_data[object_key] = data
        self.objects[object_key] = StorageObjectMetadata(
            object_key=object_key,
            content_length=len(data),
            content_type=mime_type,
            etag='"fake"',
            header_bytes=data[:32],
        )
        if self._is_public:
            return f"https://pub.example.com/{self.bucket_label}/{object_key}"
        return f"https://priv.example.com/{self.bucket_label}/{object_key}?sig=1"

    def create_presigned_upload_url(
        self, object_key: str, mime_type: str, size_bytes: int, expires_in_seconds: int = 300
    ) -> PresignedUploadResult:
        return PresignedUploadResult(
            upload_url=f"https://r2.example.com/{self.bucket_label}/{object_key}",
            object_key=object_key,
            expires_at=datetime.now(timezone.utc) + timedelta(seconds=expires_in_seconds),
            required_headers={"Content-Type": mime_type},
        )

    def get_metadata(self, object_key: str) -> StorageObjectMetadata | None:
        return self.objects.get(object_key)

    def download_bytes(self, object_key: str, max_bytes: int) -> bytes:
        return self.raw_data[object_key][:max_bytes]

    def delete(self, object_key: str) -> None:
        if self.fail_deletes:
            raise RuntimeError("Transient R2 network error")
        self.deleted_keys.append(object_key)
        self.objects.pop(object_key, None)
        self.raw_data.pop(object_key, None)

    def generate_access_url(self, object_key: str, expires_in_seconds: int = 3600) -> str:
        if self._is_public:
            return f"https://pub.example.com/{self.bucket_label}/{object_key}"
        return f"https://priv.example.com/{self.bucket_label}/{object_key}?X-Amz-Expires={expires_in_seconds}"


def _png_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (64, 64), color=(30, 90, 150)).save(buf, format="PNG")
    return buf.getvalue()


@pytest.fixture()
def cleanup_env(monkeypatch: pytest.MonkeyPatch):
    from app.core.config import get_settings

    monkeypatch.setenv("S3_PUBLIC_URL", "https://pub.example.com")
    get_settings.cache_clear()
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False)

    def _override_db() -> Generator[Session, None, None]:
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    fastapi_app.dependency_overrides[get_db] = _override_db
    pub_store = _RetryFakeStorage("public", is_public=True)
    priv_store = _RetryFakeStorage("private", is_public=False)
    set_media_storage_for_tests(pub_store, private_provider=priv_store)

    try:
        with TestingSession() as db:
            student = User(
                email="cleanstud@gmail.com",
                collegeEmail="cleanstud@srmap.edu.in",
                registrationNumber="AP22110077001",
                officialName="Clean Student",
                displayName="Clean Student",
                handle="@cleanstud",
                role=UserRole.STUDENT,
                onboardingCompleted=True,
            )
            admin = User(
                email="cleanadmin@srmap.edu.in",
                registrationNumber="DLINK-CLEAN-ADMIN",
                displayName="Clean Admin",
                handle="@cleanadmin",
                role=UserRole.ADMIN,
                onboardingCompleted=True,
            )
            db.add_all([student, admin])
            db.flush()

            comm = Community(
                name="Cleanup Club",
                description="Cleanup test community",
                category=CommunityCategory.CLUB,
                visibility="PUBLIC",
            )
            db.add(comm)
            db.flush()
            db.add(
                CommunityMember(
                    userId=student.id,
                    communityId=comm.id,
                    role="MEMBER",
                    status="JOINED",
                )
            )
            db.commit()
            tokens = {
                "student": sign_auth_token(student.id, student.role),
                "admin": sign_auth_token(admin.id, admin.role),
                "comm_id": comm.id,
            }

        with TestClient(fastapi_app) as client:
            yield client, TestingSession, pub_store, priv_store, tokens
    finally:
        set_media_storage_for_tests(None)
        fastapi_app.dependency_overrides.clear()
        get_settings.cache_clear()
        engine.dispose()


def _upload_and_complete(client: TestClient, headers: dict, store: _RetryFakeStorage, purpose: str):
    data = _png_bytes()
    pre = client.post(
        "/api/media/presign",
        headers=headers,
        json={"fileName": "img.png", "mimeType": "image/png", "sizeBytes": len(data), "purpose": purpose},
    )
    assert pre.status_code == 201
    info = pre.json()
    store.upload(info["objectKey"], data, "image/png")
    done = client.post(f"/api/media/{info['mediaId']}/complete", headers=headers)
    assert done.status_code == 200
    return info["mediaId"], info["objectKey"], done.json()["media"]


def test_post_and_message_deletion_cleanup_retry_and_shared_refs(cleanup_env):
    client, SessionLocal, pub_store, priv_store, tokens = cleanup_env
    stud_h = {"Authorization": f"Bearer {tokens['student']}"}
    admin_h = {"Authorization": f"Bearer {tokens['admin']}"}

    # 1. Shared public post image: two posts reference the same image
    shared_id, shared_key, shared_media = _upload_and_complete(client, stud_h, pub_store, "post_image")
    shared_url = shared_media["variants"]["feedUrl"]
    p1 = client.post(
        "/api/posts",
        headers=stud_h,
        json={"category": "Discussion", "title": "Post 1", "content": "Shared image 1", "imageUrls": [shared_url]},
    )
    p2 = client.post(
        "/api/posts",
        headers=stud_h,
        json={"category": "Discussion", "title": "Post 2", "content": "Shared image 2", "imageUrls": [shared_url]},
    )
    assert p1.status_code == 201 and p2.status_code == 201
    p1_id = p1.json()["post"]["id"]
    p2_id = p2.json()["post"]["id"]

    # Deleting Post 1 must NOT delete shared R2 objects because Post 2 still references them
    assert client.delete(f"/api/posts/{p1_id}", headers=stud_h).status_code == 200
    assert shared_key in pub_store.objects

    # Deleting Post 2 (last reference) MUST clean original + _thumb.webp + _feed.webp
    assert client.delete(f"/api/posts/{p2_id}", headers=stud_h).status_code == 200
    t_key, f_key = variant_object_keys(shared_key)
    assert shared_key not in pub_store.objects
    assert t_key not in pub_store.objects
    assert f_key not in pub_store.objects

    # 2. Private chat_attachment: transient R2 failure revokes access immediately and retries via /cleanup
    chat_id, chat_key, chat_media = _upload_and_complete(client, stud_h, priv_store, "chat_attachment")
    msg = client.post(
        f"/api/communities/{tokens['comm_id']}/messages",
        headers=stud_h,
        json={"text": "Private chart", "imageUrl": chat_media["accessUrl"], "isAnonymous": False},
    )
    assert msg.status_code == 201
    msg_id = msg.json()["id"]

    # Simulate transient R2 outage during message deletion
    priv_store.fail_deletes = True
    del_msg = client.delete(
        f"/api/communities/{tokens['comm_id']}/messages/{msg_id}",
        headers=admin_h,
    )
    assert del_msg.status_code == 200

    # Access must be revoked immediately even though R2 delete failed
    assert client.get(chat_media["accessUrl"], headers=stud_h).status_code == 404
    assert chat_key in priv_store.objects

    with SessionLocal() as db:
        asset = db.query(MediaAsset).filter(MediaAsset.id == chat_id).first()
        assert asset.status == MediaStatus.DELETED
        assert asset.variantsJson.get("cleanupPending") is True
        audit = (
            db.query(AuditLog)
            .filter(AuditLog.action == "MESSAGE_REMOVED", AuditLog.targetId == msg_id)
            .first()
        )
        assert audit is not None

    # Restore R2 and run /api/media/cleanup -> retries and deletes private original + variants
    priv_store.fail_deletes = False
    cleanup_res = client.post("/api/media/cleanup", headers=admin_h)
    assert cleanup_res.status_code == 200
    assert cleanup_res.json()["retried"] == 1
    assert cleanup_res.json()["retriedSucceeded"] == 1

    ct_key, cf_key = variant_object_keys(chat_key)
    assert chat_key not in priv_store.objects
    assert ct_key not in priv_store.objects
    assert cf_key not in priv_store.objects
    with SessionLocal() as db:
        asset = db.query(MediaAsset).filter(MediaAsset.id == chat_id).first()
        assert not (asset.variantsJson or {}).get("cleanupPending")


def test_db_commit_failure_skips_r2_deletion(cleanup_env, monkeypatch: pytest.MonkeyPatch):
    client, _SessionLocal, pub_store, _priv_store, tokens = cleanup_env
    stud_h = {"Authorization": f"Bearer {tokens['student']}"}

    _mid, obj_key, media = _upload_and_complete(client, stud_h, pub_store, "post_image")
    post_res = client.post(
        "/api/posts",
        headers=stud_h,
        json={
            "category": "Discussion",
            "title": "Commit Fail Post",
            "content": "Testing rollback safety",
            "imageUrls": [media["variants"]["feedUrl"]],
        },
    )
    assert post_res.status_code == 201
    post_id = post_res.json()["post"]["id"]

    from sqlalchemy.orm import Session as OrmSession

    def _fail_commit(_self):
        raise RuntimeError("Simulated DB commit failure")

    monkeypatch.setattr(OrmSession, "commit", _fail_commit)
    del_res = client.delete(f"/api/posts/{post_id}", headers=stud_h)
    assert del_res.status_code == 500

    # Because DB commit failed, zero R2 objects were deleted
    assert obj_key in pub_store.objects
    assert pub_store.deleted_keys == []


def test_crash_after_prepare_and_partial_r2_delete_recovery(cleanup_env, monkeypatch: pytest.MonkeyPatch):
    client, SessionLocal, pub_store, _priv_store, tokens = cleanup_env
    stud_h = {"Authorization": f"Bearer {tokens['student']}"}
    admin_h = {"Authorization": f"Bearer {tokens['admin']}"}

    # 1. Simulated crash right after prepare_media_cleanup() + db.commit(), before execute_media_cleanup()
    mid1, key1, media1 = _upload_and_complete(client, stud_h, pub_store, "post_image")
    p1 = client.post(
        "/api/posts",
        headers=stud_h,
        json={"category": "Discussion", "title": "Crash Post", "content": "Crash before execute", "imageUrls": [media1["variants"]["feedUrl"]]},
    )
    assert p1.status_code == 201
    p1_id = p1.json()["post"]["id"]

    from app.api.routes import posts as posts_route

    orig_execute = posts_route.execute_media_cleanup
    monkeypatch.setattr(posts_route, "execute_media_cleanup", lambda _db, _ids: 0)
    assert client.delete(f"/api/posts/{p1_id}", headers=stud_h).status_code == 200
    monkeypatch.setattr(posts_route, "execute_media_cleanup", orig_execute)

    t1, f1 = variant_object_keys(key1)
    assert key1 in pub_store.objects
    with SessionLocal() as db:
        a1 = db.query(MediaAsset).filter(MediaAsset.id == mid1).first()
        assert a1.status == MediaStatus.DELETED
        assert a1.variantsJson.get("cleanupPending") is True
        assert set(a1.variantsJson.get("pendingKeys") or []) == {key1, t1, f1}

    # Restart / cleanup discovers and deletes all 3 keys
    c1 = client.post("/api/media/cleanup", headers=admin_h)
    assert c1.status_code == 200 and c1.json()["retried"] == 1 and c1.json()["retriedSucceeded"] == 1
    assert key1 not in pub_store.objects and t1 not in pub_store.objects and f1 not in pub_store.objects
    with SessionLocal() as db:
        a1 = db.query(MediaAsset).filter(MediaAsset.id == mid1).first()
        assert not (a1.variantsJson or {}).get("cleanupPending")

    # 2. Partial R2 delete failure via admin moderation removal: only remaining failed key is retried
    mid2, key2, media2 = _upload_and_complete(client, stud_h, pub_store, "post_image")
    p2 = client.post(
        "/api/posts",
        headers=stud_h,
        json={"category": "Discussion", "title": "Partial Post", "content": "Partial R2 fail", "imageUrls": [media2["variants"]["feedUrl"]]},
    )
    assert p2.status_code == 201
    p2_id = p2.json()["post"]["id"]
    t2, f2 = variant_object_keys(key2)

    orig_delete = pub_store.delete

    def _fail_feed_only(k: str):
        if k == f2:
            raise RuntimeError("Simulated partial R2 failure on feed variant")
        orig_delete(k)

    monkeypatch.setattr(pub_store, "delete", _fail_feed_only)
    mod_res = client.patch(
        f"/api/admin/moderation/posts/{p2_id}",
        headers=admin_h,
        json={"status": "REMOVED", "reason": "Cleanup test"},
    )
    assert mod_res.status_code == 200
    monkeypatch.setattr(pub_store, "delete", orig_delete)

    assert key2 not in pub_store.objects and t2 not in pub_store.objects and f2 in pub_store.objects
    with SessionLocal() as db:
        a2 = db.query(MediaAsset).filter(MediaAsset.id == mid2).first()
        assert a2.variantsJson.get("cleanupPending") is True
        assert a2.variantsJson.get("pendingKeys") == [f2]

    pub_store.deleted_keys.clear()
    c2 = client.post("/api/media/cleanup", headers=admin_h)
    assert c2.status_code == 200 and c2.json()["retried"] == 1 and c2.json()["retriedSucceeded"] == 1
    assert pub_store.deleted_keys == [f2]
    assert f2 not in pub_store.objects
    with SessionLocal() as db:
        a2 = db.query(MediaAsset).filter(MediaAsset.id == mid2).first()
        assert not (a2.variantsJson or {}).get("cleanupPending")
