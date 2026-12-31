"""Tests for Stage 2-6 scalability engineering: Redis config, distributed rate limiting,
chat message idempotency, migration 0016 DDL, readiness, and runtime metrics.
"""
from __future__ import annotations

import asyncio
from pathlib import Path
from unittest.mock import MagicMock

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import Settings, get_settings
from app.database.session import Base, get_db
from app.integrations import redis_client as redis_mod
from app.main import fastapi_app
from app.middleware.rate_limit import SlidingWindowRateLimiter, auth_rate_limiter
from app.models import (
    Community,
    CommunityCategory,
    CommunityMember,
    CommunityMessage,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token


def _make_test_db():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    Base.metadata.create_all(bind=engine)
    return engine, SessionLocal


def test_config_multi_instance_validation():
    with pytest.raises(ValueError, match="MULTI_INSTANCE_MODE=true requires REDIS_ENABLED=true"):
        Settings(
            environment="development",
            multi_instance_mode=True,
            redis_enabled=False,
        )

    with pytest.raises(ValueError, match="REALTIME_MANAGER=redis and RATE_LIMIT_BACKEND=redis"):
        Settings(
            environment="development",
            multi_instance_mode=True,
            redis_enabled=True,
            redis_url="redis://localhost:6379/0",
            realtime_manager="memory",
            rate_limit_backend="redis",
        )

    valid = Settings(
        environment="staging",
        frontend_url="https://dlink.pages.dev",
        jwt_secret="x" * 32,
        multi_instance_mode=True,
        redis_enabled=True,
        redis_url="rediss://user:pass@example.upstash.io:6379",
        realtime_manager="redis",
        rate_limit_backend="redis",
    )
    assert valid.effective_redis_prefix == "dlink:staging"


def test_distributed_rate_limiter_with_mock_redis(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("ENVIRONMENT", "test")
    monkeypatch.setenv("REDIS_ENABLED", "true")
    monkeypatch.setenv("REDIS_URL", "redis://localhost:6379/0")
    monkeypatch.setenv("RATE_LIMIT_BACKEND", "redis")
    get_settings.cache_clear()

    fake_redis = MagicMock()
    fake_redis.eval.side_effect = [[1, 0], [0, 17]]
    monkeypatch.setattr("app.middleware.rate_limit.get_redis_client", lambda: fake_redis)

    limiter = SlidingWindowRateLimiter(1, 60, "Too many requests", scope="test_scope")
    req = MagicMock()
    req.state = MagicMock()
    req.state.auth = None
    req.headers = {}
    req.client = MagicMock(host="127.0.0.1")

    limiter(req)  # Allowed
    assert fake_redis.eval.call_count == 1
    assert "dlink:test:rl:test_scope:ip:127.0.0.1" in fake_redis.eval.call_args.args

    with pytest.raises(Exception) as exc_info:
        limiter(req)  # Rejected with 429
    assert getattr(exc_info.value, "status_code", None) == 429
    assert getattr(exc_info.value, "headers", {}).get("Retry-After") == "17"

    get_settings.cache_clear()


def test_auth_rate_limiter_fails_closed_on_redis_error(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("REDIS_ENABLED", "true")
    monkeypatch.setenv("REDIS_URL", "redis://localhost:6379/0")
    monkeypatch.setenv("RATE_LIMIT_BACKEND", "redis")
    get_settings.cache_clear()

    broken_redis = MagicMock()
    broken_redis.eval.side_effect = RuntimeError("redis timeout")
    monkeypatch.setattr("app.middleware.rate_limit.get_redis_client", lambda: broken_redis)

    req = MagicMock()
    req.state = MagicMock()
    req.state.auth = None
    req.headers = {}
    req.client = MagicMock(host="10.0.0.5")

    with pytest.raises(Exception) as exc_info:
        auth_rate_limiter(req)
    assert getattr(exc_info.value, "status_code", None) == 503

    get_settings.cache_clear()


def test_chat_message_idempotency_and_conflict(monkeypatch: pytest.MonkeyPatch):
    _engine, SessionLocal = _make_test_db()

    def override_get_db():
        db = SessionLocal()
        try:
            yield db
        finally:
            db.close()

    fastapi_app.dependency_overrides[get_db] = override_get_db
    monkeypatch.setattr("app.api.routes.communities.emit_realtime_sync", lambda *a, **kw: None)

    db = SessionLocal()
    try:
        u1 = User(
            id="u-idem-1",
            email="idem1@gmail.com",
            displayName="Idem One",
            handle="@idem1",
            role=UserRole.STUDENT,
            onboardingCompleted=True,
        )
        u2 = User(
            id="u-idem-2",
            email="idem2@gmail.com",
            displayName="Idem Two",
            handle="@idem2",
            role=UserRole.STUDENT,
            onboardingCompleted=True,
        )
        comm = Community(
            id="comm-idem-1",
            name="Idempotency Club",
            category=CommunityCategory.CLUB,
            description="Test",
            visibility="PUBLIC",
            purpose="Test",
            rules=[],
        )
        db.add_all([u1, u2, comm])
        db.flush()
        db.add_all(
            [
                CommunityMember(userId=u1.id, communityId=comm.id, status="JOINED"),
                CommunityMember(userId=u2.id, communityId=comm.id, status="JOINED"),
            ]
        )
        db.commit()

        h1 = {"Authorization": f"Bearer {sign_auth_token(u1.id, u1.role)}"}
        h2 = {"Authorization": f"Bearer {sign_auth_token(u2.id, u2.role)}"}

        with TestClient(fastapi_app) as client:
            r1 = client.post(
                f"/api/communities/{comm.id}/messages",
                headers=h1,
                json={"text": "Hello idempotent world", "isAnonymous": False, "clientMessageId": "msg-tmp-100-abc"},
            )
            assert r1.status_code == 201
            msg_id = r1.json()["id"]

            # Exact retry returns same ID and deduplicated=True
            r2 = client.post(
                f"/api/communities/{comm.id}/messages",
                headers=h1,
                json={"text": "Hello idempotent world", "isAnonymous": False, "clientMessageId": "msg-tmp-100-abc"},
            )
            assert r2.status_code == 201
            assert r2.json()["id"] == msg_id
            assert r2.json()["deduplicated"] is True

            # Same clientMessageId with different text returns 409 Conflict
            r3 = client.post(
                f"/api/communities/{comm.id}/messages",
                headers=h1,
                json={"text": "Different text!", "isAnonymous": False, "clientMessageId": "msg-tmp-100-abc"},
            )
            assert r3.status_code == 409

            # Different user reusing same clientMessageId gets their own message (isolated by authorId)
            r4 = client.post(
                f"/api/communities/{comm.id}/messages",
                headers=h2,
                json={"text": "Hello idempotent world", "isAnonymous": False, "clientMessageId": "msg-tmp-100-abc"},
            )
            assert r4.status_code == 201
            assert r4.json()["id"] != msg_id

        count = db.query(CommunityMessage).filter(CommunityMessage.communityId == comm.id).count()
        assert count == 2
    finally:
        db.close()
        fastapi_app.dependency_overrides.clear()


def test_admin_runtime_metrics_and_readiness(monkeypatch: pytest.MonkeyPatch):
    _engine, SessionLocal = _make_test_db()

    def override_get_db():
        db = SessionLocal()
        try:
            yield db
        finally:
            db.close()

    fastapi_app.dependency_overrides[get_db] = override_get_db
    db = SessionLocal()
    try:
        admin = User(
            id="u-metrics-admin",
            email="metricsadmin@gmail.com",
            displayName="Metrics Admin",
            handle="@metricsadmin",
            role=UserRole.ADMIN,
            onboardingCompleted=True,
        )
        student = User(
            id="u-metrics-student",
            email="metricsstudent@gmail.com",
            displayName="Metrics Student",
            handle="@metricsstudent",
            role=UserRole.STUDENT,
            onboardingCompleted=True,
        )
        db.add_all([admin, student])
        db.commit()

        with TestClient(fastapi_app) as client:
            r_student = client.get(
                "/api/admin/metrics",
                headers={"Authorization": f"Bearer {sign_auth_token(student.id, student.role)}"},
            )
            assert r_student.status_code == 403

            r_admin = client.get(
                "/api/admin/metrics",
                headers={"Authorization": f"Bearer {sign_auth_token(admin.id, admin.role)}"},
            )
            assert r_admin.status_code == 200
            body = r_admin.json()
            assert "http" in body
            assert "dbPool" in body
            assert "redis" in body
            assert "localSocketConnections" in body
    finally:
        db.close()
        fastapi_app.dependency_overrides.clear()


def test_migration_0016_offline_postgresql_ddl(tmp_path: Path, capsys, monkeypatch):
    monkeypatch.delenv("DLINK_REQUIRE_LOCAL_DB", raising=False)
    monkeypatch.delenv("DLINK_EXPECTED_LOCAL_DB", raising=False)
    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://user:pass@localhost:5432/dlink")
    monkeypatch.setenv("DIRECT_URL", "postgresql+psycopg://user:pass@localhost:5432/dlink")
    get_settings.cache_clear()
    backend_dir = Path(__file__).resolve().parents[1]
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    cfg.set_main_option("sqlalchemy.url", "postgresql+psycopg://user:pass@localhost:5432/dlink")

    command.upgrade(cfg, "0015_report_user_fks:0016_chat_message_idempotency", sql=True)
    up_sql = capsys.readouterr().out
    assert 'ADD COLUMN "clientMessageId" VARCHAR(80)' in up_sql
    assert "CommunityMessage_communityId_authorId_clientMessageId_key" in up_sql

    command.downgrade(cfg, "0016_chat_message_idempotency:0015_report_user_fks", sql=True)
    down_sql = capsys.readouterr().out
    assert "DROP CONSTRAINT" in down_sql
    assert 'DROP COLUMN "clientMessageId"' in down_sql


def test_multi_instance_fallback_tightens_rate_limit(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("ENVIRONMENT", "test")
    monkeypatch.setenv("MULTI_INSTANCE_MODE", "true")
    monkeypatch.setenv("REDIS_ENABLED", "true")
    monkeypatch.setenv("REDIS_URL", "redis://localhost:6379/0")
    monkeypatch.setenv("REALTIME_MANAGER", "redis")
    monkeypatch.setenv("RATE_LIMIT_BACKEND", "redis")
    get_settings.cache_clear()

    broken_redis = MagicMock()
    broken_redis.eval.side_effect = RuntimeError("redis down")
    monkeypatch.setattr("app.middleware.rate_limit.get_redis_client", lambda: broken_redis)

    limiter = SlidingWindowRateLimiter(4, 60, "Too fast", scope="tight_fallback")
    req = MagicMock()
    req.state = MagicMock()
    req.state.auth = None
    req.headers = {}
    req.client = MagicMock(host="10.1.2.3")

    # Under MULTI_INSTANCE_MODE fallback, limit tightens to 4 // 2 = 2
    limiter(req)
    limiter(req)
    with pytest.raises(Exception) as exc_info:
        limiter(req)
    assert getattr(exc_info.value, "status_code", None) == 429

    get_settings.cache_clear()


def test_socket_revalidation_detects_suspended_user_and_removed_member(monkeypatch: pytest.MonkeyPatch):
    from app.integrations.realtime import socketio_server as sio_mod

    _engine, SessionLocal = _make_test_db()
    monkeypatch.setattr(sio_mod, "get_session_factory", lambda: SessionLocal)

    db = SessionLocal()
    try:
        u_ok = User(
            id="u-rev-ok",
            email="revok@gmail.com",
            displayName="Rev Ok",
            handle="@revok",
            role=UserRole.STUDENT,
            onboardingCompleted=True,
            isSuspended=False,
        )
        u_susp = User(
            id="u-rev-susp",
            email="revsusp@gmail.com",
            displayName="Rev Susp",
            handle="@revsusp",
            role=UserRole.STUDENT,
            onboardingCompleted=True,
            isSuspended=True,
        )
        comm = Community(
            id="comm-rev-1",
            name="Rev Club",
            category=CommunityCategory.CLUB,
            description="Test",
            visibility="PUBLIC",
            purpose="Test",
            rules=[],
        )
        db.add_all([u_ok, u_susp, comm])
        db.flush()
        db.add(CommunityMember(userId=u_ok.id, communityId=comm.id, status="LEFT"))
        db.commit()

        revoked_users, revoked_rooms = sio_mod._find_revoked_users_and_memberships(
            [u_ok.id, u_susp.id],
            [(u_ok.id, comm.id), (u_susp.id, comm.id)],
        )
        assert u_susp.id in revoked_users
        assert u_ok.id not in revoked_users
        assert (u_ok.id, comm.id) in revoked_rooms
    finally:
        db.close()


def test_redis_pubsub_manager_uses_no_idle_socket_timeout(monkeypatch: pytest.MonkeyPatch):
    from app.integrations.realtime import socketio_server as sio_mod

    monkeypatch.setenv("ENVIRONMENT", "test")
    monkeypatch.setenv("REDIS_ENABLED", "true")
    monkeypatch.setenv("REDIS_URL", "redis://localhost:6379/0")
    monkeypatch.setenv("REALTIME_MANAGER", "redis")
    get_settings.cache_clear()

    mgr = sio_mod._build_client_manager()
    assert mgr is not None
    assert mgr.redis_options.get("socket_timeout") is None
    assert mgr.channel == "dlink:test:socketio"
    get_settings.cache_clear()


def test_distributed_emit_times_out_cleanly_on_redis_stall(monkeypatch: pytest.MonkeyPatch):
    import asyncio
    from app.integrations.realtime import socketio_server as sio_mod

    monkeypatch.setenv("ENVIRONMENT", "test")
    monkeypatch.setenv("REDIS_OPERATION_TIMEOUT_SECONDS", "0.05")
    get_settings.cache_clear()

    async def slow_emit(*args, **kwargs):
        await asyncio.sleep(0.5)

    monkeypatch.setattr(sio_mod, "_is_distributed_manager", lambda: True)
    monkeypatch.setattr(sio_mod.sio, "emit", slow_emit)
    monkeypatch.setattr(sio_mod.sio.manager, "get_participants", lambda ns, room: [("sid-1", "eio-1")])

    # Must not hang or raise when Redis pub/sub publish stalls
    asyncio.run(sio_mod.emit_realtime_event("community:message", {"id": "m1"}, rooms=["community:c1"]))
    get_settings.cache_clear()


def test_abuse_sensitive_limiters_fail_closed_and_content_write_bounded(monkeypatch: pytest.MonkeyPatch):
    from app.middleware.rate_limit import (
        content_write_rate_limiter,
        report_rate_limiter,
        upload_rate_limiter,
    )

    monkeypatch.setenv("ENVIRONMENT", "test")
    monkeypatch.setenv("MULTI_INSTANCE_MODE", "true")
    monkeypatch.setenv("REDIS_ENABLED", "true")
    monkeypatch.setenv("REDIS_URL", "redis://localhost:6379/0")
    monkeypatch.setenv("REALTIME_MANAGER", "redis")
    monkeypatch.setenv("RATE_LIMIT_BACKEND", "redis")
    get_settings.cache_clear()

    broken_redis = MagicMock()
    broken_redis.eval.side_effect = RuntimeError("redis down")
    monkeypatch.setattr("app.middleware.rate_limit.get_redis_client", lambda: broken_redis)

    req = MagicMock()
    req.state = MagicMock()
    req.state.auth = None
    req.headers = {}
    req.client = MagicMock(host="10.9.8.7")

    for limiter in (report_rate_limiter, upload_rate_limiter):
        with pytest.raises(Exception) as exc_info:
            limiter(req)
        assert getattr(exc_info.value, "status_code", None) == 503

    # content_write_rate_limiter divides 20 by 4 = 5 per instance in multi-instance fallback
    assert content_write_rate_limiter._fallback_memory_limit() == 5
    get_settings.cache_clear()


def test_socketio_handshake_race_handles_disconnect_keyerror(monkeypatch: pytest.MonkeyPatch):
    import asyncio
    from app.integrations.realtime import socketio_server as sio_mod

    monkeypatch.setenv("ENVIRONMENT", "test")
    monkeypatch.setenv("JWT_SECRET", "test-secret-key-at-least-32-characters-long")
    monkeypatch.setenv("REALTIME_MANAGER", "memory")
    get_settings.cache_clear()

    srv = sio_mod.create_socketio_server()
    token = sign_auth_token("u-race", UserRole.STUDENT)

    monkeypatch.setattr(sio_mod, "_authenticate_socket_user", lambda uid, role: (True, "STUDENT"))

    async def raise_keyerror(*args, **kwargs):
        raise KeyError("Session is disconnected")

    monkeypatch.setattr(srv, "save_session", raise_keyerror)

    connect_fn = srv.handlers["/"]["connect"]
    result = asyncio.run(connect_fn("sid-race", {}, {"token": token}))
    assert result is False
    assert list(srv.manager.get_rooms("sid-race", "/")) == []
    get_settings.cache_clear()


def test_database_readiness_bounded_on_unreachable_postgres(monkeypatch: pytest.MonkeyPatch):
    import time
    from app.database import session as sess_mod

    monkeypatch.setenv("ENVIRONMENT", "test")
    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://u:p@127.0.0.1:59999/dlink_none?sslmode=disable")
    get_settings.cache_clear()

    t0 = time.perf_counter()
    status = sess_mod.check_database_readiness(timeout_seconds=1.5)
    dt = time.perf_counter() - t0
    assert status == "unreachable"
    assert dt < 3.0
    get_settings.cache_clear()


def test_get_db_admission_control_prevents_thread_deadlock(monkeypatch: pytest.MonkeyPatch):
    import asyncio
    from fastapi import HTTPException
    from app.database import session as sess_mod

    monkeypatch.setenv("ENVIRONMENT", "test")
    monkeypatch.setenv("DATABASE_URL", "sqlite:///:memory:")
    get_settings.cache_clear()
    sess_mod.reset_engine_cache()
    sess_mod._db_semaphores.clear()
    monkeypatch.setattr(sess_mod, "_DB_ADMISSION_TIMEOUT_SECONDS", 0.05)

    async def _run():
        sem = sess_mod._get_db_semaphore()
        # Drain all semaphore slots to simulate saturated DB pool
        for _ in range(sem._value):
            await sem.acquire()
        gen = sess_mod.get_db()
        try:
            await gen.__anext__()
            raise AssertionError("Expected 503 when DB admission semaphore is saturated")
        except HTTPException as exc:
            assert exc.status_code == 503
            assert exc.headers.get("Retry-After") == "1"
        finally:
            await gen.aclose()

    asyncio.run(_run())
    sess_mod._db_semaphores.clear()
    sess_mod.reset_engine_cache()
    get_settings.cache_clear()
