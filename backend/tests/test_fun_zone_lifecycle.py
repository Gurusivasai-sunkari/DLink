"""Tests for single-live and scheduled auto-activation of QOTD and Campus Battles."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from app.api.routes.admin import (
    ScheduleFunZoneRequest,
    activate_fun_zone_battle,
    activate_fun_zone_qotd,
    list_fun_zone_queue,
    schedule_fun_zone_battle,
    schedule_fun_zone_qotd,
)
from app.database.session import Base
from app.models import CampusBattle, DailyQuestion, User, UserRole
from app.security.jwt import AuthPayload
from app.services.fun_zone_lifecycle import sync_scheduled_fun_zone


@pytest.fixture()
def db_session() -> Session:
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    SessionLocal = sessionmaker(bind=engine, autocommit=False, autoflush=False)
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


def _seed_super_admin(db: Session) -> AuthPayload:
    admin = User(
        id="sup-1",
        displayName="Super Admin",
        handle="super_admin",
        email="super@srmap.edu.in",
        role=UserRole.SUPER_ADMIN,
        onboardingCompleted=True,
    )
    db.add(admin)
    db.commit()
    return AuthPayload(user_id=admin.id, role=UserRole.SUPER_ADMIN)


def test_single_live_rule_moves_prior_live_battle_and_qotd_to_past(db_session: Session):
    auth = _seed_super_admin(db_session)
    q1 = DailyQuestion(id="q-1", prompt="First Q?", isActive=True, status="live")
    q2 = DailyQuestion(id="q-2", prompt="Second Q?", isActive=False, status="pending")
    b1 = CampusBattle(
        id="b-1", title="Battle 1", leftLabel="A1", rightLabel="B1", isActive=True, status="live"
    )
    b2 = CampusBattle(
        id="b-2", title="Battle 2", leftLabel="A2", rightLabel="B2", isActive=False, status="pending"
    )
    db_session.add_all([q1, q2, b1, b2])
    db_session.commit()

    activate_fun_zone_qotd("q-2", auth=auth, db=db_session)
    activate_fun_zone_battle("b-2", auth=auth, db=db_session)

    db_session.refresh(q1)
    db_session.refresh(q2)
    db_session.refresh(b1)
    db_session.refresh(b2)

    assert q1.isActive is False
    assert q1.status == "past"
    assert q1.endedAt is not None
    assert q2.isActive is True
    assert q2.status == "live"
    assert q2.wentLiveAt is not None

    assert b1.isActive is False
    assert b1.status == "past"
    assert b1.endedAt is not None
    assert b2.isActive is True
    assert b2.status == "live"
    assert b2.wentLiveAt is not None


def test_scheduled_items_auto_activate_on_get_when_due(db_session: Session):
    auth = _seed_super_admin(db_session)
    q_live = DailyQuestion(id="q-live", prompt="Old Live", isActive=True, status="live")
    q_sched = DailyQuestion(id="q-sched", prompt="Scheduled Next", isActive=False, status="pending")
    b_live = CampusBattle(
        id="b-live", title="Old", leftLabel="X", rightLabel="Y", isActive=True, status="live"
    )
    b_sched = CampusBattle(
        id="b-sched", title="Next", leftLabel="M", rightLabel="N", isActive=False, status="pending"
    )
    db_session.add_all([q_live, q_sched, b_live, b_sched])
    db_session.commit()

    # Schedule in the past (already due)
    due_iso = (datetime.now(timezone.utc) - timedelta(minutes=5)).isoformat()
    schedule_fun_zone_qotd("q-sched", ScheduleFunZoneRequest(scheduledAt=due_iso), auth=auth, db=db_session)
    schedule_fun_zone_battle("b-sched", ScheduleFunZoneRequest(scheduledAt=due_iso), auth=auth, db=db_session)

    # Trigger GET queue read -> auto-promotes due scheduled items
    res = list_fun_zone_queue(db=db_session)
    q_map = {q["id"]: q for q in res["qotds"]}
    b_map = {b["id"]: b for b in res["battles"]}

    assert q_map["q-sched"]["status"] == "live"
    assert q_map["q-sched"]["isActive"] is True
    assert q_map["q-live"]["status"] == "past"
    assert q_map["q-live"]["isActive"] is False

    assert b_map["b-sched"]["status"] == "live"
    assert b_map["b-sched"]["isActive"] is True
    assert b_map["b-live"]["status"] == "past"
    assert b_map["b-live"]["isActive"] is False

    # Future schedule stays scheduled
    future_iso = (datetime.now(timezone.utc) + timedelta(hours=12)).isoformat()
    q_future = DailyQuestion(id="q-fut", prompt="Tomorrow", isActive=False, status="pending")
    db_session.add(q_future)
    db_session.commit()
    schedule_fun_zone_qotd("q-fut", ScheduleFunZoneRequest(scheduledAt=future_iso), auth=auth, db=db_session)
    sync_scheduled_fun_zone(db_session)
    db_session.refresh(q_future)
    assert q_future.status == "scheduled"
    assert q_future.isActive is False
