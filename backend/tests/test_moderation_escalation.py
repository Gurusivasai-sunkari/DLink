"""Permanent regression tests for 3rd Pink Slip escalation delivery and authorization."""

from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base, get_db
from app.main import fastapi_app
from app.models import AuditLog, Notification, PinkSlip, User, UserRole
from app.security.jwt import sign_auth_token


@pytest.fixture()
def esc_env():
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
            student = User(
                email="escstud@srmap.edu.in",
                registrationNumber="AP22110099001",
                displayName="Esc Student",
                handle="@escstud",
                role=UserRole.STUDENT,
                onboardingCompleted=True,
            )
            admin = User(
                email="escadmin@srmap.edu.in",
                registrationNumber="DLINK-ESC-ADMIN",
                displayName="Esc Admin",
                handle="@escadmin",
                role=UserRole.ADMIN,
                onboardingCompleted=True,
            )
            sa_active = User(
                email="escsa@srmap.edu.in",
                registrationNumber="DLINK-ESC-SA",
                displayName="Esc SuperAdmin",
                handle="@escsa",
                role=UserRole.SUPER_ADMIN,
                onboardingCompleted=True,
            )
            sa_suspended = User(
                email="escsasusp@srmap.edu.in",
                registrationNumber="DLINK-ESC-SA2",
                displayName="Suspended SA",
                handle="@escsa2",
                role=UserRole.SUPER_ADMIN,
                isSuspended=True,
                onboardingCompleted=True,
            )
            db.add_all([student, admin, sa_active, sa_suspended])
            db.commit()
            for u in (student, admin, sa_active, sa_suspended):
                db.refresh(u)
            yield TestingSession, {
                "student_id": student.id,
                "admin_id": admin.id,
                "sa_id": sa_active.id,
                "sa_susp_id": sa_suspended.id,
                "admin_token": sign_auth_token(admin.id, admin.role),
                "sa_token": sign_auth_token(sa_active.id, sa_active.role),
            }
    finally:
        fastapi_app.dependency_overrides.clear()
        engine.dispose()


def test_third_pink_slip_delivers_escalation_to_active_super_admins_without_auto_suspend(
    esc_env, monkeypatch: pytest.MonkeyPatch
):
    TestingSession, ids = esc_env
    emitted: list[tuple[str, dict, list[str] | None]] = []

    def _fake_emit(event: str, payload: dict, *, room: str | None = None, rooms=None):
        target_rooms = list(rooms) if rooms is not None else ([room] if room else [])
        emitted.append((event, payload, target_rooms))

    monkeypatch.setattr("app.api.routes.admin.emit_realtime_sync", _fake_emit)

    client = TestClient(fastapi_app)
    admin_headers = {"Authorization": f"Bearer {ids['admin_token']}"}
    sa_headers = {"Authorization": f"Bearer {ids['sa_token']}"}

    # 1st and 2nd Pink Slips do not escalate
    for i in (1, 2):
        r = client.post(
            "/api/admin/pink-slips",
            headers=admin_headers,
            json={"userId": ids["student_id"], "reason": f"Violation #{i}"},
        )
        assert r.status_code == 201
        assert r.json()["escalatedToSuperAdmin"] is False

    # 3rd Pink Slip triggers escalation notification + audit log, without auto-suspending
    emitted.clear()
    r3 = client.post(
        "/api/admin/pink-slips",
        headers=admin_headers,
        json={"userId": ids["student_id"], "reason": "Violation #3"},
    )
    assert r3.status_code == 201
    assert r3.json()["escalatedToSuperAdmin"] is True

    # Verify realtime delivery ONLY to student + active SUPER_ADMIN (never suspended SA or admin)
    notif_events = [e for e in emitted if e[0] == "notification:created"]
    notif_rooms = {room for _, _, rooms in notif_events for room in rooms}
    assert f"user:{ids['sa_id']}" in notif_rooms
    assert f"user:{ids['student_id']}" in notif_rooms
    assert f"user:{ids['sa_susp_id']}" not in notif_rooms
    assert f"user:{ids['admin_id']}" not in notif_rooms

    # Verify 4th Pink Slip is rejected (409) and Admin cannot suspend
    r4 = client.post(
        "/api/admin/pink-slips",
        headers=admin_headers,
        json={"userId": ids["student_id"], "reason": "Violation #4"},
    )
    assert r4.status_code == 409

    susp_by_admin = client.patch(
        f"/api/admin/students/{ids['student_id']}/suspend",
        headers=admin_headers,
        json={"suspend": True, "reason": "Unauthorized attempt"},
    )
    assert susp_by_admin.status_code == 403

    with TestingSession() as db:
        student = db.query(User).filter(User.id == ids["student_id"]).first()
        assert student.strikeCount == 3
        assert student.isSuspended is False
        assert db.query(AuditLog).filter(AuditLog.action == "PINK_SLIP_3_ESCALATION_TRIGGERED").count() == 1
        assert db.query(Notification).filter(
            Notification.userId == ids["sa_id"],
            Notification.category == "moderation_escalation",
        ).count() == 1

    # Super Admin reverses 1 slip -> strikeCount recalculates to 2
    slip_id = r3.json()["pinkSlip"]["id"]
    rev = client.post(
        f"/api/admin/pink-slips/{slip_id}/reverse",
        headers=sa_headers,
        json={"reason": "Reversing third slip after review"},
    )
    assert rev.status_code == 200
    with TestingSession() as db:
        student = db.query(User).filter(User.id == ids["student_id"]).first()
        assert student.strikeCount == 2
