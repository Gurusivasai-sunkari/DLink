from sqlalchemy.orm import Session

from app.integrations.realtime.socketio_server import run_async_from_thread, sio
from app.models import ModerationLog, Notification, Report, User, UserRole
from app.moderation.pipeline import ModerationDecision


def record_moderation_flag(
    db: Session,
    *,
    content_id: str,
    content_type: str,
    author_id: str,
    raw_text: str,
    decision: ModerationDecision,
) -> ModerationLog | None:
    """Persist a ModerationLog row when a post or comment is flagged by trie/ML."""
    if not decision.flagged:
        return None
    norm_type = "comment" if content_type in ("comment", "reply") else "post"
    log = ModerationLog(
        contentId=content_id,
        contentType=norm_type,
        authorId=author_id,
        rawText=(raw_text or "").strip(),
        mlScore=float(decision.ml_score or 0.0),
        source=decision.source or "trie",
        matchedTerms=list(decision.matched_terms or []),
        adminDecision="pending",
        finalLabel=None,
    )
    db.add(log)
    return log


def notify_admins_on_ml_flag(db: Session, log: ModerationLog) -> list[str]:
    """Create one in-app notification per active Admin/Super Admin/Moderator for a flagged item."""
    recipients = (
        db.query(User)
        .filter(
            User.role.in_([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MODERATOR]),
            User.isSuspended.is_(False),
        )
        .all()
    )
    pct = int(round(max(0.0, min(1.0, log.mlScore)) * 100))
    label = "High-risk" if log.mlScore >= 0.80 else "Flagged"
    title = f"{label} {log.contentType} needs review (ML: {pct}%)"
    body = f"Source: {log.source} • Preview: {log.rawText[:120]}"
    notified_ids: list[str] = []
    seen_ids: set[str] = set()
    for staff in recipients:
        if staff.id in seen_ids or staff.id == log.authorId:
            continue
        seen_ids.add(staff.id)
        db.add(
            Notification(
                userId=staff.id,
                category="moderation_ml_flag",
                title=title,
                body=body,
                targetSection="admin",
            )
        )
        notified_ids.append(staff.id)
    return notified_ids


def notify_author_on_removal(
    db: Session,
    *,
    author_id: str,
    content_type: str,
    raw_text: str,
    reason: str = "",
) -> Notification:
    """Send an in-app notification to the author when content is removed with strike."""
    snippet = (raw_text or "").strip()[:100]
    snippet_part = f' ("{snippet}...")' if snippet else ""
    reason_part = f" Reason: {reason.strip()}" if reason and reason.strip() else ""
    notif = Notification(
        userId=author_id,
        category="moderation_removed",
        title=f"Your {content_type} was removed",
        body=(
            f"Your {content_type}{snippet_part} was removed for violating community guidelines."
            f"{reason_part}"
        ),
        targetSection="notifications",
    )
    db.add(notif)
    return notif


def notify_staff_on_new_report(db: Session, report: Report) -> list[str]:
    """Create one notification per active ADMIN and SUPER_ADMIN for a new report."""
    recipients = (
        db.query(User)
        .filter(
            User.role.in_([UserRole.ADMIN, UserRole.SUPER_ADMIN]),
            User.isSuspended.is_(False),
        )
        .all()
    )
    notified_ids: list[str] = []
    seen_ids: set[str] = set()
    for staff in recipients:
        if staff.id in seen_ids or staff.id == report.reporterId:
            continue
        seen_ids.add(staff.id)
        db.add(
            Notification(
                userId=staff.id,
                category="moderation_report",
                title=f"New {report.targetType} Report ({report.severity})",
                body=f"Reason: {report.reason[:120]}",
                targetSection="admin",
            )
        )
        notified_ids.append(staff.id)
    return notified_ids


async def emit_report_notifications(report: Report, recipient_ids: list[str]) -> None:
    """Emit real-time Socket.IO notification events to each notified Admin/Super Admin."""
    payload = {
        "reportId": report.id,
        "targetType": report.targetType,
        "targetId": report.targetId,
        "severity": report.severity,
        "reason": report.reason[:120],
        "createdAt": report.createdAt.isoformat(),
    }
    for uid in recipient_ids:
        await sio.emit("admin:report_created", payload, room=f"user:{uid}")


def emit_report_notifications_sync(report: Report, recipient_ids: list[str]) -> None:
    """Thread-safe wrapper for def FastAPI routes to emit admin report notifications."""
    run_async_from_thread(emit_report_notifications, report, recipient_ids)
