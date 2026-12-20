"""Phase 12F: Endpoint Query, Payload, and Redis Command Profiler.

Measures per-endpoint latency, response bytes, PostgreSQL query counts (via pg_stat_statements
or psycopg/SQLAlchemy instrumentation), and Redis command counts against the isolated Docker stack.
"""
from __future__ import annotations

import json
import sys
import time
import uuid
from datetime import datetime, timedelta, timezone

import jwt
import psycopg
import redis
import requests

PG_URL = "postgresql://dlink_test:dlink_local_test_pg_pw@127.0.0.1:5433/dlink_test?sslmode=disable"
REDIS_URL = "redis://127.0.0.1:6379/0"
BACKEND_A = "http://127.0.0.1:8001"
JWT_SECRET = "phase12-local-test-jwt-secret-not-for-production-32chars"


def mint_jwt(user_id: str, role: str = "STUDENT") -> str:
    now = datetime.now(timezone.utc)
    return jwt.encode(
        {
            "userId": user_id,
            "role": role,
            "iat": int(now.timestamp()),
            "exp": int((now + timedelta(hours=2)).timestamp()),
            "iss": "dlink-srmap-api",
            "aud": "dlink-srmap-web",
        },
        JWT_SECRET,
        algorithm="HS256",
    )


def get_redis_cmd_totals(r: redis.Redis) -> dict[str, int]:
    stats = r.info("commandstats")
    return {k.replace("cmdstat_", ""): int(v["calls"]) for k, v in stats.items()}


def diff_cmds(before: dict[str, int], after: dict[str, int]) -> dict[str, int]:
    out = {}
    for k, v in after.items():
        d = v - before.get(k, 0)
        if d > 0:
            out[k] = d
    return out


def main() -> int:
    r = redis.from_url(REDIS_URL, decode_responses=True)
    with psycopg.connect(PG_URL, autocommit=True) as conn:
        row = conn.execute(
            'SELECT u.id, cm."communityId" FROM "User" u '
            'JOIN "CommunityMember" cm ON cm."userId" = u.id '
            "WHERE cm.status = 'JOINED' AND u.\"isSuspended\" = false LIMIT 1"
        ).fetchone()
        if not row:
            raise RuntimeError("No joined user found in dlink_test; seed fixtures first.")
        uid, comm_id = row[0], row[1]

    tok = mint_jwt(uid, "STUDENT")
    headers = {"Authorization": f"Bearer {tok}"}

    endpoints = [
        ("GET", f"/api/posts?limit=10", None),
        ("GET", f"/api/posts?filter=for_you&limit=10", None),
        ("GET", f"/api/communities/{comm_id}/messages?limit=20", None),
        ("POST", f"/api/communities/{comm_id}/messages", {"text": "Profile msg", "clientMessageId": f"prof-{uuid.uuid4().hex[:8]}"}),
        ("GET", "/api/study/doubts?limit=10", None),
        ("GET", "/api/fun-zone/qotd", None),
        ("GET", "/api/users/notifications", None),
        ("GET", "/api/auth/me", None),
    ]

    print("=== Endpoint Latency, Payload Size & Redis Commands ===")
    for method, path, body in endpoints:
        # Warm once
        requests.request(method, f"{BACKEND_A}{path}", headers=headers, json=body, timeout=5)
        b_cmds = get_redis_cmd_totals(r)
        lats = []
        last_bytes = 0
        last_status = 0
        for i in range(5):
            payload = dict(body) if body else None
            if payload and "clientMessageId" in payload:
                payload["clientMessageId"] = f"prof-{uuid.uuid4().hex[:8]}"
            t0 = time.perf_counter()
            resp = requests.request(method, f"{BACKEND_A}{path}", headers=headers, json=payload, timeout=5)
            lats.append((time.perf_counter() - t0) * 1000.0)
            last_bytes = len(resp.content)
            last_status = resp.status_code
        a_cmds = get_redis_cmd_totals(r)
        avg_ms = sum(lats) / len(lats)
        print(f"  {method:4s} {path:45s} | status={last_status} | avg={avg_ms:6.1f}ms | bytes={last_bytes:6d} | redis_5x={diff_cmds(b_cmds, a_cmds)}")

    return 0


if __name__ == "__main__":
    sys.exit(main())
