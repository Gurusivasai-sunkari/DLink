"""Fail-closed local database target validation for local migrations and test harnesses (REVIEW-16.1 V01).

Never prints or exposes credentials/URLs. Production migrations keep their standard
DIRECT_URL / DATABASE_URL resolution order untouched.
"""

from __future__ import annotations

from dataclasses import dataclass
from urllib.parse import urlparse

APPROVED_LOCAL_HOSTS = frozenset({
    "localhost",
    "127.0.0.1",
    "::1",
    "dlink-review-final-pg18",
    "postgres",
    "db",
})


class UnsafeDatabaseTargetError(ValueError):
    """Raised before any network connection when a local command targets an unsafe DB."""


@dataclass(frozen=True)
class ValidatedTarget:
    host: str
    database: str
    source: str
    classification: str  # "LOCAL_APPROVED"


def resolve_effective_url(database_url: str | None, direct_url: str | None) -> tuple[str, str]:
    """Mirror backend/alembic/env.py resolution order exactly."""
    d_url = (direct_url or "").strip()
    if d_url:
        return d_url, "DIRECT_URL"
    db_url = (database_url or "").strip()
    if db_url:
        return db_url, "DATABASE_URL"
    raise UnsafeDatabaseTargetError("No DATABASE_URL or DIRECT_URL configured.")


def validate_local_target(
    *,
    database_url: str | None,
    direct_url: str | None,
    expected_database: str,
    allowed_hosts: frozenset[str] = APPROVED_LOCAL_HOSTS,
) -> ValidatedTarget:
    """Fail-closed validator ensuring both effective URL and secondary URL are safe local targets."""
    expected = expected_database.strip()
    if not expected:
        raise UnsafeDatabaseTargetError("Expected local database name is required.")

    effective_url, source = resolve_effective_url(database_url, direct_url)
    parsed = urlparse(effective_url)
    host = (parsed.hostname or "").strip().lower()
    db_name = (parsed.path or "").lstrip("/").strip()

    if not parsed.scheme.startswith("postgresql") and not parsed.scheme.startswith("postgres"):
        raise UnsafeDatabaseTargetError(f"Unsupported scheme for local PG validation ({source}).")
    if not host or host not in {h.lower() for h in allowed_hosts}:
        raise UnsafeDatabaseTargetError(
            f"Refusing non-local database host from {source}: classification=REMOTE_OR_UNAPPROVED."
        )
    if db_name != expected:
        raise UnsafeDatabaseTargetError(
            f"Refusing unexpected database name '{db_name}' from {source}; expected '{expected}'."
        )

    # Also reject an inherited remote DATABASE_URL even if DIRECT_URL is local.
    other = (database_url or "").strip() if source == "DIRECT_URL" else (direct_url or "").strip()
    if other:
        other_parsed = urlparse(other)
        other_host = (other_parsed.hostname or "").strip().lower()
        if other_host and other_host not in {h.lower() for h in allowed_hosts}:
            raise UnsafeDatabaseTargetError(
                "Refusing execution because the secondary DB URL points to a remote/unapproved host."
            )

    return ValidatedTarget(
        host=host,
        database=db_name,
        source=source,
        classification="LOCAL_APPROVED",
    )
