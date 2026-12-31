from __future__ import annotations

import io
import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, text
from sqlalchemy.exc import IntegrityError

import app.models  # noqa: F401
from app.core.config import get_settings
from app.database.session import (
    Base,
    build_postgres_connect_args,
    check_database_readiness,
    get_engine,
    normalize_postgres_url,
    reset_engine_cache,
)
from app.main import create_fastapi_app
from app.models.entities import Post, User
from app.models.enums import UserRole


def test_normalize_postgres_url():
    assert (
        normalize_postgres_url("postgresql://user:pass@ep-demo.aws.neon.tech/neondb")
        == "postgresql+psycopg://user:pass@ep-demo.aws.neon.tech/neondb"
    )
    assert (
        normalize_postgres_url("postgres://user:pass@ep-demo.aws.neon.tech/neondb")
        == "postgresql+psycopg://user:pass@ep-demo.aws.neon.tech/neondb"
    )
    assert (
        normalize_postgres_url("postgresql+psycopg://user:pass@localhost:5432/dlink")
        == "postgresql+psycopg://user:pass@localhost:5432/dlink"
    )
    assert normalize_postgres_url("sqlite:///./test.db") == "sqlite:///./test.db"


def test_build_postgres_connect_args_for_neon_and_local():
    pooled_args = build_postgres_connect_args(
        "postgresql+psycopg://u:p@ep-cool-pooler.us-east-2.aws.neon.tech/neondb"
    )
    assert pooled_args["connect_timeout"] == 10
    assert pooled_args["sslmode"] == "require"
    assert pooled_args["prepare_threshold"] is None

    explicit_ssl_args = build_postgres_connect_args(
        "postgresql+psycopg://u:p@ep-cool.us-east-2.aws.neon.tech/neondb?sslmode=verify-full"
    )
    assert explicit_ssl_args["connect_timeout"] == 10
    assert "sslmode" not in explicit_ssl_args
    assert "prepare_threshold" not in explicit_ssl_args

    local_args = build_postgres_connect_args("postgresql+psycopg://u:p@localhost:5432/dlink")
    assert local_args == {"connect_timeout": 10}


def test_alembic_offline_postgresql_sql_generation(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
):
    monkeypatch.delenv("DLINK_REQUIRE_LOCAL_DB", raising=False)
    monkeypatch.delenv("DLINK_EXPECTED_LOCAL_DB", raising=False)
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@ep-pooler.aws.neon.tech/neondb?sslmode=require")
    monkeypatch.setenv("DIRECT_URL", "postgresql://u:p@ep-direct.aws.neon.tech/neondb?sslmode=require")
    get_settings.cache_clear()
    try:
        cfg = Config("alembic.ini")
        command.upgrade(cfg, "head", sql=True)
        sql_output = capsys.readouterr().out
        assert 'CREATE TABLE "User"' in sql_output
        assert 'CREATE TABLE "Post"' in sql_output
        assert 'CREATE TABLE "PollVote"' in sql_output
        assert "0004_phase5_persistence" in sql_output
    finally:
        get_settings.cache_clear()


def test_health_and_readiness_distinguish_db_states(monkeypatch: pytest.MonkeyPatch, tmp_path):
    reset_engine_cache()
    try:
        monkeypatch.setenv("ENVIRONMENT", "development")
        monkeypatch.setenv("DATABASE_URL", "")
        get_settings.cache_clear()
        assert check_database_readiness() == "not_configured"

        db_file = tmp_path / "readiness.db"
        monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_file}")
        get_settings.cache_clear()
        assert check_database_readiness() == "schema_incompatible"
        Base.metadata.create_all(bind=get_engine())
        assert check_database_readiness() == "connected"

        monkeypatch.setenv("ENVIRONMENT", "production")
        monkeypatch.setenv("FRONTEND_URL", "https://dlink.example.com")
        monkeypatch.setenv("JWT_SECRET", "prod-test-secret-with-at-least-32-characters!!")
        monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://secret_user:secret_pass@localhost:59999/neondb")
        get_settings.cache_clear()
        reset_engine_cache()

        prod_app = create_fastapi_app()
        client = TestClient(prod_app)
        res = client.get("/api/health")
        assert res.status_code == 200
        body = res.json()
        assert body == {
            "ok": True,
            "service": "dlink-fastapi-backend",
            "database": "unreachable",
        }
        assert "secret_user" not in res.text
        assert "secret_pass" not in res.text
    finally:
        reset_engine_cache()
        get_settings.cache_clear()


def test_isolated_sqlite_crud_rollback_and_constraints(tmp_path):
    db_file = tmp_path / "crud_verify.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})

    @event.listens_for(engine, "connect")
    def _enable_sqlite_fk(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    Base.metadata.create_all(bind=engine)
    try:
        with engine.begin() as conn:
            assert conn.execute(text("SELECT 1")).scalar_one() == 1

        from sqlalchemy.orm import sessionmaker

        SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
        with SessionLocal() as db:
            # Create
            user = User(
                id="phase10_test_user",
                email="phase10.test@srmap.edu.in",
                registrationNumber="AP22110019999",
                displayName="Phase 10 Test",
                handle="phase10_test",
                role=UserRole.STUDENT,
            )
            db.add(user)
            db.commit()

            # Read & Update
            fetched = db.get(User, "phase10_test_user")
            assert fetched is not None
            fetched.displayName = "Phase 10 Updated"
            db.commit()
            assert db.get(User, "phase10_test_user").displayName == "Phase 10 Updated"

            # Unique constraint
            dup = User(
                id="phase10_test_user_2",
                email="phase10.test@srmap.edu.in",
                registrationNumber="AP22110019998",
                displayName="Dup Email",
                handle="phase10_dup",
            )
            db.add(dup)
            with pytest.raises(IntegrityError):
                db.commit()
            db.rollback()

            # Foreign key constraint
            bad_post = Post(
                id="phase10_bad_post",
                authorId="nonexistent_author",
                content="Should fail FK",
            )
            db.add(bad_post)
            with pytest.raises(IntegrityError):
                db.commit()
            db.rollback()

            # Delete cleanup
            target = db.get(User, "phase10_test_user")
            db.delete(target)
            db.commit()
            assert db.get(User, "phase10_test_user") is None
    finally:
        engine.dispose()
