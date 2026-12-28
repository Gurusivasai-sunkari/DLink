"""Single-live and scheduled auto-activation lifecycle helpers for QOTD & Campus Battles."""

from __future__ import annotations

import hashlib
import threading
import time
from datetime import datetime, timezone

from sqlalchemy.orm import Session

from app.models import CampusBattle, DailyQuestion

_SYNC_THROTTLE_SECONDS = 15.0
_sync_lock = threading.Lock()
_last_sync_by_bind: dict[str, float] = {}


def invalidate_fun_zone_schedule_cache() -> None:
    """Clear the schedule sync throttle after admin schedule/activate/delete changes."""
    with _sync_lock:
        _last_sync_by_bind.clear()
    try:
        from app.services.feed_cache import invalidate_global_highlights

        invalidate_global_highlights()
    except Exception:
        pass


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


def sync_scheduled_fun_zone(db: Session, *, force: bool = False) -> None:
    """Auto-activate due scheduled QOTDs and Campus Battles on GET reads (throttled)."""
    bind_key = hashlib.sha256(str(db.get_bind().url).encode("utf-8")).hexdigest()[:16]
    mono = time.monotonic()
    if not force:
        with _sync_lock:
            last = _last_sync_by_bind.get(bind_key)
            if last is not None and (mono - last) < _SYNC_THROTTLE_SECONDS:
                return
    now = _utcnow()
    changed_q = _sync_table_schedule(db, DailyQuestion, now)
    changed_b = _sync_table_schedule(db, CampusBattle, now)
    if changed_q or changed_b:
        db.commit()
        invalidate_fun_zone_schedule_cache()
        try:
            from app.integrations.realtime.socketio_server import emit_realtime_sync

            emit_realtime_sync(
                "fun_zone:schedule_updated",
                {"qotdChanged": changed_q, "battleChanged": changed_b},
                rooms=["campus:global", "role:admin"],
            )
        except Exception:
            pass
    with _sync_lock:
        if len(_last_sync_by_bind) >= 16:
            _last_sync_by_bind.clear()
        _last_sync_by_bind[bind_key] = mono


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
    invalidate_fun_zone_schedule_cache()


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
    invalidate_fun_zone_schedule_cache()
