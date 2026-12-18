from sqlalchemy.orm import Session

from app.integrations.realtime.socketio_server import run_async_from_thread, sio
from app.models import Notification, Report, User, UserRole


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
