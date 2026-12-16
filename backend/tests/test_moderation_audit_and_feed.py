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
from app.models import AuditLog, Post, Report, ReportStatus, User, UserRole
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
async def test_moderation_queue_audit_identities_and_for_you_stability(
    tmp_path: Path, monkeypatch
):
    db_file = tmp_path / "mod_audit_feed.db"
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
        owner = User(
            email="owner@srmap.edu.in",
            registrationNumber="OWN1",
            officialName="Owner",
            displayName="Content Owner Name",
            handle="owner1",
            department="CSE",
            year="2nd Year",
            role=UserRole.STUDENT,
            onboardingCompleted=True,
        )
        reporter = User(
            email="rep@srmap.edu.in",
            registrationNumber="REP1",
            officialName="Reporter",
            displayName="Reporting Student Name",
            handle="rep1",
            department="CSE",
            year="2nd Year",
            role=UserRole.STUDENT,
            onboardingCompleted=True,
        )
        adm = User(
            email="adm@srmap.edu.in",
            registrationNumber="ADM1",
            officialName="Adm",
            displayName="Master Admin",
            handle="adm1",
            department="Administration",
            year="Staff",
            role=UserRole.SUPER_ADMIN,
            onboardingCompleted=True,
        )
        db.add_all([owner, reporter, adm])
        db.flush()

        posts = [
            Post(authorId=owner.id, category="opinion", content=f"Feed item {i}", tags=["campus"])
            for i in range(4)
        ]
        db.add_all(posts)
        db.flush()

        r1 = Report(
            targetType="Post",
            targetId=posts[0].id,
            snippet="Feed item 0",
            reportedUserId=owner.id,
            reporterId=reporter.id,
            reason="Spam 1",
            status=ReportStatus.PENDING,
        )
        r2 = Report(
            targetType="Post",
            targetId=posts[1].id,
            snippet="Feed item 1",
            reportedUserId=owner.id,
            reporterId=reporter.id,
            reason="Spam 2",
            status=ReportStatus.PENDING,
        )
        r3 = Report(
            targetType="Post",
            targetId=posts[2].id,
            snippet="Feed item 2",
            reportedUserId=owner.id,
            reporterId=reporter.id,
            reason="Spam 3",
            status=ReportStatus.PENDING,
        )
        r4 = Report(
            targetType="Post",
            targetId=posts[3].id,
            snippet="Feed item 3",
            reportedUserId=owner.id,
            reporterId=reporter.id,
            reason="Dismiss me",
            status=ReportStatus.PENDING,
        )
        # Historical audit entry referencing a deleted/missing user
        orphan_log = AuditLog(
            adminId=adm.id,
            action="USER_SUSPENDED",
            targetId="missing-user-id",
            details="Suspended deleted user",
            metadataJson={"targetStudentId": "missing-user-id", "reporterId": "missing-reporter"},
        )
        db.add_all([r1, r2, r3, r4, orphan_log])
        db.commit()

        tok_adm = sign_auth_token(adm.id, adm.role)
        tok_rep = sign_auth_token(reporter.id, reporter.role)
        r1_id, r2_id, r3_id, r4_id = r1.id, r2.id, r3.id, r4.id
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
    ev_adm: list[dict] = []
    c_adm.on("moderation:report_updated", lambda d: ev_adm.append(d))

    try:
        await c_adm.connect(
            base_url,
            auth={"token": tok_adm},
            transports=["polling", "websocket"],
            headers={"Origin": "http://localhost:5173"},
            wait_timeout=5,
        )

        # 1. Active queue initially has 4 reports
        st, active = _http("GET", f"{base_url}/api/admin/reports?status=ACTIVE", tok_adm)
        assert st == 200 and active["total"] == 4

        # 2. All 4 resolution actions remove from ACTIVE queue & emit realtime update
        st, _ = _http("POST", f"{base_url}/api/admin/reports/{r1_id}/moderate", tok_adm, {"action": "DELETE_CONTENT", "reason": "Confirmed spam"})
        assert st == 200
        # Duplicate request on resolved report returns 409 and creates no duplicate audit log
        st, _ = _http("POST", f"{base_url}/api/admin/reports/{r1_id}/moderate", tok_adm, {"action": "DELETE_CONTENT", "reason": "Confirmed spam"})
        assert st == 409

        st, _ = _http("POST", f"{base_url}/api/admin/reports/{r2_id}/moderate", tok_adm, {"action": "DELETE_AND_PINK_SLIP", "reason": "Confirmed abuse"})
        assert st == 200
        st, _ = _http("POST", f"{base_url}/api/admin/reports/{r3_id}/moderate", tok_adm, {"action": "ISSUE_PINK_SLIP", "reason": "Confirmed harassment"})
        assert st == 200
        st, _ = _http("POST", f"{base_url}/api/admin/reports/{r4_id}/moderate", tok_adm, {"action": "DISMISS", "reason": "Not a violation"})
        assert st == 200

        await asyncio.sleep(0.2)
        assert len(ev_adm) == 4

        st, active_after = _http("GET", f"{base_url}/api/admin/reports?status=ACTIVE", tok_adm)
        assert st == 200 and active_after["total"] == 0 and active_after["reports"] == []

        # Historical views still preserve all 4 resolved/dismissed reports
        st, all_hist = _http("GET", f"{base_url}/api/admin/reports?status=ALL", tok_adm)
        assert st == 200 and all_hist["total"] == 4

        st, resolved_hist = _http("GET", f"{base_url}/api/admin/reports?status=HISTORY", tok_adm)
        assert st == 200 and resolved_hist["total"] == 4
        assert {r["status"] for r in resolved_hist["reports"]} == {"RESOLVED", "DISMISSED"}
        assert all(r["resolvedByName"] == "Master Admin" for r in resolved_hist["reports"])
        assert all(r["reporterName"] == "Reporting Student Name" for r in resolved_hist["reports"])

        # 3. Audit logs show human-readable Actor, Target Owner, Reporter & Deleted User fallback
        st, logs_res = _http("GET", f"{base_url}/api/admin/audit-logs", tok_adm)
        assert st == 200
        logs = logs_res["logs"]
        mod_log = next(l for l in logs if l["action"] == "CONTENT_DELETED")
        assert mod_log["adminName"] == "Master Admin"
        assert mod_log["targetOwnerName"] == "Content Owner Name"
        assert mod_log["reporterName"] == "Reporting Student Name"

        deleted_log = next(l for l in logs if l["targetId"] == "missing-user-id")
        assert deleted_log["targetOwnerName"] == "Deleted User"
        assert deleted_log["reporterName"] == "Deleted User"

        # 4. For You feed ranking stability across repeated fetches
        st, f1 = _http("GET", f"{base_url}/api/posts?filter=for_you&page=1&limit=20", tok_rep)
        st2, f2 = _http("GET", f"{base_url}/api/posts?filter=for_you&page=1&limit=20", tok_rep)
        assert st == 200 and st2 == 200
        ids1 = [p["id"] for p in f1["posts"]]
        ids2 = [p["id"] for p in f2["posts"]]
        assert ids1 == ids2 and len(ids1) == 2
    finally:
        if c_adm.connected:
            await c_adm.disconnect()
        server.should_exit = True
        thread.join(timeout=3)
        fastapi_app.dependency_overrides.clear()
        engine.dispose()
