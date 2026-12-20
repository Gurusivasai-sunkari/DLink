"""Isolated local load test for DLink (disposable SQLite DB, synthetic users, no external services).

Models realistic campus active-user behavior (think time between actions, persistent Socket.IO
connections, feed browsing, post detail, study doubts, and community chat sends).
Never targets production or Neon.
"""
from __future__ import annotations

import asyncio
import argparse
import os
import random
import socket
import statistics
import sys
import tempfile
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

# Force isolated test environment BEFORE importing app modules
_TMP_DIR = tempfile.TemporaryDirectory(prefix="dlink_loadtest_", ignore_cleanup_errors=True)
_DB_PATH = Path(_TMP_DIR.name) / "loadtest.sqlite"
os.environ["ENVIRONMENT"] = "test"
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH.as_posix()}"
os.environ["DIRECT_URL"] = ""
os.environ["JWT_SECRET"] = "local-isolated-loadtest-secret-key-32-chars-min"
os.environ["FRONTEND_URL"] = "http://localhost:5173"
os.environ["MEDIA_STORAGE_PROVIDER"] = "none"
os.environ["GOOGLE_CLIENT_ID"] = ""
os.environ["SUPER_ADMIN_INITIAL_PASSWORD"] = "LoadTestAdmin123!"

import httpx
import socketio
import uvicorn

from app.core.config import get_settings
from app.database.session import Base, get_engine, get_session_factory, reset_engine_cache
from app.main import app as asgi_app
from app.models import (
    Community,
    CommunityCategory,
    CommunityMember,
    Post,
    StudyDoubt,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token


def seed_isolated_db(num_users: int = 100) -> tuple[list[str], list[str], str]:
    get_settings.cache_clear()
    reset_engine_cache()
    engine = get_engine()
    Base.metadata.create_all(bind=engine)
    factory = get_session_factory()
    tokens: list[str] = []
    post_ids: list[str] = []
    with factory() as db:
        comm = Community(
            name="CSE LoadTest Hub",
            category=CommunityCategory.DEPARTMENT,
            description="Synthetic community for local load testing",
            visibility="PUBLIC",
            purpose="Testing",
            rules=["Be kind"],
        )
        db.add(comm)
        db.flush()
        comm_id = comm.id

        for i in range(num_users):
            u = User(
                email=f"loaduser{i}@gmail.com",
                collegeEmail=f"loaduser{i}@srmap.edu.in",
                registrationNumber=f"AP23LOAD{i:04d}",
                displayName=f"Load User {i}",
                handle=f"@loaduser{i}",
                role=UserRole.STUDENT,
                department="CSE",
                semester="Sem 5",
                year="3rd Year",
                onboardingCompleted=True,
                isSuspended=False,
            )
            db.add(u)
            db.flush()
            db.add(CommunityMember(userId=u.id, communityId=comm_id, status="JOINED"))
            tokens.append(sign_auth_token(u.id, UserRole.STUDENT))
            if i < 20:
                p = Post(
                    authorId=u.id,
                    category="campus_voice",
                    title=f"Load Post {i}",
                    content=f"Synthetic campus feed content {i}",
                    tags=["campus", "cse"],
                    isSharedToCampus=True,
                )
                db.add(p)
                db.flush()
                post_ids.append(p.id)
            if i < 5:
                db.add(
                    StudyDoubt(
                        authorId=u.id,
                        subject="DSA",
                        department="CSE",
                        semester="Sem 5",
                        category="Concept",
                        title=f"Doubt {i}",
                        details="Synthetic doubt details",
                    )
                )
        db.commit()
    return tokens, post_ids, comm_id


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def percentile(sorted_vals: list[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = min(len(sorted_vals) - 1, int(pct * (len(sorted_vals) - 1)))
    return sorted_vals[idx]


async def run_scenario(
    base_url: str,
    tokens: list[str],
    post_ids: list[str],
    comm_id: str,
    active_users: int,
    duration_sec: float = 4.0,
    warmup_sec: float = 0.0,
    max_sockets: int = 250,
) -> dict:
    latencies: list[float] = []
    chat_latencies: list[float] = []
    delivery_latencies: list[float] = []
    sent_timestamps: dict[str, float] = {}
    by_route: dict[str, list[float]] = {}
    status_counts: dict[int, int] = {}
    errors = 0
    timeouts = 0
    connect_failures = 0
    total_reqs = 0
    sockets: list[socketio.AsyncClient] = []

    # Connect persistent Socket.IO clients (1 per active user, up to max_sockets)
    sock_target = min(active_users, max_sockets)
    sem = asyncio.Semaphore(40)

    async def connect_sock(tok: str, track_delivery: bool = False) -> None:
        nonlocal connect_failures
        async with sem:
            c = socketio.AsyncClient(reconnection=False)
            if track_delivery:
                @c.on("community:message")
                def _on_msg(payload):
                    if isinstance(payload, dict):
                        txt = payload.get("text", "")
                        t_sent = sent_timestamps.pop(txt, None)
                        if t_sent is not None:
                            delivery_latencies.append((time.perf_counter() - t_sent) * 1000)
            try:
                await c.connect(base_url, auth={"token": tok}, transports=["websocket"], wait_timeout=5)
                await c.call("community:join", comm_id, timeout=5)
                sockets.append(c)
            except Exception:
                connect_failures += 1

    await asyncio.gather(
        *(connect_sock(tokens[i % len(tokens)], track_delivery=(i == 0)) for i in range(sock_target))
    )

    # Sample weighted campus traffic with ~10s mean user think time
    limits = httpx.Limits(max_connections=200, max_keepalive_connections=100)
    async with httpx.AsyncClient(base_url=base_url, limits=limits, timeout=10.0) as client:
        measure_start = time.perf_counter() + warmup_sec
        stop_at = measure_start + duration_sec
        worker_count = min(active_users, 120)
        mean_think = max(0.05, worker_count / max(1.0, active_users / 10.0))

        async def worker(idx: int) -> None:
            nonlocal errors, timeouts, total_reqs
            rng = random.Random(idx + active_users)
            tok = tokens[idx % len(tokens)]
            headers = {"Authorization": f"Bearer {tok}"}
            msg_seq = 0
            while time.perf_counter() < stop_at:
                # Weighted realistic campus mix: ~28% home, ~18% post detail, ~14% chat history,
                # ~12% notifications, ~10% study, ~8% communities, ~6% fun, ~4% chat send
                roll = rng.random()
                t0 = time.perf_counter()
                recording = t0 >= measure_start
                try:
                    if roll < 0.28:
                        route = "home_feed"
                        resp = await client.get("/api/posts?page=1&limit=20&filter=for_you", headers=headers)
                    elif roll < 0.46:
                        route = "post_detail"
                        pid = rng.choice(post_ids)
                        resp = await client.get(f"/api/posts/{pid}", headers=headers)
                    elif roll < 0.60:
                        route = "chat_history"
                        resp = await client.get(f"/api/communities/{comm_id}/messages", headers=headers)
                    elif roll < 0.72:
                        route = "notifications"
                        resp = await client.get("/api/users/notifications", headers=headers)
                    elif roll < 0.77:
                        route = "study_doubts"
                        resp = await client.get("/api/study/doubts", headers=headers)
                    elif roll < 0.82:
                        route = "study_notes"
                        resp = await client.get("/api/study/notes", headers=headers)
                    elif roll < 0.90:
                        route = "communities"
                        resp = await client.get("/api/communities", headers=headers)
                    elif roll < 0.93:
                        route = "fun_memes"
                        resp = await client.get("/api/fun-zone/memes", headers=headers)
                    elif roll < 0.96:
                        route = "session"
                        resp = await client.get("/api/auth/me", headers=headers)
                    else:
                        route = "chat_send"
                        msg_seq += 1
                        msg_text = f"load msg {active_users}-{idx}-{msg_seq}"
                        if recording:
                            sent_timestamps[msg_text] = t0
                        resp = await client.post(
                            f"/api/communities/{comm_id}/messages",
                            headers=headers,
                            json={
                                "text": msg_text,
                                "isAnonymous": False,
                                "clientMessageId": f"load-{active_users}-{idx}-{msg_seq}",
                            },
                        )
                        if recording and resp.status_code == 201:
                            chat_latencies.append((time.perf_counter() - t0) * 1000)
                    dt = (time.perf_counter() - t0) * 1000
                    if recording:
                        total_reqs += 1
                        status_counts[resp.status_code] = status_counts.get(resp.status_code, 0) + 1
                        if resp.status_code >= 500:
                            errors += 1
                        elif resp.status_code < 400:
                            latencies.append(dt)
                            by_route.setdefault(route, []).append(dt)
                except httpx.TimeoutException:
                    if recording:
                        total_reqs += 1
                        timeouts += 1
                        errors += 1
                except Exception:
                    if recording:
                        total_reqs += 1
                        errors += 1
                await asyncio.sleep(rng.uniform(0.5 * mean_think, 1.5 * mean_think))

        await asyncio.gather(*(worker(i) for i in range(worker_count)))
        elapsed = max(0.01, time.perf_counter() - measure_start)

    await asyncio.gather(*(s.disconnect() for s in sockets), return_exceptions=True)

    s_lat = sorted(latencies)
    s_chat = sorted(chat_latencies)
    s_delivery = sorted(delivery_latencies)
    rate_limited = status_counts.get(429, 0)
    client_4xx = sum(v for k, v in status_counts.items() if 400 <= k < 500 and k != 429)
    return {
        "active_users": active_users,
        "sockets_connected": len(sockets),
        "connect_failures": connect_failures,
        "total_reqs": total_reqs,
        "rps": round(total_reqs / max(0.01, elapsed), 1),
        "errors": errors,
        "timeouts": timeouts,
        "error_pct": round((errors / max(1, total_reqs)) * 100, 2),
        "rate_limited_429": rate_limited,
        "client_4xx": client_4xx,
        "p50_ms": round(statistics.median(s_lat), 1) if s_lat else 0.0,
        "p95_ms": round(percentile(s_lat, 0.95), 1),
        "p99_ms": round(percentile(s_lat, 0.99), 1),
        "max_ms": round(s_lat[-1], 1) if s_lat else 0.0,
        "chat_samples": len(s_chat),
        "chat_p50_ms": round(statistics.median(s_chat), 1) if s_chat else 0.0,
        "chat_p95_ms": round(percentile(s_chat, 0.95), 1) if s_chat else 0.0,
        "chat_delivery_samples": len(s_delivery),
        "chat_delivery_p50_ms": round(statistics.median(s_delivery), 1) if s_delivery else 0.0,
        "chat_delivery_p95_ms": round(percentile(s_delivery, 0.95), 1) if s_delivery else 0.0,
        "status_counts": status_counts,
        "routes": {name: {"count": len(values), "p50_ms": round(statistics.median(values), 1)}
                   for name, values in sorted(by_route.items())},
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Isolated DLink load test (local SQLite or isolated staging)")
    parser.add_argument(
        "--max-users",
        type=int,
        choices=(25, 50, 100, 250, 500, 750, 1000, 1250),
        default=25,
    )
    parser.add_argument("--seed-users", type=int, default=120)
    parser.add_argument("--duration", type=float, default=4.0)
    parser.add_argument("--warmup", type=float, default=0.0)
    parser.add_argument("--max-sockets", type=int, default=250)
    args = parser.parse_args()
    tokens, post_ids, comm_id = seed_isolated_db(args.seed_users)
    port = free_port()
    server = uvicorn.Server(uvicorn.Config(asgi_app, host="127.0.0.1", port=port, log_level="error", workers=1))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    time.sleep(0.7)

    base_url = f"http://127.0.0.1:{port}"
    try:
        for users in (25, 50, 100, 250, 500, 750, 1000, 1250):
            if users > args.max_users:
                break
            res = asyncio.run(
                run_scenario(
                    base_url,
                    tokens,
                    post_ids,
                    comm_id,
                    users,
                    args.duration,
                    warmup_sec=args.warmup,
                    max_sockets=args.max_sockets,
                )
            )
            print(
                f"users={res['active_users']:4d} sockets={res['sockets_connected']:4d} "
                f"conn_fail={res['connect_failures']:2d} reqs={res['total_reqs']:4d} rps={res['rps']:5.1f} "
                f"5xx_err={res['error_pct']:4.2f}% timeouts={res['timeouts']:2d} 429={res['rate_limited_429']:3d} "
                f"p50={res['p50_ms']:6.1f}ms p95={res['p95_ms']:6.1f}ms p99={res['p99_ms']:6.1f}ms "
                f"chat_samples={res['chat_samples']} chat_p50={res['chat_p50_ms']:5.1f}ms "
                f"delivery_samples={res['chat_delivery_samples']} delivery_p50={res['chat_delivery_p50_ms']:5.1f}ms"
            )
            print(f"route_metrics={res['routes']} status_counts={res['status_counts']}")
            if res["error_pct"] > 2.0 or res["p95_ms"] > 2000.0:
                print("Stopping early: acceptance threshold exceeded.")
                break
    finally:
        server.should_exit = True
        thread.join(timeout=10)
        reset_engine_cache()
        _TMP_DIR.cleanup()


if __name__ == "__main__":
    main()
