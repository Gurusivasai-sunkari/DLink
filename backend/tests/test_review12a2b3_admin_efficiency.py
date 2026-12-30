"""REVIEW-12A.2B.3 A08: Admin, Super Admin, Reports & Role DB efficiency tests."""
from __future__ import annotations

import json
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base, get_db
from app.main import fastapi_app as app
from app.models import (
    Community,
    CommunityCategory,
    ModerationStatus,
    Post,
    Report,
    ReportStatus,
    User,
    UserRole,
    UserSession,
)
from app.security.jwt import sign_auth_token

EVIDENCE_DIR = Path(r"D:\Programming\Dlink\review_closure\review12")


def _setup():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    db = SessionLocal()
    now = datetime.now(timezone.utc)
    sa = User(id="u_sa", registrationNumber="22SA001", email="sa@gmail.com", displayName="Super Admin", handle="sa_1", department="ADM", year="4th", role=UserRole.SUPER_ADMIN, onboardingCompleted=True)
    adm = User(id="u_adm", registrationNumber="22AD001", email="adm@gmail.com", displayName="Admin One", handle="adm_1", department="ADM", year="4th", role=UserRole.ADMIN, onboardingCompleted=True)
    stu = User(id="u_stu", registrationNumber="22ST001", email="stu@gmail.com", displayName="Regular Student", handle="stu_1", department="CSE", year="2nd", role=UserRole.STUDENT, onboardingCompleted=True)
    db.add_all([sa, adm, stu])
    db.flush()
    for uid in ("u_sa", "u_adm", "u_stu"):
        db.add(UserSession(id=f"sess_{uid}", userId=uid, expiresAt=now + timedelta(days=1)))
    db.commit()

    stmts: list[str] = []
    pool = {"checkouts": 0, "checkins": 0, "holdMs": 0.0, "_t": None}

    @event.listens_for(engine, "before_cursor_execute")
    def _before(conn, cursor, statement, params, ctx, many):
        stmts.append(statement.strip().splitlines()[0][:120])

    @event.listens_for(engine, "checkout")
    def _co(c, r, p):
        pool["checkouts"] += 1
        pool["_t"] = time.perf_counter()

    @event.listens_for(engine, "checkin")
    def _ci(c, r):
        pool["checkins"] += 1
        if pool["_t"] is not None:
            pool["holdMs"] += (time.perf_counter() - pool["_t"]) * 1000.0
            pool["_t"] = None

    def _override_db():
        s = SessionLocal()
        try:
            yield s
        finally:
            s.close()

    old_ov = dict(app.dependency_overrides)
    app.dependency_overrides[get_db] = _override_db
    client = TestClient(app)
    hdr = lambda u: {"Authorization": f"Bearer {sign_auth_token(u.id, u.role, session_id=f'sess_{u.id}')}"}
    headers = {"sa": hdr(sa), "adm": hdr(adm), "stu": hdr(stu)}

    def cleanup():
        app.dependency_overrides.clear()
        app.dependency_overrides.update(old_ov)
        db.close()
        engine.dispose()

    return client, db, sa, adm, stu, headers, stmts, pool, cleanup


def test_a02_overview_single_query_parity() -> None:
    """GET /api/admin/overview MUST run 1 auth + 1 scalar-subquery SELECT (<= 2 SQL total)."""
    client, db, _sa, _adm, stu, headers, stmts, pool, cleanup = _setup()
    try:
        db.add(Post(id="p_pend", authorId=stu.id, category="general", content="Pending", moderationStatus=ModerationStatus.PENDING_REVIEW))
        db.add(Report(id="rep_1", reporterId=stu.id, targetType="Post", targetId="p_pend", snippet="Pend", reason="Spam", status=ReportStatus.PENDING))
        db.commit()
        stmts.clear(); pool.update(checkouts=0, checkins=0, holdMs=0.0)
        r = client.get("/api/admin/overview", headers=headers["adm"])
        assert r.status_code == 200
        body = r.json()
        assert body["studentCount"] == 1
        assert body["pendingReports"] == 1
        assert body["pendingPosts"] == 1
        assert len(stmts) <= 2, f"Expected <=2 SQL for overview, got {len(stmts)}: {stmts}"
        assert pool["checkouts"] == 1 and pool["checkins"] == 1
    finally:
        cleanup()


def test_a03_students_directory_constant_sql_scaling() -> None:
    """GET /api/admin/students MUST stay O(1) SQL across 10, 100, and 500 students."""
    client, db, _sa, _adm, _stu, headers, stmts, pool, cleanup = _setup()
    try:
        counts = {}
        created = 0
        for target in (10, 100, 500):
            batch = []
            while created < target:
                batch.append(User(
                    id=f"sd_{created:04d}", registrationNumber=f"22SD{created:04d}",
                    email=f"sd{created}@gmail.com", displayName=f"Student {created}",
                    handle=f"sd_{created}", department="CSE", year="2nd",
                    role=UserRole.STUDENT, onboardingCompleted=True,
                ))
                created += 1
            db.bulk_save_objects(batch)
            db.commit()
            stmts.clear(); pool.update(checkouts=0, checkins=0, holdMs=0.0)
            r = client.get("/api/admin/students?page=1&pageSize=20", headers=headers["adm"])
            assert r.status_code == 200
            assert len(r.json()["students"]) == min(20, target + 3)
            counts[target] = len(stmts)
            assert pool["checkouts"] == 1 and pool["checkins"] == 1
        assert counts[500] == counts[100] == counts[10], f"Students directory scaled: {counts}"
    finally:
        cleanup()


def test_a04_reports_constant_sql_scaling_and_no_redundant_reporter_select() -> None:
    """GET /api/admin/reports MUST stay O(1) SQL across 1, 10, 50, and 100 reports
    with zero redundant selectinload(Report.reporter) query and exact reporterName."""
    client, db, _sa, _adm, stu, headers, stmts, pool, cleanup = _setup()
    try:
        db.add(Community(id="comm_rep_a", name="Rep Club", description="D", category=CommunityCategory.CLUB, visibility="PUBLIC", isActive=True, isArchived=False))
        db.commit()
        counts, holds = {}, {}
        created = 0
        for target in (1, 10, 50, 100):
            batch = []
            while created < target:
                batch.append(Report(
                    id=f"ra_{created:04d}", reporterId=stu.id, reportedUserId=stu.id,
                    communityId="comm_rep_a", targetType="Post", targetId=f"px_{created}",
                    snippet="Snippet", reason="Reason", status=ReportStatus.PENDING,
                ))
                created += 1
            db.bulk_save_objects(batch)
            db.commit()
            stmts.clear(); pool.update(checkouts=0, checkins=0, holdMs=0.0)
            r = client.get("/api/admin/reports?page=1&pageSize=25", headers=headers["adm"])
            assert r.status_code == 200
            reps = r.json()["reports"]
            assert len(reps) == min(25, target)
            assert all(x["reporterName"] == "Regular Student" for x in reps)
            assert all(x["communityName"] == "Rep Club" for x in reps)
            counts[target] = len(stmts)
            holds[target] = round(pool["holdMs"], 3)
            assert pool["checkouts"] == 1 and pool["checkins"] == 1
        assert counts[100] == counts[50] == counts[10] == counts[1], f"Reports scaled: {counts}"
        EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)
        with open(EVIDENCE_DIR / "REVIEW_12A2B3_CONNECTION_DURATION.json", "w", encoding="utf-8") as f:
            json.dump({"generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "reportsHoldMs": holds, "reportsSql": counts}, f, indent=2)
    finally:
        cleanup()


def test_a06_role_enforcement_student_admin_superadmin() -> None:
    """Only SUPER_ADMIN may suspend; ADMIN and STUDENT are denied (403)."""
    client, _db, _sa, _adm, stu, headers, _stmts, _pool, cleanup = _setup()
    try:
        assert client.get("/api/admin/overview", headers=headers["stu"]).status_code == 403
        assert client.patch(f"/api/admin/students/{stu.id}/suspend", json={"suspend": True, "reason": "Policy test"}, headers=headers["adm"]).status_code == 403
        r_ok = client.patch(f"/api/admin/students/{stu.id}/suspend", json={"suspend": True, "reason": "Policy test"}, headers=headers["sa"])
        assert r_ok.status_code == 200, r_ok.text
    finally:
        cleanup()
