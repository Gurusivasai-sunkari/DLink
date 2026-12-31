"""Permanent regression tests for FINAL-05B Alembic index migration 0017."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import create_engine

from app.database.session import Base

BACKEND_DIR = Path(__file__).resolve().parents[1]


def test_alembic_single_head_is_0017() -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    script = ScriptDirectory.from_config(cfg)
    heads = script.get_heads()
    assert len(heads) == 1
    assert heads[0] == "0022_fun_zone_replies_reactions"
    assert script.get_revision("0017_feed_performance_indexes") is not None
    rev = script.get_revision("0017_feed_performance_indexes")
    assert rev.down_revision == "0016_chat_message_idempotency"
    assert script.get_revision("0018_sessions_post_idem").down_revision == "0017_feed_performance_indexes"
    assert script.get_revision("0017_ml_moderation_logs").down_revision == "0018_sessions_post_idem"
    assert script.get_revision("0019_funzone_schedule_lifecycle").down_revision == "0017_ml_moderation_logs"


def test_sqlalchemy_metadata_contains_feed_indexes() -> None:
    pr_indexes = {idx.name for idx in Base.metadata.tables["PostReaction"].indexes}
    cm_indexes = {idx.name for idx in Base.metadata.tables["Comment"].indexes}
    bm_indexes = {idx.name for idx in Base.metadata.tables["Bookmark"].indexes}
    assert "PostReaction_userId_createdAt_idx" in pr_indexes
    assert "Comment_authorId_createdAt_idx" in cm_indexes
    assert "Bookmark_postId_idx" in bm_indexes


def test_offline_postgresql_ddl_0016_to_0017() -> None:
    env = os.environ.copy()
    env.pop("DLINK_REQUIRE_LOCAL_DB", None)
    env.pop("DLINK_EXPECTED_LOCAL_DB", None)
    env["DATABASE_URL"] = "postgresql+psycopg://postgres:postgres@127.0.0.1:5432/dlink_offline"
    env["DIRECT_URL"] = env["DATABASE_URL"]
    env["JWT_SECRET"] = "offline-ddl-test-secret-32chars!!"
    env["ENVIRONMENT"] = "test"
    proc = subprocess.run(
        [
            sys.executable,
            "-m",
            "alembic",
            "upgrade",
            "0016_chat_message_idempotency:0017_feed_performance_indexes",
            "--sql",
        ],
        cwd=str(BACKEND_DIR),
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    sql = proc.stdout
    assert 'CREATE INDEX CONCURRENTLY IF NOT EXISTS "PostReaction_userId_createdAt_idx"' in sql
    assert 'CREATE INDEX CONCURRENTLY IF NOT EXISTS "Comment_authorId_createdAt_idx"' in sql
    assert 'CREATE INDEX CONCURRENTLY IF NOT EXISTS "Bookmark_postId_idx"' in sql


def test_sqlite_upgrade_downgrade_0017(tmp_path: Path, monkeypatch) -> None:
    db_path = tmp_path / "mig_05b.db"
    db_url = f"sqlite:///{db_path.as_posix()}"
    env = os.environ.copy()
    env.pop("DLINK_REQUIRE_LOCAL_DB", None)
    env.pop("DLINK_EXPECTED_LOCAL_DB", None)
    env["DATABASE_URL"] = db_url
    env["DIRECT_URL"] = db_url
    env["JWT_SECRET"] = "sqlite-mig-test-secret-32chars!!"
    env["ENVIRONMENT"] = "test"

    eng = create_engine(db_url)
    try:
        Base.metadata.create_all(bind=eng)
        with eng.begin() as conn:
            for idx_name in ("PostReaction_userId_createdAt_idx", "Comment_authorId_createdAt_idx", "Bookmark_postId_idx"):
                conn.exec_driver_sql(f'DROP INDEX IF EXISTS "{idx_name}"')
    finally:
        eng.dispose()

    for args in (
        ["stamp", "0016_chat_message_idempotency"],
        ["upgrade", "0017_feed_performance_indexes"],
        ["downgrade", "0016_chat_message_idempotency"],
        ["upgrade", "0017_feed_performance_indexes"],
    ):
        subprocess.run(
            [sys.executable, "-m", "alembic", *args],
            cwd=str(BACKEND_DIR),
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )

    eng2 = create_engine(db_url)
    try:
        with eng2.connect() as conn:
            names = {
                r[0]
                for r in conn.exec_driver_sql(
                    "SELECT name FROM sqlite_master WHERE type='index'"
                ).fetchall()
            }
            assert "PostReaction_userId_createdAt_idx" in names
            assert "Comment_authorId_createdAt_idx" in names
            assert "Bookmark_postId_idx" in names
    finally:
        eng2.dispose()
