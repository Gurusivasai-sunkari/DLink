import io
from datetime import datetime, timedelta, timezone
from typing import Generator

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.integrations.storage.base import (
    MediaStorageProvider,
    PresignedUploadResult,
    StorageObjectMetadata,
)
from app.integrations.storage.registry import (
    get_media_storage,
    set_media_storage_for_tests,
    visibility_for_purpose,
)
from app.integrations.storage.s3_compatible import S3CompatibleStorageProvider
from app.main import fastapi_app
from app.models import (
    Community,
    CommunityCategory,
    CommunityMember,
    CommunityMessage,
    MediaAsset,
    MediaStatus,
    ModerationStatus,
    StudyNote,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token


class _BucketFakeStorage(MediaStorageProvider):
    def __init__(self, bucket_label: str, *, configured: bool = True, is_public: bool = True):
        self.bucket_label = bucket_label
        self._configured = configured
        self._is_public = is_public
        self.objects: dict[str, StorageObjectMetadata] = {}
        self.raw_data: dict[str, bytes] = {}
        self.deleted_keys: list[str] = []
        self.last_access_ttl: int | None = None

    @property
    def provider_name(self) -> str:
        return f"fake-{self.bucket_label}"

    def is_configured(self) -> bool:
        return self._configured

    def upload(self, object_key: str, data: bytes, mime_type: str) -> str:
        self.raw_data[object_key] = data
        self.objects[object_key] = StorageObjectMetadata(
            object_key=object_key,
            content_length=len(data),
            content_type=mime_type,
            etag='"fake-etag"',
            header_bytes=data[:32],
        )
        if self._is_public:
            return f"https://pub.example.com/{self.bucket_label}/{object_key}"
        return f"https://priv.example.com/{self.bucket_label}/{object_key}?X-Amz-Expires=3600"

    def create_presigned_upload_url(
        self, object_key: str, mime_type: str, size_bytes: int, expires_in_seconds: int = 300
    ) -> PresignedUploadResult:
        return PresignedUploadResult(
            upload_url=f"https://r2.example.com/{self.bucket_label}/{object_key}?put=1",
            object_key=object_key,
            expires_at=datetime.now(timezone.utc) + timedelta(seconds=expires_in_seconds),
            required_headers={"Content-Type": mime_type},
        )

    def get_metadata(self, object_key: str) -> StorageObjectMetadata | None:
        return self.objects.get(object_key)

    def download_bytes(self, object_key: str, max_bytes: int) -> bytes:
        return self.raw_data[object_key][:max_bytes]

    def delete(self, object_key: str) -> None:
        self.deleted_keys.append(object_key)
        self.objects.pop(object_key, None)
        self.raw_data.pop(object_key, None)

    def generate_access_url(self, object_key: str, expires_in_seconds: int = 3600) -> str:
        self.last_access_ttl = expires_in_seconds
        if self._is_public:
            return f"https://pub.example.com/{self.bucket_label}/{object_key}"
        return f"https://priv.example.com/{self.bucket_label}/{object_key}?X-Amz-Expires={expires_in_seconds}"


def _make_png_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (64, 64), color=(18, 120, 90)).save(buf, format="PNG")
    return buf.getvalue()


@pytest.fixture()
def media_env():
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
    pub_store = _BucketFakeStorage("public-bucket", is_public=True)
    priv_store = _BucketFakeStorage("private-bucket", is_public=False)
    set_media_storage_for_tests(pub_store, private_provider=priv_store)

    try:
        with TestingSession() as db:
            owner = User(
                email="owner@gmail.com",
                collegeEmail="owner@srmap.edu.in",
                registrationNumber="AP22110010001",
                officialName="Owner Student",
                displayName="Owner",
                handle="@owner",
                role=UserRole.STUDENT,
                onboardingCompleted=True,
            )
            member = User(
                email="member@gmail.com",
                collegeEmail="member@srmap.edu.in",
                registrationNumber="AP22110010002",
                officialName="Member Student",
                displayName="Member",
                handle="@member",
                role=UserRole.STUDENT,
                onboardingCompleted=True,
            )
            outsider = User(
                email="outsider@gmail.com",
                collegeEmail="outsider@srmap.edu.in",
                registrationNumber="AP22110010003",
                officialName="Outsider Student",
                displayName="Outsider",
                handle="@outsider",
                role=UserRole.STUDENT,
                onboardingCompleted=True,
            )
            db.add_all([owner, member, outsider])
            db.flush()

            comm = Community(
                name="Test Private Club",
                description="Club for testing media access.",
                category=CommunityCategory.CLUB,
                visibility="PUBLIC",
            )
            db.add(comm)
            db.flush()

            db.add_all(
                [
                    CommunityMember(userId=owner.id, communityId=comm.id, role="MEMBER", status="JOINED"),
                    CommunityMember(userId=member.id, communityId=comm.id, role="MEMBER", status="JOINED"),
                ]
            )
            db.commit()

            tokens = {
                "owner": sign_auth_token(owner.id, owner.role),
                "member": sign_auth_token(member.id, member.role),
                "outsider": sign_auth_token(outsider.id, outsider.role),
                "owner_id": owner.id,
                "comm_id": comm.id,
            }

        with TestClient(fastapi_app) as client:
            yield client, TestingSession, pub_store, priv_store, tokens
    finally:
        set_media_storage_for_tests(None)
        fastapi_app.dependency_overrides.clear()
        engine.dispose()


def test_bucket_selection_and_missing_private_config(monkeypatch):
    assert visibility_for_purpose("post_image") == "public"
    assert visibility_for_purpose("chat_attachment") == "private"
    assert visibility_for_purpose("study_note") == "private"

    monkeypatch.setenv("MEDIA_STORAGE_PROVIDER", "s3_compatible")
    monkeypatch.setenv("S3_ENDPOINT_URL", "https://acct.r2.cloudflarestorage.com")
    monkeypatch.setenv("S3_ACCESS_KEY_ID", "test-key")
    monkeypatch.setenv("S3_SECRET_ACCESS_KEY", "test-secret")
    monkeypatch.setenv("S3_PUBLIC_BUCKET_NAME", "dlink-public")
    monkeypatch.setenv("S3_PRIVATE_BUCKET_NAME", "")
    monkeypatch.setenv("S3_PUBLIC_URL", "https://pub.example.r2.dev")
    get_settings.cache_clear()
    try:
        pub = S3CompatibleStorageProvider("public")
        priv = S3CompatibleStorageProvider("private")
        assert pub.is_configured() is True
        assert priv.is_configured() is False  # Never falls back to public bucket
        assert get_media_storage("private").is_configured() is False
    finally:
        get_settings.cache_clear()


def test_public_post_image_vs_private_chat_and_study_flows(media_env):
    client, SessionLocal, pub_store, priv_store, tokens = media_env
    owner_h = {"Authorization": f"Bearer {tokens['owner']}"}
    member_h = {"Authorization": f"Bearer {tokens['member']}"}
    outsider_h = {"Authorization": f"Bearer {tokens['outsider']}"}
    png_data = _make_png_bytes()

    # 1. Public post_image goes to public bucket and returns permanent publicUrl + variants
    p_presign = client.post(
        "/api/media/presign",
        headers=owner_h,
        json={"fileName": "post.png", "mimeType": "image/png", "sizeBytes": len(png_data), "purpose": "post_image"},
    )
    assert p_presign.status_code == 201
    p_data = p_presign.json()
    assert "public-bucket" in p_data["uploadUrl"]
    pub_store.upload(p_data["objectKey"], png_data, "image/png")

    p_done = client.post(f"/api/media/{p_data['mediaId']}/complete", headers=owner_h)
    assert p_done.status_code == 200
    p_media = p_done.json()["media"]
    assert p_media["publicUrl"].startswith("https://pub.example.com/public-bucket/")
    assert p_media["accessUrl"] is None
    assert p_media["variants"]["feedUrl"].startswith("https://pub.example.com/public-bucket/")

    # 2. Private chat_attachment goes to private bucket and NEVER returns publicUrl
    c_presign = client.post(
        "/api/media/presign",
        headers=owner_h,
        json={"fileName": "chat.png", "mimeType": "image/png", "sizeBytes": len(png_data), "purpose": "chat_attachment"},
    )
    assert c_presign.status_code == 201
    c_data = c_presign.json()
    assert "private-bucket" in c_data["uploadUrl"]
    priv_store.upload(c_data["objectKey"], png_data, "image/png")

    c_done = client.post(f"/api/media/{c_data['mediaId']}/complete", headers=owner_h)
    assert c_done.status_code == 200
    c_media = c_done.json()["media"]
    assert c_media["publicUrl"] is None
    assert c_media["accessUrl"] == f"/api/media/{c_data['mediaId']}/access"
    assert "feedUrl" not in (c_media.get("variants") or {})

    # Attach to a CommunityMessage
    msg_res = client.post(
        f"/api/communities/{tokens['comm_id']}/messages",
        headers=owner_h,
        json={"text": "See chart", "imageUrl": c_media["accessUrl"], "isAnonymous": False},
    )
    assert msg_res.status_code == 201

    # Unauthenticated rejected (401)
    assert client.get(c_media["accessUrl"]).status_code == 401
    # Non-member rejected (403)
    assert client.get(c_media["accessUrl"], headers=outsider_h).status_code == 403
    # Joined member allowed -> short-lived 300s presigned URL
    mem_access = client.get(f"{c_media['accessUrl']}?variant=feed", headers=member_h)
    assert mem_access.status_code == 200
    assert mem_access.json()["expiresInSeconds"] == 300
    assert "private-bucket" in mem_access.json()["url"]
    assert priv_store.last_access_ttl == 300

    # Cross-community isolation: outsider in Community B still cannot access Community A's attachment
    with SessionLocal() as db:
        comm_b = Community(
            name="Community B",
            description="Second community",
            category=CommunityCategory.CLUB,
            visibility="PUBLIC",
        )
        db.add(comm_b)
        db.flush()
        outsider_user = db.query(User).filter(User.handle == "@outsider").first()
        db.add(CommunityMember(userId=outsider_user.id, communityId=comm_b.id, role="MEMBER", status="JOINED"))
        db.commit()
    assert client.get(c_media["accessUrl"], headers=outsider_h).status_code == 403

    # Removed member cannot access attachment (403)
    with SessionLocal() as db:
        member_id = db.query(User).filter(User.handle == "@member").first().id
        mem_row = (
            db.query(CommunityMember)
            .filter(CommunityMember.communityId == tokens["comm_id"], CommunityMember.userId == member_id)
            .first()
        )
        mem_row.status = "REMOVED"
        db.commit()
    assert client.get(c_media["accessUrl"], headers=member_h).status_code == 403

    # Restore member, then mark message REMOVED -> neither member nor owner can access (404)
    with SessionLocal() as db:
        mem_row = (
            db.query(CommunityMember)
            .filter(CommunityMember.communityId == tokens["comm_id"], CommunityMember.userId == member_id)
            .first()
        )
        mem_row.status = "JOINED"
        msg_row = db.query(CommunityMessage).filter(CommunityMessage.imageUrl == c_media["accessUrl"]).first()
        msg_row.moderationStatus = ModerationStatus.REMOVED
        db.commit()
    assert client.get(c_media["accessUrl"], headers=member_h).status_code == 404
    assert client.get(c_media["accessUrl"], headers=owner_h).status_code == 404
    with SessionLocal() as db:
        msg_row = db.query(CommunityMessage).filter(CommunityMessage.imageUrl == c_media["accessUrl"]).first()
        msg_row.moderationStatus = ModerationStatus.PUBLISHED
        db.commit()

    # 3. Private study_note goes to private bucket, requires StudyNote link for non-owner
    pdf_bytes = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\n"
    s_presign = client.post(
        "/api/media/presign",
        headers=owner_h,
        json={"fileName": "notes.pdf", "mimeType": "application/pdf", "sizeBytes": len(pdf_bytes), "purpose": "study_note"},
    )
    assert s_presign.status_code == 201
    s_data = s_presign.json()
    assert "private-bucket" in s_data["uploadUrl"]
    priv_store.upload(s_data["objectKey"], pdf_bytes, "application/pdf")

    s_done = client.post(f"/api/media/{s_data['mediaId']}/complete", headers=owner_h)
    assert s_done.status_code == 200
    s_media = s_done.json()["media"]
    assert s_media["publicUrl"] is None

    # Unattached study_note cannot be accessed by another student (404)
    assert client.get(s_media["accessUrl"], headers=outsider_h).status_code == 404

    # Attach to StudyNote -> authenticated student can retrieve 300s presigned URL
    with SessionLocal() as db:
        db.add(
            StudyNote(
                uploaderId=tokens["owner_id"],
                title="OS Unit 1",
                subject="OS",
                department="CSE",
                semester="Sem 4",
                description="Notes",
                fileType="PDF",
                fileUrl=s_media["accessUrl"],
                previewText="",
            )
        )
        db.commit()
    ok_study = client.get(s_media["accessUrl"], headers=outsider_h)
    assert ok_study.status_code == 200
    assert ok_study.json()["expiresInSeconds"] == 300

    # Guessing media IDs is rejected (404) and deleting the note revokes access (404)
    assert client.get("/api/media/nonexistent-id-000/access", headers=outsider_h).status_code == 404
    with SessionLocal() as db:
        db.query(StudyNote).filter(StudyNote.fileUrl == s_media["accessUrl"]).delete()
        db.commit()
    assert client.get(s_media["accessUrl"], headers=outsider_h).status_code == 404

    # 4. Deletion removes original + _thumb.webp + _feed.webp from private bucket
    del_res = client.delete(f"/api/media/{c_data['mediaId']}", headers=owner_h)
    assert del_res.status_code == 200
    base = c_data["objectKey"].rsplit(".", 1)[0]
    assert c_data["objectKey"] in priv_store.deleted_keys
    assert f"{base}_thumb.webp" in priv_store.deleted_keys
    assert f"{base}_feed.webp" in priv_store.deleted_keys
    # Deleted media rejected on /access
    assert client.get(c_media["accessUrl"], headers=member_h).status_code == 404

    # 5. Missing private bucket fails safely with 503 on presign
    priv_store._configured = False
    fail_presign = client.post(
        "/api/media/presign",
        headers=owner_h,
        json={"fileName": "chat2.png", "mimeType": "image/png", "sizeBytes": len(png_data), "purpose": "chat_attachment"},
    )
    assert fail_presign.status_code == 503
