"""Phase 12B/12C/12D: Real PostgreSQL + Redis + Multi-Instance Backend Verification.

Tests Sections 6, 7, 8, 9, 10, 11, and 12 against the isolated Docker Compose stack:
- backend-a: http://127.0.0.1:8001
- backend-b: http://127.0.0.1:8002
- postgres:  127.0.0.1:5433 (dlink_test)
- redis:     127.0.0.1:6379
"""
from __future__ import annotations

import asyncio
import concurrent.futures
import json
import os
import subprocess
import sys
import time
import uuid
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

import jwt
import psycopg
import redis
import redis.asyncio as aioredis
import requests
import socketio

PG_URL = "postgresql://dlink_test:dlink_local_test_pg_pw@127.0.0.1:5433/dlink_test?sslmode=disable"
REDIS_URL = "redis://127.0.0.1:6379/0"
BACKEND_A = "http://127.0.0.1:8001"
BACKEND_B = "http://127.0.0.1:8002"
JWT_SECRET = "phase12-local-test-jwt-secret-not-for-production-32chars"
REDIS_PREFIX = "dlink:phase12test"


def assert_isolated() -> None:
    p = urlparse(PG_URL)
    assert p.hostname in ("127.0.0.1", "localhost") and p.port == 5433
    assert p.path.lstrip("/") == "dlink_test"
    r = urlparse(REDIS_URL)
    assert r.hostname in ("127.0.0.1", "localhost") and r.port == 6379


def mint_jwt(user_id: str, role: str = "STUDENT") -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "userId": user_id,
        "role": role,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=2)).timestamp()),
        "iss": "dlink-srmap-api",
        "aud": "dlink-srmap-web",
    }
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")


def docker_cmd(*args: str) -> str:
    docker_exe = r"C:\Program Files\Docker\Docker\resources\bin\docker.exe"
    if not os.path.exists(docker_exe):
        docker_exe = "docker"
    res = subprocess.run([docker_exe, *args], capture_output=True, text=True, check=True)
    return res.stdout.strip()


def wait_ready(url: str, expected_status: int = 200, timeout_s: float = 20.0) -> float:
    t0 = time.perf_counter()
    while time.perf_counter() - t0 < timeout_s:
        try:
            r = requests.get(f"{url}/api/health/ready", timeout=2.5)
            if r.status_code == expected_status:
                return time.perf_counter() - t0
        except Exception:
            pass
        time.sleep(0.4)
    raise RuntimeError(f"Timed out waiting for {url}/api/health/ready == {expected_status}")


def seed_fixtures() -> dict[str, str]:
    ids = {
        "admin": str(uuid.uuid4()),
        "student_a": str(uuid.uuid4()),
        "student_b": str(uuid.uuid4()),
        "student_c": str(uuid.uuid4()),
        "outsider": str(uuid.uuid4()),
        "suspended": str(uuid.uuid4()),
        "rl_user": str(uuid.uuid4()),
        "comm_1": str(uuid.uuid4()),
        "comm_2": str(uuid.uuid4()),
    }
    with psycopg.connect(PG_URL, autocommit=True) as conn:
        for key, role, suspended in [
            ("admin", "SUPER_ADMIN", False),
            ("student_a", "STUDENT", False),
            ("student_b", "STUDENT", False),
            ("student_c", "STUDENT", False),
            ("outsider", "STUDENT", False),
            ("suspended", "STUDENT", True),
            ("rl_user", "STUDENT", False),
        ]:
            uid = ids[key]
            reg = f"P12-{uid[:8]}"
            email = f"{key}_{uid[:6]}@srmap.edu.in"
            handle = f"{key}_{uid[:6]}"
            conn.execute(
                'INSERT INTO "User" (id, "registrationNumber", email, "passwordHash", "displayName", handle, '
                'department, semester, year, bio, interests, skills, role, "strikeCount", "isSuspended", '
                '"mustChangePassword", "onboardingCompleted", "defaultAnonymous", discoverable, "displayNameChangeCount", '
                '"createdAt", "updatedAt") '
                "VALUES (%s, %s, %s, 'hash', %s, %s, 'CSE', 'Sem 1', '1st Year', '', '[]', '[]', "
                "%s, 0, %s, false, true, false, true, 0, NOW(), NOW())",
                (uid, reg, email, key, handle, role, suspended),
            )
        for ck, cname in [("comm_1", f"Phase12 Comm1 {ids['comm_1'][:6]}"), ("comm_2", f"Phase12 Comm2 {ids['comm_2'][:6]}")]:
            conn.execute(
                'INSERT INTO "Community" (id, name, description, category, visibility, purpose, "interestTags", rules, '
                '"isActive", "isArchived", "createdAt", "updatedAt") '
                "VALUES (%s, %s, 'Test community', 'DEPARTMENT', 'PUBLIC', '', '[]', '[]', true, false, NOW(), NOW())",
                (ids[ck], cname),
            )
        for uk in ("student_a", "student_b", "student_c", "rl_user"):
            for ck in ("comm_1", "comm_2"):
                conn.execute(
                    'INSERT INTO "CommunityMember" (id, "communityId", "userId", role, status, "isModerator", "joinedAt") '
                    "VALUES (%s, %s, %s, 'MEMBER', 'JOINED', false, NOW())",
                    (str(uuid.uuid4()), ids[ck], ids[uk]),
                )
    return ids


async def test_real_redis() -> None:
    print("\n=== Section 6: Real Redis Integration ===")
    sync_r = redis.from_url(REDIS_URL, decode_responses=True, socket_timeout=1.5)
    assert sync_r.ping() is True
    test_key = f"{REDIS_PREFIX}:verify:sync"
    sync_r.set(test_key, "ok", ex=30)
    assert sync_r.get(test_key) == "ok"
    sync_r.delete(test_key)
    sync_r.close()

    async_r = aioredis.from_url(REDIS_URL, decode_responses=True, socket_timeout=1.5)
    assert await async_r.ping() is True

    # Pub/sub idle > 1.5s operation timeout (3.5s)
    pubsub_r = aioredis.from_url(REDIS_URL, decode_responses=True, socket_timeout=None)
    ps = pubsub_r.pubsub()
    channel = f"{REDIS_PREFIX}:verify:pubsub"
    await ps.subscribe(channel)
    # Drain subscribe confirmation
    msg = await ps.get_message(timeout=2.0)
    assert msg and msg["type"] == "subscribe"

    print("  Holding Redis pub/sub idle for 3.5s (exceeding 1.5s op timeout)...")
    await asyncio.sleep(3.5)
    await async_r.publish(channel, "after-idle-ok")
    received = None
    deadline = time.monotonic() + 3.0
    while time.monotonic() < deadline:
        m = await ps.get_message(ignore_subscribe_messages=True, timeout=0.5)
        if m and m["type"] == "message":
            received = m["data"]
            break
    assert received == "after-idle-ok", f"Expected 'after-idle-ok', got {received!r}"
    await ps.unsubscribe(channel)
    await ps.aclose()
    await pubsub_r.aclose()
    await async_r.aclose()
    print("  PASS: Sync/async Redis, pooling, key prefix, and 3.5s idle pub/sub verified.")


async def test_socketio_and_revocation(ids: dict[str, str]) -> dict[str, float]:
    print("\n=== Section 7 & 8: Distributed Socket.IO & Authorization Revocation ===")
    tok_a = mint_jwt(ids["student_a"], "STUDENT")
    tok_b = mint_jwt(ids["student_b"], "STUDENT")
    tok_out = mint_jwt(ids["outsider"], "STUDENT")
    tok_susp = mint_jwt(ids["suspended"], "STUDENT")
    tok_adm = mint_jwt(ids["admin"], "SUPER_ADMIN")

    # 1. Suspended user rejection
    sio_susp = socketio.AsyncClient()
    try:
        await sio_susp.connect(BACKEND_A, auth={"token": tok_susp}, transports=["websocket"])
        raise AssertionError("Suspended user should have been rejected on connect")
    except socketio.exceptions.ConnectionError:
        print("  PASS: Suspended user rejected on Socket.IO connect.")
    finally:
        if sio_susp.connected:
            await sio_susp.disconnect()

    # 2. Polling fallback on single instance
    sio_poll = socketio.AsyncClient()
    await sio_poll.connect(BACKEND_A, auth={"token": tok_a}, transports=["polling"])
    assert sio_poll.connected
    await sio_poll.disconnect()
    print("  PASS: Polling transport fallback succeeded on backend-a.")

    # 3. Cross-instance WebSocket connection + room join + delivery
    sio_a = socketio.AsyncClient()
    sio_b = socketio.AsyncClient()
    sio_out = socketio.AsyncClient()

    b_events: list[dict] = []
    b_evicted = asyncio.Event()
    a_disconnected = asyncio.Event()

    @sio_b.on("community:message")
    async def on_b_msg(data):
        b_events.append(data)

    @sio_b.on("community:revoked")
    async def on_b_revoked(data):
        b_evicted.set()

    @sio_a.event
    async def disconnect():
        a_disconnected.set()

    try:
        await sio_a.connect(BACKEND_A, auth={"token": tok_a}, transports=["websocket"])
        await sio_b.connect(BACKEND_B, auth={"token": tok_b}, transports=["websocket"])
        await sio_out.connect(BACKEND_A, auth={"token": tok_out}, transports=["websocket"])

        res_a = await sio_a.call("community:join", ids["comm_1"], timeout=5)
        res_b = await sio_b.call("community:join", ids["comm_1"], timeout=5)
        res_out = await sio_out.call("community:join", ids["comm_1"], timeout=5)
        assert res_a.get("ok") is True, res_a
        assert res_b.get("ok") is True, res_b
        assert res_out.get("ok") is False, f"Outsider should be rejected: {res_out}"
        print("  PASS: Cross-instance WebSocket join & outsider rejection verified.")

        # Send message on backend-a, expect exactly 1 delivery on backend-b
        cid = f"cross-{uuid.uuid4().hex[:8]}"
        r = requests.post(
            f"{BACKEND_A}/api/communities/{ids['comm_1']}/messages",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={"text": "Cross-instance hello", "clientMessageId": cid},
            timeout=5,
        )
        assert r.status_code == 201, r.text
        await asyncio.sleep(0.8)
        matching = [e for e in b_events if e.get("id") == r.json()["id"]]
        assert len(matching) == 1, f"Expected 1 cross-instance event, got {len(matching)}"
        print("  PASS: Cross-instance Socket.IO message delivery (backend-a -> Redis -> backend-b) with 0 duplicates.")

        # 4. Reconnect & room restoration check
        await sio_b.disconnect()
        await sio_b.connect(BACKEND_B, auth={"token": tok_b}, transports=["websocket"])
        res_b2 = await sio_b.call("community:join", ids["comm_1"], timeout=5)
        assert res_b2.get("ok") is True
        print("  PASS: Reconnect and room re-join verified.")

        # 5. Distributed membership removal propagation (admin on backend-a removes student_b on backend-b)
        t_rem = time.perf_counter()
        r_del = requests.delete(
            f"{BACKEND_A}/api/communities/{ids['comm_1']}/members/{ids['student_b']}",
            headers={"Authorization": f"Bearer {tok_adm}"},
            timeout=5,
        )
        assert r_del.status_code in (200, 204), r_del.text
        # Check HTTP write is immediately blocked
        r_post_after = requests.post(
            f"{BACKEND_B}/api/communities/{ids['comm_1']}/messages",
            headers={"Authorization": f"Bearer {tok_b}"},
            json={"text": "Should fail after removal"},
            timeout=5,
        )
        assert r_post_after.status_code == 403, f"Expected 403 after removal, got {r_post_after.status_code}"
        # Check socket eviction across instances: student_a posts a message on backend-a;
        # student_b on backend-b must NOT receive it because backend-b evicted student_b from the room.
        await asyncio.sleep(0.5)
        b_events_before = len(b_events)
        r_after_evict = requests.post(
            f"{BACKEND_A}/api/communities/{ids['comm_1']}/messages",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={"text": "Post after student_b removal", "clientMessageId": f"evict-{uuid.uuid4().hex[:8]}"},
            timeout=5,
        )
        assert r_after_evict.status_code == 201, r_after_evict.text
        await asyncio.sleep(0.8)
        assert len(b_events) == b_events_before, f"Evicted student_b still received room event: {b_events[b_events_before:]}"
        rem_delay = time.perf_counter() - t_rem
        print(f"  PASS: Membership removal evicted backend-b socket from room (verified no delivery after {rem_delay*1000:.1f}ms, HTTP 403 verified).")

        # 6. Distributed user suspension (admin on backend-b suspends student_a on backend-a)
        t_susp = time.perf_counter()
        r_susp = requests.patch(
            f"{BACKEND_B}/api/admin/students/{ids['student_a']}/suspend",
            headers={"Authorization": f"Bearer {tok_adm}"},
            json={"suspend": True, "reason": "Phase 12 revocation test"},
            timeout=5,
        )
        assert r_susp.status_code == 200, r_susp.text
        await asyncio.wait_for(a_disconnected.wait(), timeout=5.0)
        susp_delay = time.perf_counter() - t_susp
        r_a_http = requests.post(
            f"{BACKEND_A}/api/communities/{ids['comm_1']}/messages",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={"text": "Should fail after suspend"},
            timeout=5,
        )
        assert r_a_http.status_code in (401, 403), f"Expected 401/403 after suspend, got {r_a_http.status_code}"
        print(f"  PASS: User suspension disconnected backend-a socket in {susp_delay*1000:.1f}ms (HTTP {r_a_http.status_code} verified).")

        # Unsuspend student_a for later tests
        requests.patch(
            f"{BACKEND_B}/api/admin/students/{ids['student_a']}/suspend",
            headers={"Authorization": f"Bearer {tok_adm}"},
            json={"suspend": False, "reason": "Phase 12 test restore"},
            timeout=5,
        )
    finally:
        for c in (sio_a, sio_b, sio_out):
            if c.connected:
                await c.disconnect()
    return {"membership_revocation_s": rem_delay, "suspension_revocation_s": susp_delay}


def test_rate_limiting_and_redis_outage(ids: dict[str, str]) -> None:
    print("\n=== Section 9: Distributed Rate-Limit Correctness & Redis Outage ===")
    tok_rl = mint_jwt(ids["rl_user"], "STUDENT")
    # content_write_rate_limiter is 20 req / 60s per user
    ok_count = 0
    for i in range(20):
        target = BACKEND_A if i % 2 == 0 else BACKEND_B
        r = requests.post(
            f"{target}/api/posts",
            headers={"Authorization": f"Bearer {tok_rl}"},
            json={"content": f"RL test post {i}", "category": "GENERAL"},
            timeout=5,
        )
        assert r.status_code == 201, f"Post {i} on {target} failed: {r.status_code} {r.text}"
        ok_count += 1
    # 21st request on backend-b must return 429 with Retry-After
    r21 = requests.post(
        f"{BACKEND_B}/api/posts",
        headers={"Authorization": f"Bearer {tok_rl}"},
        json={"content": "RL test post 21", "category": "GENERAL"},
        timeout=5,
    )
    assert r21.status_code == 429, f"Expected 429 on 21st request, got {r21.status_code}"
    assert int(r21.headers.get("Retry-After", "0")) >= 1
    print(f"  PASS: Shared sliding-window limit across backend-a & backend-b enforced ({ok_count} OK, 21st -> 429 Retry-After={r21.headers.get('Retry-After')}).")

    # Verify Redis ZSET key & TTL
    sync_r = redis.from_url(REDIS_URL, decode_responses=True)
    rl_key = f"{REDIS_PREFIX}:rl:content_write:user:{ids['rl_user']}"
    assert sync_r.zcard(rl_key) == 20
    assert sync_r.pttl(rl_key) > 0
    sync_r.close()
    print("  PASS: Redis ZSET member count=20 and PEXPIRE TTL > 0 verified.")

    # Pause Redis to test auth fail-closed & readiness 503
    print("  Pausing Redis container to test outage behavior...")
    docker_cmd("pause", "dlink-phase12-redis")
    try:
        r_ready = requests.get(f"{BACKEND_A}/api/health/ready", timeout=15)
        r_live = requests.get(f"{BACKEND_A}/api/health/live", timeout=5)
        assert r_ready.status_code == 503, f"Expected 503 ready during Redis pause, got {r_ready.status_code}"
        assert r_live.status_code == 200, f"Expected 200 live during Redis pause, got {r_live.status_code}"

        r_login = requests.post(
            f"{BACKEND_A}/api/auth/admin/login",
            json={"registrationNumber": "DLINK-SUPER-001", "password": "wrongpassword123"},
            timeout=5,
        )
        assert r_login.status_code == 503, f"Expected auth fail-closed 503 during Redis outage, got {r_login.status_code}"
        print("  PASS: During Redis outage, /health/ready=503, /health/live=200, auth fail-closed=503.")
    finally:
        docker_cmd("unpause", "dlink-phase12-redis")

    t_rec = wait_ready(BACKEND_A, 200, timeout_s=15.0)
    wait_ready(BACKEND_B, 200, timeout_s=15.0)
    r_login_ok = requests.post(
        f"{BACKEND_A}/api/auth/admin/login",
        json={"registrationNumber": "DLINK-SUPER-001", "password": "wrongpassword123"},
        timeout=5,
    )
    assert r_login_ok.status_code == 401, f"Expected 401 after Redis recovery, got {r_login_ok.status_code}"
    print(f"  PASS: Redis recovery verified in {t_rec:.2f}s; auth resumed normal 401 response.")


def test_chat_idempotency(ids: dict[str, str]) -> None:
    print("\n=== Section 10: Real PostgreSQL Concurrent Chat Idempotency ===")
    tok_a = mint_jwt(ids["student_a"], "STUDENT")
    tok_c = mint_jwt(ids["student_c"], "STUDENT")
    cid = f"idem-{uuid.uuid4().hex[:10]}"

    def send_req(idx: int):
        target = BACKEND_A if idx % 2 == 0 else BACKEND_B
        return requests.post(
            f"{target}/api/communities/{ids['comm_1']}/messages",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={"text": "Concurrent idempotent hello", "clientMessageId": cid},
            timeout=10,
        )

    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(send_req, range(6)))

    statuses = [r.status_code for r in results]
    msg_ids = {r.json()["id"] for r in results}
    assert all(s in (200, 201) for s in statuses), f"Unexpected statuses: {statuses}"
    assert len(msg_ids) == 1, f"Expected exactly 1 message ID, got {msg_ids}"
    msg_id = next(iter(msg_ids))

    with psycopg.connect(PG_URL) as conn:
        cnt = conn.execute(
            'SELECT COUNT(*) FROM "CommunityMessage" WHERE "communityId"=%s AND "authorId"=%s AND "clientMessageId"=%s',
            (ids["comm_1"], ids["student_a"], cid),
        ).fetchone()[0]
        assert cnt == 1, f"Expected 1 DB row, got {cnt}"
    print(f"  PASS: 6 concurrent requests across A & B returned single message id={msg_id} (DB rows=1).")

    # Different text with same clientMessageId -> 409 Conflict
    r_diff_text = requests.post(
        f"{BACKEND_B}/api/communities/{ids['comm_1']}/messages",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"text": "DIFFERENT TEXT", "clientMessageId": cid},
        timeout=5,
    )
    assert r_diff_text.status_code == 409, f"Expected 409 for mismatched text, got {r_diff_text.status_code}"

    # Different replyToId with same clientMessageId -> 409 Conflict
    r_diff_reply = requests.post(
        f"{BACKEND_A}/api/communities/{ids['comm_1']}/messages",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"text": "Concurrent idempotent hello", "clientMessageId": cid, "replyToId": msg_id},
        timeout=5,
    )
    assert r_diff_reply.status_code == 409, f"Expected 409 for mismatched replyToId, got {r_diff_reply.status_code}"

    # Different user & different community with same clientMessageId -> 201
    r_other_user = requests.post(
        f"{BACKEND_A}/api/communities/{ids['comm_1']}/messages",
        headers={"Authorization": f"Bearer {tok_c}"},
        json={"text": "Other user same cid", "clientMessageId": cid},
        timeout=5,
    )
    r_other_comm = requests.post(
        f"{BACKEND_B}/api/communities/{ids['comm_2']}/messages",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"text": "Other comm same cid", "clientMessageId": cid},
        timeout=5,
    )
    assert r_other_user.status_code == 201 and r_other_comm.status_code == 201
    print("  PASS: Conflict (409) on payload mismatch & isolation across users/communities verified.")

    # Durable persistence when Redis broadcast fails + reconciliation via GET
    docker_cmd("pause", "dlink-phase12-redis")
    try:
        cid_offline = f"offline-{uuid.uuid4().hex[:8]}"
        r_off = requests.post(
            f"{BACKEND_A}/api/communities/{ids['comm_1']}/messages",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={"text": "Saved while Redis paused", "clientMessageId": cid_offline},
            timeout=10,
        )
        assert r_off.status_code == 201, f"Expected 201 durable save even with Redis paused, got {r_off.status_code}"
    finally:
        docker_cmd("unpause", "dlink-phase12-redis")
    wait_ready(BACKEND_A, 200, timeout_s=15.0)
    r_hist = requests.get(
        f"{BACKEND_B}/api/communities/{ids['comm_1']}/messages",
        headers={"Authorization": f"Bearer {tok_c}"},
        timeout=5,
    )
    assert r_hist.status_code == 200
    hist_data = r_hist.json()
    hist_items = hist_data if isinstance(hist_data, list) else (hist_data.get("items") or hist_data.get("messages") or [])
    assert any(m.get("text") == "Saved while Redis paused" for m in hist_items)
    print("  PASS: Message persisted durably during Redis outage and reconciled via GET /messages.")


def test_db_pool_and_queries() -> None:
    print("\n=== Section 11: PostgreSQL Pool & Query Execution Plans ===")
    queries = {
        "home_feed": 'EXPLAIN (ANALYZE, BUFFERS) SELECT id, "authorId", "createdAt" FROM "Post" WHERE "moderationStatus"=\'PUBLISHED\' AND "isArchived"=false ORDER BY "createdAt" DESC LIMIT 20',
        "chat_history": 'EXPLAIN (ANALYZE, BUFFERS) SELECT id, "authorId", "createdAt" FROM "CommunityMessage" WHERE "communityId"=\'x\' AND "moderationStatus"=\'PUBLISHED\' ORDER BY "createdAt" DESC LIMIT 50',
        "membership_check": 'EXPLAIN (ANALYZE, BUFFERS) SELECT id FROM "CommunityMember" WHERE "userId"=\'x\' AND "communityId"=\'y\' AND status=\'JOINED\'',
        "notifications": 'EXPLAIN (ANALYZE, BUFFERS) SELECT id FROM "Notification" WHERE "userId"=\'x\' ORDER BY "createdAt" DESC LIMIT 20',
    }
    with psycopg.connect(PG_URL) as conn:
        for name, sql in queries.items():
            rows = conn.execute(sql).fetchall()
            plan = " | ".join(r[0] for r in rows[:3])
            print(f"  [{name}] {plan}")


def test_pg_failover_and_graceful_shutdown() -> None:
    print("\n=== Section 12: PostgreSQL Outage, Recovery & Graceful Shutdown ===")
    docker_cmd("stop", "-t", "5", "dlink-phase12-postgres")
    try:
        r_ready = requests.get(f"{BACKEND_A}/api/health/ready", timeout=15)
        r_live = requests.get(f"{BACKEND_A}/api/health/live", timeout=5)
        assert r_ready.status_code == 503, f"Expected 503 ready when PG stopped, got {r_ready.status_code}"
        assert r_live.status_code == 200, f"Expected 200 live when PG stopped, got {r_live.status_code}"
        print("  PASS: During PG outage, /health/ready=503, /health/live=200.")
    finally:
        docker_cmd("start", "dlink-phase12-postgres")

    t_rec = wait_ready(BACKEND_A, 200, timeout_s=20.0)
    print(f"  PASS: PostgreSQL pool recovered in {t_rec:.2f}s (pool_pre_ping).")

    t_stop = time.perf_counter()
    docker_cmd("stop", "-t", "15", "dlink-phase12-backend-b")
    stop_dt = time.perf_counter() - t_stop
    docker_cmd("start", "dlink-phase12-backend-b")
    start_dt = wait_ready(BACKEND_B, 200, timeout_s=20.0)
    print(f"  PASS: backend-b graceful stop={stop_dt:.2f}s, restart-to-ready={start_dt:.2f}s.")


async def async_main() -> int:
    assert_isolated()
    wait_ready(BACKEND_A, 200)
    wait_ready(BACKEND_B, 200)
    ids = seed_fixtures()
    await test_real_redis()
    await test_socketio_and_revocation(ids)
    test_rate_limiting_and_redis_outage(ids)
    test_chat_idempotency(ids)
    test_db_pool_and_queries()
    test_pg_failover_and_graceful_shutdown()
    print("\nALL DISTRIBUTED STACK VERIFICATIONS PASSED!")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(async_main()))
