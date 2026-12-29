import io
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import jwt as pyjwt
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.integrations.storage.registry import set_media_storage_for_tests
from app.main import fastapi_app
from app.models import MediaAsset, MediaStatus, User, UserRole
from app.security.jwt import sign_auth_token
from app.security.passwords import hash_password
from tests.test_api_and_db import FakeStorageProvider


@pytest.fixture(autouse=True)
def _e2e_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-key-at-least-32-chars")
    monkeypatch.setenv("ENVIRONMENT", "test")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture()
def e2e_db():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    Base.metadata.create_all(bind=engine)

    def override_get_db():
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


def test_suspended_user_expired_invalid_and_role_enforcement(e2e_db):
    client = TestClient(fastapi_app)
    active = User(email="act@srmap.edu.in", displayName="Active", handle="@act", role=UserRole.STUDENT, onboardingCompleted=True)
    admin = User(email="adm@srmap.edu.in", displayName="Admin", handle="@adm", role=UserRole.ADMIN)
    super_admin = User(email="sup@srmap.edu.in", displayName="Super", handle="@sup", role=UserRole.SUPER_ADMIN)
    e2e_db.add_all([active, admin, super_admin])
    e2e_db.commit()
    e2e_db.refresh(active)
    e2e_db.refresh(admin)
    e2e_db.refresh(super_admin)

    active_token = sign_auth_token(active.id, active.role)
    admin_token = sign_auth_token(admin.id, admin.role)
    super_token = sign_auth_token(super_admin.id, super_admin.role)

    # 1. Active user allowed on protected routes, blocked on admin routes
    assert client.get("/api/posts", headers={"Authorization": f"Bearer {active_token}"}).status_code == 200
    assert client.get("/api/admin/overview", headers={"Authorization": f"Bearer {active_token}"}).status_code == 403

    # 2. Admin is blocked (403) from suspending; Super Admin suspends active user -> JWT immediately blocked (403)
    assert (
        client.patch(
            f"/api/admin/students/{active.id}/suspend",
            headers={"Authorization": f"Bearer {admin_token}"},
            json={"suspend": True, "reason": "Manual policy violation"},
        ).status_code
        == 403
    )
    assert (
        client.patch(
            f"/api/admin/students/{active.id}/suspend",
            headers={"Authorization": f"Bearer {super_token}"},
            json={"suspend": True, "reason": "Manual policy violation"},
        ).status_code
        == 200
    )
    assert client.get("/api/posts", headers={"Authorization": f"Bearer {active_token}"}).status_code == 403
    # Suspended user can still view /me and submit an appeal
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {active_token}"}).status_code == 200
    assert (
        client.post(
            "/api/users/appeals",
            headers={"Authorization": f"Bearer {active_token}"},
            json={"reason": "Requesting review of my suspension status."},
        ).status_code
        == 201
    )

    # 3. Expired JWT -> 401
    expired_token = pyjwt.encode(
        {
            "userId": admin.id,
            "role": admin.role.value,
            "exp": datetime.now(timezone.utc) - timedelta(minutes=5),
        },
        get_settings().jwt_secret,
        algorithm="HS256",
    )
    assert client.get("/api/posts", headers={"Authorization": f"Bearer {expired_token}"}).status_code == 401

    # 4. Invalid JWT -> 401
    assert client.get("/api/posts", headers={"Authorization": "Bearer not.a.jwt"}).status_code == 401

    # 5. Authorized admin -> 200
    assert client.get("/api/admin/overview", headers={"Authorization": f"Bearer {admin_token}"}).status_code == 200


def test_media_complete_runs_image_processing_and_rejects_corrupt_images(e2e_db):
    client = TestClient(fastapi_app)
    student = User(email="img@srmap.edu.in", displayName="Img Student", handle="@img", role=UserRole.STUDENT, onboardingCompleted=True)
    e2e_db.add(student)
    e2e_db.commit()
    e2e_db.refresh(student)
    headers = {"Authorization": f"Bearer {sign_auth_token(student.id, student.role)}"}

    storage = FakeStorageProvider(configured=True)
    set_media_storage_for_tests(storage)

    # Valid JPEG with EXIF -> variants generated and stored, EXIF stripped
    img = Image.new("RGB", (640, 480), color=(90, 150, 210))
    exif = Image.Exif()
    exif[0x010F] = "GPSCamera"
    buf = io.BytesIO()
    img.save(buf, format="JPEG", exif=exif.tobytes())
    jpeg_bytes = buf.getvalue()

    presign = client.post(
        "/api/media/presign",
        headers=headers,
        json={"fileName": "photo.jpg", "mimeType": "image/jpeg", "sizeBytes": len(jpeg_bytes), "purpose": "post_image"},
    )
    assert presign.status_code == 201
    media_id = presign.json()["mediaId"]
    object_key = presign.json()["objectKey"]
    storage.upload(object_key, jpeg_bytes, "image/jpeg")

    done = client.post(f"/api/media/{media_id}/complete", headers=headers)
    assert done.status_code == 200
    variants = done.json()["media"]["variants"]
    assert variants["width"] == 640 and variants["height"] == 480
    assert variants["thumbnailUrl"].endswith("_thumb.webp")
    assert variants["feedUrl"].endswith("_feed.webp")

    # Corrupt image with valid JPEG magic bytes -> 400 and marked DELETED
    corrupt_bytes = b"\xff\xd8\xff" + b"corrupt-payload"
    presign_bad = client.post(
        "/api/media/presign",
        headers=headers,
        json={"fileName": "bad.jpg", "mimeType": "image/jpeg", "sizeBytes": len(corrupt_bytes), "purpose": "post_image"},
    )
    bad_id = presign_bad.json()["mediaId"]
    bad_key = presign_bad.json()["objectKey"]
    storage.upload(bad_key, corrupt_bytes, "image/jpeg")
    bad_done = client.post(f"/api/media/{bad_id}/complete", headers=headers)
    assert bad_done.status_code == 400
    asset = e2e_db.query(MediaAsset).filter(MediaAsset.id == bad_id).first()
    assert asset is not None and asset.status == MediaStatus.DELETED


def test_full_student_anonymous_and_admin_e2e_workflows(e2e_db, monkeypatch: pytest.MonkeyPatch):
    client = TestClient(fastapi_app)
    monkeypatch.setattr(
        "app.integrations.authentication.google_oauth.get_settings",
        lambda: SimpleNamespace(google_client_id="mock-google-client-id", allowed_email_domain="srmap.edu.in"),
    )
    monkeypatch.setattr(
        "app.integrations.authentication.google_oauth.id_token.verify_oauth2_token",
        lambda token, _req, _aud: {
            "sub": "google-e2e-1",
            "iss": "accounts.google.com",
            "email": "e2e.student@srmap.edu.in",
            "email_verified": True,
            "name": "E2E Student",
        },
    )

    super_admin = User(
        registrationNumber="DLINK-SUPER-001",
        passwordHash=hash_password("SuperPass123!"),
        displayName="Super Admin",
        handle="@superadmin",
        role=UserRole.SUPER_ADMIN,
    )
    e2e_db.add(super_admin)
    e2e_db.commit()
    e2e_db.refresh(super_admin)

    # Student Google login -> Phase 4.5 onboarding (no OTP verification)
    g_res = client.post("/api/auth/google", json={"idToken": "valid-e2e-google-token"})
    assert g_res.status_code == 200
    student_id = g_res.json()["user"]["id"]
    s_headers = {"Authorization": f"Bearer {g_res.json()['token']}"}
    assert client.post("/api/auth/onboarding", headers=s_headers, json={
        "collegeEmail": "e2e.student@srmap.edu.in",
        "registrationNumber": "AP23110010999",
        "officialName": "E2E Official Name",
        "displayName": "E2E Student",
        "dateOfBirth": "2004-05-15",
        "termsAccepted": True,
        "termsVersion": "v1.0",
    }).status_code == 200

    # Admin login
    a_res = client.post(
        "/api/auth/admin/login",
        json={"registrationNumber": "DLINK-SUPER-001", "password": "SuperPass123!"},
    )
    assert a_res.status_code == 200
    a_headers = {"Authorization": f"Bearer {a_res.json()['token']}"}

    # Admin seeds community, event, and dictionary keyword
    comm = client.post(
        "/api/communities",
        headers=a_headers,
        json={"name": "SRM AP Coding Club", "description": "Algorithms & dev", "category": "CLUB"},
    )
    assert comm.status_code == 201
    comm_id = comm.json()["community"]["id"]

    ev = client.post(
        "/api/events",
        headers=a_headers,
        json={
            "title": "CodeSprint 2026",
            "description": "Competitive programming contest",
            "date": "2026-12-30",
            "time": "10:00 AM",
            "venue": "Lab 2",
            "category": "Competition",
        },
    )
    assert ev.status_code == 201
    ev_id = ev.json()["event"]["id"]

    assert (
        client.post(
            "/api/admin/dictionary",
            headers=a_headers,
            json={"word": "e2ebanned", "category": "spam", "severity": "HIGH"},
        ).status_code
        == 201
    )

    # Student E2E: feed -> create post -> react -> comment -> bookmark -> join community -> chat -> study -> event reminder
    assert client.get("/api/posts", headers=s_headers).status_code == 200
    post = client.post(
        "/api/posts",
        headers=s_headers,
        json={"category": "Discussion", "title": "Hello SRM", "content": "Excited for CodeSprint!"},
    )
    assert post.status_code == 201
    post_id = post.json()["post"]["id"]
    assert client.post(f"/api/posts/{post_id}/react", headers=s_headers, json={"type": "like"}).status_code == 200
    assert client.post(f"/api/posts/{post_id}/comments", headers=s_headers, json={"content": "Count me in!"}).status_code == 201
    assert client.post(f"/api/posts/{post_id}/bookmark", headers=s_headers).json()["bookmarked"] is True

    assert client.post(f"/api/communities/{comm_id}/join", headers=s_headers).json()["joined"] is True
    assert client.post(f"/api/communities/{comm_id}/messages", headers=s_headers, json={"text": "Hi everyone!"}).status_code == 201

    assert (
        client.post(
            "/api/study/doubts",
            headers=s_headers,
            json={
                "subject": "Algorithms",
                "department": "CSE",
                "semester": "Sem 4",
                "category": "Programming",
                "title": "Dijkstra vs Bellman-Ford",
                "details": "When should I prefer Bellman-Ford?",
            },
        ).status_code
        == 201
    )
    assert (
        client.post(
            "/api/study/notes",
            headers=s_headers,
            json={
                "title": "Graph Algorithms Summary",
                "subject": "Algorithms",
                "department": "CSE",
                "semester": "Sem 4",
                "description": "Quick revision sheet",
                "fileType": "PDF",
            },
        ).status_code
        == 201
    )
    assert len(client.get("/api/events", headers=s_headers).json()["events"]) == 1
    assert client.post(f"/api/events/{ev_id}/reminder", headers=s_headers).json()["reminderSet"] is True

    # Anonymous E2E: public feed hides author, moderation queue exposes authorId to admin
    anon = client.post(
        "/api/posts",
        headers=s_headers,
        json={"category": "Confession", "confessionTargetName": "Campus Peer", "content": "Anonymous post with e2ebanned term", "isAnonymous": True},
    )
    assert anon.status_code == 201
    anon_id = anon.json()["post"]["id"]
    assert anon.json()["heldForReview"] is True

    queue = client.get("/api/admin/moderation/queue", headers=a_headers).json()["flaggedPosts"]
    flagged_item = next(p for p in queue if p["id"] == anon_id)
    assert flagged_item["authorId"] == student_id

    assert (
        client.patch(
            f"/api/admin/moderation/posts/{anon_id}",
            headers=a_headers,
            json={"status": "PUBLISHED"},
        ).status_code
        == 200
    )
    public_posts = client.get("/api/posts", headers=s_headers).json()["posts"]
    pub_anon = next(p for p in public_posts if p["id"] == anon_id)
    assert pub_anon["author"] is None

    # Admin role promotion
    assert (
        client.patch(
            f"/api/admin/students/{student_id}/role",
            headers=a_headers,
            json={"role": "MODERATOR"},
        ).status_code
        == 200
    )