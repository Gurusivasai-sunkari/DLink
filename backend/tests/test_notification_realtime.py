"""Permanent regression tests for cross-device notification sync and race boundaries."""

from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base, get_db
from app.main import fastapi_app
from app.models import Notification, User, UserRole
from app.security.jwt import sign_auth_token


@pytest.fixture()
def notif_env():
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
            u1 = User(
                email="nuser1@srmap.edu.in",
                displayName="Notif User 1",
                handle="@nuser1",
                role=UserRole.STUDENT,
                onboardingCompleted=True,
            )
            u2 = User(
                email="nuser2@srmap.edu.in",
                displayName="Notif User 2",
                handle="@nuser2",
                role=UserRole.STUDENT,
                onboardingCompleted=True,
            )
            db.add_all([u1, u2])
            db.commit()
            db.refresh(u1)
            db.refresh(u2)
            yield TestingSession, u1.id, u2.id, sign_auth_token(u1.id, u1.role)
    finally:
        fastapi_app.dependency_overrides.clear()
        engine.dispose()


def test_notification_read_delete_and_bulk_emit_to_private_user_room_only(
    notif_env, monkeypatch: pytest.MonkeyPatch
):
    TestingSession, u1_id, u2_id, token = notif_env
    emitted: list[tuple[str, dict, tuple[str, ...]]] = []

    def _fake_emit(event: str, payload: dict, *, rooms: list[str] | tuple[str, ...]):
        emitted.append((event, payload, tuple(rooms)))

    monkeypatch.setattr("app.api.routes.users.emit_realtime_sync", _fake_emit)

    with TestingSession() as db:
        n1 = Notification(userId=u1_id, category="moderation", title="N1", body="Body 1")
        n2 = Notification(userId=u1_id, category="moderation", title="N2", body="Body 2")
        n3 = Notification(userId=u1_id, category="moderation", title="N3", body="Body 3")
        other = Notification(userId=u2_id, category="moderation", title="Other", body="Private")
        db.add_all([n1, n2, n3, other])
        db.commit()
        n1_id, n2_id, n3_id, other_id = n1.id, n2.id, n3.id, other.id

    client = TestClient(fastapi_app)
    headers = {"Authorization": f"Bearer {token}"}

    # 1. Single read emits notification:read only to user:{u1_id} with minimal payload
    r = client.patch(f"/api/users/notifications/{n1_id}/read", headers=headers)
    assert r.status_code == 200
    assert r.json()["notificationIds"] == [n1_id]
    assert emitted[-1] == ("notification:read", {"notificationIds": [n1_id], "bulk": False}, (f"user:{u1_id}",))
    assert "body" not in emitted[-1][1]

    # 2. Mark all read emits only remaining unread IDs (n2, n3)
    r = client.post("/api/users/notifications/read-all", headers=headers)
    assert r.status_code == 200
    assert set(r.json()["notificationIds"]) == {n2_id, n3_id}
    assert emitted[-1][0] == "notification:read"
    assert emitted[-1][1]["bulk"] is True
    assert set(emitted[-1][1]["notificationIds"]) == {n2_id, n3_id}
    assert emitted[-1][2] == (f"user:{u1_id}",)

    # 3. Empty bulk read-all emits nothing
    count_before = len(emitted)
    r_empty = client.post("/api/users/notifications/read-all", headers=headers)
    assert r_empty.status_code == 200
    assert r_empty.json()["notificationIds"] == []
    assert len(emitted) == count_before

    # 4. Single delete emits notification:deleted
    r = client.delete(f"/api/users/notifications/{n1_id}", headers=headers)
    assert r.status_code == 200
    assert r.json()["notificationIds"] == [n1_id]
    assert emitted[-1] == ("notification:deleted", {"notificationIds": [n1_id], "bulk": False}, (f"user:{u1_id}",))

    # 5. Clear all emits remaining deleted IDs and never touches u2's notification
    r = client.delete("/api/users/notifications", headers=headers)
    assert r.status_code == 200
    assert set(r.json()["notificationIds"]) == {n2_id, n3_id}
    assert emitted[-1][0] == "notification:deleted"
    assert emitted[-1][1]["bulk"] is True

    # 6. Empty clear-all emits nothing
    count_before = len(emitted)
    r_empty_del = client.delete("/api/users/notifications", headers=headers)
    assert r_empty_del.status_code == 200
    assert r_empty_del.json()["notificationIds"] == []
    assert len(emitted) == count_before

    with TestingSession() as db:
        assert db.query(Notification).filter(Notification.userId == u1_id).count() == 0
        assert db.query(Notification).filter(Notification.id == other_id).count() == 1


def test_large_notification_collection_batches_sql_and_truncates_socket_payload(
    notif_env, monkeypatch: pytest.MonkeyPatch
):
    TestingSession, u1_id, _u2_id, token = notif_env
    emitted: list[tuple[str, dict, tuple[str, ...]]] = []

    def _fake_emit(event: str, payload: dict, *, rooms: list[str] | tuple[str, ...]):
        emitted.append((event, payload, tuple(rooms)))

    monkeypatch.setattr("app.api.routes.users.emit_realtime_sync", _fake_emit)

    with TestingSession() as db:
        db.add_all([
            Notification(userId=u1_id, category="moderation", title=f"N{i}", body="Body")
            for i in range(620)
        ])
        db.commit()

    client = TestClient(fastapi_app)
    headers = {"Authorization": f"Bearer {token}"}

    r_read = client.post("/api/users/notifications/read-all", headers=headers)
    assert r_read.status_code == 200
    assert len(r_read.json()["notificationIds"]) == 620
    ev_name, ev_payload, ev_rooms = emitted[-1]
    assert ev_name == "notification:read"
    assert ev_rooms == (f"user:{u1_id}",)
    assert ev_payload["bulk"] is True and ev_payload["truncated"] is True
    assert isinstance(ev_payload.get("committedAt"), str) and ev_payload["committedAt"]

    r_del = client.delete("/api/users/notifications", headers=headers)
    assert r_del.status_code == 200
    assert len(r_del.json()["notificationIds"]) == 620
    ev_name, ev_payload, ev_rooms = emitted[-1]
    assert ev_name == "notification:deleted"
    assert ev_rooms == (f"user:{u1_id}",)
    assert ev_payload["bulk"] is True and ev_payload["truncated"] is True
    assert isinstance(ev_payload.get("committedAt"), str) and ev_payload["committedAt"]


def test_socket_emit_failure_does_not_reverse_committed_notification_mutation(
    notif_env, monkeypatch: pytest.MonkeyPatch
):
    TestingSession, u1_id, _u2_id, token = notif_env

    def _failing_emit(*args, **kwargs):
        raise RuntimeError("Socket transport down")

    monkeypatch.setattr("app.api.routes.users.emit_realtime_sync", _failing_emit)

    with TestingSession() as db:
        n = Notification(userId=u1_id, category="moderation", title="N1", body="Body 1")
        db.add(n)
        db.commit()
        nid = n.id

    client = TestClient(fastapi_app)
    r = client.patch(f"/api/users/notifications/{nid}/read", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 200

    with TestingSession() as db:
        row = db.query(Notification).filter(Notification.id == nid).first()
        assert row is not None and row.read is True
