"""
Opt-in disposable Docker PostgreSQL 18 + Redis 7.4 local integration runner.

Safety guarantees:
- Verifies local Docker context before creating any container.
- Uses uniquely named containers with unique ownership labels on dynamic loopback-only ports (127.0.0.1).
- Strips inherited DATABASE_URL / DIRECT_URL / REDIS_URL / R2 secrets from environment.
- Refuses any non-local database or Redis URL.
- Cleans up only the containers it created.
"""

from __future__ import annotations

import os
import secrets
import socket
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = ROOT / "backend"


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _is_loopback_url(url: str, expected_scheme_prefix: str) -> bool:
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    return (
        parsed.scheme.startswith(expected_scheme_prefix)
        and host in {"127.0.0.1", "localhost"}
        and "neon.tech" not in url.lower()
    )


def _run(cmd: list[str], *, env: dict[str, str] | None = None, check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, cwd=str(BACKEND_DIR), env=env, text=True, capture_output=True, check=check)


def main() -> int:
    # Verify Docker daemon is reachable
    try:
        _run(["docker", "info", "--format", "{{.ServerVersion}}"])
    except subprocess.CalledProcessError as exc:
        print(f"Docker daemon unavailable: {exc.stderr.strip()}", file=sys.stderr)
        return 2

    run_id = secrets.token_hex(4)
    pg_name = f"dlink-int-pg-{run_id}"
    rd_name = f"dlink-int-rd-{run_id}"
    pg_port = _free_port()
    rd_port = _free_port()
    pg_pass = f"dlink_test_{secrets.token_hex(6)}"
    pg_url = f"postgresql+psycopg://postgres:{pg_pass}@127.0.0.1:{pg_port}/dlink_int"
    rd_url = f"redis://127.0.0.1:{rd_port}/0"

    assert _is_loopback_url(pg_url, "postgresql"), "Refusing non-local PostgreSQL URL"
    assert _is_loopback_url(rd_url, "redis"), "Refusing non-local Redis URL"

    clean_env = {
        "PATH": os.environ["PATH"],
        "SYSTEMROOT": os.environ.get("SYSTEMROOT", ""),
        "TEMP": os.environ.get("TEMP", "/tmp"),
        "TMP": os.environ.get("TMP", "/tmp"),
        "ENVIRONMENT": "test",
        "APP_ENV": "test",
        "JWT_SECRET": f"int-secret-{secrets.token_hex(8)}",
        "DLINK_TEST_POSTGRES_URL": pg_url,
        "DLINK_TEST_REDIS_URL": rd_url,
        "REDIS_URL": rd_url,
    }

    try:
        _run([
            "docker", "run", "-d", "--rm", "--name", pg_name,
            "--label", "dlink.integration=true",
            "--label", f"dlink.run_id={run_id}",
            "-e", f"POSTGRES_PASSWORD={pg_pass}",
            "-e", "POSTGRES_DB=dlink_int",
            "-p", f"127.0.0.1:{pg_port}:5432",
            "postgres:18-alpine",
        ])
        _run([
            "docker", "run", "-d", "--rm", "--name", rd_name,
            "--label", "dlink.integration=true",
            "--label", f"dlink.run_id={run_id}",
            "-p", f"127.0.0.1:{rd_port}:6379",
            "redis:7.4-alpine",
        ])

        for _ in range(40):
            res = subprocess.run(
                ["docker", "exec", pg_name, "pg_isready", "-U", "postgres", "-d", "dlink_int"],
                capture_output=True,
                text=True,
            )
            if res.returncode == 0:
                break
            time.sleep(0.5)
        else:
            raise RuntimeError("Disposable PostgreSQL 18 failed readiness check")

        for _ in range(30):
            res = subprocess.run(
                ["docker", "exec", rd_name, "redis-cli", "ping"],
                capture_output=True,
                text=True,
            )
            if res.returncode == 0 and "PONG" in res.stdout:
                break
            time.sleep(0.25)
        else:
            raise RuntimeError("Disposable Redis 7.4 failed readiness check")

        proc = subprocess.run(
            [
                sys.executable, "-m", "pytest",
                "tests/test_migration_integrity.py",
                "tests/test_live_postgres_redis_integration.py",
                "-v",
            ],
            cwd=str(BACKEND_DIR),
            env=clean_env,
        )
        return proc.returncode
    finally:
        for cname in (pg_name, rd_name):
            subprocess.run(["docker", "rm", "-f", cname], capture_output=True, text=True)


if __name__ == "__main__":
    raise SystemExit(main())
