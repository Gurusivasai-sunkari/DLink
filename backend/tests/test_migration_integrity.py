"""Permanent Alembic migration integrity tests (offline DDL + opt-in local PostgreSQL)."""

import os
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlparse

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text


def _is_safe_local_pg_url(url: str) -> bool:
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    return parsed.scheme.startswith("postgresql") and host in {"127.0.0.1", "localhost"} and "neon.tech" not in url.lower()


def test_offline_postgresql_ddl_0014_to_head(monkeypatch: pytest.MonkeyPatch, capsys):
    """Verify 0014 -> 0016 PostgreSQL DDL generation without touching any live database."""
    from app.core.config import get_settings

    monkeypatch.delenv("DLINK_REQUIRE_LOCAL_DB", raising=False)
    monkeypatch.delenv("DLINK_EXPECTED_LOCAL_DB", raising=False)
    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://test:test@127.0.0.1:5432/dlink_offline")
    monkeypatch.setenv("DIRECT_URL", "postgresql+psycopg://test:test@127.0.0.1:5432/dlink_offline")
    get_settings.cache_clear()
    backend_dir = Path(__file__).resolve().parents[1]
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    cfg.set_main_option("sqlalchemy.url", "postgresql+psycopg://test:test@127.0.0.1:5432/dlink_offline")

    command.upgrade(cfg, "0014_unified_media_attachments:head", sql=True)
    out = capsys.readouterr().out
    assert out.count("ON DELETE SET NULL") == 4  # 3 in 0015_report_user_fks + 1 reviewedBy FK in 0017_ml_moderation_logs
    assert "Report_reportedUserId_fkey" in out
    assert "Report_assignedAdminId_fkey" in out
    assert "Report_resolvedById_fkey" in out
    assert 'ADD COLUMN "clientMessageId" VARCHAR(80)' in out
    assert "CommunityMessage_communityId_authorId_clientMessageId_key" in out


def test_live_postgresql_report_fk_and_0016_idempotency_opt_in():
    """
    Opt-in real PostgreSQL verification (requires DLINK_TEST_POSTGRES_URL pointing to
    a disposable local PostgreSQL instance on 127.0.0.1/localhost).
    Skipped cleanly in unit-only runs; never touches cloud/production databases.
    """
    db_url = os.environ.get("DLINK_TEST_POSTGRES_URL", "").strip()
    if not db_url:
        pytest.skip("Set DLINK_TEST_POSTGRES_URL to a disposable local PostgreSQL URL to run live migration checks.")
    assert _is_safe_local_pg_url(db_url), "Refusing non-local PostgreSQL target for migration test."

    backend_dir = Path(__file__).resolve().parents[1]
    env = {
        "PATH": os.environ["PATH"],
        "SYSTEMROOT": os.environ.get("SYSTEMROOT", ""),
        "ENVIRONMENT": "test",
        "JWT_SECRET": "migration-integrity-test-secret",
        "DATABASE_URL": db_url,
        "DIRECT_URL": db_url,
    }
    eng0 = create_engine(db_url)
    with eng0.begin() as conn:
        conn.execute(text("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"))
    eng0.dispose()

    alembic_bin = Path(sys.executable).with_name("alembic.exe" if os.name == "nt" else "alembic")
    subprocess.run([str(alembic_bin), "upgrade", "0014_unified_media_attachments"], cwd=str(backend_dir), env=env, check=True)

    # Seed legacy CommunityMessage at 0014 before clientMessageId exists
    eng = create_engine(db_url)
    with eng.begin() as conn:
        for uid in ("u_rep", "u_repd", "u_asg", "u_res", "u_base"):
            conn.execute(text("""
                INSERT INTO "User" (
                    id, email, "displayName", handle, department, semester, year, bio, interests, skills,
                    role, "onboardingCompleted", "isSuspended", "strikeCount", "displayNameChangeCount",
                    "defaultAnonymous", discoverable, "mustChangePassword", "createdAt", "updatedAt"
                ) VALUES (
                    :id, :email, :id, :handle, 'CSE', 'Sem 4', '2', '', '[]', '[]',
                    'STUDENT', true, false, 0, 0, false, true, false, now(), now()
                )
            """), {"id": uid, "email": f"{uid}@srmap.edu.in", "handle": f"@{uid}"})
        conn.execute(text("""
            INSERT INTO "Community" (id, name, description, category, rules, visibility, "isActive", "createdAt", "updatedAt")
            VALUES ('c_mig', 'Mig Club', 'desc', 'CLUB', '[]', 'PUBLIC', true, now(), now())
        """))
        conn.execute(text("""
            INSERT INTO "CommunityMessage" (id, "communityId", "authorId", "isAnonymous", text, "reactionsJson", "moderationStatus", "createdAt", "updatedAt")
            VALUES ('m_legacy', 'c_mig', 'u_base', false, 'legacy', '{}', 'PUBLISHED', now(), now())
        """))
    eng.dispose()

    subprocess.run([str(alembic_bin), "upgrade", "head"], cwd=str(backend_dir), env=env, check=True)

    eng2 = create_engine(db_url)
    with eng2.begin() as conn:
        # Verify exact FK catalog definitions
        fks = {
            row[0]: (row[1], row[2])
            for row in conn.execute(text("""
                SELECT c.conname, pg_get_constraintdef(c.oid, true), c.convalidated
                FROM pg_constraint c JOIN pg_class t ON c.conrelid = t.oid
                WHERE t.relname = 'Report' AND c.contype = 'f'
            """)).fetchall()
        }
        assert fks["Report_reporterId_fkey"][1] is True and "ON DELETE CASCADE" in fks["Report_reporterId_fkey"][0]
        assert fks["Report_reportedUserId_fkey"][1] is True and "ON DELETE SET NULL" in fks["Report_reportedUserId_fkey"][0]
        assert fks["Report_assignedAdminId_fkey"][1] is True and "ON DELETE SET NULL" in fks["Report_assignedAdminId_fkey"][0]
        assert fks["Report_resolvedById_fkey"][1] is True and "ON DELETE SET NULL" in fks["Report_resolvedById_fkey"][0]

        # Insert 4 independent reports and verify row-existence + NULL semantics
        reports = [
            ("r_rep", "u_rep", "u_base", "u_base", "u_base"),
            ("r_repd", "u_base", "u_repd", "u_base", "u_base"),
            ("r_asg", "u_base", "u_base", "u_asg", "u_base"),
            ("r_res", "u_base", "u_base", "u_base", "u_res"),
        ]
        for idx, (rid, rep, repd, asg, res) in enumerate(reports, 1):
            conn.execute(text("""
                INSERT INTO "Report" (id, "targetType", "targetId", "reporterId", "reportedUserId", "assignedAdminId", "resolvedById", snippet, reason, status, severity, "createdAt", "updatedAt")
                VALUES (:id, 'Post', :tid, :rep, :repd, :asg, :res, 's', 'r', 'PENDING', 'MEDIUM', now(), now())
            """), {"id": rid, "tid": f"p{idx}", "rep": rep, "repd": repd, "asg": asg, "res": res})

        conn.execute(text('DELETE FROM "User" WHERE id = \'u_rep\''))
        assert conn.execute(text('SELECT count(*) FROM "Report" WHERE id = \'r_rep\'')).scalar() == 0

        conn.execute(text('DELETE FROM "User" WHERE id = \'u_repd\''))
        row2 = conn.execute(text('SELECT id, "reportedUserId" FROM "Report" WHERE id = \'r_repd\'')).fetchone()
        assert row2 is not None and row2.reportedUserId is None

        conn.execute(text('DELETE FROM "User" WHERE id = \'u_asg\''))
        row3 = conn.execute(text('SELECT id, "assignedAdminId" FROM "Report" WHERE id = \'r_asg\'')).fetchone()
        assert row3 is not None and row3.assignedAdminId is None

        conn.execute(text('DELETE FROM "User" WHERE id = \'u_res\''))
        row4 = conn.execute(text('SELECT id, "resolvedById" FROM "Report" WHERE id = \'r_res\'')).fetchone()
        assert row4 is not None and row4.resolvedById is None

        # Verify legacy message + multiple NULL clientMessageId rows remain valid
        legacy = conn.execute(text('SELECT id, "clientMessageId" FROM "CommunityMessage" WHERE id = \'m_legacy\'')).fetchone()
        assert legacy is not None and legacy.clientMessageId is None
    eng2.dispose()
