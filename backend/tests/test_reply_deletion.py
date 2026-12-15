from __future__ import annotations

import asyncio
import json
import socket
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest
import socketio
import uvicorn
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database.session import Base, get_db
from app.main import app as asgi_app, fastapi_app
from app.models import DailyQuestion, User, UserRole
from app.security.jwt import sign_auth_token


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _http(method: str, url: str, token: str, body: dict | None = None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"},
        method=method,
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return resp.status, json.loads(resp.read().decode())
    except urllib.error.HTTPError as err:
        return err.code, json.loads(err.read().decode())


@pytest.mark.anyio
async def test_reply_and_fun_zone_deletion_rbac_and_realtime(tmp_path: Path, monkeypatch):
    db_file = tmp_path / "reply_del.db"
    db_url = f"sqlite:///{db_file}"
    monkeypatch.setenv("DATABASE_URL", db_url)

    engine = create_engine(db_url, connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(
        bind=engine, autoflush=False, autocommit=False, expire_on_commit=False
    )

    def _override_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    import app.database.session as db_session_mod
    monkeypatch.setattr(db_session_mod, "get_session_factory", lambda: TestingSession)
    import app.integrations.realtime.socketio_server as sio_mod
    monkeypatch.setattr(sio_mod, "get_session_factory", lambda: TestingSession)
    fastapi_app.dependency_overrides[get_db] = _override_db

    db = TestingSession()
    try:
        s1 = User(email="del_s1@srmap.edu.in", registrationNumber="DS1", officialName="S1", displayName="Del S1", handle="del_s1", department="CSE", year=2, role=UserRole.STUDENT, onboardingCompleted=True)
        s2 = User(email="del_s2@srmap.edu.in", registrationNumber="DS2", officialName="S2", displayName="Del S2", handle="del_s2", department="CSE", year=2, role=UserRole.STUDENT, onboardingCompleted=True)
        adm = User(email="del_adm@srmap.edu.in", registrationNumber="DA1", officialName="Adm", displayName="Del Adm", handle="del_adm", department="CSE", year=4, role=UserRole.ADMIN, onboardingCompleted=True)
        q = DailyQuestion(prompt="Best late night study spot?", isActive=True)
        db.add_all([s1, s2, adm, q])
        db.commit()
        tok_s1 = sign_auth_token(s1.id, s1.role)
        tok_s2 = sign_auth_token(s2.id, s2.role)
        tok_adm = sign_auth_token(adm.id, adm.role)
    finally:
        db.close()

    port = _free_port()
    base_url = f"http://127.0.0.1:{port}"
    server = uvicorn.Server(uvicorn.Config(asgi_app, host="127.0.0.1", port=port, log_level="warning"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    for _ in range(40):
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                break
        except OSError:
            await asyncio.sleep(0.1)

    c_s2 = socketio.AsyncClient()
    events: list[tuple[str, dict]] = []
    for name in ("comment:deleted", "fun_zone:response_deleted"):
        c_s2.on(name, lambda data, n=name: events.append((n, data)))

    try:
        await c_s2.connect(base_url, auth={"token": tok_s2}, transports=["polling", "websocket"], headers={"Origin": "http://localhost:5173"}, wait_timeout=5)

        # Create post & submit two replies from s1 (valid post accepts multiple replies)
        st, p_res = _http("POST", f"{base_url}/api/posts", tok_s1, {"category": "opinion", "content": "Reply deletion post", "isAnonymous": False})
        assert st == 201
        post_id = p_res["post"]["id"]

        st, c1 = _http("POST", f"{base_url}/api/posts/{post_id}/comments", tok_s1, {"content": "First reply", "isAnonymous": False})
        assert st == 201
        c1_id = c1["comment"]["id"]

        st, c2 = _http("POST", f"{base_url}/api/posts/{post_id}/comments", tok_s1, {"content": "Second reply", "isAnonymous": True, "parentId": c1_id})
        assert st == 201
        c2_id = c2["comment"]["id"]

        # Verify isOwnComment is True for s1 and False for s2 without leaking anonymous identity
        st, detail_s2 = _http("GET", f"{base_url}/api/posts/{post_id}", tok_s2)
        assert st == 200
        top_s2 = detail_s2["post"]["comments"][0]
        assert top_s2["isOwnComment"] is False
        assert top_s2["replies"][0]["isOwnComment"] is False
        assert top_s2["replies"][0]["author"] is None

        # s2 cannot delete s1's reply (403)
        st, _ = _http("DELETE", f"{base_url}/api/posts/{post_id}/comments/{c2_id}", tok_s2)
        assert st == 403

        # s1 can delete their own anonymous nested reply (200) -> realtime comment:deleted
        st, _ = _http("DELETE", f"{base_url}/api/posts/{post_id}/comments/{c2_id}", tok_s1)
        assert st == 200
        await asyncio.sleep(0.2)
        assert any(n == "comment:deleted" and d["postId"] == post_id and d["commentId"] == c2_id for n, d in events)

        # Admin retains moderation delete authority on s1's top-level comment
        st, _ = _http("DELETE", f"{base_url}/api/posts/{post_id}/comments/{c1_id}", tok_adm)
        assert st == 200

        # Replying to a deleted/missing post returns 404
        st, _ = _http("DELETE", f"{base_url}/api/posts/{post_id}", tok_s1)
        assert st == 200
        st, _ = _http("POST", f"{base_url}/api/posts/{post_id}/comments", tok_s1, {"content": "Too late", "isAnonymous": False})
        assert st == 404

        # Fun Zone QOTD response: create anonymous response as s1
        st, qr = _http("POST", f"{base_url}/api/fun-zone/qotd/responses", tok_s1, {"text": "Library 4th floor", "isAnonymous": True})
        assert st == 201
        resp_id = qr["response"]["id"]
        assert qr["response"]["isOwn"] is True

        st, q_s2 = _http("GET", f"{base_url}/api/fun-zone/qotd", tok_s2)
        assert st == 200
        assert q_s2["responses"][0]["isOwn"] is False
        assert q_s2["responses"][0]["authorLabel"] == "Anonymous Student"

        # s2 cannot delete s1's QOTD response (403)
        st, _ = _http("DELETE", f"{base_url}/api/fun-zone/qotd/responses/{resp_id}", tok_s2)
        assert st == 403

        # s1 deletes their own QOTD response (200) -> realtime fun_zone:response_deleted
        st, _ = _http("DELETE", f"{base_url}/api/fun-zone/qotd/responses/{resp_id}", tok_s1)
        assert st == 200
        await asyncio.sleep(0.2)
        assert any(n == "fun_zone:response_deleted" and d["id"] == resp_id for n, d in events)
    finally:
        if c_s2.connected:
            await c_s2.disconnect()
        server.should_exit = True
        thread.join(timeout=3)
        fastapi_app.dependency_overrides.clear()
        engine.dispose()
