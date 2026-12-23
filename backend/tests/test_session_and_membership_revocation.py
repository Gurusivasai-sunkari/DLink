"""Permanent regression tests for community membership revocation and session suspension."""

from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base, get_db
from app.main import fastapi_app
from app.models import Community, CommunityCategory, CommunityMember, User, UserRole
from app.security.jwt import sign_auth_token


@pytest.fixture()
def rev_env():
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
    try:
        with TestingSession() as db:
            member = User(
                email="memrev@srmap.edu.in",
                displayName="Member User",
                handle="@memrev",
                role=UserRole.STUDENT,
                onboardingCompleted=True,
            )
            admin = User(
                email="admrev@srmap.edu.in",
                displayName="Admin User",
                handle="@admrev",
                role=UserRole.ADMIN,
                onboardingCompleted=True,
            )
            sa = User(
                email="sarev@srmap.edu.in",
                displayName="SA User",
                handle="@sarev",
                role=UserRole.SUPER_ADMIN,
                onboardingCompleted=True,
            )
            db.add_all([member, admin, sa])
            db.flush()

            comm = Community(
                name="Private Revoke Club",
                description="Private club",
                category=CommunityCategory.CLUB,
                visibility="PRIVATE",
            )
            db.add(comm)
            db.flush()
            db.add(
                CommunityMember(
                    userId=member.id,
                    communityId=comm.id,
                    role="MEMBER",
                    status="JOINED",
                )
            )
            db.commit()
            yield TestingSession, {
                "member_id": member.id,
                "comm_id": comm.id,
                "member_token": sign_auth_token(member.id, member.role),
                "admin_token": sign_auth_token(admin.id, admin.role),
                "sa_token": sign_auth_token(sa.id, sa.role),
            }
    finally:
        fastapi_app.dependency_overrides.clear()
        engine.dispose()


def test_community_member_removal_emits_revocation_and_blocks_subsequent_access(
    rev_env, monkeypatch: pytest.MonkeyPatch
):
    _TestingSession, ids = rev_env
    emitted: list[tuple[str, dict, list[str] | None]] = []
    revoked_rooms: list[tuple[str, str]] = []

    def _fake_emit(event: str, payload: dict, *, room: str | None = None, rooms=None):
        target_rooms = list(rooms) if rooms is not None else ([room] if room else [])
        emitted.append((event, payload, target_rooms))

    def _fake_run_async(fn, *args):
        revoked_rooms.append(args)

    monkeypatch.setattr("app.api.routes.communities.emit_realtime_sync", _fake_emit)
    monkeypatch.setattr("app.api.routes.communities.run_async_from_thread", _fake_run_async)

    client = TestClient(fastapi_app)
    mem_headers = {"Authorization": f"Bearer {ids['member_token']}"}
    adm_headers = {"Authorization": f"Bearer {ids['admin_token']}"}

    # Member can read private community messages before removal
    r_before = client.get(f"/api/communities/{ids['comm_id']}/messages", headers=mem_headers)
    assert r_before.status_code == 200

    # Admin removes member -> emits community:membership_revoked to user:{member_id}
    r_del = client.delete(
        f"/api/communities/{ids['comm_id']}/members/{ids['member_id']}",
        headers=adm_headers,
    )
    assert r_del.status_code == 200
    assert (ids["member_id"], ids["comm_id"]) in revoked_rooms
    assert ("community:membership_revoked", {"communityId": ids["comm_id"]}, [f"user:{ids['member_id']}"]) in emitted

    # Subsequent HTTP access is immediately denied
    r_after = client.get(f"/api/communities/{ids['comm_id']}/messages", headers=mem_headers)
    assert r_after.status_code == 403


def test_suspension_and_restoration_enforce_http_authorization_boundaries(
    rev_env, monkeypatch: pytest.MonkeyPatch
):
    _TestingSession, ids = rev_env
    monkeypatch.setattr("app.api.routes.admin.run_async_from_thread", lambda *a, **kw: None)

    client = TestClient(fastapi_app)
    mem_headers = {"Authorization": f"Bearer {ids['member_token']}"}
    sa_headers = {"Authorization": f"Bearer {ids['sa_token']}"}

    assert client.get("/api/users/notifications", headers=mem_headers).status_code == 200

    # Super Admin suspends member
    r_susp = client.patch(
        f"/api/admin/students/{ids['member_id']}/suspend",
        headers=sa_headers,
        json={"suspend": True, "reason": "Confirmed policy violation"},
    )
    assert r_susp.status_code == 200
    assert client.get("/api/users/notifications", headers=mem_headers).status_code == 403

    # Super Admin restores member
    r_rest = client.patch(
        f"/api/admin/students/{ids['member_id']}/suspend",
        headers=sa_headers,
        json={"suspend": False, "reason": "Appeal approved"},
    )
    assert r_rest.status_code == 200
    assert client.get("/api/users/notifications", headers=mem_headers).status_code == 200
