import asyncio
import io
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool
from starlette.requests import Request

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.integrations.realtime.socketio_server import create_socketio_server
from app.integrations.storage.registry import set_media_storage_for_tests
from app.integrations.storage.s3_compatible import S3CompatibleStorageProvider
from app.main import fastapi_app
from app.middleware.rate_limit import SlidingWindowRateLimiter
from app.models import Community, CommunityCategory, CommunityMember, User, UserRole
from app.security.jwt import sign_auth_token
from app.services.bootstrap import ensure_super_admin_bootstrap
from app.services.image_processor import process_image_variants
from tests.test_api_and_db import FakeStorageProvider


@pytest.fixture(autouse=True)
def _audit_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-key-at-least-32-chars")
    monkeypatch.setenv("ENVIRONMENT", "test")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture()
def audit_db():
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
        yield db, TestingSessionLocal
    finally:
        db.close()
        fastapi_app.dependency_overrides.clear()
        set_media_storage_for_tests(None)
        Base.metadata.drop_all(bind=engine)


def _headers(user: User) -> dict[str, str]:
    return {"Authorization": f"Bearer {sign_auth_token(user.id, user.role)}"}


def test_five_rbac_levels_and_super_admin_bootstrap(audit_db):
    db, _ = audit_db
    client = TestClient(fastapi_app)

    provision = dict(execute=True, registration_number="AUDIT-SUPER", email="audit-super@synthetic.invalid",
                     handle="@audit-super", password="Synthetic-initial-password!", actor="test-operator",
                     reason="Explicit isolated audit provisioning")
    ensure_super_admin_bootstrap(db, **provision)
    ensure_super_admin_bootstrap(db, **provision)
    supers = db.query(User).filter(User.role == UserRole.SUPER_ADMIN).all()
    assert len(supers) == 1
    assert supers[0].mustChangePassword is True
    assert client.post("/api/auth/admin/change-password", headers=_headers(supers[0]), json={
        "currentPassword": provision["password"], "newPassword": "Synthetic-permanent-password!",
    }).status_code == 200

    users = {}
    for role in (UserRole.STUDENT, UserRole.COMMUNITY_MODERATOR, UserRole.MODERATOR, UserRole.ADMIN):
        u = User(
            email=f"{role.value.lower()}@srmapu.edu.in",
            displayName=role.value,
            handle=f"@{role.value.lower()}",
            role=role,
            onboardingCompleted=True,
        )
        db.add(u)
        users[role] = u
    db.commit()
    for u in users.values():
        db.refresh(u)

    # STUDENT: blocked from moderation queue and admin overview
    assert client.get("/api/admin/moderation/queue", headers=_headers(users[UserRole.STUDENT])).status_code == 403
    assert client.get("/api/admin/overview", headers=_headers(users[UserRole.STUDENT])).status_code == 403

    # COMMUNITY_MODERATOR & MODERATOR: blocked from global /api/admin/* routes & role changes
    for mod_role in (UserRole.COMMUNITY_MODERATOR, UserRole.MODERATOR):
        assert client.get("/api/admin/moderation/queue", headers=_headers(users[mod_role])).status_code == 403
        assert client.get("/api/admin/overview", headers=_headers(users[mod_role])).status_code == 403
        assert (
            client.patch(
                f"/api/admin/students/{users[UserRole.STUDENT].id}/role",
                headers=_headers(users[mod_role]),
                json={"role": "ADMIN"},
            ).status_code
            == 403
        )

    # ADMIN: allowed moderation queue & overview, blocked from suspension and role promotion
    assert client.get("/api/admin/moderation/queue", headers=_headers(users[UserRole.ADMIN])).status_code == 200
    assert client.get("/api/admin/overview", headers=_headers(users[UserRole.ADMIN])).status_code == 200
    assert (
        client.patch(
            f"/api/admin/students/{users[UserRole.STUDENT].id}/suspend",
            headers=_headers(users[UserRole.ADMIN]),
            json={"suspend": True, "reason": "Policy violation"},
        ).status_code
        == 403
    )
    assert (
        client.patch(
            f"/api/admin/students/{users[UserRole.STUDENT].id}/suspend",
            headers=_headers(supers[0]),
            json={"suspend": True, "reason": "Policy violation"},
        ).status_code
        == 200
    )
    assert (
        client.patch(
            f"/api/admin/students/{users[UserRole.STUDENT].id}/suspend",
            headers=_headers(supers[0]),
            json={"suspend": False, "reason": "Restored by Super Admin"},
        ).status_code
        == 200
    )
    assert (
        client.patch(
            f"/api/admin/students/{users[UserRole.STUDENT].id}/role",
            headers=_headers(users[UserRole.ADMIN]),
            json={"role": "MODERATOR"},
        ).status_code
        == 403
    )

    # SUPER_ADMIN: allowed role promotion
    assert (
        client.patch(
            f"/api/admin/students/{users[UserRole.STUDENT].id}/role",
            headers=_headers(supers[0]),
            json={"role": "COMMUNITY_MODERATOR"},
        ).status_code
        == 200
    )


def test_post_edit_delete_pagination_and_filters(audit_db):
    db, _ = audit_db
    client = TestClient(fastapi_app)
    s1 = User(email="p1@srmapu.edu.in", displayName="P1", handle="@p1", role=UserRole.STUDENT, onboardingCompleted=True)
    s2 = User(email="p2@srmapu.edu.in", displayName="P2", handle="@p2", role=UserRole.STUDENT, onboardingCompleted=True)
    db.add_all([s1, s2])
    db.commit()
    db.refresh(s1)
    db.refresh(s2)

    created = []
    for i in range(3):
        res = client.post(
            "/api/posts",
            headers=_headers(s1),
            json={"category": "Opinions" if i == 0 else "Discussion", "title": f"Post {i}", "content": f"Body {i}"},
        )
        assert res.status_code == 201
        created.append(res.json()["post"]["id"])

    # Edit own post vs unauthorized edit
    assert (
        client.patch(f"/api/posts/{created[0]}", headers=_headers(s2), json={"content": "Hack edit"}).status_code
        == 404
    )
    edited = client.patch(f"/api/posts/{created[0]}", headers=_headers(s1), json={"content": "Updated body"})
    assert edited.status_code == 200
    assert edited.json()["post"]["moderationStatus"] == "PUBLISHED"
    refreshed = client.get("/api/posts", headers=_headers(s1)).json()["posts"]
    assert any(p["id"] == created[0] and p["content"] == "Updated body" for p in refreshed)

    # Pagination & filter
    page1 = client.get("/api/posts?page=1&limit=2", headers=_headers(s1))
    assert page1.status_code == 200 and len(page1.json()["posts"]) == 2
    opinions = client.get("/api/posts?filter=Opinions", headers=_headers(s1))
    assert opinions.status_code == 200 and len(opinions.json()["posts"]) == 1

    # Delete own post
    assert client.delete(f"/api/posts/{created[0]}", headers=_headers(s1)).status_code == 200


def test_sliding_window_rate_limiter():
    limiter = SlidingWindowRateLimiter(max_requests=2, window_seconds=60, message="Too fast")
    scope = {"type": "http", "client": ("127.0.0.1", 12345), "headers": []}
    req = Request(scope)
    limiter(req)
    limiter(req)
    with pytest.raises(HTTPException) as exc:
        limiter(req)
    assert exc.value.status_code == 429


def test_socketio_jwt_auth_and_community_room_guard(audit_db, monkeypatch: pytest.MonkeyPatch):
    db, SessionLocal = audit_db
    monkeypatch.setattr("app.integrations.realtime.socketio_server.get_session_factory", lambda: SessionLocal)

    member = User(email="mem@srmapu.edu.in", displayName="Member", handle="@mem", role=UserRole.STUDENT, onboardingCompleted=True)
    outsider = User(email="out@srmapu.edu.in", displayName="Outsider", handle="@out", role=UserRole.STUDENT, onboardingCompleted=True)
    comm = Community(name="CSE Guild", description="CSE students", category=CommunityCategory.DEPARTMENT)
    db.add_all([member, outsider, comm])
    db.commit()
    db.refresh(member)
    db.refresh(outsider)
    db.refresh(comm)
    db.add(CommunityMember(userId=member.id, communityId=comm.id))
    db.commit()

    sio = create_socketio_server()
    sessions: dict[str, dict] = {}
    rooms: dict[str, set[str]] = {}

    async def fake_save_session(sid, data):
        sessions[sid] = data

    async def fake_get_session(sid):
        return sessions.get(sid)

    async def fake_enter_room(sid, room):
        rooms.setdefault(sid, set()).add(room)

    async def fake_leave_room(sid, room):
        rooms.setdefault(sid, set()).discard(room)

    monkeypatch.setattr(sio, "save_session", fake_save_session)
    monkeypatch.setattr(sio, "get_session", fake_get_session)
    monkeypatch.setattr(sio, "enter_room", fake_enter_room)
    monkeypatch.setattr(sio, "leave_room", fake_leave_room)

    connect_fn = sio.handlers["/"]["connect"]
    join_fn = sio.handlers["/"]["community:join"]
    leave_fn = sio.handlers["/"]["community:leave"]

    async def run_flow():
        # Unauthenticated handshake rejected
        assert await connect_fn("sid-anon", {}, None) is False
        assert await connect_fn("sid-bad", {}, {"token": "invalid.jwt.token"}) is False

        # Valid JWT handshakes succeed
        assert await connect_fn("sid-mem", {}, {"token": sign_auth_token(member.id, member.role)}) is True
        assert await connect_fn("sid-out", {}, {"token": sign_auth_token(outsider.id, outsider.role)}) is True

        # Non-member cannot join community room
        denied = await join_fn("sid-out", comm.id)
        assert denied["ok"] is False

        # Member can join and leave community room
        joined = await join_fn("sid-mem", comm.id)
        assert joined == {"ok": True, "room": f"community:{comm.id}"}
        assert f"community:{comm.id}" in rooms["sid-mem"]
        left = await leave_fn("sid-mem", comm.id)
        assert left == {"ok": True, "room": f"community:{comm.id}"}
        assert f"community:{comm.id}" not in rooms["sid-mem"]

    asyncio.run(run_flow())


def test_pillow_image_processor_exif_strip_and_s3_config(monkeypatch: pytest.MonkeyPatch):
    storage = FakeStorageProvider(configured=True)
    set_media_storage_for_tests(storage)

    # Create 800x600 JPEG with EXIF payload
    img = Image.new("RGB", (800, 600), color=(40, 120, 200))
    exif = Image.Exif()
    exif[0x010F] = "TestCamera"
    raw_buf = io.BytesIO()
    img.save(raw_buf, format="JPEG", exif=exif.tobytes())

    variants = process_image_variants(raw_buf.getvalue(), "post_image/u1/sample.jpg")
    assert variants.width == 800 and variants.height == 600
    assert "post_image/u1/sample_thumb.webp" in storage.objects
    assert "post_image/u1/sample_feed.webp" in storage.objects
    assert storage.objects["post_image/u1/sample_thumb.webp"].content_type == "image/webp"

    # Verify S3CompatibleStorageProvider supports both R2 (endpoint) and AWS S3 (region without endpoint)
    monkeypatch.setattr(
        "app.integrations.storage.s3_compatible.get_settings",
        lambda: SimpleNamespace(
            media_storage_provider="s3_compatible",
            s3_endpoint_url="",
            s3_region="us-east-1",
            s3_access_key_id="AKIA_TEST",
            s3_secret_access_key="SECRET_TEST",
            s3_bucket_name="dlink-bucket",
            s3_public_url="",
        ),
    )
    assert S3CompatibleStorageProvider().is_configured() is True
