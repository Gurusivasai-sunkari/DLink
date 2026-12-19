import asyncio
from typing import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base, get_db
from app.integrations.realtime import socketio_server as sio_mod
from app.main import fastapi_app
from app.models import (
    AuditLog,
    Community,
    CommunityCategory,
    CommunityMember,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token
from app.security.passwords import hash_password, verify_password
from app.services.recover_super_admin import recover_super_admin


@pytest.fixture()
def sec_env(monkeypatch: pytest.MonkeyPatch):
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
    monkeypatch.setattr(sio_mod, "get_session_factory", lambda: TestingSession)

    try:
        with TestingSession() as db:
            super_admin = User(
                email="super@srmap.edu.in",
                registrationNumber="DLINK-SUPER-TEST",
                passwordHash=hash_password("OldSuperPass123!"),
                displayName="Super Admin",
                handle="@supertest",
                role=UserRole.SUPER_ADMIN,
                onboardingCompleted=True,
                mustChangePassword=False,
            )
            admin = User(
                email="admin@srmap.edu.in",
                registrationNumber="DLINK-ADMIN-TEST",
                passwordHash=hash_password("AdminPass123!"),
                displayName="Admin",
                handle="@admintest",
                role=UserRole.ADMIN,
                onboardingCompleted=True,
            )
            mod = User(
                email="mod@srmap.edu.in",
                displayName="Global Mod",
                handle="@modtest",
                role=UserRole.MODERATOR,
                onboardingCompleted=True,
            )
            cmod = User(
                email="cmod@srmap.edu.in",
                displayName="Comm Mod",
                handle="@cmodtest",
                role=UserRole.COMMUNITY_MODERATOR,
                onboardingCompleted=True,
            )
            student = User(
                email="stud@srmap.edu.in",
                displayName="Joined Student",
                handle="@studtest",
                role=UserRole.STUDENT,
                onboardingCompleted=True,
            )
            db.add_all([super_admin, admin, mod, cmod, student])
            db.flush()

            comm_a = Community(
                name="Alpha Club",
                description="Alpha community",
                category=CommunityCategory.CLUB,
                visibility="PUBLIC",
            )
            comm_b = Community(
                name="Beta Club",
                description="Beta community",
                category=CommunityCategory.CLUB,
                visibility="PUBLIC",
            )
            db.add_all([comm_a, comm_b])
            db.flush()

            db.add_all(
                [
                    CommunityMember(
                        userId=cmod.id,
                        communityId=comm_a.id,
                        role="COMMUNITY_MODERATOR",
                        status="JOINED",
                        isModerator=True,
                    ),
                    CommunityMember(
                        userId=student.id,
                        communityId=comm_a.id,
                        role="MEMBER",
                        status="JOINED",
                        isModerator=False,
                    ),
                ]
            )
            db.commit()

            data = {
                "super_id": super_admin.id,
                "super_reg": super_admin.registrationNumber,
                "admin_id": admin.id,
                "mod_id": mod.id,
                "cmod_id": cmod.id,
                "student_id": student.id,
                "comm_a_id": comm_a.id,
                "comm_b_id": comm_b.id,
                "admin_tok": sign_auth_token(admin.id, admin.role),
                "mod_tok": sign_auth_token(mod.id, mod.role),
                "cmod_tok": sign_auth_token(cmod.id, cmod.role),
                "student_tok": sign_auth_token(student.id, student.role),
            }

        with TestClient(fastapi_app) as client:
            yield client, TestingSession, data
    finally:
        fastapi_app.dependency_overrides.clear()
        engine.dispose()


def test_socketio_authorization_revalidation_and_revocation(sec_env, monkeypatch: pytest.MonkeyPatch):
    client, SessionLocal, data = sec_env
    sio = sio_mod.sio

    sessions: dict[str, dict] = {}
    rooms: dict[str, set[str]] = {}
    disconnected: list[str] = []
    emitted: list[tuple[str, dict, str]] = []

    async def fake_save_session(sid, payload):
        sessions[sid] = payload

    async def fake_get_session(sid):
        return sessions.get(sid)

    async def fake_enter_room(sid, room):
        rooms.setdefault(sid, set()).add(room)

    async def fake_leave_room(sid, room):
        rooms.setdefault(sid, set()).discard(room)

    async def fake_disconnect(sid):
        disconnected.append(sid)
        rooms.pop(sid, None)
        sessions.pop(sid, None)

    async def fake_emit(event, payload, room=None, **_kwargs):
        emitted.append((event, payload, room))

    def fake_get_participants(_ns, room):
        return [(sid, sid) for sid, rset in list(rooms.items()) if room in rset]

    def fake_get_rooms(sid, _ns):
        return list(rooms.get(sid, set()))

    monkeypatch.setattr(sio, "save_session", fake_save_session)
    monkeypatch.setattr(sio, "get_session", fake_get_session)
    monkeypatch.setattr(sio, "enter_room", fake_enter_room)
    monkeypatch.setattr(sio, "leave_room", fake_leave_room)
    monkeypatch.setattr(sio, "disconnect", fake_disconnect)
    monkeypatch.setattr(sio, "emit", fake_emit)
    monkeypatch.setattr(sio.manager, "get_participants", fake_get_participants)
    monkeypatch.setattr(sio.manager, "get_rooms", fake_get_rooms)

    connect_fn = sio.handlers["/"]["connect"]
    join_fn = sio.handlers["/"]["community:join"]

    async def _run_socket_checks():
        # 1. Unassigned MODERATOR cannot join community
        assert await connect_fn("sid-mod", {}, {"token": data["mod_tok"]}) is True
        res_mod = await join_fn("sid-mod", data["comm_a_id"])
        assert res_mod["ok"] is False

        # 2. Assigned COMMUNITY_MODERATOR can join assigned community only
        assert await connect_fn("sid-cmod", {}, {"token": data["cmod_tok"]}) is True
        assert (await join_fn("sid-cmod", data["comm_a_id"]))["ok"] is True
        assert (await join_fn("sid-cmod", data["comm_b_id"]))["ok"] is False

        # 3. Ordinary joined student can join with multiple sockets
        assert await connect_fn("sid-stud-1", {}, {"token": data["student_tok"]}) is True
        assert await connect_fn("sid-stud-2", {}, {"token": data["student_tok"]}) is True
        assert (await join_fn("sid-stud-1", data["comm_a_id"]))["ok"] is True
        assert (await join_fn("sid-stud-2", data["comm_a_id"]))["ok"] is True

        # 4. Suspended user cannot join, including with an existing socket
        with SessionLocal() as db:
            u = db.query(User).filter(User.id == data["student_id"]).first()
            u.isSuspended = True
            db.commit()
        assert (await join_fn("sid-stud-1", data["comm_a_id"]))["ok"] is False
        with SessionLocal() as db:
            u = db.query(User).filter(User.id == data["student_id"]).first()
            u.isSuspended = False
            db.commit()

    asyncio.run(_run_socket_checks())

    # 5. REST community removal revokes existing socket access across all user sockets
    admin_h = {"Authorization": f"Bearer {data['admin_tok']}"}
    rem = client.delete(
        f"/api/communities/{data['comm_a_id']}/members/{data['student_id']}",
        headers=admin_h,
    )
    assert rem.status_code == 200
    assert f"community:{data['comm_a_id']}" not in rooms.get("sid-stud-1", set())
    assert f"community:{data['comm_a_id']}" not in rooms.get("sid-stud-2", set())

    # 7. Revoked socket is no longer in the broadcast room when a new message is emitted
    emitted.clear()
    msg_res = client.post(
        f"/api/communities/{data['comm_a_id']}/messages",
        headers=admin_h,
        json={"text": "Hello members", "isAnonymous": False},
    )
    assert msg_res.status_code == 201
    assert any(
        ev == "community:message" and rm == f"community:{data['comm_a_id']}"
        for ev, _pl, rm in emitted
    )
    participants_after = [sid for sid, _ in fake_get_participants("/", f"community:{data['comm_a_id']}")]
    assert "sid-stud-1" not in participants_after
    assert "sid-stud-2" not in participants_after

    # 6. Account suspension (SUPER_ADMIN only) revokes all active sockets for that user
    super_h = {"Authorization": f"Bearer {sign_auth_token(data['super_id'], UserRole.SUPER_ADMIN)}"}
    assert (
        client.patch(
            f"/api/admin/students/{data['cmod_id']}/suspend",
            headers=admin_h,
            json={"suspend": True, "reason": "Policy violation test"},
        ).status_code
        == 403
    )
    susp = client.patch(
        f"/api/admin/students/{data['cmod_id']}/suspend",
        headers=super_h,
        json={"suspend": True, "reason": "Policy violation test"},
    )
    assert susp.status_code == 200
    assert "sid-cmod" in disconnected
    assert "sid-cmod" not in rooms


def test_super_admin_cli_recovery(sec_env):
    _client, SessionLocal, data = sec_env

    with SessionLocal() as db:
        # 8a. Rejects non-SUPER_ADMIN accounts
        with pytest.raises(PermissionError):
            recover_super_admin(
                db,
                registration_number="DLINK-ADMIN-TEST",
                reason="Should fail for non-super-admin",
                password_fn=lambda _p: "NewStrongPass99!",
                confirm_fn=lambda _p: "CONFIRM",
            )

        # 8b. Requires explicit CONFIRM
        with pytest.raises(RuntimeError):
            recover_super_admin(
                db,
                registration_number=data["super_reg"],
                reason="Missing confirmation",
                password_fn=lambda _p: "NewStrongPass99!",
                confirm_fn=lambda _p: "no",
            )

        # 9 & 10. Successful recovery updates passwordHash, forces mustChangePassword, and audits
        recovered = recover_super_admin(
            db,
            registration_number=data["super_reg"],
            reason="Emergency credential rotation",
            actor="ops-cli",
            password_fn=lambda _p: "RecoveredSuperPass123!",
            confirm_fn=lambda _p: "CONFIRM",
        )
        assert recovered.mustChangePassword is True
        assert verify_password("RecoveredSuperPass123!", recovered.passwordHash) is True
        assert verify_password("OldSuperPass123!", recovered.passwordHash) is False

        audit = (
            db.query(AuditLog)
            .filter(AuditLog.action == "SUPER_ADMIN_RECOVERED", AuditLog.targetId == recovered.id)
            .first()
        )
        assert audit is not None
        assert audit.metadataJson["source"] == "cli_recovery"
        assert audit.metadataJson["actor"] == "ops-cli"
        assert audit.metadataJson["reason"] == "Emergency credential rotation"


def test_graceful_shutdown_socketio_disconnects_all_clients():
    async def _run():
        sids = [
            await sio_mod.sio.manager.connect("eio-shutdown-1", "/"),
            await sio_mod.sio.manager.connect("eio-shutdown-2", "/"),
            await sio_mod.sio.manager.connect("eio-shutdown-3", "/"),
        ]
        try:
            active_before = {sid for sid, _ in sio_mod.sio.manager.get_participants("/", None)}
            assert set(sids).issubset(active_before)

            closed = await sio_mod.graceful_shutdown_socketio()
            assert closed >= len(sids)

            active_after = list(sio_mod.sio.manager.get_participants("/", None))
            assert active_after == []
        finally:
            for sid in sids:
                try:
                    await sio_mod.sio.disconnect(sid)
                except Exception:
                    pass

    asyncio.run(_run())
