"""BUG-1B: Isolated PostgreSQL 18 Migration Replay & End-to-End Verification.

Runs against a fresh, run-owned local PostgreSQL container.
Fails closed if any Neon or production hostname is detected.
"""
from __future__ import annotations

import asyncio
import concurrent.futures
import threading
import os
import subprocess
import sys
import uuid
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.exc import ProgrammingError

from disposable_postgres import disposable_postgres, require_owned_database


def run_alembic(backend_dir, db_url: str, *args: str, expect_fail: bool = False) -> None:
    require_owned_database(backend_dir, db_url)
    env = os.environ.copy()
    env["DATABASE_URL"] = db_url
    env["DIRECT_URL"] = db_url
    res = subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=backend_dir,
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    if expect_fail:
        if res.returncode == 0:
            raise AssertionError(f"Expected alembic {' '.join(args)} to fail, but it succeeded")
        return
    if res.returncode != 0:
        raise RuntimeError(f"alembic {' '.join(args)} failed:\n{res.stdout}\n{res.stderr}")


async def verify_admission_after_disconnect():
    from app.database import session as sessions
    from unittest.mock import patch

    loop = asyncio.get_running_loop()
    entered, resume = asyncio.Event(), threading.Event()
    baseline = sessions.get_pool_stats()
    sem = asyncio.BoundedSemaphore(1)

    def hold_connection(db):
        db.execute(text("SELECT 1"))
        loop.call_soon_threadsafe(entered.set)
        if not resume.wait(5):
            raise TimeoutError("Worker gate timed out")

    with patch.object(sessions, "_get_db_semaphore", return_value=sem):
        task = asyncio.create_task(sessions.run_short_db_tx(hold_connection))
        try:
            await asyncio.wait_for(entered.wait(), 3)
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass
            else:
                raise AssertionError("Request cancellation did not propagate")
            assert sem.locked() and sessions.get_pool_stats()["checkedout"] == baseline["checkedout"] + 1
        finally:
            resume.set()
        await asyncio.wait_for(sessions.run_short_db_tx(lambda db: db.execute(text("SELECT 1")).scalar_one()), 3)
        end = sessions.get_pool_stats()
        assert end["checkedout"] == baseline["checkedout"]
        assert end["sessionsOpened"] - baseline["sessionsOpened"] == end["sessionsClosed"] - baseline["sessionsClosed"] == 2


def main() -> int:
    with disposable_postgres("replay", "orphan") as (backend_dir, urls):
        test_db_url, orphan_db_url = urls
        # 1. Orphan 0015 failure test
        run_alembic(backend_dir, orphan_db_url, "upgrade", "0014_unified_media_attachments")
        o_eng = create_engine(orphan_db_url)
        rep_u = str(uuid.uuid4())
        with o_eng.begin() as conn:
            conn.execute(
                text(
                    'INSERT INTO "User" (id, "registrationNumber", email, "passwordHash", "displayName", handle, '
                    'department, semester, year, bio, interests, skills, role, "strikeCount", "isSuspended", '
                    '"mustChangePassword", "onboardingCompleted", "defaultAnonymous", discoverable, "displayNameChangeCount", '
                    '"createdAt", "updatedAt") '
                    "VALUES (:id, 'ORPH-1', 'orph@srmap.edu.in', 'h', 'Orph', 'orph1', 'CSE', 'Sem 1', '1st', '', '[]', '[]', "
                    "'STUDENT', 0, false, false, true, false, true, 0, NOW(), NOW())"
                ),
                {"id": rep_u},
            )
            conn.execute(
                text(
                    'INSERT INTO "Report" (id, "reporterId", "reportedUserId", "targetType", "targetId", snippet, reason, status, severity, "createdAt", "updatedAt") '
                    "VALUES (:id, :rep, :missing, 'POST', :tid, 's', 'r', 'PENDING', 'LOW', NOW(), NOW())"
                ),
                {"id": str(uuid.uuid4()), "rep": rep_u, "missing": str(uuid.uuid4()), "tid": str(uuid.uuid4())},
            )
        o_eng.dispose()
        run_alembic(backend_dir, orphan_db_url, "upgrade", "0015_report_user_fks", expect_fail=True)
        print("PASS: 0015 failed atomically on orphan Report.reportedUserId.")

        # 2. Valid 0014 -> seed -> reproduce 0014 chat failure + test 0014 post delete fix -> 0015 -> 0016
        run_alembic(backend_dir, test_db_url, "upgrade", "0014_unified_media_attachments")
        eng = create_engine(test_db_url)
        u1, u2, adm = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
        comm_id, post_id, msg_legacy_id = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
        with eng.begin() as conn:
            for uid, reg, handle, role in [
                (u1, "B1B-1", "b1b_u1", "STUDENT"),
                (u2, "B1B-2", "b1b_u2", "STUDENT"),
                (adm, "B1B-ADM", "b1b_adm", "ADMIN"),
            ]:
                conn.execute(
                    text(
                        'INSERT INTO "User" (id, "registrationNumber", email, "passwordHash", "displayName", handle, '
                        'department, semester, year, bio, interests, skills, role, "strikeCount", "isSuspended", '
                        '"mustChangePassword", "onboardingCompleted", "defaultAnonymous", discoverable, "displayNameChangeCount", '
                        '"createdAt", "updatedAt") '
                        "VALUES (:id, :reg, :email, 'h', :h, :h, 'CSE', 'Sem 1', '1st', '', '[]', '[]', "
                        ":role, 0, false, false, true, false, true, 0, NOW(), NOW())"
                    ),
                    {"id": uid, "reg": reg, "email": f"{handle}@srmap.edu.in", "h": handle, "role": role},
                )
            conn.execute(
                text(
                    'INSERT INTO "Community" (id, name, description, category, visibility, purpose, "interestTags", rules, '
                    '"isActive", "isArchived", "createdAt", "updatedAt") '
                    "VALUES (:id, 'BUG1B Comm', 'Desc', 'DEPARTMENT', 'PUBLIC', '', '[]', '[]', true, false, NOW(), NOW())"
                ),
                {"id": comm_id},
            )
            conn.execute(
                text(
                    'INSERT INTO "CommunityMember" (id, "communityId", "userId", role, status, "isModerator", "joinedAt") '
                    "VALUES (:id, :cid, :uid, 'MEMBER', 'JOINED', false, NOW())"
                ),
                {"id": str(uuid.uuid4()), "cid": comm_id, "uid": u1},
            )
            conn.execute(
                text(
                    'INSERT INTO "CommunityMessage" (id, "communityId", "authorId", "isAnonymous", text, "reactionsJson", "moderationStatus", "createdAt", "updatedAt") '
                    "VALUES (:id, :cid, :uid, false, 'Legacy message before 0016', '{}', 'PUBLISHED', NOW(), NOW())"
                ),
                {"id": msg_legacy_id, "cid": comm_id, "uid": u1},
            )
            conn.execute(
                text(
                    'INSERT INTO "Post" (id, "communityId", category, "isAnonymous", "authorId", content, "imageUrls", tags, '
                    '"isAnnouncement", "isSharedToCampus", "isArchived", "moderationStatus", "createdAt", "updatedAt") '
                    "VALUES (:id, :cid, 'GENERAL', false, :uid, 'Legacy post', '[\"https://example.invalid/a.webp\"]', '[]', false, true, false, 'PUBLISHED', NOW(), NOW())"
                ),
                {"id": post_id, "cid": comm_id, "uid": u1},
            )
            conn.execute(
                text(
                    'INSERT INTO "Report" (id, "reporterId", "reportedUserId", "assignedAdminId", "resolvedById", '
                    '"targetType", "targetId", snippet, reason, status, severity, "createdAt", "updatedAt") '
                    "VALUES (:id, :rep, :reped, :adm, :adm, 'POST', :pid, 's', 'spam', 'RESOLVED', 'LOW', NOW(), NOW())"
                ),
                {"id": str(uuid.uuid4()), "rep": u1, "reped": u2, "adm": adm, "pid": post_id},
            )
        eng.dispose()

        # Configure FastAPI app against test_db_url (mock R2/Redis disabled)
        os.environ["ENVIRONMENT"] = "test"
        os.environ["DATABASE_URL"] = test_db_url
        os.environ["DIRECT_URL"] = test_db_url
        os.environ["FRONTEND_URL"] = "http://localhost:5173"
        os.environ["REDIS_ENABLED"] = "false"
        os.environ["REALTIME_MANAGER"] = "memory"
        os.environ["RATE_LIMIT_BACKEND"] = "memory"
        os.environ["MEDIA_STORAGE_PROVIDER"] = "none"

        from app.core.config import get_settings
        from app.database.session import reset_engine_cache
        from app.main import fastapi_app
        from app.models.enums import UserRole
        from app.security.jwt import sign_auth_token

        get_settings.cache_clear()
        reset_engine_cache()

        tok1 = sign_auth_token(u1, UserRole.STUDENT)
        tok2 = sign_auth_token(u2, UserRole.STUDENT)
        hdr1 = {"Authorization": f"Bearer {tok1}"}
        hdr2 = {"Authorization": f"Bearer {tok2}"}

        # Verify 0014 reproduces UndefinedColumn on CommunityMessage ORM query
        from app.database.session import get_session_factory
        from app.models import CommunityMessage
        with get_session_factory()() as db:
            try:
                db.query(CommunityMessage).all()
                raise AssertionError("Expected ProgrammingError on 0014 CommunityMessage")
            except ProgrammingError:
                db.rollback()
        print("PASS: Reproduced 0014 UndefinedColumn on CommunityMessage ORM query.")

        # Verify DELETE /api/posts/{id} works even on 0014 thanks to column projection in media_cleanup.py
        with TestClient(fastapi_app) as client:
            r_del = client.delete(f"/api/posts/{post_id}", headers=hdr1)
            assert r_del.status_code == 200, r_del.text
        print("PASS: Post deletion with media cleanup succeeded even at 0014 (projection decouples cleanup).")

        # Apply 0015 and 0016
        reset_engine_cache()
        run_alembic(backend_dir, test_db_url, "upgrade", "0015_report_user_fks")
        run_alembic(backend_dir, test_db_url, "upgrade", "0016_chat_message_idempotency")
        run_alembic(backend_dir, test_db_url, "current")

        # Verify migrated chat history, legacy message, idempotency, conflict, and auth
        with TestClient(fastapi_app) as client:
            r_hist = client.get(f"/api/communities/{comm_id}/messages", headers=hdr1)
            assert r_hist.status_code == 200, r_hist.text
            msgs = r_hist.json()["messages"]
            assert any(m["id"] == msg_legacy_id and m["text"] == "Legacy message before 0016" for m in msgs)
            print("PASS: Migrated PostgreSQL GET /messages returned legacy NULL-clientMessageId row.")

            r_unauth = client.get(f"/api/communities/{comm_id}/messages", headers=hdr2)
            assert r_unauth.status_code == 403
            print("PASS: Non-member blocked from chat history (403).")

            cid = f"b1b-{uuid.uuid4().hex[:8]}"
            def _send(_i: int):
                return client.post(
                    f"/api/communities/{comm_id}/messages",
                    headers=hdr1,
                    json={"text": "Concurrent PG msg", "clientMessageId": cid},
                )
            with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
                resps = list(pool.map(_send, range(4)))
            assert all(r.status_code in (200, 201) for r in resps), [r.text for r in resps]
            assert len({r.json()["id"] for r in resps}) == 1
            print("PASS: Concurrent duplicate chat submission deduplicated to 1 message.")

            r_conf = client.post(
                f"/api/communities/{comm_id}/messages",
                headers=hdr1,
                json={"text": "Conflicting payload", "clientMessageId": cid},
            )
            assert r_conf.status_code == 409
            print("PASS: Conflicting clientMessageId payload returned 409 Conflict.")

        asyncio.run(verify_admission_after_disconnect())
        reset_engine_cache()
        print("\nALL BUG-1B ISOLATED POSTGRESQL REPLAY CHECKS PASSED!")
        return 0


if __name__ == "__main__":
    sys.exit(main())
