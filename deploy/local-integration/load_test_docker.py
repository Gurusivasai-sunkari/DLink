"""Phase 12E: Isolated Docker Multi-Instance Load & Profiling Harness.

Supports scenarios:
- campus: multi-room realistic campus mix (40% home feed, 25% communities, 15% study,
  10% fun zone, 5% profile/settings, 5% idle)
- single_room: single-room broadcast fan-out stress
- idle_sockets: persistent idle WebSockets + concurrent HTTP /health/ready probes
- reconnect_burst: rapid disconnect/reconnect + room re-join burst
- http_pool: concurrent HTTP + DB pool stress without Socket.IO fan-out

Never targets Neon or production.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import random
import subprocess
import sys
import time
import uuid
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

import httpx
import jwt
import psycopg
import socketio

PG_URL = "postgresql://dlink_test:dlink_local_test_pg_pw@127.0.0.1:5433/dlink_test?sslmode=disable"
TARGETS = ["http://127.0.0.1:8001", "http://127.0.0.1:8002"]
JWT_SECRET = "phase12-local-test-jwt-secret-not-for-production-32chars"


def assert_isolated() -> None:
    p = urlparse(PG_URL)
    assert p.hostname in ("127.0.0.1", "localhost") and p.port == 5433
    assert p.path.lstrip("/") == "dlink_test"
    for t in TARGETS:
        u = urlparse(t)
        assert u.hostname in ("127.0.0.1", "localhost")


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


def ensure_fixtures(max_users: int, num_rooms: int = 5, seed_total_users: int = 0) -> tuple[list[tuple[str, str, str]], list[str]]:
    total_to_seed = max(max_users, seed_total_users)
    comm_ids = [str(uuid.uuid4()) for _ in range(num_rooms)]
    user_tokens: list[tuple[str, str, str]] = []
    with psycopg.connect(PG_URL) as conn:
        with conn.cursor() as cur:
            # Ensure an active DailyQuestion exists so /api/fun-zone/daily-question returns 200
            dq_exists = cur.execute('SELECT 1 FROM "DailyQuestion" WHERE "isActive" = true LIMIT 1').fetchone()
            if not dq_exists:
                cur.execute(
                    'INSERT INTO "DailyQuestion" (id, prompt, "isAnonymous", "isActive", "createdAt") '
                    "VALUES (%s, 'What is your favorite study spot on campus?', false, true, NOW())",
                    (str(uuid.uuid4()),),
                )
            for r_idx, cid in enumerate(comm_ids):
                cur.execute(
                    'INSERT INTO "Community" (id, name, description, category, visibility, purpose, "interestTags", rules, '
                    '"isActive", "isArchived", "createdAt", "updatedAt") '
                    "VALUES (%s, %s, 'Load test hub', 'DEPARTMENT', 'PUBLIC', '', '[]', '[]', true, false, NOW(), NOW())",
                    (cid, f"P12F-Room-{r_idx}-{cid[:6]}"),
                )
            user_rows = []
            member_rows = []
            post_rows = []
            for i in range(total_to_seed):
                uid = str(uuid.uuid4())
                assigned_comm = comm_ids[i % num_rooms]
                user_rows.append((
                    uid, f"P12F-{uid[:10]}", f"p12f_{uid[:8]}@srmap.edu.in", f"P12F User {i}", f"p12f_{uid[:10]}"
                ))
                if i < max_users:
                    member_rows.append((str(uuid.uuid4()), assigned_comm, uid))
                    user_tokens.append((uid, mint_jwt(uid, "STUDENT"), assigned_comm))
                if i < 200:
                    post_rows.append((str(uuid.uuid4()), assigned_comm, uid, f"P12F seed post {i}"))

            cur.executemany(
                'INSERT INTO "User" (id, "registrationNumber", email, "passwordHash", "displayName", handle, '
                'department, semester, year, bio, interests, skills, role, "strikeCount", "isSuspended", '
                '"mustChangePassword", "onboardingCompleted", "defaultAnonymous", discoverable, "displayNameChangeCount", '
                '"createdAt", "updatedAt") '
                "VALUES (%s, %s, %s, 'hash', %s, %s, 'CSE', 'Sem 5', '3rd Year', '', '[]', '[]', "
                "'STUDENT', 0, false, false, true, false, true, 0, NOW(), NOW())",
                user_rows,
            )
            cur.executemany(
                'INSERT INTO "CommunityMember" (id, "communityId", "userId", role, status, "isModerator", "joinedAt") '
                "VALUES (%s, %s, %s, 'MEMBER', 'JOINED', false, NOW())",
                member_rows,
            )
            cur.executemany(
                'INSERT INTO "Post" (id, "communityId", category, "isAnonymous", "authorId", content, "imageUrls", tags, '
                '"isAnnouncement", "isSharedToCampus", "isArchived", "moderationStatus", "createdAt", "updatedAt") '
                "VALUES (%s, %s, 'GENERAL', false, %s, %s, '[]', '[]', false, true, false, 'PUBLISHED', NOW(), NOW())",
                post_rows,
            )
        conn.commit()
    return user_tokens, comm_ids


def get_docker_stats() -> dict[str, dict[str, str]]:
    docker_exe = r"C:\Program Files\Docker\Docker\resources\bin\docker.exe"
    if not os.path.exists(docker_exe):
        docker_exe = "docker"
    ps = subprocess.run(
        [docker_exe, "ps", "--filter", "name=dlink-phase12", "--format", "{{.Names}}"],
        capture_output=True,
        text=True,
        check=False,
    )
    names = [n.strip() for n in ps.stdout.splitlines() if n.strip()]
    if not names:
        return {}
    res = subprocess.run(
        [
            docker_exe,
            "stats",
            "--no-stream",
            "--format",
            "{{.Name}}|{{.CPUPerc}}|{{.MemUsage}}|{{.MemPerc}}",
            *names,
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    out: dict[str, dict[str, str]] = {}
    for line in res.stdout.strip().splitlines():
        parts = line.split("|")
        if len(parts) == 4:
            out[parts[0]] = {"cpu": parts[1], "mem": parts[2], "mem_pct": parts[3]}
    return out


def pct(vals: list[float], p: float) -> float:
    if not vals:
        return 0.0
    s = sorted(vals)
    idx = min(len(s) - 1, max(0, int(round((p / 100.0) * (len(s) - 1)))))
    return s[idx]


async def run_scenario(
    scenario: str,
    users: int,
    warmup_s: float,
    measure_s: float,
    user_tokens: list[tuple[str, str, str]],
    comm_ids: list[str],
) -> dict:
    subset = user_tokens[:users]
    use_single_room = scenario == "single_room"
    use_sockets = scenario != "http_pool"

    http_latencies: list[float] = []
    chat_ack_latencies: list[float] = []
    delivery_latencies: list[float] = []
    sent_meta: dict[str, tuple[float, int]] = {}
    seen_per_user: dict[str, set[str]] = {}
    duplicate_deliveries = 0

    status_counts = {"2xx": 0, "404": 0, "429": 0, "5xx": 0, "timeout": 0, "other_err": 0}
    attempted_reqs = 0
    sock_ok = 0
    sock_fail = 0
    measuring = False
    measure_end_t = 0.0
    stop_flag = False
    room_counts: dict[str, int] = {}

    clients: list[socketio.AsyncClient] = []

    async def connect_user(idx: int, uid: str, tok: str, assigned_comm: str) -> socketio.AsyncClient | None:
        nonlocal sock_ok, sock_fail, duplicate_deliveries
        target = TARGETS[idx % len(TARGETS)]
        room_id = comm_ids[0] if use_single_room else assigned_comm
        sio = socketio.AsyncClient(reconnection=False)
        seen_per_user[uid] = set()

        @sio.on("community:message")
        async def on_msg(data):
            nonlocal duplicate_deliveries
            if not measuring:
                return
            txt = data.get("text", "")
            if isinstance(txt, str) and txt.startswith("P12E "):
                cid = txt[len("P12E "):]
                if cid in seen_per_user[uid]:
                    duplicate_deliveries += 1
                    return
                seen_per_user[uid].add(cid)
                if cid in sent_meta:
                    t_sent, _ = sent_meta[cid]
                    delivery_latencies.append((time.perf_counter() - t_sent) * 1000.0)

        try:
            await sio.connect(target, auth={"token": tok}, transports=["websocket"], wait_timeout=10)
            res = await sio.call("community:join", room_id, timeout=5)
            if res.get("ok"):
                sock_ok += 1
                room_counts[room_id] = room_counts.get(room_id, 0) + 1
                return sio
            sock_fail += 1
            await sio.disconnect()
            return None
        except Exception:
            sock_fail += 1
            try:
                await sio.disconnect()
            except Exception:
                pass
            return None

    if use_sockets:
        batch_size = 25
        for i in range(0, users, batch_size):
            batch = await asyncio.gather(
                *[
                    connect_user(i + j, subset[i + j][0], subset[i + j][1], subset[i + j][2])
                    for j in range(min(batch_size, users - i))
                ]
            )
            clients.extend([c for c in batch if c is not None])
            await asyncio.sleep(0.15)

    async def user_loop(idx: int, uid: str, tok: str, assigned_comm: str, http: httpx.AsyncClient):
        nonlocal attempted_reqs
        target = TARGETS[idx % len(TARGETS)]
        headers = {"Authorization": f"Bearer {tok}"}
        room_id = comm_ids[0] if use_single_room else assigned_comm
        while not stop_flag:
            if scenario == "idle_sockets":
                await asyncio.sleep(1.0)
                if stop_flag or idx % 5 != 0:
                    continue
                url = f"{target}/api/health/ready"
                hdrs = {}
            elif scenario == "http_pool":
                await asyncio.sleep(random.uniform(0.15, 0.45))
                if stop_flag:
                    break
                url = f"{target}/api/posts?limit=10"
                hdrs = headers
            else:
                await asyncio.sleep(random.uniform(0.8, 2.0))
                if stop_flag:
                    break
                roll = random.random()
                if roll < 0.40:
                    url, hdrs = f"{target}/api/posts?limit=10", headers
                elif roll < 0.55:
                    url, hdrs = f"{target}/api/communities/{room_id}/messages?limit=20", headers
                elif roll < 0.65:
                    # Chat send (10% of actions = part of 25% communities)
                    cid = f"{idx}-{uuid.uuid4().hex[:8]}"
                    was_measuring = measuring
                    t0 = time.perf_counter()
                    if was_measuring:
                        attempted_reqs += 1
                        if t0 < measure_end_t - 0.5:
                            sent_meta[cid] = (t0, room_counts.get(room_id, 0))
                    try:
                        r = await http.post(
                            f"{target}/api/communities/{room_id}/messages",
                            headers=headers,
                            json={"text": f"P12E {cid}", "clientMessageId": cid},
                        )
                        dt_ms = (time.perf_counter() - t0) * 1000.0
                        if was_measuring:
                            http_latencies.append(dt_ms)
                            if 200 <= r.status_code < 300:
                                status_counts["2xx"] += 1
                                chat_ack_latencies.append(dt_ms)
                            else:
                                sent_meta.pop(cid, None)
                                if r.status_code == 404:
                                    status_counts["404"] += 1
                                elif r.status_code == 429:
                                    status_counts["429"] += 1
                                elif r.status_code >= 500:
                                    status_counts["5xx"] += 1
                                else:
                                    status_counts["other_err"] += 1
                    except httpx.TimeoutException:
                        sent_meta.pop(cid, None)
                        if was_measuring:
                            status_counts["timeout"] += 1
                    except Exception:
                        sent_meta.pop(cid, None)
                        if was_measuring:
                            status_counts["other_err"] += 1
                    continue
                elif roll < 0.80:
                    url, hdrs = f"{target}/api/study/doubts?limit=10", headers
                elif roll < 0.90:
                    url, hdrs = f"{target}/api/fun-zone/qotd", headers
                elif roll < 0.95:
                    url, hdrs = f"{target}/api/auth/me", headers
                else:
                    # 5% idle/background
                    continue

            was_measuring = measuring
            if was_measuring:
                attempted_reqs += 1
            t0 = time.perf_counter()
            try:
                r = await http.get(url, headers=hdrs)
                dt_ms = (time.perf_counter() - t0) * 1000.0
                if was_measuring:
                    http_latencies.append(dt_ms)
                    if 200 <= r.status_code < 300:
                        status_counts["2xx"] += 1
                    elif r.status_code == 404:
                        status_counts["404"] += 1
                    elif r.status_code == 429:
                        status_counts["429"] += 1
                    elif r.status_code >= 500:
                        status_counts["5xx"] += 1
                    else:
                        status_counts["other_err"] += 1
            except httpx.TimeoutException:
                if was_measuring:
                    status_counts["timeout"] += 1
            except Exception:
                if was_measuring:
                    status_counts["other_err"] += 1

    if scenario == "reconnect_burst":
        # Disconnect and reconnect all sockets in a single burst
        t_burst = time.perf_counter()
        await asyncio.gather(*[c.disconnect() for c in clients], return_exceptions=True)
        clients.clear()
        sock_ok = 0
        sock_fail = 0
        room_counts.clear()
        reconn = await asyncio.gather(
            *[connect_user(i, uid, tok, comm) for i, (uid, tok, comm) in enumerate(subset)]
        )
        clients = [c for c in reconn if c is not None]
        burst_s = round(time.perf_counter() - t_burst, 2)
        stats_snap = get_docker_stats()
        await asyncio.gather(*[c.disconnect() for c in clients], return_exceptions=True)
        return {
            "scenario": scenario,
            "users": users,
            "burst_duration_s": burst_s,
            "sockets_ok": sock_ok,
            "sockets_fail": sock_fail,
            "docker_stats": stats_snap,
        }

    limits = httpx.Limits(max_connections=max(50, users * 2), max_keepalive_connections=max(20, users))
    async with httpx.AsyncClient(timeout=10.0, limits=limits) as http:
        tasks = [
            asyncio.create_task(user_loop(i, uid, tok, comm, http))
            for i, (uid, tok, comm) in enumerate(subset)
        ]
        await asyncio.sleep(warmup_s)
        measuring = True
        gen_cpu_t0 = time.process_time()
        t_start = time.perf_counter()
        measure_end_t = t_start + measure_s
        await asyncio.sleep(measure_s)
        stats_snap = get_docker_stats()
        actual_dur = time.perf_counter() - t_start
        gen_cpu_pct = ((time.process_time() - gen_cpu_t0) / max(0.01, actual_dur)) * 100.0
        stop_flag = True
        await asyncio.gather(*tasks, return_exceptions=True)
        await asyncio.sleep(0.5)
        measuring = False

    await asyncio.gather(*[c.disconnect() for c in clients], return_exceptions=True)

    expected_deliveries = sum(exp for _, exp in sent_meta.values())
    observed_deliveries = len(delivery_latencies)
    missing_deliveries = max(0, expected_deliveries - observed_deliveries)

    return {
        "scenario": scenario,
        "users": users,
        "duration_s": round(actual_dur, 2),
        "sockets_ok": sock_ok,
        "sockets_fail": sock_fail,
        "attempted_reqs": attempted_reqs,
        "attempted_rps": round(attempted_reqs / max(0.1, actual_dur), 2),
        "success_rps": round(status_counts["2xx"] / max(0.1, actual_dur), 2),
        "http_p50_ms": round(pct(http_latencies, 50), 1),
        "http_p95_ms": round(pct(http_latencies, 95), 1),
        "http_p99_ms": round(pct(http_latencies, 99), 1),
        "chat_ack_p50_ms": round(pct(chat_ack_latencies, 50), 1),
        "chat_ack_p95_ms": round(pct(chat_ack_latencies, 95), 1),
        "delivery_p50_ms": round(pct(delivery_latencies, 50), 1),
        "delivery_p95_ms": round(pct(delivery_latencies, 95), 1),
        "delivery_samples": observed_deliveries,
        "expected_deliveries": expected_deliveries,
        "missing_deliveries": missing_deliveries,
        "duplicate_deliveries": duplicate_deliveries,
        "status": status_counts,
        "generator_cpu_pct": round(gen_cpu_pct, 1),
        "docker_stats": stats_snap,
    }


async def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--scenario", default="campus", choices=["campus", "single_room", "idle_sockets", "reconnect_burst", "http_pool"])
    parser.add_argument("--stages", default="25,50")
    parser.add_argument("--warmup", type=float, default=5.0)
    parser.add_argument("--measure", type=float, default=20.0)
    parser.add_argument("--rooms", type=int, default=5)
    parser.add_argument("--seed-total", type=int, default=0)
    parser.add_argument("--targets", default="http://127.0.0.1:8001,http://127.0.0.1:8002")
    args = parser.parse_args()

    global TARGETS
    TARGETS = [t.strip().rstrip("/") for t in args.targets.split(",") if t.strip()]
    assert_isolated()
    stages = [int(x.strip()) for x in args.stages.split(",") if x.strip()]
    max_u = max(stages)
    print(f"Seeding {max(max_u, args.seed_total)} synthetic users ({max_u} active) across {args.rooms} rooms in dlink_test...")
    user_tokens, comm_ids = ensure_fixtures(max_u, num_rooms=args.rooms, seed_total_users=args.seed_total)

    results = []
    for u in stages:
        print(f"\n--- Scenario={args.scenario} | Users={u} (warmup={args.warmup}s, measure={args.measure}s) ---")
        res = await run_scenario(args.scenario, u, args.warmup, args.measure, user_tokens, comm_ids)
        results.append(res)
        print(json.dumps(res, indent=2))
        if res.get("status", {}).get("5xx", 0) > 0 or res.get("status", {}).get("timeout", 0) > max(2, res.get("attempted_reqs", 1) * 0.05):
            print(f"Stopping {args.scenario} progression at {u} users due to 5xx/timeouts.")
            break
        await asyncio.sleep(2.0)

    print("\n=== SUMMARY JSON ===")
    print(json.dumps(results))
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
