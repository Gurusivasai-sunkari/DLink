import secrets

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import User, UserRole
from app.security.passwords import hash_password


def ensure_super_admin_bootstrap(db: Session) -> None:
    """
    One-time secure Super Admin bootstrap.
    Uses SUPER_ADMIN_REG_NO (defaults to DLINK-SUPER-001).
    Generates a strong one-time random password if SUPER_ADMIN_INITIAL_PASSWORD is unset.
    """
    existing = db.query(User).filter(User.role == UserRole.SUPER_ADMIN).first()
    if existing:
        return

    settings = get_settings()
    reg_no = settings.super_admin_reg_no.strip() or "DLINK-SUPER-001"
    configured_pw = settings.super_admin_initial_password.strip()
    initial_pw = configured_pw or secrets.token_urlsafe(16)

    user = User(
        registrationNumber=reg_no,
        email=settings.super_admin_email.strip() or None,
        passwordHash=hash_password(initial_pw),
        displayName="DLink Super Admin",
        handle=f"@{reg_no.lower()}",
        department="Administration",
        year="Staff",
        role=UserRole.SUPER_ADMIN,
        mustChangePassword=True,
        onboardingCompleted=True,
    )
    db.add(user)
    db.commit()

    print(f"[bootstrap] Initial SUPER_ADMIN created for registrationNumber={reg_no}.")
    if not configured_pw:
        print(
            f"[bootstrap] ONE-TIME INITIAL PASSWORD (shown once, change on first login): {initial_pw}"
        )


def main() -> None:
    from app.database.session import get_session_factory

    factory = get_session_factory()
    if factory is None:
        raise RuntimeError("DATABASE_URL must be configured in backend/.env before bootstrapping.")
    with factory() as db:
        existing = db.query(User).filter(User.role == UserRole.SUPER_ADMIN).first()
        if existing is not None:
            print(
                f"[bootstrap] Existing SUPER_ADMIN preserved (registrationNumber={existing.registrationNumber})."
            )
            return
        ensure_super_admin_bootstrap(db)


if __name__ == "__main__":
    main()
