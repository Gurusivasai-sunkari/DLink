"""Phase 12B: Real PostgreSQL 18 Migration Verification (Fresh & 0014->0015->0016).

Runs inside the isolated Docker network against the disposable postgres container.
Fails closed if any target hostname looks like Neon or production.
"""
import os
import subprocess
import sys
import time
import uuid
from urllib.parse import urlparse

import psycopg
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.exc import IntegrityError


def assert_isolated_target(url: str) -> None:
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if not host or "neon" in host or host not in ("postgres", "localhost", "127.0.0.1"):
        raise RuntimeError(f"Refusing to run against non-isolated database host: {host!r}")
    dbname = parsed.path.lstrip("/")
    if not dbname.startswith("dlink_") or "prod" in dbname or dbname == "neondb":
        raise RuntimeError(f"Refusing to run against non-test database name: {dbname!r}")


def run_alembic(db_url: str, *args: str, expect_fail: bool = False) -> float:
    env = os.environ.copy()
    env["DATABASE_URL"] = db_url
    env["DIRECT_URL"] = db_url
    t0 = time.perf_counter()
    res = subprocess.run(
        ["alembic", *args],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    dt = time.perf_counter() - t0
    if expect_fail:
        if res.returncode == 0:
            raise RuntimeError(f"Expected alembic {' '.join(args)} to fail, but it succeeded")
        print(f"  [alembic {' '.join(args)}] failed as expected in {dt:.3f}s")
        return dt
    if res.returncode != 0:
        raise RuntimeError(
            f"alembic {' '.join(args)} failed ({res.returncode}):\nSTDOUT:\n{res.stdout}\nSTDERR:\n{res.stderr}"
        )
    print(f"  [alembic {' '.join(args)}] completed in {dt:.3f}s")
    if res.stdout.strip():
        for line in res.stdout.strip().splitlines()[-5:]:
            print(f"    {line}")
    return dt


def main() -> int:
    base_url = os.environ.get(
        "TEST_PG_BASE_URL",
        "postgresql+psycopg://dlink_test:dlink_local_test_pg_pw@postgres:5432/dlink_test?sslmode=disable",
    )
    assert_isolated_target(base_url)

    # 1. Fresh DB migration replay on dlink_test
    print("=== Part A: Fresh PostgreSQL 18 Migration Replay (dlink_test) ===")
    dt_fresh = run_alembic(base_url, "upgrade", "head")
    run_alembic(base_url, "current")

    engine = create_engine(base_url)
    insp = inspect(engine)
    tables = sorted(insp.get_table_names(schema="public"))
    print(f"  Tables created ({len(tables)}): {', '.join(tables)}")
    assert "User" in tables and "Report" in tables and "CommunityMessage" in tables

    report_fks = insp.get_foreign_keys("Report", schema="public")
    print(f"  Report FKs: {[(fk['name'], fk['constrained_columns'], fk['options']) for fk in report_fks]}")
    msg_uqs = insp.get_unique_constraints("CommunityMessage", schema="public")
    print(f"  CommunityMessage Unique Constraints: {msg_uqs}")
    engine.dispose()

    # 2. Existing 0014 -> 0015 -> 0016 upgrade simulation on disposable dlink_upgrade_test
    print("\n=== Part B: 0014 -> 0015 -> 0016 Upgrade Simulation (dlink_upgrade_test) ===")
    raw_admin_url = base_url.replace("postgresql+psycopg://", "postgresql://")
    with psycopg.connect(raw_admin_url, autocommit=True) as conn:
        conn.execute("DROP DATABASE IF EXISTS dlink_upgrade_test")
        conn.execute("CREATE DATABASE dlink_upgrade_test")

    upgrade_url = base_url.split("?")[0].rsplit("/", 1)[0] + "/dlink_upgrade_test?sslmode=disable"
    assert_isolated_target(upgrade_url)

    run_alembic(upgrade_url, "upgrade", "0014_unified_media_attachments")

    u_engine = create_engine(upgrade_url)
    reporter_id = str(uuid.uuid4())
    reported_id = str(uuid.uuid4())
    admin_id = str(uuid.uuid4())
    comm_id = str(uuid.uuid4())
    post_id = str(uuid.uuid4())
    report_id = str(uuid.uuid4())
    orphan_report_id = str(uuid.uuid4())
    msg1_id = str(uuid.uuid4())
    msg2_id = str(uuid.uuid4())
    asset_id = str(uuid.uuid4())
    attach_id = str(uuid.uuid4())

    with u_engine.begin() as conn:
        for uid, reg, email, handle, role in [
            (reporter_id, "TEST-001", "reporter@srmap.edu.in", "reporter_test", "STUDENT"),
            (reported_id, "TEST-002", "reported@srmap.edu.in", "reported_test", "STUDENT"),
            (admin_id, "TEST-ADM", "admin@srmap.edu.in", "admin_test", "ADMIN"),
        ]:
            conn.execute(
                text(
                    'INSERT INTO "User" (id, "registrationNumber", email, "passwordHash", "displayName", handle, '
                    'department, semester, year, bio, interests, skills, role, "strikeCount", "isSuspended", '
                    '"mustChangePassword", "onboardingCompleted", "defaultAnonymous", discoverable, "displayNameChangeCount", '
                    '"createdAt", "updatedAt") '
                    "VALUES (:id, :reg, :email, 'hash', :handle, :handle, 'CSE', 'Sem 1', '1st Year', '', '[]', '[]', "
                    ":role, 0, false, false, true, false, true, 0, NOW(), NOW())"
                ),
                {"id": uid, "reg": reg, "email": email, "handle": handle, "role": role},
            )
        conn.execute(
            text(
                'INSERT INTO "Community" (id, name, description, category, visibility, purpose, "interestTags", rules, '
                '"isActive", "isArchived", "createdAt", "updatedAt") '
                "VALUES (:id, 'Test Comm', 'Desc', 'DEPARTMENT', 'PUBLIC', '', '[]', '[]', true, false, NOW(), NOW())"
            ),
            {"id": comm_id},
        )
        conn.execute(
            text(
                'INSERT INTO "CommunityMember" (id, "communityId", "userId", role, status, "isModerator", "joinedAt") '
                "VALUES (:id, :cid, :uid, 'MEMBER', 'JOINED', false, NOW())"
            ),
            {"id": str(uuid.uuid4()), "cid": comm_id, "uid": reporter_id},
        )
        conn.execute(
            text(
                'INSERT INTO "Post" (id, "communityId", category, "isAnonymous", "authorId", content, "imageUrls", tags, '
                '"isAnnouncement", "isSharedToCampus", "isArchived", "moderationStatus", "createdAt", "updatedAt") '
                "VALUES (:id, :cid, 'GENERAL', false, :uid, 'Seed post', '[]', '[]', false, false, false, 'PUBLISHED', NOW(), NOW())"
            ),
            {"id": post_id, "cid": comm_id, "uid": reporter_id},
        )
        conn.execute(
            text(
                'INSERT INTO "Report" (id, "reporterId", "reportedUserId", "assignedAdminId", "resolvedById", '
                '"targetType", "targetId", snippet, reason, status, severity, "createdAt", "updatedAt") '
                "VALUES (:id, :rep, :reped, :adm, :adm, 'POST', :pid, 'snippet', 'spam', 'RESOLVED', 'MEDIUM', NOW(), NOW())"
            ),
            {"id": report_id, "rep": reporter_id, "reped": reported_id, "adm": admin_id, "pid": post_id},
        )
        # Seed an orphan report temporarily to verify 0015 fails atomically on orphans
        conn.execute(
            text(
                'INSERT INTO "Report" (id, "reporterId", "reportedUserId", "targetType", "targetId", snippet, reason, status, severity, "createdAt", "updatedAt") '
                "VALUES (:id, :rep, :orphan, 'POST', :pid2, 'orphan', 'spam', 'PENDING', 'LOW', NOW(), NOW())"
            ),
            {"id": orphan_report_id, "rep": reporter_id, "orphan": str(uuid.uuid4()), "pid2": str(uuid.uuid4())},
        )
        conn.execute(
            text(
                'INSERT INTO "CommunityMessage" (id, "communityId", "authorId", "isAnonymous", text, "reactionsJson", "moderationStatus", "createdAt", "updatedAt") '
                "VALUES (:m1, :cid, :uid, false, 'Hello 1', '{}', 'PUBLISHED', NOW(), NOW()), "
                "(:m2, :cid, :uid, false, 'Hello 2', '{}', 'PUBLISHED', NOW(), NOW())"
            ),
            {"m1": msg1_id, "m2": msg2_id, "cid": comm_id, "uid": reporter_id},
        )
        conn.execute(
            text(
                'INSERT INTO "MediaAsset" (id, "ownerId", "objectKey", "mimeType", extension, "sizeBytes", purpose, "mediaKind", status, "expiresAt", "createdAt", "updatedAt") '
                "VALUES (:id, :uid, 'test/key.png', 'image/png', 'png', 1024, 'post', 'image', 'VERIFIED', NOW() + interval '1 day', NOW(), NOW())"
            ),
            {"id": asset_id, "uid": reporter_id},
        )
        conn.execute(
            text(
                'INSERT INTO "MediaAttachment" (id, "mediaId", "targetType", "targetId", position, "createdAt") '
                "VALUES (:id, :mid, 'POST', :pid, 0, NOW())"
            ),
            {"id": attach_id, "mid": asset_id, "pid": post_id},
        )

    print("  Seeded synthetic 0014 records successfully.")

    # Verify 0015 fails atomically when an orphan reportedUserId exists
    run_alembic(upgrade_url, "upgrade", "0015_report_user_fks", expect_fail=True)

    # Clean up the synthetic orphan record and re-run 0015
    with u_engine.begin() as conn:
        conn.execute(text('DELETE FROM "Report" WHERE id = :id'), {"id": orphan_report_id})

    dt_0015 = run_alembic(upgrade_url, "upgrade", "0015_report_user_fks")
    dt_0016 = run_alembic(upgrade_url, "upgrade", "0016_chat_message_idempotency")

    # Verify 0015 & 0016 constraints and behavior
    u_insp = inspect(u_engine)
    fks = {fk["name"]: fk for fk in u_insp.get_foreign_keys("Report", schema="public")}
    for col in ("reportedUserId", "assignedAdminId", "resolvedById"):
        fk_name = f"Report_{col}_fkey"
        assert fk_name in fks, f"Missing {fk_name}"
        assert fks[fk_name]["options"].get("ondelete") == "SET NULL", f"{fk_name} ondelete mismatch: {fks[fk_name]}"
    assert fks["Report_reporterId_fkey"]["options"].get("ondelete") == "CASCADE"
    print("  Verified 0015 Report FKs (ON DELETE SET NULL) and reporterId (ON DELETE CASCADE).")

    # Test ON DELETE SET NULL inside a rolled-back transaction
    with u_engine.connect() as conn:
        trans = conn.begin()
        conn.execute(text('DELETE FROM "User" WHERE id = :id'), {"id": reported_id})
        row = conn.execute(
            text('SELECT "reportedUserId", "reporterId" FROM "Report" WHERE id = :id'),
            {"id": report_id},
        ).fetchone()
        assert row is not None and row[0] is None and row[1] == reporter_id
        trans.rollback()
    print("  Verified Report.reportedUserId becomes NULL on User delete while Report & reporterId stay intact.")

    # Verify 0016 NULL clientMessageId rows & unique constraint
    with u_engine.connect() as conn:
        null_count = conn.execute(
            text('SELECT COUNT(*) FROM "CommunityMessage" WHERE "clientMessageId" IS NULL')
        ).scalar_one()
        assert null_count == 2
        # Insert non-NULL clientMessageId
        conn.execute(
            text(
                'INSERT INTO "CommunityMessage" (id, "communityId", "authorId", "isAnonymous", text, "reactionsJson", "moderationStatus", "clientMessageId", "createdAt", "updatedAt") '
                "VALUES (:id, :cid, :uid, false, 'Idem 1', '{}', 'PUBLISHED', 'cid-abc', NOW(), NOW())"
            ),
            {"id": str(uuid.uuid4()), "cid": comm_id, "uid": reporter_id},
        )
        conn.commit()
        # Duplicate non-NULL (communityId, authorId, clientMessageId) must fail
        try:
            conn.execute(
                text(
                    'INSERT INTO "CommunityMessage" (id, "communityId", "authorId", "isAnonymous", text, "reactionsJson", "moderationStatus", "clientMessageId", "createdAt", "updatedAt") '
                    "VALUES (:id, :cid, :uid, false, 'Idem dup', '{}', 'PUBLISHED', 'cid-abc', NOW(), NOW())"
                ),
                {"id": str(uuid.uuid4()), "cid": comm_id, "uid": reporter_id},
            )
            conn.commit()
            raise AssertionError("Duplicate clientMessageId should have raised IntegrityError")
        except IntegrityError:
            conn.rollback()
        # Different user with same clientMessageId must succeed
        conn.execute(
            text(
                'INSERT INTO "CommunityMessage" (id, "communityId", "authorId", "isAnonymous", text, "reactionsJson", "moderationStatus", "clientMessageId", "createdAt", "updatedAt") '
                "VALUES (:id, :cid, :uid, false, 'Idem other user', '{}', 'PUBLISHED', 'cid-abc', NOW(), NOW())"
            ),
            {"id": str(uuid.uuid4()), "cid": comm_id, "uid": admin_id},
        )
        conn.commit()
    print("  Verified 0016 NULL preservation, duplicate rejection, rollback recovery, and cross-user isolation.")

    # Test downgrade 0014 and re-upgrade head
    dt_down = run_alembic(upgrade_url, "downgrade", "0014_unified_media_attachments")
    dt_reup = run_alembic(upgrade_url, "upgrade", "head")
    print(f"  Downgrade->Re-upgrade timings: downgrade={dt_down:.3f}s, re-upgrade={dt_reup:.3f}s")

    u_engine.dispose()
    with psycopg.connect(raw_admin_url, autocommit=True) as conn:
        conn.execute("DROP DATABASE IF EXISTS dlink_upgrade_test")

    print(f"\nALL MIGRATION CHECKS PASSED (fresh={dt_fresh:.3f}s, 0015={dt_0015:.3f}s, 0016={dt_0016:.3f}s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
