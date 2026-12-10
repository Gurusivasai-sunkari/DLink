from collections.abc import Generator
from typing import Literal

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import get_settings


class Base(DeclarativeBase):
    pass


def normalize_postgres_url(url: str) -> str:
    """Ensure SQLAlchemy uses psycopg v3 driver when given a standard postgresql:// URL."""
    if url.startswith("postgresql://"):
        return url.replace("postgresql://", "postgresql+psycopg://", 1)
    if url.startswith("postgres://"):
        return url.replace("postgres://", "postgresql+psycopg://", 1)
    return url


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
                pool_size=settings.db_pool_size,
                max_overflow=settings.db_max_overflow,
                pool_recycle=300,
                pool_timeout=15,
                pool_pre_ping=True,
                future=True,
            )
        _session_factory = sessionmaker(bind=_engine, autoflush=False, autocommit=False)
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
    except Exception:
        return "unreachable"
