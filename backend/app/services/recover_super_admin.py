import argparse
import getpass
import os
from datetime import datetime, timezone
from typing import Callable

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models import AuditLog, User, UserRole
from app.security.passwords import hash_password
from app.security.sanitize import clean_text


def recover_super_admin(
    db: Session,
    *,
    registration_number: str,
    reason: str,
    actor: str | None = None,
    password_fn: Callable[[str], str] = getpass.getpass,
    confirm_fn: Callable[[str], str] = input,
) -> User:
    """
    CLI-only auditable Super Admin credential recovery.
    Targets only an existing SUPER_ADMIN account, requires explicit confirmation,
    updates passwordHash + sets mustChangePassword=True, and logs SUPER_ADMIN_RECOVERED.
    """
    reg_no = clean_text(registration_number, max_length=64).upper()
    if not reg_no:
        raise ValueError("Registration number is required.")

    clean_reason = clean_text(reason, max_length=400)
    if len(clean_reason) < 5:
        raise ValueError("Recovery reason must be at least 5 characters.")

    user = db.query(User).filter(func.upper(User.registrationNumber) == reg_no).first()
    if user is None:
        raise LookupError(f"No user found for registration number {reg_no}.")
    if user.role != UserRole.SUPER_ADMIN:
        raise PermissionError("Recovery is restricted to existing SUPER_ADMIN accounts.")

    confirmation = confirm_fn(
        f"Type CONFIRM to reset password for SUPER_ADMIN {user.registrationNumber} ({user.id}): "
    ).strip()
    if confirmation != "CONFIRM":
        raise RuntimeError("Recovery aborted: explicit CONFIRM was not provided.")

    pw1 = password_fn("New Super Admin password (min 10 chars): ")
    pw2 = password_fn("Confirm new Super Admin password: ")
    if pw1 != pw2:
        raise ValueError("Passwords do not match.")

    new_hash = hash_password(pw1)
    user.passwordHash = new_hash
    user.mustChangePassword = True

    actor_label = clean_text(actor or os.environ.get("USERNAME") or os.environ.get("USER") or "cli-operator", max_length=120)
    now_iso = datetime.now(timezone.utc).isoformat()
    db.add(
        AuditLog(
            adminId=user.id,
            action="SUPER_ADMIN_RECOVERED",
            targetId=user.id,
            details=f"CLI Super Admin recovery for {user.registrationNumber}: {clean_reason}",
            metadataJson={
                "source": "cli_recovery",
                "actor": actor_label,
                "targetUserId": user.id,
                "registrationNumber": user.registrationNumber,
                "reason": clean_reason,
                "timestamp": now_iso,
            },
        )
    )
    db.commit()
    db.refresh(user)
    return user


def main() -> None:
    from app.database.session import get_session_factory

    parser = argparse.ArgumentParser(
        description="Auditable CLI-only Super Admin password recovery (never pass passwords as flags)."
    )
    parser.add_argument("--reg-no", required=True, help="Existing SUPER_ADMIN registrationNumber")
    parser.add_argument("--reason", required=True, help="Mandatory audit reason (min 5 chars)")
    parser.add_argument("--actor", default="", help="Operator identifier for audit trail")
    args = parser.parse_args()

    factory = get_session_factory()
    if factory is None:
        raise RuntimeError("DATABASE_URL must be configured in backend/.env before recovery.")

    with factory() as db:
        user = recover_super_admin(
            db,
            registration_number=args.reg_no,
            reason=args.reason,
            actor=args.actor or None,
        )
        print(
            f"[recovery] Password reset and mustChangePassword=True set for SUPER_ADMIN "
            f"{user.registrationNumber} (audit=SUPER_ADMIN_RECOVERED)."
        )


if __name__ == "__main__":
    main()
