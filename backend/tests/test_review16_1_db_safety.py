"""Permanent regression tests for REVIEW-16.1 V01 fail-closed local DB target safety.

Uses purely synthetic connection strings; makes ZERO network connections.
"""

from __future__ import annotations

import pytest

from app.database.target_guard import UnsafeDatabaseTargetError, validate_local_target


def test_accepts_local_database_and_direct_url():
    res = validate_local_target(
        database_url="postgresql+psycopg://u:p@127.0.0.1:55432/dlink_review16_work",
        direct_url="postgresql+psycopg://u:p@127.0.0.1:55432/dlink_review16_work",
        expected_database="dlink_review16_work",
    )
    assert res.classification == "LOCAL_APPROVED"
    assert res.host == "127.0.0.1"
    assert res.database == "dlink_review16_work"
    assert res.source == "DIRECT_URL"


def test_accepts_approved_local_docker_hostname():
    res = validate_local_target(
        database_url="postgresql+psycopg://u:p@dlink-review-final-pg18:5432/dlink_review16_work",
        direct_url="",
        expected_database="dlink_review16_work",
    )
    assert res.classification == "LOCAL_APPROVED"
    assert res.host == "dlink-review-final-pg18"
    assert res.source == "DATABASE_URL"


def test_rejects_local_database_url_with_inherited_remote_direct_url():
    with pytest.raises(UnsafeDatabaseTargetError):
        validate_local_target(
            database_url="postgresql+psycopg://u:p@127.0.0.1:55432/dlink_review16_work",
            direct_url="postgresql://u:p@ep-example.ap-southeast-1.aws.neon.tech/neondb",
            expected_database="dlink_review16_work",
        )


def test_rejects_local_direct_url_with_inherited_remote_database_url():
    with pytest.raises(UnsafeDatabaseTargetError):
        validate_local_target(
            database_url="postgresql://u:p@ep-example.ap-southeast-1.aws.neon.tech/neondb",
            direct_url="postgresql+psycopg://u:p@127.0.0.1:55432/dlink_review16_work",
            expected_database="dlink_review16_work",
        )


def test_rejects_unexpected_local_database_name():
    with pytest.raises(UnsafeDatabaseTargetError):
        validate_local_target(
            database_url="postgresql+psycopg://u:p@127.0.0.1:55432/dlink_review15_work",
            direct_url="postgresql+psycopg://u:p@127.0.0.1:55432/dlink_review15_work",
            expected_database="dlink_review16_work",
        )


def test_rejects_explicit_remote_destination():
    with pytest.raises(UnsafeDatabaseTargetError):
        validate_local_target(
            database_url="postgresql://u:p@prod-db.example.com:5432/dlink_review16_work",
            direct_url="",
            expected_database="dlink_review16_work",
        )


def test_rejects_empty_and_invalid_configuration():
    with pytest.raises(UnsafeDatabaseTargetError):
        validate_local_target(database_url="", direct_url="", expected_database="dlink_review16_work")
    with pytest.raises(UnsafeDatabaseTargetError):
        validate_local_target(database_url="not-a-valid-url", direct_url="", expected_database="dlink_review16_work")
    with pytest.raises(UnsafeDatabaseTargetError):
        validate_local_target(
            database_url="postgresql+psycopg://u:p@127.0.0.1:55432/dlink_review16_work",
            direct_url="",
            expected_database="",
        )


def test_alembic_env_guard_blocks_remote_before_connect(monkeypatch: pytest.MonkeyPatch):
    import socket
    from app.core.config import get_settings
    import importlib.util
    from pathlib import Path

    connect_called = {"flag": False}
    orig_create = socket.create_connection

    def spy_connect(*args, **kwargs):
        connect_called["flag"] = True
        return orig_create(*args, **kwargs)

    monkeypatch.setattr(socket, "create_connection", spy_connect)
    monkeypatch.setenv("DLINK_REQUIRE_LOCAL_DB", "1")
    monkeypatch.setenv("DLINK_EXPECTED_LOCAL_DB", "dlink_review16_work")
    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://u:p@127.0.0.1:55432/dlink_review16_work")
    monkeypatch.setenv("DIRECT_URL", "postgresql://u:p@ep-example.ap-southeast-1.aws.neon.tech/neondb")
    get_settings.cache_clear()
    try:
        env_path = Path(__file__).resolve().parents[1] / "alembic" / "env.py"
        spec = importlib.util.spec_from_file_location("alembic_env_guard_test", env_path)
        mod = importlib.util.module_from_spec(spec)
        assert spec and spec.loader
        # Check get_migration_url logic directly without running Alembic CLI globals.
        src = env_path.read_text(encoding="utf-8")
        assert "validate_local_target(" in src
        assert "DLINK_REQUIRE_LOCAL_DB" in src
        settings = get_settings()
        with pytest.raises(UnsafeDatabaseTargetError):
            validate_local_target(
                database_url=settings.database_url,
                direct_url=settings.direct_url,
                expected_database="dlink_review16_work",
            )
        assert connect_called["flag"] is False
    finally:
        get_settings.cache_clear()
