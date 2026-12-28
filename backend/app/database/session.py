import asyncio
import contextvars
import logging
import os
import threading
import time
from collections.abc import AsyncGenerator
from contextlib import contextmanager
from typing import Any, Literal
from urllib.parse import parse_qs, urlparse

import anyio
from fastapi import HTTPException, status
from sqlalchemy import create_engine, event, inspect, text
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

_pool_lock = threading.Lock()
_checkout_times: dict[int, float] = {}
_pool_telemetry: dict[str, float | int] = {
    "checkouts": 0,
    "checkins": 0,
    "connects": 0,
    "disconnects": 0,
    "totalHoldMs": 0.0,
    "maxHoldMs": 0.0,
    "sessionsOpened": 0,
    "sessionsClosed": 0,
}


def _attach_pool_listeners(engine: Engine) -> None:
    @event.listens_for(engine, "connect")
    def _on_connect(dbapi_conn: Any, conn_record: Any) -> None:
        with _pool_lock:
            _pool_telemetry["connects"] = int(_pool_telemetry["connects"]) + 1

    @event.listens_for(engine, "close")
    def _on_close(dbapi_conn: Any, conn_record: Any) -> None:
        with _pool_lock:
            _pool_telemetry["disconnects"] = int(_pool_telemetry["disconnects"]) + 1

    @event.listens_for(engine, "checkout")
    def _on_checkout(dbapi_conn: Any, conn_record: Any, conn_proxy: Any) -> None:
        now = time.perf_counter()
        with _pool_lock:
            _checkout_times[id(conn_record)] = now
            _pool_telemetry["checkouts"] = int(_pool_telemetry["checkouts"]) + 1

    @event.listens_for(engine, "checkin")
    def _on_checkin(dbapi_conn: Any, conn_record: Any) -> None:
        now = time.perf_counter()
        with _pool_lock:
            start = _checkout_times.pop(id(conn_record), None)
            _pool_telemetry["checkins"] = int(_pool_telemetry["checkins"]) + 1
            if start is not None:
                hold_ms = (now - start) * 1000.0
                _pool_telemetry["totalHoldMs"] = float(_pool_telemetry["totalHoldMs"]) + hold_ms
                if hold_ms > float(_pool_telemetry["maxHoldMs"]):
                    _pool_telemetry["maxHoldMs"] = hold_ms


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
                pool_timeout=5,
                pool_pre_ping=True,
                future=True,
            )
        _session_factory = sessionmaker(
            bind=_engine,
            autoflush=False,
            autocommit=False,
            expire_on_commit=False,
        )
        _attach_pool_listeners(_engine)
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


_DB_ADMISSION_TIMEOUT_SECONDS = 5.0
_db_semaphores: dict[int, tuple[int, asyncio.Semaphore]] = {}
_OVERRIDE_SESSION_LOCK = threading.Lock()


def _get_db_semaphore() -> asyncio.Semaphore:
    settings = get_settings()
    limit = min(28, max(8, (settings.db_pool_size + settings.db_max_overflow) * 2))
    loop = asyncio.get_running_loop()
    loop_id = id(loop)
    entry = _db_semaphores.get(loop_id)
    if entry is None or entry[0] != limit:
        sem = asyncio.Semaphore(limit)
        _db_semaphores[loop_id] = (limit, sem)
        return sem
    return entry[1]


async def _admit() -> asyncio.Semaphore:
    sem = _get_db_semaphore()
    try:
        async with asyncio.timeout(_DB_ADMISSION_TIMEOUT_SECONDS):
            await sem.acquire()
    except TimeoutError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database capacity temporarily saturated; please retry.",
            headers={"Retry-After": "1", "X-DLink-Error-Code": "DATABASE_CAPACITY_BUSY"},
        ) from exc
    return sem


def _open_session(factory):
    db = factory()
    with _pool_lock:
        _pool_telemetry["sessionsOpened"] += 1
    return db


def _close_session(db):
    db.close()
    with _pool_lock:
        _pool_telemetry["sessionsClosed"] += 1


async def _run_admitted(sem, work):
    # Submit synchronously. Only the executor future can signal that even a queued
    # worker has finished. Its callbacks run on the semaphore's owning loop.
    loop = asyncio.get_running_loop()
    waiter = loop.create_future()
    try:
        future = loop.run_in_executor(None, contextvars.copy_context().run, work)
    except BaseException:
        sem.release()
        raise

    def completed(result):
        sem.release()
        if result.cancelled():
            waiter.cancel()
            return
        error = result.exception()  # Observe failures even if the caller disconnected.
        if not waiter.done():
            if error is not None:
                waiter.set_exception(error)
            else:
                waiter.set_result(result.result())

    future.add_done_callback(completed)
    return await waiter


async def get_db() -> AsyncGenerator[Session, None]:
    factory = get_session_factory()
    if factory is None:
        raise RuntimeError("DATABASE_URL is not configured.")
    sem = await _admit()
    try:
        db = _open_session(factory)
    except BaseException:
        sem.release()
        raise
    try:
        yield db
    finally:
        await _run_admitted(sem, lambda: _close_session(db))


async def run_short_db_tx(fn: Any, *, app: Any = None) -> Any:
    """
    Execute a short synchronous DB callback inside bounded admission + session lifecycle,
    releasing both the SQLAlchemy Session and DB admission semaphore immediately afterward.
    """
    override = getattr(app, "dependency_overrides", {}).get(get_db) if app is not None else None
    if override is not None:
        def _run_overridden() -> Any:
            with _OVERRIDE_SESSION_LOCK, contextmanager(override)() as db:
                return fn(db)

        return await anyio.to_thread.run_sync(_run_overridden, abandon_on_cancel=True)

    factory = get_session_factory()
    if factory is None:
        raise RuntimeError("DATABASE_URL is not configured.")
    sem = await _admit()
    cancelled = threading.Event()

    def _run() -> Any:
        if cancelled.is_set():
            return None
        db = _open_session(factory)
        try:
            return fn(db)
        except BaseException:
            db.rollback()
            raise
        finally:
            _close_session(db)

    try:
        return await _run_admitted(sem, _run)
    except asyncio.CancelledError:
        cancelled.set()
        raise


def get_pool_stats(*, initialize: bool = True) -> dict[str, int | float | str]:
    """Return non-blocking SQLAlchemy connection pool utilization metrics."""
    engine = get_engine() if initialize else _engine
    if engine is None:
        return {"status": "not_configured"}
    pool = engine.pool
    stats: dict[str, int | float | str] = {"status": "active"}
    for attr in ("size", "checkedin", "checkedout", "overflow"):
        fn = getattr(pool, attr, None)
        if callable(fn):
            try:
                stats[attr] = int(fn())
            except Exception:
                pass
    with _pool_lock:
        checkins = int(_pool_telemetry["checkins"])
        total_hold = float(_pool_telemetry["totalHoldMs"])
        stats["checkouts"] = int(_pool_telemetry["checkouts"])
        stats["checkins"] = checkins
        stats["avgHoldMs"] = round(total_hold / checkins, 2) if checkins > 0 else 0.0
        stats["pid"] = os.getpid()
        stats["connects"] = int(_pool_telemetry["connects"])
        stats["disconnects"] = int(_pool_telemetry["disconnects"])
        stats["totalHoldMs"] = round(float(_pool_telemetry["totalHoldMs"]), 2)
        stats["maxHoldMs"] = round(float(_pool_telemetry["maxHoldMs"]), 2)
        stats["sessionsOpened"] = int(_pool_telemetry["sessionsOpened"])
        stats["sessionsClosed"] = int(_pool_telemetry["sessionsClosed"])
    return stats


def check_database_readiness(timeout_seconds: float = 2.0) -> Literal["connected", "not_configured", "unreachable", "schema_incompatible"]:
    """Bounded readiness probe that bypasses the app pool and fails within probe deadlines."""
    settings = get_settings()
    raw_url = settings.database_url.strip()
    if not raw_url:
        return "not_configured"
    normalized = normalize_postgres_url(raw_url)
    if normalized.startswith("sqlite"):
        engine = get_engine()
        if engine is None:
            return "not_configured"
        try:
            with engine.connect() as conn:
                conn.execute(text("SELECT 1"))
                inspector = inspect(conn)
                actual = {(name, column["name"]) for name in inspector.get_table_names()
                          for column in inspector.get_columns(name)}
            required = {(table.name, column.name) for table in Base.metadata.tables.values() for column in table.columns}
            return "connected" if required.issubset(actual) else "schema_incompatible"
        except Exception as exc:
            logger.warning("Database readiness check failed (%s)", type(exc).__name__)
            return "unreachable"

    import psycopg

    psycopg_url = normalized.replace("postgresql+psycopg://", "postgresql://", 1)
    connect_args = build_postgres_connect_args(normalized)
    connect_args["connect_timeout"] = max(1, int(timeout_seconds))
    connect_args.pop("prepare_threshold", None)
    timeout_ms = max(500, int(timeout_seconds * 1000))
    try:
        with psycopg.connect(psycopg_url, **connect_args) as conn:
            conn.execute(f"SET LOCAL statement_timeout = {timeout_ms}")
            conn.execute("SELECT 1")
            actual = set(conn.execute(
                "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'"
            ).fetchall())
            required = {(table.name, column.name) for table in Base.metadata.tables.values() for column in table.columns}
            conn.rollback()
        return "connected" if required.issubset(actual) else "schema_incompatible"
    except Exception as exc:
        logger.warning("Database readiness check failed (%s)", type(exc).__name__)
        return "unreachable"
