import io
import os
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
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
from app.integrations.storage.registry import set_media_storage_for_tests
from app.main import fastapi_app
from app.models import MediaAsset, User, UserRole
from app.security.jwt import sign_auth_token
from app.security.passwords import hash_password


class FakeStorageProvider(MediaStorageProvider):
    def __init__(self, configured: bool = True):
        self._configured = configured
        self.objects: dict[str, StorageObjectMetadata] = {}
        self.raw_data: dict[str, bytes] = {}
        self.deleted_keys: list[str] = []

    @property
    def provider_name(self) -> str:
        return "fake-s3"

    def is_configured(self) -> bool:
        return self._configured

    def upload(self, object_key: str, data: bytes, mime_type: str) -> str:
        self.raw_data[object_key] = data
        self.objects[object_key] = StorageObjectMetadata(
            object_key=object_key,
            content_length=len(data),
            content_type=mime_type,
            header_bytes=data[:16],
        )
        return f"https://cdn.example.test/{object_key}"

    def create_presigned_upload_url(
        self,
        object_key: str,
        mime_type: str,
        size_bytes: int,
        expires_in_seconds: int = 300,
    ) -> PresignedUploadResult:
        return PresignedUploadResult(
            upload_url=f"https://upload.example.test/{object_key}",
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
        return f"https://cdn.example.test/{object_key}"


@pytest.fixture(autouse=True)
def _test_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-key-at-least-32-chars")
    monkeypatch.setenv("ENVIRONMENT", "test")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture()
def db_session() -> Generator[Session, None, None]:
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    Base.metadata.create_all(bind=engine)

    def override_get_db() -> Generator[Session, None, None]:
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    fastapi_app.dependency_overrides[get_db] = override_get_db
    db = TestingSessionLocal()
    try:
        yield db
    finally:
        db.close()
        fastapi_app.dependency_overrides.clear()
        set_media_storage_for_tests(None)
        Base.metadata.drop_all(bind=engine)


@pytest.fixture()
def client(db_session: Session) -> TestClient:
    return TestClient(fastapi_app)


def _seed_users(db: Session) -> dict[str, User]:
    super_admin = User(
        registrationNumber="DLINK-SUPER-001",
        passwordHash=hash_password("InitialSuperPass123!"),
        displayName="Super Admin",
        handle="@superadmin",
        role=UserRole.SUPER_ADMIN,
        mustChangePassword=True,
    )
    admin = User(
        registrationNumber="DLINK-ADMIN-002",
        passwordHash=hash_password("AdminPass12345!"),
        displayName="Campus Admin",
        handle="@campusadmin",
        role=UserRole.ADMIN,
    )
    student1 = User(
        email="aarav.s@srmap.edu.in",
        googleId="google-aarav-1",
        displayName="Aarav Sharma",
        handle="@aarav.s",
        department="CSE",
        semester="Sem 4",
        role=UserRole.STUDENT,
        onboardingCompleted=True,
    )
    student2 = User(
        email="diya.k@srmap.edu.in",
        googleId="google-diya-2",
        displayName="Diya Krishnan",
        handle="@diya.k",
        department="ECE",
        semester="Sem 4",
        role=UserRole.STUDENT,
        onboardingCompleted=True,
    )
    db.add_all([super_admin, admin, student1, student2])
    db.commit()
    for u in (super_admin, admin, student1, student2):
        db.refresh(u)
    return {
        "super_admin": super_admin,
        "admin": admin,
        "student1": student1,
        "student2": student2,
    }


def _auth_header(user: User) -> dict[str, str]:
    token = sign_auth_token(user.id, user.role)
    return {"Authorization": f"Bearer {token}"}


def test_health_and_swagger_docs(client: TestClient):
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["ok"] is True
    assert health.json()["service"] == "dlink-fastapi-backend"

    docs = client.get("/docs")
    assert docs.status_code == 200


def test_unauthenticated_requests_rejected(client: TestClient):
    assert client.get("/api/posts").status_code == 401
    assert client.get("/api/admin/overview").status_code == 401
    assert client.post("/api/media/presign", json={}).status_code == 401


def test_google_auth_domain_and_verification(client: TestClient, db_session: Session, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(
        "app.integrations.authentication.google_oauth.get_settings",
        lambda: SimpleNamespace(google_client_id="mock-google-client-id", allowed_email_domain="srmap.edu.in"),
    )

    def fake_verify(token: str, _req, _audience: str):
        if token == "valid-srmap-token-123":
            return {
                "sub": "sub-srmap-99",
                "iss": "accounts.google.com",
                "email": "student.new@srmap.edu.in",
                "email_verified": True,
                "name": "New Student",
            }
        if token == "personal-gmail-token-123":
            return {
                "sub": "sub-gmail-1",
                "iss": "accounts.google.com",
                "email": "someone@gmail.com",
                "email_verified": True,
                "name": "Personal User",
            }
        return {
            "sub": "sub-unverified-1",
            "iss": "accounts.google.com",
            "email": "unverified@srmap.edu.in",
            "email_verified": False,
            "name": "Unverified",
        }

    monkeypatch.setattr("app.integrations.authentication.google_oauth.id_token.verify_oauth2_token", fake_verify)

    ok_res = client.post("/api/auth/google", json={"idToken": "valid-srmap-token-123"})
    assert ok_res.status_code == 200
    assert ok_res.json()["user"]["email"] == "student.new@srmap.edu.in"
    assert ok_res.json()["user"]["role"] == "student"
    assert ok_res.json()["onboardingCompleted"] is False

    # Phase 4.5: Any valid verified Google account (including personal Gmail) is accepted
    gmail_res = client.post("/api/auth/google", json={"idToken": "personal-gmail-token-123"})
    assert gmail_res.status_code == 200
    assert gmail_res.json()["user"]["email"] == "someone@gmail.com"
    assert gmail_res.json()["onboardingCompleted"] is False

    unverified_res = client.post("/api/auth/google", json={"idToken": "unverified-token-123"})
    assert unverified_res.status_code == 403


def test_admin_login_password_change_and_rbac(client: TestClient, db_session: Session):
    users = _seed_users(db_session)

    login_res = client.post(
        "/api/auth/admin/login",
        json={"registrationNumber": "DLINK-SUPER-001", "password": "InitialSuperPass123!"},
    )
    assert login_res.status_code == 200
    data = login_res.json()
    assert data["mustChangePassword"] is True
    super_headers = {"Authorization": f"Bearer {data['token']}"}

    ch_res = client.post(
        "/api/auth/admin/change-password",
        headers=super_headers,
        json={"currentPassword": "InitialSuperPass123!", "newPassword": "RotatedStrongPassword999!"},
    )
    assert ch_res.status_code == 200
    assert ch_res.json()["ok"] is True
    relogin = client.post(
        "/api/auth/admin/login",
        json={"registrationNumber": "DLINK-SUPER-001", "password": "RotatedStrongPassword999!"},
    )
    assert relogin.status_code == 200
    assert relogin.json()["mustChangePassword"] is False

    # Student cannot access admin overview or create events
    s1_headers = _auth_header(users["student1"])
    assert client.get("/api/admin/overview", headers=s1_headers).status_code == 403
    assert (
        client.post(
            "/api/events",
            headers=s1_headers,
            json={
                "title": "Blocked Event",
                "description": "Students cannot create events",
                "date": "2026-12-20",
                "time": "10:00 AM",
                "venue": "Auditorium",
                "category": "Tech",
            },
        ).status_code
        == 403
    )

    # Regular Admin cannot promote roles (Super Admin only)
    admin_headers = _auth_header(users["admin"])
    assert (
        client.patch(
            f"/api/admin/students/{users['student1'].id}/role",
            headers=admin_headers,
            json={"role": "MODERATOR"},
        ).status_code
        == 403
    )

    # Super Admin promotes student1 to MODERATOR & logs audit entry (using fresh post-password-change token)
    relogin_headers = {"Authorization": f"Bearer {relogin.json()['token']}"}
    promote_res = client.patch(
        f"/api/admin/students/{users['student1'].id}/role",
        headers=relogin_headers,
        json={"role": "MODERATOR"},
    )
    assert promote_res.status_code == 200
    assert promote_res.json()["user"]["role"] == "MODERATOR"

    logs = client.get("/api/admin/audit-logs", headers=relogin_headers)
    assert logs.status_code == 200
    assert client.get("/api/admin/audit-logs", headers=super_headers).status_code == 401
    assert any(log["action"] == "ROLE_UPDATED" for log in logs.json()["logs"])


def test_posts_comments_reactions_bookmarks_reports_and_moderation(client: TestClient, db_session: Session):
    users = _seed_users(db_session)
    s1_headers = _auth_header(users["student1"])
    s2_headers = _auth_header(users["student2"])
    admin_headers = _auth_header(users["admin"])

    # Create normal post
    post_res = client.post(
        "/api/posts",
        headers=s1_headers,
        json={
            "category": "Discussion",
            "title": "Mid-sem Prep",
            "content": "Anyone sharing OS notes?",
            "isAnonymous": False,
        },
    )
    assert post_res.status_code == 201
    post_id = post_res.json()["post"]["id"]

    # Create anonymous post & verify author identity is hidden from student2
    anon_res = client.post(
        "/api/posts",
        headers=s1_headers,
        json={
            "category": "Confession",
            "confessionTargetName": "Campus Peer",
            "content": "Anonymous hostel feedback",
            "isAnonymous": True,
        },
    )
    assert anon_res.status_code == 201
    anon_id = anon_res.json()["post"]["id"]

    feed = client.get("/api/posts", headers=s2_headers)
    assert feed.status_code == 200
    anon_item = next(p for p in feed.json()["posts"] if p["id"] == anon_id)
    assert anon_item["isAnonymous"] is True
    assert anon_item["author"] is None

    # Comment + nested reply
    c1 = client.post(f"/api/posts/{post_id}/comments", headers=s2_headers, json={"content": "I have Unit 1-3!"})
    assert c1.status_code == 201
    c1_id = c1.json()["comment"]["id"]

    c2 = client.post(
        f"/api/posts/{post_id}/comments",
        headers=s1_headers,
        json={"content": "Awesome thank you!", "parentId": c1_id},
    )
    assert c2.status_code == 201
    c2_id = c2.json()["comment"]["id"]
    feed_after = client.get("/api/posts", headers=s2_headers).json()["posts"]
    target_post = next(p for p in feed_after if p["id"] == post_id)
    assert any(r["id"] == c2_id for c in target_post["comments"] for r in c["replies"])

    # React & Bookmark
    assert client.post(f"/api/posts/{post_id}/react", headers=s2_headers, json={"type": "love"}).status_code == 200
    bm = client.post(f"/api/posts/{post_id}/bookmark", headers=s2_headers)
    assert bm.status_code == 200 and bm.json()["bookmarked"] is True
    my_bm = client.get("/api/posts/bookmarks/me", headers=s2_headers)
    assert my_bm.status_code == 200 and len(my_bm.json()["bookmarks"]) == 1

    # Report + duplicate prevention (409)
    rep1 = client.post(f"/api/posts/{post_id}/report", headers=s2_headers, json={"reason": "Off topic"})
    assert rep1.status_code == 201
    rep2 = client.post(f"/api/posts/{post_id}/report", headers=s2_headers, json={"reason": "Duplicate"})
    assert rep2.status_code == 409

    # Dictionary keyword -> ADMIN & SUPER_ADMIN allowed; flagged post -> PENDING_REVIEW -> Admin approval
    kw_res = client.post(
        "/api/admin/dictionary",
        headers=admin_headers,
        json={"word": "forbiddenword", "category": "abuse", "severity": "HIGH", "classification": "TARGETED_HARASSMENT"},
    )
    assert kw_res.status_code == 201

    flagged = client.post(
        "/api/posts",
        headers=s1_headers,
        json={"category": "Discussion", "content": "Testing f0rb1ddenw0rd obfuscation"},
    )
    assert flagged.status_code == 201
    flagged_post = flagged.json()["post"]
    assert flagged_post["moderationStatus"] == "PENDING_REVIEW"
    assert flagged.json()["heldForReview"] is True

    queue = client.get("/api/admin/moderation/ml-logs", headers=admin_headers)
    assert queue.status_code == 200
    ml_item = next(p for p in queue.json()["logs"] if p["contentId"] == flagged_post["id"])

    approve = client.post(
        f"/api/admin/moderation/ml-logs/{ml_item['id']}/decision",
        headers=admin_headers,
        json={"decision": "approved"},
    )
    assert approve.status_code == 200
    assert approve.json()["log"]["finalLabel"] == 0


def test_communities_study_events_and_appeals(client: TestClient, db_session: Session):
    users = _seed_users(db_session)
    s1_headers = _auth_header(users["student1"])
    s2_headers = _auth_header(users["student2"])
    admin_headers = _auth_header(users["admin"])

    # Communities & Chat
    comm_res = client.post(
        "/api/communities",
        headers=admin_headers,
        json={"name": "AI & Robotics", "description": "SRM AP AI builders", "category": "CLUB"},
    )
    assert comm_res.status_code == 201
    comm_id = comm_res.json()["community"]["id"]

    assert client.post(f"/api/communities/{comm_id}/join", headers=s1_headers).status_code == 200
    msg_res = client.post(
        f"/api/communities/{comm_id}/messages",
        headers=s1_headers,
        json={"text": "Welcome to AI Club chat!"},
    )
    assert msg_res.status_code == 201
    msg_id = msg_res.json()["id"]
    assert msg_res.json()["heldForReview"] is False
    assert client.post(
        f"/api/communities/{comm_id}/messages/{msg_id}/react",
        headers=s1_headers,
        json={"emoji": "🔥"},
    ).status_code == 200

    # Study Hub
    doubt = client.post(
        "/api/study/doubts",
        headers=s1_headers,
        json={
            "subject": "DBMS",
            "department": "CSE",
            "semester": "Sem 4",
            "category": "Theory",
            "title": "BCNF vs 3NF?",
            "details": "How do I distinguish them quickly in exams?",
        },
    )
    assert doubt.status_code == 201
    doubt_id = doubt.json()["doubt"]["id"]

    ans = client.post(
        f"/api/study/doubts/{doubt_id}/answers",
        headers=s2_headers,
        json={"content": "Check whether every determinant is a superkey."},
    )
    assert ans.status_code == 201
    ans_id = ans.json()["answer"]["id"]

    accept = client.post(f"/api/study/doubts/{doubt_id}/answers/{ans_id}/accept", headers=s1_headers)
    assert accept.status_code == 200

    note = client.post(
        "/api/study/notes",
        headers=s2_headers,
        json={
            "title": "DBMS Normalization Cheat Sheet",
            "subject": "DBMS",
            "department": "CSE",
            "semester": "Sem 4",
            "description": "Concise exam summary",
            "fileType": "PDF",
        },
    )
    assert note.status_code == 201
    note_id = note.json()["note"]["id"]
    dl = client.post(f"/api/study/notes/{note_id}/download", headers=s1_headers)
    assert dl.status_code == 200 and dl.json()["downloads"] == 1

    # Events + Interest + Reminder
    ev = client.post(
        "/api/events",
        headers=admin_headers,
        json={
            "title": "SRM AP Hackathon",
            "description": "24-hour campus hackathon",
            "date": "2026-12-28",
            "time": "09:00 AM",
            "venue": "Main Auditorium",
            "category": "Hackathon",
        },
    )
    assert ev.status_code == 201
    ev_id = ev.json()["event"]["id"]
    assert client.post(f"/api/events/{ev_id}/interest", headers=s1_headers).json()["interested"] is True
    assert client.post(f"/api/events/{ev_id}/reminder", headers=s1_headers).json()["reminderSet"] is True

    # Appeals workflow (only Super Admin can approve general/suspension appeals)
    super_headers = _auth_header(users["super_admin"])
    assert client.post("/api/auth/admin/change-password", headers=super_headers, json={
        "currentPassword": "InitialSuperPass123!", "newPassword": "Isolated-permanent-super-password!",
    }).status_code == 200
    appeal = client.post(
        "/api/users/appeals",
        headers=s2_headers,
        json={"reason": "Requesting strike review"},
    )
    assert appeal.status_code == 201
    appeal_id = appeal.json()["appeal"]["id"]
    assert (
        client.patch(
            f"/api/admin/appeals/{appeal_id}",
            headers=admin_headers,
            json={"status": "Approved"},
        ).status_code
        == 403
    )
    resolved = client.patch(
        f"/api/admin/appeals/{appeal_id}",
        headers=super_headers,
        json={"status": "Approved"},
    )
    assert resolved.status_code == 200
    assert resolved.json()["appeal"]["status"] == "Approved"


def test_media_upload_lifecycle_and_security(client: TestClient, db_session: Session):
    users = _seed_users(db_session)
    s1_headers = _auth_header(users["student1"])
    s2_headers = _auth_header(users["student2"])

    # Unconfigured storage returns 503
    set_media_storage_for_tests(FakeStorageProvider(configured=False))
    unconf = client.post(
        "/api/media/presign",
        headers=s1_headers,
        json={"fileName": "photo.png", "mimeType": "image/png", "sizeBytes": 128, "purpose": "post_image"},
    )
    assert unconf.status_code == 503

    # Configured storage
    storage = FakeStorageProvider(configured=True)
    set_media_storage_for_tests(storage)

    # Unsupported MIME & oversized file
    assert (
        client.post(
            "/api/media/presign",
            headers=s1_headers,
            json={"fileName": "evil.exe", "mimeType": "application/x-msdownload", "sizeBytes": 128, "purpose": "post_image"},
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/media/presign",
            headers=s1_headers,
            json={"fileName": "huge.png", "mimeType": "image/png", "sizeBytes": 50_000_000, "purpose": "post_image"},
        ).status_code
        == 400
    )

    # Presign & valid PNG upload completion (with Pillow WebP variants)
    buf = io.BytesIO()
    Image.new("RGB", (64, 64), color=(10, 20, 30)).save(buf, format="PNG")
    png_bytes = buf.getvalue()

    presign = client.post(
        "/api/media/presign",
        headers=s1_headers,
        json={"fileName": "campus.png", "mimeType": "image/png", "sizeBytes": len(png_bytes), "purpose": "post_image"},
    )
    assert presign.status_code == 201
    media_id = presign.json()["mediaId"]
    object_key = presign.json()["objectKey"]

    storage.upload(object_key, png_bytes, "image/png")

    complete = client.post(f"/api/media/{media_id}/complete", headers=s1_headers)
    assert complete.status_code == 200
    assert complete.json()["media"]["status"] == "VERIFIED"
    assert complete.json()["media"]["variants"]["width"] == 64
    assert complete.json()["media"]["variants"]["thumbnailUrl"].endswith("_thumb.webp")

    # Unauthorized delete by student2 -> 404
    assert client.delete(f"/api/media/{media_id}", headers=s2_headers).status_code == 404

    # Owner delete -> 200
    assert client.delete(f"/api/media/{media_id}", headers=s1_headers).status_code == 200
    assert object_key in storage.deleted_keys

    # Expired presign -> 410
    presign2 = client.post(
        "/api/media/presign",
        headers=s1_headers,
        json={"fileName": "expired.png", "mimeType": "image/png", "sizeBytes": 16, "purpose": "post_image"},
    )
    exp_id = presign2.json()["mediaId"]
    asset = db_session.query(MediaAsset).filter(MediaAsset.id == exp_id).first()
    assert asset is not None
    asset.expiresAt = datetime.now(timezone.utc) - timedelta(minutes=5)
    db_session.commit()
    assert client.post(f"/api/media/{exp_id}/complete", headers=s1_headers).status_code == 410

    # Bad magic bytes -> 400
    presign3 = client.post(
        "/api/media/presign",
        headers=s1_headers,
        json={"fileName": "spoof.png", "mimeType": "image/png", "sizeBytes": 16, "purpose": "post_image"},
    )
    bad_id = presign3.json()["mediaId"]
    bad_key = presign3.json()["objectKey"]
    storage.upload(bad_key, b"NOT_A_PNG_FILE!!", "image/png")
    assert client.post(f"/api/media/{bad_id}/complete", headers=s1_headers).status_code == 400
