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
from app.models import (
    Community,
    CommunityCategory,
    CommunityMember,
    DailyQuestion,
    ModerationKeyword,
    Post,
    Report,
    ReportStatus,
    User,
    UserRole,
)
from app.moderation.pipeline import invalidate_moderation_keyword_cache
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
async def test_all_new_realtime_flows_and_room_isolation(tmp_path: Path, monkeypatch):
    db_file = tmp_path / "rt_v2.db"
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
    invalidate_moderation_keyword_cache()

    db = TestingSession()
    try:
        s1 = User(email="v2_s1@srmap.edu.in", registrationNumber="V2S1", officialName="S1", displayName="Student 1", handle="v2_s1", department="CSE", year="2nd Year", role=UserRole.STUDENT, onboardingCompleted=True)
        s2 = User(email="v2_s2@srmap.edu.in", registrationNumber="V2S2", officialName="S2", displayName="Student 2", handle="v2_s2", department="CSE", year="2nd Year", role=UserRole.STUDENT, onboardingCompleted=True)
        s3 = User(email="v2_s3@srmap.edu.in", registrationNumber="V2S3", officialName="S3", displayName="Student 3", handle="v2_s3", department="CSE", year="2nd Year", role=UserRole.STUDENT, onboardingCompleted=True)
        adm = User(email="v2_adm@srmap.edu.in", registrationNumber="V2A1", officialName="Adm", displayName="Admin V2", handle="v2_adm", department="Administration", year="Staff", role=UserRole.ADMIN, onboardingCompleted=True)
        db.add_all([s1, s2, s3, adm])
        db.flush()

        comm = Community(name="V2 Private Club", description="Private", category=CommunityCategory.CLUB, visibility="PRIVATE")
        q = DailyQuestion(prompt="Best campus chai?", isActive=True)
        p = Post(authorId=s1.id, category="opinion", content="React to this post")
        kw = ModerationKeyword(word="bannedv2word", language="en", source="CUSTOM", classification="TARGETED_HARASSMENT", isEnabled=True)
        db.add_all([comm, q, p, kw])
        db.flush()

        db.add(CommunityMember(communityId=comm.id, userId=s1.id, status="JOINED"))
        db.add(CommunityMember(communityId=comm.id, userId=s2.id, status="JOINED"))
        rep = Report(targetType="Post", targetId=p.id, snippet=p.content, reportedUserId=s1.id, reporterId=s2.id, reason="Test", status=ReportStatus.PENDING)
        db.add(rep)
        db.commit()

        tok_s1 = sign_auth_token(s1.id, s1.role)
        tok_s2 = sign_auth_token(s2.id, s2.role)
        tok_s3 = sign_auth_token(s3.id, s3.role)
        tok_adm = sign_auth_token(adm.id, adm.role)
        comm_id, post_id, rep_id = comm.id, p.id, rep.id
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

    c_s1 = socketio.AsyncClient()
    c_s2 = socketio.AsyncClient()
    c_s3 = socketio.AsyncClient()
    c_adm = socketio.AsyncClient()

    ev_s1: list[tuple[str, dict]] = []
    ev_s2: list[tuple[str, dict]] = []
    ev_s3: list[tuple[str, dict]] = []
    ev_adm: list[tuple[str, dict]] = []

    events = (
        "reaction:updated",
        "comment:liked",
        "community:message",
        "fun_zone:response_created",
        "fun_zone:response_deleted",
        "study:doubt_created",
        "study:doubt_updated",
        "study:note_created",
        "notification:created",
        "admin:announcement_updated",
        "post:created",
    )
    for name in events:
        c_s1.on(name, lambda d, n=name: ev_s1.append((n, d)))
        c_s2.on(name, lambda d, n=name: ev_s2.append((n, d)))
        c_s3.on(name, lambda d, n=name: ev_s3.append((n, d)))
        c_adm.on(name, lambda d, n=name: ev_adm.append((n, d)))

    try:
        headers = {"Origin": "http://localhost:5173"}
        await c_s1.connect(base_url, auth={"token": tok_s1}, transports=["polling", "websocket"], headers=headers, wait_timeout=5)
        await c_s2.connect(base_url, auth={"token": tok_s2}, transports=["polling", "websocket"], headers=headers, wait_timeout=5)
        await c_s3.connect(base_url, auth={"token": tok_s3}, transports=["polling", "websocket"], headers=headers, wait_timeout=5)
        await c_adm.connect(base_url, auth={"token": tok_adm}, transports=["polling", "websocket"], headers=headers, wait_timeout=5)

        await c_s1.emit("community:join", comm_id)
        await c_s2.emit("community:join", comm_id)
        await c_s3.emit("community:join", comm_id)  # non-member
        await asyncio.sleep(0.15)

        # 1. Post like & unlike
        st, r_on = _http("POST", f"{base_url}/api/posts/{post_id}/react", tok_s2, {"type": "like"})
        assert st == 200 and r_on["likes"] == 1
        st, r_off = _http("POST", f"{base_url}/api/posts/{post_id}/react", tok_s2, {"type": "like"})
        assert st == 200 and r_off["likes"] == 0
        await asyncio.sleep(0.2)
        assert any(n == "reaction:updated" and d["likes"] == 1 for n, d in ev_s1)
        assert any(n == "reaction:updated" and d["likes"] == 0 for n, d in ev_s1)

        # 2. Comment like & unlike
        st, cm = _http("POST", f"{base_url}/api/posts/{post_id}/comments", tok_s1, {"content": "Nice!", "isAnonymous": False})
        assert st == 201
        cid = cm["comment"]["id"]
        st, cl1 = _http("POST", f"{base_url}/api/posts/{post_id}/comments/{cid}/like", tok_s2)
        assert st == 200 and cl1["likes"] == 1
        st, cl0 = _http("POST", f"{base_url}/api/posts/{post_id}/comments/{cid}/like", tok_s2)
        assert st == 200 and cl0["likes"] == 0
        await asyncio.sleep(0.2)
        assert any(n == "comment:liked" and d["commentId"] == cid and d["likes"] == 1 for n, d in ev_s1)
        assert any(n == "comment:liked" and d["commentId"] == cid and d["likes"] == 0 for n, d in ev_s1)

        # 3. Community chat + heldForReview isolation
        st, m1 = _http("POST", f"{base_url}/api/communities/{comm_id}/messages", tok_s1, {"text": "Clean msg", "isAnonymous": False})
        assert st == 201 and m1["heldForReview"] is False
        st, m2 = _http("POST", f"{base_url}/api/communities/{comm_id}/messages", tok_s1, {"text": "Contains bannedv2word", "isAnonymous": False})
        assert st == 201 and m2["heldForReview"] is True
        await asyncio.sleep(0.2)
        assert any(n == "community:message" and d["id"] == m1["id"] for n, d in ev_s2)
        assert not any(n == "community:message" and d["id"] == m2["id"] for n, d in ev_s2)
        assert not any(n == "community:message" for n, _ in ev_s3)

        # 4. QOTD response creation & deletion
        st, qr = _http("POST", f"{base_url}/api/fun-zone/qotd/responses", tok_s1, {"text": "Maggi point", "isAnonymous": False})
        assert st == 201 and qr["response"]["isOwn"] is True
        rid = qr["response"]["id"]
        await asyncio.sleep(0.2)
        assert any(n == "fun_zone:response_created" and d["response"]["id"] == rid and d["response"]["isOwn"] is False for n, d in ev_s2)

        # 5. Study doubt create, answer, solved toggle, note create
        st, sd = _http("POST", f"{base_url}/api/study/doubts", tok_s1, {"subject": "OS", "department": "CSE", "semester": "Sem 4", "category": "Concept", "title": "Deadlock?", "details": "Explain", "isAnonymous": False})
        assert st == 201
        did = sd["doubt"]["id"]
        st, sa = _http("POST", f"{base_url}/api/study/doubts/{did}/answers", tok_s2, {"content": "Four Coffman conditions", "isAnonymous": False})
        assert st == 201
        st, _ = _http("PATCH", f"{base_url}/api/study/doubts/{did}/solved", tok_s1)
        assert st == 200
        st, sn = _http("POST", f"{base_url}/api/study/notes", tok_s1, {"title": "OS Notes", "subject": "OS", "department": "CSE", "semester": "Sem 4", "description": "Unit 1-4 notes", "fileType": "PDF"})
        assert st == 201
        await asyncio.sleep(0.2)
        assert any(n == "study:doubt_created" and d["id"] == did for n, d in ev_s2)
        assert any(n == "study:doubt_updated" and d["doubtId"] == did for n, d in ev_s2)
        assert any(n == "study:note_created" and d["id"] == sn["note"]["id"] for n, d in ev_s2)

        # 6. Notification room isolation (only reporter s2 receives it)
        st, _ = _http("POST", f"{base_url}/api/admin/reports/{rep_id}/moderate", tok_adm, {"action": "DISMISS", "reason": "Safe"})
        assert st == 200
        await asyncio.sleep(0.2)
        assert any(n == "notification:created" for n, _ in ev_s2)
        assert not any(n == "notification:created" for n, _ in ev_s1)
        assert not any(n == "notification:created" for n, _ in ev_s3)

        # 7. Announcement draft vs published vs unpublished room isolation + community announcement
        st, _ = _http("POST", f"{base_url}/api/admin/announcements", tok_adm, {"title": "Draft", "content": "Hidden", "status": "DRAFT"})
        assert st == 201
        st, live_ann = _http("POST", f"{base_url}/api/admin/announcements", tok_adm, {"title": "Live", "content": "Public", "status": "PUBLISHED"})
        assert st == 201
        ann_id = live_ann["announcement"]["id"]
        await asyncio.sleep(0.2)
        assert any(n == "admin:announcement_updated" and d["announcement"]["title"] == "Live" for n, d in ev_s1)
        assert not any(n == "admin:announcement_updated" and d["announcement"].get("title") == "Draft" for n, d in ev_s1)

        ev_s1.clear()
        st, _ = _http("PATCH", f"{base_url}/api/admin/announcements/{ann_id}", tok_adm, {"title": "Secret Draft Edit", "status": "DRAFT"})
        assert st == 200
        await asyncio.sleep(0.2)
        assert any(n == "admin:announcement_updated" and d["announcement"]["id"] == ann_id and d["announcement"]["status"] == "DRAFT" and "content" not in d["announcement"] for n, d in ev_s1)
        assert any(n == "admin:announcement_updated" and d["announcement"]["id"] == ann_id and d["announcement"].get("title") == "Secret Draft Edit" for n, d in ev_adm)

        st, ca = _http("POST", f"{base_url}/api/communities/{comm_id}/announcements", tok_adm, {"title": "Club Notice", "content": "Meeting at 5pm"})
        assert st == 201
        await asyncio.sleep(0.2)
        assert any(n == "post:created" and d["post"]["id"] == ca["announcement"]["id"] for n, d in ev_s2)
        assert not any(n == "post:created" and d["post"]["id"] == ca["announcement"]["id"] for n, d in ev_s3)

        # 8. Reconnect restores session cleanly
        await c_s1.disconnect()
        await c_s1.connect(base_url, auth={"token": tok_s1}, transports=["polling", "websocket"], headers=headers, wait_timeout=5)
        assert c_s1.connected

        # 9. For You page 2 omits highlights while page 1 returns them
        st, fy1 = _http("GET", f"{base_url}/api/posts?page=1&limit=20&filter=for_you", tok_s1)
        assert st == 200
        assert "highlights" in fy1
        st, fy2 = _http("GET", f"{base_url}/api/posts?page=2&limit=20&filter=for_you", tok_s1)
        assert st == 200
        assert fy2.get("highlights") == []
    finally:
        for c in (c_s1, c_s2, c_s3, c_adm):
            if c.connected:
                await c.disconnect()
        server.should_exit = True
        thread.join(timeout=3)
        fastapi_app.dependency_overrides.clear()
        invalidate_moderation_keyword_cache()
        engine.dispose()


@pytest.mark.anyio
async def test_incomplete_onboarding_rejects_protected_and_socket_then_recovers(tmp_path: Path, monkeypatch):
    db_file = tmp_path / "rt_onboard.db"
    db_url = f"sqlite:///{db_file}"
    monkeypatch.setenv("DATABASE_URL", db_url)
    monkeypatch.setenv("DIRECT_URL", db_url)
    monkeypatch.setenv("ENVIRONMENT", "test")
    monkeypatch.setenv("FRONTEND_URL", "http://localhost:5173")

    engine = create_engine(db_url, connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)

    def _override_db():
        db = SessionLocal()
        try:
            yield db
        finally:
            db.close()

    import app.database.session as db_session_mod
    monkeypatch.setattr(db_session_mod, "get_session_factory", lambda: SessionLocal)
    import app.integrations.realtime.socketio_server as sio_mod
    monkeypatch.setattr(sio_mod, "get_session_factory", lambda: SessionLocal)
    fastapi_app.dependency_overrides[get_db] = _override_db
    with SessionLocal() as db:
        u = User(
            id="u-new-onb",
            email="newonb@srmap.edu.in",
            displayName="New Student",
            handle="newonb",
            role=UserRole.STUDENT,
            onboardingCompleted=False,
        )
        db.add(u)
        db.commit()

    tok = sign_auth_token("u-new-onb", UserRole.STUDENT)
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

    headers = {"Origin": "http://localhost:5173"}
    c_new = socketio.AsyncClient()
    try:
        # Before onboarding: protected APIs return 403 and Socket.IO rejects connection
        for path in ("/api/posts?page=1&limit=20&filter=for_you", "/api/communities", "/api/users/notifications"):
            st, _ = _http("GET", f"{base_url}{path}", tok)
            assert st == 403
        with pytest.raises(Exception):
            await c_new.connect(base_url, auth={"token": tok}, transports=["polling", "websocket"], headers=headers, wait_timeout=3)
        assert not c_new.connected

        # Complete onboarding
        st, _ = _http(
            "POST",
            f"{base_url}/api/auth/onboarding",
            tok,
            {
                "collegeEmail": "newonb@srmap.edu.in",
                "registrationNumber": "AP24110019999",
                "officialName": "New Student",
                "displayName": "New Student",
                "dateOfBirth": "2004-05-12",
                "termsAccepted": True,
            },
        )
        assert st == 200

        # After onboarding: protected APIs return 200 and Socket.IO connects
        st, _ = _http("GET", f"{base_url}/api/posts?page=1&limit=20&filter=for_you", tok)
        assert st == 200
        await c_new.connect(base_url, auth={"token": tok}, transports=["polling", "websocket"], headers=headers, wait_timeout=5)
        assert c_new.connected
    finally:
        if c_new.connected:
            await c_new.disconnect()
        server.should_exit = True
        thread.join(timeout=3)
        fastapi_app.dependency_overrides.clear()
        engine.dispose()


@pytest.mark.anyio
async def test_delete_and_pink_slip_realtime_rollback_and_profile_pagination(tmp_path: Path, monkeypatch):
    from app.models import AuditLog, PinkSlip

    db_file = tmp_path / "rt_del_ps.db"
    db_url = f"sqlite:///{db_file}"
    monkeypatch.setenv("DATABASE_URL", db_url)
    monkeypatch.setenv("DIRECT_URL", db_url)
    monkeypatch.setenv("ENVIRONMENT", "test")
    monkeypatch.setenv("FRONTEND_URL", "http://localhost:5173")

    engine = create_engine(db_url, connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)

    def _override_db():
        db = SessionLocal()
        try:
            yield db
        finally:
            db.close()

    import app.database.session as db_session_mod
    monkeypatch.setattr(db_session_mod, "get_session_factory", lambda: SessionLocal)
    import app.integrations.realtime.socketio_server as sio_mod
    monkeypatch.setattr(sio_mod, "get_session_factory", lambda: SessionLocal)
    fastapi_app.dependency_overrides[get_db] = _override_db

    with SessionLocal() as db:
        stu = User(
            id="u-stu-1",
            email="stu1@srmap.edu.in",
            displayName="Student One",
            handle="stu1",
            role=UserRole.STUDENT,
            onboardingCompleted=True,
        )
        sup = User(
            id="u-sup-1",
            email="sup1@srmap.edu.in",
            displayName="Super Admin",
            handle="sup1",
            role=UserRole.SUPER_ADMIN,
            onboardingCompleted=True,
        )
        p1 = Post(id="p-keep-1", authorId="u-stu-1", category="General", content="Keep post 1")
        p2 = Post(id="p-keep-2", authorId="u-stu-1", category="General", content="Keep post 2")
        p3 = Post(id="p-del-3", authorId="u-stu-1", category="General", content="Bad post 3")
        rep = Report(
            id="rep-del-1",
            reporterId="u-sup-1",
            targetType="Post",
            targetId="p-del-3",
            snippet="Bad post 3",
            reason="Harassment",
            reportedUserId="u-stu-1",
        )
        db.add_all([stu, sup, p1, p2, p3, rep])
        db.commit()

    tok_stu = sign_auth_token("u-stu-1", UserRole.STUDENT)
    tok_sup = sign_auth_token("u-sup-1", UserRole.SUPER_ADMIN)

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

    headers = {"Origin": "http://localhost:5173"}
    c_stu = socketio.AsyncClient()
    deleted_events: list[dict] = []
    c_stu.on("post:deleted", lambda d: deleted_events.append(d))

    try:
        await c_stu.connect(base_url, auth={"token": tok_stu}, transports=["polling", "websocket"], headers=headers, wait_timeout=5)
        assert c_stu.connected

        # 1. Super Admin executes DELETE_AND_PINK_SLIP
        st, res = _http(
            "POST",
            f"{base_url}/api/admin/reports/rep-del-1/moderate",
            tok_sup,
            {"action": "DELETE_AND_PINK_SLIP", "reason": "Confirmed harassment violation"},
        )
        assert st == 200
        assert res["contentDeleted"] is True
        assert res["pinkSlip"]["slipNumber"] == 1
        assert res["report"]["status"] == "RESOLVED"
        await asyncio.sleep(0.25)
        assert any(ev.get("id") == "p-del-3" for ev in deleted_events)

        # 2. Deleted post is absent from feed and public profile, and retry returns 409
        st, feed = _http("GET", f"{base_url}/api/posts?page=1&limit=20&filter=latest", tok_stu)
        assert st == 200
        assert all(p["id"] != "p-del-3" for p in feed["posts"])

        st, prof1 = _http("GET", f"{base_url}/api/users/u-stu-1/public?page=1&limit=1", tok_sup)
        assert st == 200
        assert prof1["hasMore"] is True
        assert len(prof1["posts"]) == 1
        st, prof2 = _http("GET", f"{base_url}/api/users/u-stu-1/public?page=2&limit=1", tok_sup)
        assert st == 200
        assert prof2["hasMore"] is False
        assert all(p["id"] != "p-del-3" for p in prof1["posts"] + prof2["posts"])

        st, _ = _http(
            "POST",
            f"{base_url}/api/admin/reports/rep-del-1/moderate",
            tok_sup,
            {"action": "DELETE_AND_PINK_SLIP", "reason": "Duplicate retry"},
        )
        assert st == 409

        # 3. Rollback check: when student already has 3 active slips, DELETE_AND_PINK_SLIP rolls back post deletion
        with SessionLocal() as db:
            db.add_all([
                PinkSlip(id="ps-2", userId="u-stu-1", issuedById="u-sup-1", slipNumber=2, reason="Strike 2", status="ACTIVE", targetType="Post", targetId="p-keep-1", incidentKey="Post:p-keep-1"),
                PinkSlip(id="ps-3", userId="u-stu-1", issuedById="u-sup-1", slipNumber=3, reason="Strike 3", status="ACTIVE", targetType="Post", targetId="p-keep-2", incidentKey="Post:p-keep-2"),
                Report(id="rep-rollback", reporterId="u-sup-1", targetType="Post", targetId="p-keep-1", snippet="Keep post 1", reason="Fourth strike test", reportedUserId="u-stu-1"),
            ])
            db.commit()

        st, _ = _http(
            "POST",
            f"{base_url}/api/admin/reports/rep-rollback/moderate",
            tok_sup,
            {"action": "DELETE_AND_PINK_SLIP", "reason": "Should roll back"},
        )
        assert st == 409
        with SessionLocal() as db:
            kept = db.query(Post).filter(Post.id == "p-keep-1").first()
            rep_rb = db.query(Report).filter(Report.id == "rep-rollback").first()
            assert kept is not None and kept.moderationStatus.value == "PUBLISHED"
            assert rep_rb is not None and rep_rb.status == ReportStatus.PENDING
            assert db.query(AuditLog).filter(AuditLog.targetId == "p-del-3").count() >= 1
    finally:
        if c_stu.connected:
            await c_stu.disconnect()
        server.should_exit = True
        thread.join(timeout=3)
        fastapi_app.dependency_overrides.clear()
        engine.dispose()


@pytest.mark.anyio
async def test_avatar_sync_self_report_block_and_feed_tab_switching(tmp_path: Path, monkeypatch):
    db_file = tmp_path / "rt_avatar_report_tabs.db"
    db_url = f"sqlite:///{db_file}"
    monkeypatch.setenv("DATABASE_URL", db_url)
    monkeypatch.setenv("DIRECT_URL", db_url)
    monkeypatch.setenv("ENVIRONMENT", "test")
    monkeypatch.setenv("FRONTEND_URL", "http://localhost:5173")

    engine = create_engine(db_url, connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)

    def _override_db():
        db = SessionLocal()
        try:
            yield db
        finally:
            db.close()

    import app.database.session as db_session_mod
    monkeypatch.setattr(db_session_mod, "get_session_factory", lambda: SessionLocal)
    import app.integrations.realtime.socketio_server as sio_mod
    monkeypatch.setattr(sio_mod, "get_session_factory", lambda: SessionLocal)
    fastapi_app.dependency_overrides[get_db] = _override_db

    with SessionLocal() as db:
        u1 = User(
            id="u-av-1",
            email="av1@srmap.edu.in",
            displayName="Avatar One",
            handle="av1",
            avatarId="avatar_01",
            role=UserRole.STUDENT,
            onboardingCompleted=True,
        )
        u2 = User(
            id="u-av-2",
            email="av2@srmap.edu.in",
            displayName="Avatar Two",
            handle="av2",
            avatarId="avatar_02",
            role=UserRole.STUDENT,
            onboardingCompleted=True,
        )
        p1 = Post(id="p-av-1", authorId="u-av-1", category="General", content="Post with old avatar")
        p2 = Post(id="p-av-2", authorId="u-av-2", category="General", content="Second general post")
        db.add_all([u1, u2, p1, p2])
        db.commit()

    tok1 = sign_auth_token("u-av-1", UserRole.STUDENT)
    tok2 = sign_auth_token("u-av-2", UserRole.STUDENT)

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

    headers = {"Origin": "http://localhost:5173"}
    c2 = socketio.AsyncClient()
    profile_events: list[dict] = []
    c2.on("user:profile_updated", lambda d: profile_events.append(d))

    try:
        await c2.connect(base_url, auth={"token": tok2}, transports=["polling", "websocket"], headers=headers, wait_timeout=5)
        assert c2.connected

        # 1. Avatar update emits user:profile_updated and updates old posts on fetch
        st, upd = _http("PATCH", f"{base_url}/api/users/me", tok1, {"avatarId": "avatar_05"})
        assert st == 200
        assert upd["user"]["avatarId"] == "avatar_05"
        await asyncio.sleep(0.25)
        assert any(ev.get("user", {}).get("id") == "u-av-1" and ev["user"]["avatarId"] == "avatar_05" for ev in profile_events)

        st, latest = _http("GET", f"{base_url}/api/posts?page=1&limit=20&filter=latest", tok2)
        assert st == 200
        old_post = next(p for p in latest["posts"] if p["id"] == "p-av-1")
        assert old_post["author"]["avatarId"] == "avatar_05"

        # 2. Self-report rejection (both /api/posts/{id}/report and /api/reports) vs other-user report
        st, _ = _http("POST", f"{base_url}/api/posts/p-av-1/report", tok1, {"reason": "Self report test"})
        assert st == 403
        st, _ = _http("POST", f"{base_url}/api/reports", tok1, {"targetType": "Post", "targetId": "p-av-1", "reason": "Self report test"})
        assert st == 403
        st, _ = _http("POST", f"{base_url}/api/posts/p-av-1/report", tok2, {"reason": "Valid report from other student"})
        assert st == 201

        # 3. Feed tab-switching sequence: for_you -> latest -> opinions -> for_you
        st, fy1 = _http("GET", f"{base_url}/api/posts?page=1&limit=20&filter=for_you", tok2)
        assert st == 200 and len(fy1["posts"]) == 2
        st, lt = _http("GET", f"{base_url}/api/posts?page=1&limit=20&filter=latest", tok2)
        assert st == 200 and len(lt["posts"]) == 2
        st, op = _http("GET", f"{base_url}/api/posts?page=1&limit=20&filter=opinions", tok2)
        assert st == 200 and len(op["posts"]) == 0
        st, fy2 = _http("GET", f"{base_url}/api/posts?page=1&limit=20&filter=for_you", tok2)
        assert st == 200 and len(fy2["posts"]) == 2
    finally:
        if c2.connected:
            await c2.disconnect()
        server.should_exit = True
        thread.join(timeout=3)
        fastapi_app.dependency_overrides.clear()
        engine.dispose()
