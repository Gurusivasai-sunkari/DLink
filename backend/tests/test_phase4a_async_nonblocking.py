import asyncio
import threading
import time
from typing import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base, get_db
from app.integrations.realtime import socketio_server as sio_mod
from app.main import fastapi_app
from app.models import Community, CommunityCategory, CommunityMember, User, UserRole
from app.security.jwt import sign_auth_token


@pytest.fixture()
def phase4a_env(monkeypatch: pytest.MonkeyPatch):
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(
        bind=engine,
        autoflush=False,
        autocommit=False,
        expire_on_commit=False,
    )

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
            student = User(
                email="p4a_student@srmap.edu.in",
                displayName="Phase 4A Student",
                handle="@p4astudent",
                role=UserRole.STUDENT,
                onboardingCompleted=True,
            )
            suspended = User(
                email="p4a_susp@srmap.edu.in",
                displayName="Suspended Student",
                handle="@p4asusp",
                role=UserRole.STUDENT,
                onboardingCompleted=True,
                isSuspended=True,
            )
            comm = Community(
                name="Phase 4A Lab",
                description="Testing non-blocking Socket.IO & sync routes",
                category=CommunityCategory.INTEREST,
                visibility="PUBLIC",
                isActive=True,
                isArchived=False,
            )
            db.add_all([student, suspended, comm])
            db.flush()
            db.add(
                CommunityMember(
                    userId=student.id,
                    communityId=comm.id,
                    role="MEMBER",
                    status="JOINED",
                    isModerator=False,
                )
            )
            db.commit()
            yield {
                "TestingSession": TestingSession,
                "student_id": student.id,
                "suspended_id": suspended.id,
                "community_id": comm.id,
            }
    finally:
        fastapi_app.dependency_overrides.pop(get_db, None)
        engine.dispose()


def test_socketio_connect_and_join_offload_to_worker_thread_without_blocking_event_loop(
    phase4a_env, monkeypatch: pytest.MonkeyPatch
):
    """Slow DB checks inside Socket.IO connect/join must not stall unrelated asyncio tasks."""
    loop_thread_id = threading.get_ident()
    observed_threads: list[int] = []

    orig_auth = sio_mod._authenticate_socket_user
    orig_join = sio_mod._authorize_community_join

    def slow_auth(user_id: str, fallback_role: str):
        observed_threads.append(threading.get_ident())
        time.sleep(0.20)
        return orig_auth(user_id, fallback_role)

    def slow_join(user_id: str, community_id: str):
        observed_threads.append(threading.get_ident())
        time.sleep(0.20)
        return orig_join(user_id, community_id)

    monkeypatch.setattr(sio_mod, "_authenticate_socket_user", slow_auth)
    monkeypatch.setattr(sio_mod, "_authorize_community_join", slow_join)

    srv = sio_mod.create_socketio_server()
    connect_handler = srv.handlers["/"]["connect"]
    join_handler = srv.handlers["/"]["community:join"]

    async def fake_save_session(_sid, _data):
        return None

    async def fake_get_session(_sid):
        return {"user_id": phase4a_env["student_id"], "role": "STUDENT"}

    async def fake_enter_room(_sid, _room):
        return None

    monkeypatch.setattr(srv, "save_session", fake_save_session)
    monkeypatch.setattr(srv, "get_session", fake_get_session)
    monkeypatch.setattr(srv, "enter_room", fake_enter_room)

    token = sign_auth_token(phase4a_env["student_id"], UserRole.STUDENT)
    susp_token = sign_auth_token(phase4a_env["suspended_id"], UserRole.STUDENT)

    async def _run():
        assert threading.get_ident() == loop_thread_id
        ticks = 0

        async def ticker():
            nonlocal ticks
            for _ in range(8):
                await asyncio.sleep(0.03)
                ticks += 1

        ok_connect, _ = await asyncio.gather(
            connect_handler("sid-ok", {}, {"token": token}),
            ticker(),
        )
        assert ok_connect is True
        # While connect slept 200ms in a worker thread, the event-loop ticker kept advancing.
        assert ticks >= 4

        join_res = await join_handler("sid-ok", phase4a_env["community_id"])
        assert join_res["ok"] is True

        susp_connect = await connect_handler("sid-susp", {}, {"token": susp_token})
        assert susp_connect is False

    asyncio.run(_run())
    assert len(observed_threads) == 3
    assert all(tid != loop_thread_id for tid in observed_threads)


def test_sync_routes_emit_realtime_events_and_preserve_session_lifecycle(
    phase4a_env, monkeypatch: pytest.MonkeyPatch
):
    """Converted def routes emit Socket.IO events safely and commit DB state."""
    emitted: list[tuple[str, dict, tuple | list]] = []

    async def fake_emit(event, payload, *, rooms):
        emitted.append((event, payload, rooms))

    monkeypatch.setattr(sio_mod, "emit_realtime_event", fake_emit)

    # Also patch direct sio.emit used by communities.py? No, communities.py now uses emit_realtime_sync -> emit_realtime_event!
    token = sign_auth_token(phase4a_env["student_id"], UserRole.STUDENT)
    headers = {"Authorization": f"Bearer {token}"}

    with TestClient(fastapi_app) as client:
        msg_resp = client.post(
            f"/api/communities/{phase4a_env['community_id']}/messages",
            headers=headers,
            json={"text": "Hello from threadpool route", "isAnonymous": False},
        )
        assert msg_resp.status_code == 201
        assert msg_resp.json()["id"]

        post_resp = client.post(
            "/api/posts",
            headers=headers,
            json={
                "category": "opinion",
                "content": "Phase 4A threadpool post",
                "isAnonymous": False,
            },
        )
        assert post_resp.status_code == 201
        post_id = post_resp.json()["post"]["id"]

        react_resp = client.post(
            f"/api/posts/{post_id}/react",
            headers=headers,
            json={"type": "like"},
        )
        assert react_resp.status_code == 200
        assert react_resp.json()["likes"] == 1

    event_names = [e[0] for e in emitted]
    assert "community:message" in event_names
    assert "post:created" in event_names
    assert "reaction:updated" in event_names
