"""Explicit initial-administrator provisioning. Importing this module never provisions."""
from __future__ import annotations

import argparse
import getpass
import json
import re
import threading
from urllib.parse import urlparse

from sqlalchemy import func, or_, text
from sqlalchemy.exc import IntegrityError, OperationalError, ProgrammingError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import AuditLog, User, UserRole
from app.security.passwords import hash_password

# Serializes SQLite-only unit tests. PostgreSQL authority is the transaction advisory lock.
_LOCAL_PROVISION_LOCK = threading.RLock()
_PROVISION_LOCK_ID = 520220503


def provisioning_status(db: Session) -> str:
    """Read only; a suspended administrator is still provisioned and must be preserved."""
    return "present" if db.query(User.id).filter(User.role == UserRole.SUPER_ADMIN).first() else "not_provisioned"


def ensure_super_admin_bootstrap(
    db: Session, *, execute: bool = False, registration_number: str = "",
    email: str = "", handle: str = "", password: str = "", actor: str = "", reason: str = "",
) -> str:
    """Provision once only after explicit authority; never promote, reset or recover an account."""
    if not execute:
        return provisioning_status(db)
    reg = registration_number.strip().upper()
    mail = email.strip().lower()
    clean_handle = handle.strip().lower()
    if not re.fullmatch(r"[A-Z0-9][A-Z0-9_/-]{3,63}", reg):
        raise ValueError("Invalid registration number.")
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", mail) or len(mail) > 255:
        raise ValueError("Invalid administrator email.")
    if not re.fullmatch(r"@[a-z0-9][a-z0-9._-]{2,77}", clean_handle):
        raise ValueError("Invalid administrator handle.")
    if not actor.strip() or len(actor) > 120 or len(reason.strip()) < 5 or len(reason) > 400:
        raise ValueError("An authorized actor and meaningful reason are required.")
    # Validate the credential before any write. Never fall back to legacy environment inputs.
    if not password or any(p in password.lower() for p in ("changeme", "placeholder", "replace-me")):
        raise ValueError("An explicit non-placeholder password is required.")
    password_hash = hash_password(password)
    with _LOCAL_PROVISION_LOCK:
        try:
            if db.get_bind().dialect.name == "postgresql":
                # Transaction-scoped and database-controlled, including different requested identities.
                db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": _PROVISION_LOCK_ID})
            elif db.get_bind().dialect.name != "sqlite":
                raise ValueError("Unsupported provisioning database.")
            if provisioning_status(db) == "present":
                db.rollback()
                return "already_provisioned"
            conflict = db.query(User.id).filter(or_(
                func.upper(User.registrationNumber) == reg,
                func.lower(User.email) == mail,
                func.lower(User.collegeEmail) == mail,
                func.lower(User.handle) == clean_handle,
            )).first()
            if conflict:
                raise ValueError("Requested administrator identity conflicts with an existing account.")
            user = User(registrationNumber=reg, email=mail, passwordHash=password_hash,
                        displayName="DLink Super Admin", handle=clean_handle,
                        department="Administration", year="Staff", role=UserRole.SUPER_ADMIN,
                        mustChangePassword=True, onboardingCompleted=True)
            db.add(user)
            db.flush()
            db.add(AuditLog(adminId=user.id, action="INITIAL_SUPER_ADMIN_PROVISIONED",
                            targetId=user.id, details="Explicit initial administrator provisioning.",
                            metadataJson={"actor": actor.strip(), "reason": reason.strip(), "source": "operator_cli"}))
            db.commit()
            return "provisioned"
        except IntegrityError:
            db.rollback()
            raise ValueError("Administrator provisioning conflicted; no account was modified.") from None
        except BaseException:
            db.rollback()
            raise
        finally:
            password_hash = ""


def main(argv=None, *, password_fn=getpass.getpass, confirm_fn=input) -> int:
    parser = argparse.ArgumentParser(description="Read-only administrator status; --execute explicitly provisions once.")
    parser.add_argument("--execute", action="store_true")
    parser.add_argument("--reg-no", default="")
    parser.add_argument("--email", default="")
    parser.add_argument("--handle", default="")
    parser.add_argument("--actor", default="")
    parser.add_argument("--reason", default="")
    args = parser.parse_args(argv)
    try:
        from app.database.session import get_session_factory
        settings = get_settings()
        parsed = urlparse(settings.database_url.replace("postgresql+psycopg://", "postgresql://", 1))
        if parsed.scheme not in {"postgresql", "postgres"} or not parsed.hostname or not parsed.path.strip("/"):
            raise ValueError("A configured PostgreSQL runtime database is required.")
        if any(x in settings.database_url.lower() for x in ("placeholder", "changeme", "replace-me", "__")):
            raise ValueError("Placeholder database configuration is not allowed.")
        # Non-secret target fingerprint. No userinfo, query parameters or connection string.
        target = {"environment": settings.environment, "host": parsed.hostname, "database": parsed.path.strip("/")}
        print(json.dumps({"target": target, "mode": "execute" if args.execute else "read_only"}))
        factory = get_session_factory()
        if factory is None:
            raise ValueError("Database configuration is required.")
        with factory() as db:
            existing = provisioning_status(db)
            if not args.execute or existing == "present":
                print(json.dumps({"administration": existing, "schema": "user_query_compatible", "changed": False}))
                return 0
            confirmation = f"PROVISION {target['environment']}:{target['host']}/{target['database']}"
            if confirm_fn(f"Type {confirmation} to confirm the target: ").strip() != confirmation:
                raise ValueError("Provisioning canceled: target was not confirmed.")
            password = password_fn("Initial administrator password: ")
            try:
                if password != password_fn("Confirm administrator password: "):
                    raise ValueError("Passwords do not match.")
                result = ensure_super_admin_bootstrap(db, execute=True, registration_number=args.reg_no,
                    email=args.email, handle=args.handle, password=password, actor=args.actor, reason=args.reason)
            finally:
                password = ""
            print(json.dumps({"administration": result, "changed": result == "provisioned"}))
            return 0
    except (EOFError, KeyboardInterrupt):
        print('{"status":"canceled","changed":false}')
        return 2
    except ProgrammingError:
        print('{"status":"schema_incompatible","changed":false}')
        return 2
    except OperationalError:
        print('{"status":"database_unavailable","changed":false}')
        return 2
    except ValueError:
        print('{"status":"provisioning_refused","changed":false}')
        return 2
    except Exception as exc:
        # Retain a fixed diagnostic category without exception strings/SQL/credentials.
        print(json.dumps({"status":"unexpected_failure", "errorType":type(exc).__name__, "changed":False}))
        return 3


if __name__ == "__main__":
    raise SystemExit(main())
