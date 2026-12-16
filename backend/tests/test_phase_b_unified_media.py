from __future__ import annotations

import io
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.routes.media import complete_rate_limiter
from app.database.session import Base, get_db
from app.integrations.storage.base import (
    MediaStorageProvider,
    PresignedUploadResult,
    StorageObjectMetadata,
)
from app.integrations.storage.registry import set_media_storage_for_tests
from app.main import fastapi_app
from app.middleware.rate_limit import content_write_rate_limiter, upload_rate_limiter
from app.models import (
    Community,
    CommunityCategory,
    CommunityMember,
    MediaAsset,
    MediaAttachment,
    MediaStatus,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token
from app.services.media_cleanup import is_asset_still_referenced


class _MemoryStorage(MediaStorageProvider):
    def __init__(self, visibility: str = "public") -> None:
        self.visibility = visibility
        self.objects: dict[str, tuple[bytes, str]] = {}
        self.deleted_keys: list[str] = []

    @property
    def provider_name(self) -> str:
        return "s3_compatible"

    def is_configured(self) -> bool:
        return True

    def upload(self, object_key: str, data: bytes, mime_type: str) -> str:
        self.objects[object_key] = (data, mime_type)
        return f"https://cdn.example.test/{object_key}"

    def create_presigned_upload_url(
        self, object_key: str, mime_type: str, size_bytes: int, expires_in_seconds: int = 300
    ) -> PresignedUploadResult:
        return PresignedUploadResult(
            upload_url=f"https://r2.example.test/{object_key}",
            object_key=object_key,
            expires_at=datetime.now(timezone.utc) + timedelta(seconds=expires_in_seconds),
            required_headers={"Content-Type": mime_type},
        )

    def get_metadata(self, object_key: str) -> StorageObjectMetadata | None:
        item = self.objects.get(object_key)
        if not item:
            return None
        data, mime = item
        return StorageObjectMetadata(
            object_key=object_key,
            content_length=len(data),
            content_type=mime,
            etag='"etag"',
            header_bytes=data[:32],
        )

    def download_bytes(self, object_key: str, max_bytes: int) -> bytes:
        data, _ = self.objects[object_key]
        return data[:max_bytes]

    def delete(self, object_key: str) -> None:
        self.deleted_keys.append(object_key)
        self.objects.pop(object_key, None)

    def generate_access_url(self, object_key: str, expires_in_seconds: int = 3600) -> str:
        if self.visibility == "public":
            return f"https://cdn.example.test/{object_key}"
        return f"https://private.example.test/{object_key}?sig=1"


def _make_webp_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (12, 12), color=(40, 120, 220)).save(buf, format="WEBP", quality=80)
    return buf.getvalue()


@pytest.fixture()
def env():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(
        bind=engine, autoflush=False, autocommit=False, expire_on_commit=False
    )

    def override_get_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    pub_storage = _MemoryStorage("public")
    priv_storage = _MemoryStorage("private")
    set_media_storage_for_tests(pub_storage, private_provider=priv_storage)
    upload_rate_limiter._hits.clear()
    complete_rate_limiter._hits.clear()
    content_write_rate_limiter._hits.clear()
    fastapi_app.dependency_overrides[get_db] = override_get_db

    with TestingSession() as db:
        u1 = User(
            email="u1@srmap.edu.in",
            registrationNumber="U1",
            officialName="User One",
            displayName="User One",
            handle="user_one",
            department="CSE",
            year=2,
            role=UserRole.STUDENT,
            onboardingCompleted=True,
        )
        u2 = User(
            email="u2@srmap.edu.in",
            registrationNumber="U2",
            officialName="User Two",
            displayName="User Two",
            handle="user_two",
            department="CSE",
            year=2,
            role=UserRole.STUDENT,
            onboardingCompleted=True,
        )
        admin = User(
            email="admin@srmap.edu.in",
            registrationNumber="ADM1",
            officialName="Admin",
            displayName="Admin",
            handle="admin_user",
            department="CSE",
            year=4,
            role=UserRole.ADMIN,
            onboardingCompleted=True,
        )
        db.add_all([u1, u2, admin])
        db.flush()
        comm = Community(
            name="Tech Club",
            description="Campus tech discussions",
            category=CommunityCategory.CLUB,
            visibility="PUBLIC",
            purpose="Learning",
            rules=["Be respectful"],
        )
        db.add(comm)
        db.flush()
        db.add(CommunityMember(communityId=comm.id, userId=u1.id, status="JOINED"))
        db.commit()
        ids = {
            "u1": u1.id,
            "u2": u2.id,
            "admin": admin.id,
            "comm": comm.id,
            "t1": sign_auth_token(u1.id, u1.role),
            "t2": sign_auth_token(u2.id, u2.role),
            "t_admin": sign_auth_token(admin.id, admin.role),
        }

    client = TestClient(fastapi_app)
    yield client, TestingSession, pub_storage, priv_storage, ids
    fastapi_app.dependency_overrides.clear()
    set_media_storage_for_tests(None)


def _upload_verified_media(
    client: TestClient,
    token: str,
    storage: _MemoryStorage,
    *,
    purpose: str = "post_image",
    mime_type: str = "image/webp",
    file_name: str = "img.webp",
    payload: bytes | None = None,
    duration_seconds: float | None = None,
) -> str:
    data = payload if payload is not None else _make_webp_bytes()
    body: dict = {
        "fileName": file_name,
        "mimeType": mime_type,
        "sizeBytes": len(data),
        "purpose": purpose,
    }
    if duration_seconds is not None:
        body["durationSeconds"] = duration_seconds
    r_pre = client.post(
        "/api/media/presign",
        json=body,
        headers={"Authorization": f"Bearer {token}"},
    )
    assert r_pre.status_code == 201, r_pre.text
    pre = r_pre.json()
    storage.objects[pre["objectKey"]] = (data, mime_type)
    r_comp = client.post(
        f"/api/media/{pre['mediaId']}/complete",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert r_comp.status_code == 200, r_comp.text
    return pre["mediaId"]


def test_attachment_count_limits_0_to_5_and_multiple_posts(env):
    client, _, pub, _, ids = env
    h1 = {"Authorization": f"Bearer {ids['t1']}"}

    # 0 attachments (text-only)
    r0 = client.post("/api/posts", json={"category": "general", "content": "Text only"}, headers=h1)
    assert r0.status_code == 201

    # 1..4 attachments accepted
    for count in (1, 2, 3, 4):
        mids = [_upload_verified_media(client, ids["t1"], pub) for _ in range(count)]
        r = client.post(
            "/api/posts",
            json={"category": "general", "content": f"Post with {count}", "mediaIds": mids},
            headers=h1,
        )
        assert r.status_code == 201, r.text

    # 5 attachments rejected (Pydantic max_length=4 -> 400)
    mids5 = [_upload_verified_media(client, ids["t1"], pub) for _ in range(5)]
    r5 = client.post(
        "/api/posts",
        json={"category": "general", "content": "Too many", "mediaIds": mids5},
        headers=h1,
    )
    assert r5.status_code == 400


def test_ownership_status_duplicate_and_purpose_validation(env):
    client, SessionLocal, pub, priv, ids = env
    h1 = {"Authorization": f"Bearer {ids['t1']}"}
    h2 = {"Authorization": f"Bearer {ids['t2']}"}

    u1_media = _upload_verified_media(client, ids["t1"], pub, purpose="post_image")
    # User 2 cannot attach User 1's media
    r_other = client.post(
        "/api/posts",
        json={"category": "general", "content": "Steal", "mediaIds": [u1_media]},
        headers=h2,
    )
    assert r_other.status_code == 403

    # Duplicate mediaIds rejected
    r_dup = client.post(
        "/api/posts",
        json={"category": "general", "content": "Dup", "mediaIds": [u1_media, u1_media]},
        headers=h1,
    )
    assert r_dup.status_code == 400

    # Incompatible purpose (chat_attachment on public post) rejected
    chat_media = _upload_verified_media(client, ids["t1"], priv, purpose="chat_attachment")
    r_purpose = client.post(
        "/api/posts",
        json={"category": "general", "content": "Leak", "mediaIds": [chat_media]},
        headers=h1,
    )
    assert r_purpose.status_code == 400

    # Pending media rejected
    r_pre = client.post(
        "/api/media/presign",
        json={"fileName": "p.webp", "mimeType": "image/webp", "sizeBytes": 100, "purpose": "post_image"},
        headers=h1,
    )
    pending_id = r_pre.json()["mediaId"]
    r_pend = client.post(
        "/api/posts",
        json={"category": "general", "content": "Pending", "mediaIds": [pending_id]},
        headers=h1,
    )
    assert r_pend.status_code == 400

    # Deleted media rejected
    with SessionLocal() as db:
        asset = db.get(MediaAsset, pending_id)
        assert asset is not None
        asset.status = MediaStatus.DELETED
        db.commit()
    r_del = client.post(
        "/api/posts",
        json={"category": "general", "content": "Deleted", "mediaIds": [pending_id]},
        headers=h1,
    )
    assert r_del.status_code == 404

    # Attaching u1_media succeeds once, and reusing it on another post fails with 409
    r_ok = client.post(
        "/api/posts",
        json={"category": "general", "content": "Valid", "mediaIds": [u1_media]},
        headers=h1,
    )
    assert r_ok.status_code == 201
    r_reuse = client.post(
        "/api/posts",
        json={"category": "general", "content": "Reuse", "mediaIds": [u1_media]},
        headers=h1,
    )
    assert r_reuse.status_code == 409


def test_replies_chat_study_funzone_and_private_access(env):
    client, _, pub, priv, ids = env
    h1 = {"Authorization": f"Bearer {ids['t1']}"}
    h2 = {"Authorization": f"Bearer {ids['t2']}"}

    # Post + Reply with 2 attachments
    post_res = client.post("/api/posts", json={"category": "general", "content": "Root"}, headers=h1)
    post_id = post_res.json()["post"]["id"]
    rep_mids = [_upload_verified_media(client, ids["t1"], pub, purpose="reply_image") for _ in range(2)]
    rep_res = client.post(
        f"/api/posts/{post_id}/comments",
        json={"content": "Reply with pics", "mediaIds": rep_mids},
        headers=h1,
    )
    assert rep_res.status_code == 201
    assert len(rep_res.json()["comment"]["attachments"]) == 2
    detail = client.get(f"/api/posts/{post_id}", headers=h1).json()["post"]
    assert len(detail["comments"][0]["attachments"]) == 2

    # Community chat message with 2 private attachments; non-member u2 cannot access
    chat_mids = [_upload_verified_media(client, ids["t1"], priv, purpose="chat_attachment") for _ in range(2)]
    msg_res = client.post(
        f"/api/communities/{ids['comm']}/messages",
        json={"text": "Chat pics", "mediaIds": chat_mids},
        headers=h1,
    )
    assert msg_res.status_code == 201
    msgs = client.get(f"/api/communities/{ids['comm']}/messages", headers=h1).json()["messages"]
    assert len(msgs[0]["attachments"]) == 2
    assert client.get(f"/api/media/{chat_mids[0]}/access", headers=h1).status_code == 200
    assert client.get(f"/api/media/{chat_mids[0]}/access", headers=h2).status_code == 403

    # StudyHub doubt, answer, note
    sn_mid = _upload_verified_media(
        client, ids["t1"], priv, purpose="study_note", mime_type="application/pdf", file_name="n.pdf", payload=b"%PDF-1.4\n"
    )
    note_res = client.post(
        "/api/study/notes",
        json={
            "title": "DBMS Notes",
            "subject": "DBMS",
            "department": "CSE",
            "semester": "Sem 4",
            "description": "Unit 1",
            "fileType": "PDF",
            "mediaIds": [sn_mid],
        },
        headers=h1,
    )
    assert note_res.status_code == 201
    assert len(note_res.json()["note"]["attachments"]) == 1

    sd_mid = _upload_verified_media(client, ids["t1"], priv, purpose="study_note")
    doubt_res = client.post(
        "/api/study/doubts",
        json={
            "subject": "DBMS",
            "department": "CSE",
            "semester": "Sem 4",
            "category": "SQL",
            "title": "Join question",
            "details": "See diagram",
            "mediaIds": [sd_mid],
        },
        headers=h1,
    )
    assert doubt_res.status_code == 201
    assert len(doubt_res.json()["doubt"]["attachments"]) == 1

    # Campus Shots (CampusMeme) & Fun Zone (CreativeEntry)
    cs_mid = _upload_verified_media(client, ids["t1"], pub, purpose="campus_shot")
    meme_res = client.post(
        "/api/fun-zone/memes",
        json={"tag": "Campus Shot", "caption": "Sunset", "mediaIds": [cs_mid]},
        headers=h1,
    )
    assert meme_res.status_code == 201
    assert len(meme_res.json()["meme"]["attachments"]) == 1

    fz_mid = _upload_verified_media(client, ids["t1"], pub, purpose="fun_zone")
    cr_res = client.post(
        "/api/fun-zone/creative",
        json={"kind": "Photography", "title": "Quad", "content": "Morning", "mediaIds": [fz_mid]},
        headers=h1,
    )
    assert cr_res.status_code == 201
    assert len(cr_res.json()["entry"]["attachments"]) == 1


def test_video_validation_rules(env):
    client, _, pub, _, ids = env
    h1 = {"Authorization": f"Bearer {ids['t1']}"}

    # Valid MP4 & WebM
    mp4_bytes = b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom"
    mp4_id = _upload_verified_media(
        client, ids["t1"], pub, purpose="post_image", mime_type="video/mp4", file_name="clip.mp4", payload=mp4_bytes, duration_seconds=12.5
    )
    assert mp4_id

    webm_bytes = b"\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01"
    webm_id = _upload_verified_media(
        client, ids["t1"], pub, purpose="post_image", mime_type="video/webm", file_name="clip.webm", payload=webm_bytes, duration_seconds=29.0
    )
    assert webm_id

    # Duration > 30s rejected
    r_dur = client.post(
        "/api/media/presign",
        json={"fileName": "long.mp4", "mimeType": "video/mp4", "sizeBytes": 1000, "purpose": "post_image", "durationSeconds": 31.0},
        headers=h1,
    )
    assert r_dur.status_code == 400

    # Oversized (> 50 MB) rejected
    r_big = client.post(
        "/api/media/presign",
        json={"fileName": "big.mp4", "mimeType": "video/mp4", "sizeBytes": 51 * 1024 * 1024, "purpose": "post_image"},
        headers=h1,
    )
    assert r_big.status_code == 400

    # Invalid extension rejected
    r_ext = client.post(
        "/api/media/presign",
        json={"fileName": "clip.avi", "mimeType": "video/mp4", "sizeBytes": 1000, "purpose": "post_image"},
        headers=h1,
    )
    assert r_ext.status_code == 400

    # Spoofed magic bytes rejected on /complete
    r_pre = client.post(
        "/api/media/presign",
        json={"fileName": "fake.mp4", "mimeType": "video/mp4", "sizeBytes": 16, "purpose": "post_image"},
        headers=h1,
    )
    pre = r_pre.json()
    pub.objects[pre["objectKey"]] = (b"MZ\x90\x00not_an_mp4_file", "video/mp4")
    r_comp = client.post(f"/api/media/{pre['mediaId']}/complete", headers=h1)
    assert r_comp.status_code == 400


def test_cleanup_on_delete_and_moderation_retention(env):
    client, SessionLocal, pub, _, ids = env
    h1 = {"Authorization": f"Bearer {ids['t1']}"}
    h_admin = {"Authorization": f"Bearer {ids['t_admin']}"}

    m_post = _upload_verified_media(client, ids["t1"], pub)
    post_id = client.post(
        "/api/posts", json={"category": "general", "content": "Post", "mediaIds": [m_post]}, headers=h1
    ).json()["post"]["id"]

    # While attached, is_asset_still_referenced returns True
    with SessionLocal() as db:
        asset = db.get(MediaAsset, m_post)
        assert asset is not None
        assert is_asset_still_referenced(db, asset) is True

    # Comment moderated by admin retains MediaAttachment & MediaAsset
    m_mod = _upload_verified_media(client, ids["t1"], pub, purpose="reply_image")
    cid_mod = client.post(
        f"/api/posts/{post_id}/comments", json={"content": "Bad reply", "mediaIds": [m_mod]}, headers=h1
    ).json()["comment"]["id"]
    assert client.delete(f"/api/posts/{post_id}/comments/{cid_mod}", headers=h_admin).status_code == 200
    with SessionLocal() as db:
        assert db.query(MediaAttachment).filter(MediaAttachment.mediaId == m_mod).first() is not None
        assert db.get(MediaAsset, m_mod).status == MediaStatus.VERIFIED

    # Comment deleted by author cleans up MediaAttachment & MediaAsset
    m_own = _upload_verified_media(client, ids["t1"], pub, purpose="reply_image")
    cid_own = client.post(
        f"/api/posts/{post_id}/comments", json={"content": "Own reply", "mediaIds": [m_own]}, headers=h1
    ).json()["comment"]["id"]
    assert client.delete(f"/api/posts/{post_id}/comments/{cid_own}", headers=h1).status_code == 200
    with SessionLocal() as db:
        assert db.query(MediaAttachment).filter(MediaAttachment.mediaId == m_own).first() is None
        assert db.get(MediaAsset, m_own).status == MediaStatus.DELETED

    # Post deleted by author cleans up MediaAttachment & MediaAsset
    assert client.delete(f"/api/posts/{post_id}", headers=h1).status_code == 200
    with SessionLocal() as db:
        assert db.query(MediaAttachment).filter(MediaAttachment.mediaId == m_post).first() is None
        assert db.get(MediaAsset, m_post).status == MediaStatus.DELETED
