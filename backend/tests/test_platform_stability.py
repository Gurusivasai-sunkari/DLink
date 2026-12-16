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
from app.models import Notification, Post, User, UserRole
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
async def test_battle_vote_fun_zone_suggester_avatar_profile_and_notifications(
    tmp_path: Path, monkeypatch
):
    db_file = tmp_path / "stability.db"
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
        s1 = User(
            email="stab_s1@srmap.edu.in",
            registrationNumber="STABS1",
            officialName="S1",
            displayName="Real Suggester",
            handle="stab_s1",
            department="CSE",
            year="2nd Year",
            role=UserRole.STUDENT,
            onboardingCompleted=True,
        )
        adm = User(
            email="stab_adm@srmap.edu.in",
            registrationNumber="STABA1",
            officialName="Adm",
            displayName="Staff Admin",
            handle="stab_adm",
            department="Administration",
            year="Staff",
            role=UserRole.ADMIN,
            onboardingCompleted=True,
        )
        db.add_all([s1, adm])
        db.flush()
        for i in range(3):
            db.add(Post(authorId=s1.id, category="opinion", content=f"Profile post {i}"))
        db.add(Notification(userId=s1.id, category="SYSTEM", title="N1", body="Body 1"))
        db.add(Notification(userId=s1.id, category="SYSTEM", title="N2", body="Body 2"))
        db.commit()
        tok_s1 = sign_auth_token(s1.id, s1.role)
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

    c_adm = socketio.AsyncClient()
    ev_adm: list[tuple[str, dict]] = []
    c_adm.on("fun_zone:battle_voted", lambda d: ev_adm.append(("fun_zone:battle_voted", d)))

    try:
        await c_adm.connect(
            base_url,
            auth={"token": tok_adm},
            transports=["polling", "websocket"],
            headers={"Origin": "http://localhost:5173"},
            wait_timeout=5,
        )

        # 1. Avatar persistence + onboardingCompleted preserved + staff department/year + None avatarId
        st, upd = _http("PATCH", f"{base_url}/api/users/me", tok_s1, {"avatarId": "avatar_14"})
        assert st == 200
        assert upd["user"]["avatarId"] == "avatar_14"
        assert upd["user"]["onboardingCompleted"] is True

        st, me = _http("GET", f"{base_url}/api/auth/me", tok_s1)
        assert st == 200 and me["user"]["avatarId"] == "avatar_14"

        st, upd_none = _http("PATCH", f"{base_url}/api/users/me", tok_s1, {"avatarId": "none"})
        assert st == 200 and upd_none["user"]["avatarId"] is None

        st, upd_adm = _http(
            "PATCH",
            f"{base_url}/api/users/me",
            tok_adm,
            {"department": "Administration", "year": "Staff", "avatarId": "avatar_05"},
        )
        assert st == 200 and upd_adm["user"]["avatarId"] == "avatar_05"

        # 2. Fun Zone suggestedBy identity (named QOTD + anonymous Battle) & Battle voting realtime
        st, qs = _http(
            "POST",
            f"{base_url}/api/fun-zone/qotd/suggest",
            tok_s1,
            {"prompt": "Best evening chai spot?", "isAnonymous": False},
        )
        assert st == 201 and qs["question"]["suggestedBy"] == "Real Suggester"
        qid = qs["question"]["id"]

        st, _ = _http("POST", f"{base_url}/api/admin/fun-zone/qotd/{qid}/activate", tok_adm)
        assert st == 200
        st, q_live = _http("GET", f"{base_url}/api/fun-zone/qotd", tok_s1)
        assert st == 200 and q_live["question"]["suggestedBy"] == "Real Suggester"

        st, bs = _http(
            "POST",
            f"{base_url}/api/fun-zone/battles/suggest",
            tok_s1,
            {"title": "Pick one", "leftLabel": "Chai", "rightLabel": "Coffee", "isAnonymous": True},
        )
        assert st == 201 and bs["battle"]["suggestedBy"] == "Anonymous Student"
        bid = bs["battle"]["id"]

        st, _ = _http("POST", f"{base_url}/api/admin/fun-zone/battles/{bid}/activate", tok_adm)
        assert st == 200

        st, vote_res = _http("POST", f"{base_url}/api/fun-zone/battles/{bid}/vote", tok_s1, {"side": "left"})
        assert st == 200 and vote_res["battle"]["left"]["votes"] == 1
        assert vote_res["battle"]["suggestedBy"] == "Anonymous Student"
        await asyncio.sleep(0.2)
        assert any(n == "fun_zone:battle_voted" and d["id"] == bid and d["left"]["votes"] == 1 for n, d in ev_adm)

        # Duplicate vote rejected with 409
        st, _ = _http("POST", f"{base_url}/api/fun-zone/battles/{bid}/vote", tok_s1, {"side": "right"})
        assert st == 409

        # 3. Profile stats & pagination
        st, stats = _http("GET", f"{base_url}/api/users/me/stats", tok_s1)
        assert st == 200 and stats["stats"]["myPostsCount"] == 3 and stats["stats"]["archivedCount"] == 0

        st, p1 = _http("GET", f"{base_url}/api/users/me/posts?page=1&limit=2", tok_s1)
        assert st == 200 and len(p1["posts"]) == 2

        # 4. Notifications delete & clear-all persistence
        st, nlist = _http("GET", f"{base_url}/api/users/notifications", tok_s1)
        assert st == 200 and len(nlist["notifications"]) == 2
        nid = nlist["notifications"][0]["id"]
        st, _ = _http("DELETE", f"{base_url}/api/users/notifications/{nid}", tok_s1)
        assert st == 200
        st, nlist2 = _http("GET", f"{base_url}/api/users/notifications", tok_s1)
        assert st == 200 and len(nlist2["notifications"]) == 1
        st, _ = _http("DELETE", f"{base_url}/api/users/notifications", tok_s1)
        assert st == 200
        st, nlist3 = _http("GET", f"{base_url}/api/users/notifications", tok_s1)
        assert st == 200 and len(nlist3["notifications"]) == 0
    finally:
        if c_adm.connected:
            await c_adm.disconnect()
        server.should_exit = True
        thread.join(timeout=3)
        fastapi_app.dependency_overrides.clear()
        engine.dispose()
