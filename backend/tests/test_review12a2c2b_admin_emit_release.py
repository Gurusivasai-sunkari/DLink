"""REVIEW-12A.2C.2B T01: Assert moderate_report releases DB connection before realtime emits."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base, get_db
from app.main import fastapi_app as app
from app.models import ModerationStatus, Post, Report, ReportStatus, User, UserRole, UserSession
from app.security.jwt import sign_auth_token


def test_t01_moderate_report_releases_db_before_realtime_emits() -> None:
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    SL = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    active = {"leases": 0}

    @event.listens_for(engine, "checkout")
    def _co(c, r, p): active["leases"] += 1

    @event.listens_for(engine, "checkin")
    def _ci(c, r): active["leases"] = max(0, active["leases"] - 1)

    now = datetime.now(timezone.utc)
    s0 = SL()
    adm = User(id="t1_adm", registrationNumber="22T1AD", email="t1_adm@gmail.com", displayName="ADM", handle="t1_adm", department="ADM", year="4th", role=UserRole.ADMIN, onboardingCompleted=True)
    stu = User(id="t1_stu", registrationNumber="22T1ST", email="t1_stu@gmail.com", displayName="STU", handle="t1_stu", department="CSE", year="3rd", role=UserRole.STUDENT, onboardingCompleted=True)
    s0.add_all([adm, stu]); s0.flush()
    s0.add(UserSession(id="ts1_adm", userId=adm.id, expiresAt=now + timedelta(days=1)))
    s0.add(Post(id="t1_p", authorId=stu.id, category="general", content="T1", moderationStatus=ModerationStatus.PUBLISHED))
    s0.add(Report(id="t1_r", reporterId=stu.id, targetType="Post", targetId="t1_p", snippet="Snip", reason="Spam", status=ReportStatus.PENDING))
    s0.commit()
    hdr = {"Authorization": f"Bearer {sign_auth_token(adm.id, adm.role, session_id='ts1_adm')}"}
    s0.close()

    def _override_db():
        s = SL()
        try: yield s
        finally: s.close()

    old_ov = dict(app.dependency_overrides)
    app.dependency_overrides[get_db] = _override_db
    client = TestClient(app)
    seen = []
    try:
        def _hook(*a, **kw):
            seen.append(active["leases"])

        with patch("app.api.routes.admin.emit_realtime_sync", side_effect=_hook):
            r = client.post("/api/admin/reports/t1_r/moderate", json={"action": "DISMISS", "reason": "OK"}, headers=hdr)
        assert r.status_code == 200, r.text
        assert len(seen) >= 2
        assert all(v == 0 for v in seen), f"DB connection held during moderate_report emit: {seen}"
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(old_ov)
        engine.dispose()
