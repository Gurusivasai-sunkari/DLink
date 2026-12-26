"""Single-live and scheduled auto-activation lifecycle helpers for QOTD & Campus Battles."""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy.orm import Session

from app.models import CampusBattle, DailyQuestion


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _sync_table_schedule(db: Session, model: type[DailyQuestion] | type[CampusBattle], now: datetime) -> bool:
    """Promote any due scheduled item (scheduledAt <= now) to live, moving prior live items to past."""
    due_items = (
        db.query(model)
        .filter(
            model.status == "scheduled",
            model.scheduledAt.is_not(None),
            model.scheduledAt <= now,
        )
        .order_by(model.scheduledAt.asc())
        .all()
    )
    if not due_items:
        return False

    winner = due_items[-1]
    # Any prior live items -> past
    db.query(model).filter(
        model.id != winner.id,
        (model.isActive.is_(True)) | (model.status == "live"),
    ).update(
        {
            model.isActive: False,
            model.status: "past",
            model.endedAt: now,
        },
        synchronize_session=False,
    )
    # Any earlier due items that were superseded by a later due item -> past
    for skipped in due_items[:-1]:
        skipped.isActive = False
        skipped.status = "past"
        if skipped.wentLiveAt is None:
            skipped.wentLiveAt = skipped.scheduledAt or now
        skipped.endedAt = now

    winner.isActive = True
    winner.status = "live"
    winner.wentLiveAt = winner.scheduledAt or now
    winner.endedAt = None
    return True


def sync_scheduled_fun_zone(db: Session) -> None:
    """Auto-activate due scheduled QOTDs and Campus Battles on GET reads."""
    now = _utcnow()
    changed_q = _sync_table_schedule(db, DailyQuestion, now)
    changed_b = _sync_table_schedule(db, CampusBattle, now)
    if changed_q or changed_b:
        db.commit()


def activate_qotd_now(db: Session, target: DailyQuestion) -> None:
    """Set target QOTD live immediately, moving any currently live QOTD to past."""
    now = _utcnow()
    db.query(DailyQuestion).filter(
        DailyQuestion.id != target.id,
        (DailyQuestion.isActive.is_(True)) | (DailyQuestion.status == "live"),
    ).update(
        {
            DailyQuestion.isActive: False,
            DailyQuestion.status: "past",
            DailyQuestion.endedAt: now,
        },
        synchronize_session=False,
    )
    target.isActive = True
    target.status = "live"
    target.wentLiveAt = now
    target.endedAt = None


def activate_battle_now(db: Session, target: CampusBattle) -> None:
    """Set target Campus Battle live immediately, moving any currently live battle to past."""
    now = _utcnow()
    db.query(CampusBattle).filter(
        CampusBattle.id != target.id,
        (CampusBattle.isActive.is_(True)) | (CampusBattle.status == "live"),
    ).update(
        {
            CampusBattle.isActive: False,
            CampusBattle.status: "past",
            CampusBattle.endedAt: now,
        },
        synchronize_session=False,
    )
    target.isActive = True
    target.status = "live"
    target.wentLiveAt = now
    target.endedAt = None
