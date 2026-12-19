from __future__ import annotations

import asyncio
import json
import socket
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
import socketio
import uvicorn
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database.session import Base, get_db
from app.main import app as asgi_app, fastapi_app
from app.models import Community, CommunityCategory, CommunityMember, User, UserRole
from app.security.jwt import sign_auth_token


@pytest.mark.anyio
async def test_overlapping_realtime_rooms_deliver_once_per_socket(monkeypatch):
    import app.integrations.realtime.socketio_server as sio_mod

    participants = {
        "campus:global": [("student-sid", "student-eio"), ("admin-sid", "admin-eio")],
        "role:admin": [("admin-sid", "admin-eio")],
    }
    monkeypatch.setattr(
        sio_mod.sio.manager,
        "get_participants",
        lambda namespace, room: iter(participants.get(room, [])),
    )
    emitted = AsyncMock()
    monkeypatch.setattr(sio_mod.sio, "emit", emitted)

    await sio_mod.emit_realtime_event(
        "fun_zone:response_created", {"response": {"id": "one"}},
        rooms=["campus:global", "role:admin"],
    )

    assert emitted.await_count == 1
    assert emitted.await_args.kwargs["room"] == "campus:global"

    emitted.reset_mock()
    await sio_mod.emit_realtime_event(
        "example", {}, rooms=["role:admin", "campus:global"],
    )
    assert emitted.await_count == 2
    assert emitted.await_args_list[1].kwargs["skip_sid"] == ["admin-sid"]


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _http_json(method: str, url: str, token: str, body: dict | None = None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"},
        method=method,
    )
    t0 = time.monotonic()
    with urllib.request.urlopen(req, timeout=10) as resp:
        return resp.status, round((time.monotonic() - t0) * 1000, 1), json.loads(resp.read().decode())


@pytest.mark.anyio
async def test_multi_session_realtime_sync_and_privacy(tmp_path: Path, monkeypatch):
    db_file = tmp_path / "rt_sync.db"
    db_url = f"sqlite:///{db_file}"
    monkeypatch.setenv("DATABASE_URL", db_url)

    engine = create_engine(db_url, connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False)

    def _override_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    # Ensure socketio_server.get_session_factory() also reads the same temp SQLite DB
    import app.database.session as db_session_mod
    monkeypatch.setattr(db_session_mod, "get_session_factory", lambda: TestingSession)
    import app.integrations.realtime.socketio_server as sio_mod
    monkeypatch.setattr(sio_mod, "get_session_factory", lambda: TestingSession)

    fastapi_app.dependency_overrides[get_db] = _override_db

    db = TestingSession()
    try:
        s1 = User(email="rt_s1@srmap.edu.in", registrationNumber="RTS1", officialName="S1", displayName="Student One", handle="rt_s1", department="CSE", year=2, role=UserRole.STUDENT, onboardingCompleted=True)
        s2 = User(email="rt_s2@srmap.edu.in", registrationNumber="RTS2", officialName="S2", displayName="Student Two", handle="rt_s2", department="CSE", year=2, role=UserRole.STUDENT, onboardingCompleted=True)
        s3 = User(email="rt_s3@srmap.edu.in", registrationNumber="RTS3", officialName="S3", displayName="Student Three", handle="rt_s3", department="CSE", year=2, role=UserRole.STUDENT, onboardingCompleted=True)
        adm = User(email="rt_adm@srmap.edu.in", registrationNumber="RTA1", officialName="Adm", displayName="Admin One", handle="rt_adm", department="CSE", year=4, role=UserRole.ADMIN, onboardingCompleted=True)
        sup = User(email="rt_sup@srmap.edu.in", registrationNumber="RTSUP1", officialName="Sup", displayName="Super One", handle="rt_sup", department="CSE", year=4, role=UserRole.SUPER_ADMIN, onboardingCompleted=True)
        db.add_all([s1, s2, s3, adm, sup])
        db.flush()

        comm = Community(name="Private RT Club", description="Members only", category=CommunityCategory.CLUB, visibility="PRIVATE")
        db.add(comm)
        db.flush()
        db.add(CommunityMember(communityId=comm.id, userId=s1.id, status="JOINED"))
        db.add(CommunityMember(communityId=comm.id, userId=s3.id, status="JOINED"))
        db.commit()

        tok_s1 = sign_auth_token(s1.id, s1.role)
        tok_s2 = sign_auth_token(s2.id, s2.role)
        tok_s3 = sign_auth_token(s3.id, s3.role)
        tok_adm = sign_auth_token(adm.id, adm.role)
        tok_sup = sign_auth_token(sup.id, sup.role)
        comm_id = comm.id
    finally:
        db.close()

    port = _free_port()
    base_url = f"http://127.0.0.1:{port}"
    config = uvicorn.Config(asgi_app, host="127.0.0.1", port=port, log_level="warning")
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()

    for _ in range(40):
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                break
        except OSError:
            await asyncio.sleep(0.1)

    c_s1 = socketio.AsyncClient()
    c_s2 = socketio.AsyncClient()
    c_s3 = socketio.AsyncClient()
    c_adm = socketio.AsyncClient()
    c_sup = socketio.AsyncClient()

    ev_s2: list[tuple[str, dict]] = []
    ev_s3: list[tuple[str, dict]] = []
    ev_adm: list[tuple[str, dict]] = []
    ev_sup: list[tuple[str, dict]] = []

    all_events = (
        "fun_zone:suggestion_created",
        "fun_zone:item_updated",
        "post:created",
        "post:updated",
        "post:deleted",
        "comment:created",
        "comment:deleted",
        "reaction:updated",
        "community:message",
    )
    for name in all_events:
        c_s2.on(name, lambda data, n=name: ev_s2.append((n, data)))
        c_s3.on(name, lambda data, n=name: ev_s3.append((n, data)))
        c_adm.on(name, lambda data, n=name: ev_adm.append((n, data)))
        c_sup.on(name, lambda data, n=name: ev_sup.append((n, data)))

    try:
        headers = {"Origin": "http://localhost:5173"}
        await c_s1.connect(base_url, auth={"token": tok_s1}, transports=["polling", "websocket"], headers=headers, wait_timeout=5)
        await c_s2.connect(base_url, auth={"token": tok_s2}, transports=["polling", "websocket"], headers=headers, wait_timeout=5)
        await c_s3.connect(base_url, auth={"token": tok_s3}, transports=["polling", "websocket"], headers=headers, wait_timeout=5)
        await c_adm.connect(base_url, auth={"token": tok_adm}, transports=["polling", "websocket"], headers=headers, wait_timeout=5)
        await c_sup.connect(base_url, auth={"token": tok_sup}, transports=["polling", "websocket"], headers=headers, wait_timeout=5)

        # 1. Student 1 submits Battle -> Admin & Super Admin receive it; Student 2 does NOT
        st, ms, b_res = _http_json("POST", f"{base_url}/api/fun-zone/battles/suggest", tok_s1, {"title": "Exam Prep", "leftLabel": "Notes", "rightLabel": "Videos"})
        assert st == 201
        battle_id = b_res["battle"]["id"]
        await asyncio.sleep(0.2)
        assert any(n == "fun_zone:suggestion_created" and d["item"]["id"] == battle_id for n, d in ev_adm)
        assert any(n == "fun_zone:suggestion_created" and d["item"]["id"] == battle_id for n, d in ev_sup)
        assert not any(n == "fun_zone:suggestion_created" for n, _ in ev_s2)

        # 2. Super Admin activates Battle -> Student 2 & Admin receive fun_zone:item_updated
        st, _, _ = _http_json("POST", f"{base_url}/api/admin/fun-zone/battles/{battle_id}/activate", tok_sup)
        assert st == 200
        await asyncio.sleep(0.2)
        assert any(n == "fun_zone:item_updated" and d["action"] == "activated" and d["id"] == battle_id for n, d in ev_s2)
        assert any(n == "fun_zone:item_updated" and d["action"] == "activated" and d["id"] == battle_id for n, d in ev_adm)

        # 3. Super Admin deletes Battle -> Student 2 & Admin receive deletion
        st, _, _ = _http_json("DELETE", f"{base_url}/api/admin/fun-zone/battles/{battle_id}", tok_sup)
        assert st == 200
        await asyncio.sleep(0.2)
        assert any(n == "fun_zone:item_updated" and d["action"] == "deleted" and d["id"] == battle_id for n, d in ev_s2)

        # 4. Student 1 creates global post, private community-only post, comment & reaction
        st, _, gp = _http_json("POST", f"{base_url}/api/posts", tok_s1, {"category": "opinion", "content": "Live global post", "isAnonymous": False})
        assert st == 201
        gp_id = gp["post"]["id"]
        st, _, cp = _http_json("POST", f"{base_url}/api/posts", tok_s1, {"category": "opinion", "communityId": comm_id, "isSharedToCampus": False, "content": "Secret club post"})
        assert st == 201
        cp_id = cp["post"]["id"]
        await asyncio.sleep(0.2)
        assert any(n == "post:created" and d["post"]["id"] == gp_id for n, d in ev_s2)
        assert not any(n == "post:created" and d["post"]["id"] == cp_id for n, d in ev_s2)

        st, _, cm_res = _http_json("POST", f"{base_url}/api/posts/{gp_id}/comments", tok_s1, {"content": "Live comment", "isAnonymous": False})
        assert st == 201
        comment_id = cm_res["comment"]["id"]
        st, _, _ = _http_json("POST", f"{base_url}/api/posts/{gp_id}/react", tok_s1, {"type": "like"})
        assert st == 200
        await asyncio.sleep(0.2)
        assert any(n == "comment:created" and d["postId"] == gp_id for n, d in ev_s2)
        assert any(n == "reaction:updated" and d["postId"] == gp_id and d["likes"] == 1 for n, d in ev_s2)

        # 4b. Edit global post & Admin delete comment
        st, _, _ = _http_json("PATCH", f"{base_url}/api/posts/{gp_id}", tok_s1, {"content": "Edited live global post"})
        assert st == 200
        st, _, _ = _http_json("DELETE", f"{base_url}/api/admin/comments/{comment_id}", tok_adm)
        assert st == 200
        await asyncio.sleep(0.2)
        assert any(n == "post:updated" and d["id"] == gp_id and d["content"] == "Edited live global post" for n, d in ev_s2)
        assert any(n == "comment:deleted" and d["postId"] == gp_id and d["commentId"] == comment_id for n, d in ev_s2)

        # 4c. Community Chat: member S1 -> member S3 receives, non-member S2 isolated
        await c_s1.emit("community:join", comm_id)
        await c_s3.emit("community:join", comm_id)
        await c_s2.emit("community:join", comm_id)
        await asyncio.sleep(0.15)
        st, _, msg_res = _http_json("POST", f"{base_url}/api/communities/{comm_id}/messages", tok_s1, {"text": "Hello club room", "isAnonymous": False})
        assert st == 201
        await asyncio.sleep(0.2)
        assert any(n == "community:message" and d["id"] == msg_res["id"] and d["text"] == "Hello club room" for n, d in ev_s3)
        assert not any(n == "community:message" for n, _ in ev_s2)

        # 4d. QOTD suggest -> activate -> delete
        st, _, q_res = _http_json("POST", f"{base_url}/api/fun-zone/qotd/suggest", tok_s1, {"prompt": "Best midnight snack on campus?"})
        assert st == 201
        qid = q_res["question"]["id"]
        await asyncio.sleep(0.2)
        assert any(n == "fun_zone:suggestion_created" and d["kind"] == "qotd" and d["item"]["id"] == qid for n, d in ev_adm)

        st, _, _ = _http_json("POST", f"{base_url}/api/admin/fun-zone/qotd/{qid}/activate", tok_sup)
        assert st == 200
        await asyncio.sleep(0.2)
        assert any(n == "fun_zone:item_updated" and d["kind"] == "qotd" and d["action"] == "activated" and d["id"] == qid for n, d in ev_s2)
        assert any(n == "fun_zone:item_updated" and d["kind"] == "qotd" and d["action"] == "activated" and d["id"] == qid for n, d in ev_adm)

        st, _, _ = _http_json("DELETE", f"{base_url}/api/admin/fun-zone/qotd/{qid}", tok_sup)
        assert st == 200
        await asyncio.sleep(0.2)
        assert any(n == "fun_zone:item_updated" and d["kind"] == "qotd" and d["action"] == "deleted" and d["id"] == qid for n, d in ev_s2)

        # 4e. Failed mutation (400/422) emits no events
        before_counts = (len(ev_s2), len(ev_adm), len(ev_sup))
        try:
            _http_json("POST", f"{base_url}/api/fun-zone/battles/suggest", tok_s1, {"title": "Invalid", "leftLabel": "", "rightLabel": "B"})
            raise AssertionError("Expected HTTP error")
        except urllib.error.HTTPError as err:
            assert err.code in (400, 422)
        await asyncio.sleep(0.15)
        assert (len(ev_s2), len(ev_adm), len(ev_sup)) == before_counts

        # 5. Disconnect & reconnect Student 1
        await c_s1.disconnect()
        await c_s1.connect(base_url, auth={"token": tok_s1}, transports=["polling", "websocket"], headers=headers, wait_timeout=5)
        assert c_s1.connected
    finally:
        for c in (c_s1, c_s2, c_s3, c_adm, c_sup):
            if c.connected:
                await c.disconnect()
        server.should_exit = True
        thread.join(timeout=3)
        fastapi_app.dependency_overrides.clear()
        engine.dispose()
