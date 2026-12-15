import logging
from collections.abc import Generator
from typing import Any, Literal
from urllib.parse import parse_qs, urlparse

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import get_settings

logger = logging.getLogger(__name__)


class Base(DeclarativeBase):
    pass


def normalize_postgres_url(url: str) -> str:
    """Ensure SQLAlchemy uses psycopg v3 driver when given a standard postgresql:// URL."""
    if url.startswith("postgresql://"):
        return url.replace("postgresql://", "postgresql+psycopg://", 1)
    if url.startswith("postgres://"):
        return url.replace("postgres://", "postgresql+psycopg://", 1)
    return url


def build_postgres_connect_args(url: str) -> dict[str, Any]:
    """Build safe psycopg v3 connection arguments for Neon/PostgreSQL."""
    connect_args: dict[str, Any] = {"connect_timeout": 10}
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    query_params = parse_qs(parsed.query)

    if host and host not in {"localhost", "127.0.0.1", "::1"} and "sslmode" not in query_params:
        connect_args["sslmode"] = "require"

    # Neon's -pooler endpoint uses PgBouncer transaction pooling; disable client auto-prepare.
    if "-pooler" in host:
        connect_args["prepare_threshold"] = None

    return connect_args


_engine: Engine | None = None
_session_factory: sessionmaker[Session] | None = None
_cached_url: str = ""


def get_engine() -> Engine | None:
    global _engine, _session_factory, _cached_url
    settings = get_settings()
    raw_url = settings.database_url.strip()
    if not raw_url:
        return None

    normalized = normalize_postgres_url(raw_url)
    if _engine is None or _cached_url != normalized:
        connect_args = {}
        if normalized.startswith("sqlite"):
            connect_args = {"check_same_thread": False}
            _engine = create_engine(normalized, connect_args=connect_args, future=True)
        else:
            _engine = create_engine(
                normalized,
                connect_args=build_postgres_connect_args(normalized),
                pool_size=settings.db_pool_size,
                max_overflow=settings.db_max_overflow,
                pool_recycle=300,
                pool_timeout=15,
                pool_pre_ping=True,
                future=True,
            )
        _session_factory = sessionmaker(
            bind=_engine,
            autoflush=False,
            autocommit=False,
            expire_on_commit=False,
        )
        _cached_url = normalized

    return _engine


def reset_engine_cache() -> None:
    global _engine, _session_factory, _cached_url
    if _engine is not None:
        _engine.dispose()
    _engine = None
    _session_factory = None
    _cached_url = ""


def get_session_factory() -> sessionmaker[Session] | None:
    get_engine()
    return _session_factory


def get_db() -> Generator[Session, None, None]:
    factory = get_session_factory()
    if factory is None:
        raise RuntimeError("DATABASE_URL is not configured.")
    db = factory()
    try:
        yield db
    finally:
        db.close()


def check_database_readiness() -> Literal["connected", "not_configured", "unreachable"]:
    engine = get_engine()
    if engine is None:
        return "not_configured"
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        return "connected"
    except Exception as exc:
        logger.warning("Database readiness check failed (%s)", type(exc).__name__)
        return "unreachable"
