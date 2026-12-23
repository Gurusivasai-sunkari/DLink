"""
Opt-in live PostgreSQL 18 + Redis 7.4 two-instance Socket.IO integration tests.

Requires DLINK_TEST_POSTGRES_URL and DLINK_TEST_REDIS_URL pointing to disposable
local loopback instances (127.0.0.1 / localhost). Skipped cleanly in unit-only runs.
"""

from __future__ import annotations

import os
import secrets
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path
from urllib.parse import urlparse

import httpx
import pytest
import socketio
from sqlalchemy import create_engine, text

BACKEND_DIR = Path(__file__).resolve().parents[1]


def _is_safe_local_url(url: str, scheme_prefix: str) -> bool:
    if not url:
        return False
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    return (
        parsed.scheme.startswith(scheme_prefix)
        and host in {"127.0.0.1", "localhost"}
        and "neon.tech" not in url.lower()
    )


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _wait_ready(base_url: str, timeout_s: float = 25.0) -> None:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        try:
            r = httpx.get(f"{base_url}/api/health/ready", timeout=1.5)
            if r.status_code == 200 and r.json().get("database") == "connected":
                return
        except Exception:
            pass
        time.sleep(0.25)
    raise RuntimeError(f"Backend instance at {base_url} did not become ready")


class _EventRecorder:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.events: list[tuple[str, dict]] = []
        self.disconnected = threading.Event()

    def record(self, name: str, payload: dict) -> None:
        with self._lock:
            self.events.append((name, payload))

    def wait_for(self, name: str, predicate=None, timeout: float = 6.0) -> tuple[str, dict]:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            with self._lock:
                for ev_name, payload in self.events:
                    if ev_name == name and (predicate is None or predicate(payload)):
                        return (ev_name, payload)
            time.sleep(0.05)
        raise AssertionError(f"Timed out waiting for Socket.IO event {name!r}; got={self.events}")

    def count(self, name: str, predicate=None) -> int:
        with self._lock:
            return sum(
                1 for ev_name, payload in self.events
                if ev_name == name and (predicate is None or predicate(payload))
            )


def _connect_client(base_url: str, token: str) -> tuple[socketio.Client, _EventRecorder]:
    rec = _EventRecorder()
    sio = socketio.Client(reconnection=False)

    for ev in (
        "notification:created",
        "notification:read",
        "notification:deleted",
        "community:membership_revoked",
        "community:message",
        "moderation:enforcement_updated",
    ):
        sio.on(ev, lambda data, _ev=ev: rec.record(_ev, data if isinstance(data, dict) else {"raw": data}))

    sio.on("disconnect", lambda: rec.disconnected.set())
    sio.connect(
        base_url,
        auth={"token": token},
        headers={"Origin": "http://localhost:5173"},
        wait_timeout=10,
    )
    return sio, rec


@pytest.fixture(scope="module")
def live_cluster():
    pg_url = os.environ.get("DLINK_TEST_POSTGRES_URL", "").strip()
    rd_url = os.environ.get("DLINK_TEST_REDIS_URL", "").strip()
    if not pg_url or not rd_url:
        pytest.skip("Set DLINK_TEST_POSTGRES_URL and DLINK_TEST_REDIS_URL for live PostgreSQL+Redis tests.")
    assert _is_safe_local_url(pg_url, "postgresql"), "Refusing non-local PostgreSQL URL"
    assert _is_safe_local_url(rd_url, "redis"), "Refusing non-local Redis URL"

    jwt_secret = f"live-cluster-secret-{secrets.token_hex(8)}"
    redis_prefix = f"dlink_int_{secrets.token_hex(4)}"

    env = {
        "PATH": os.environ["PATH"],
        "SYSTEMROOT": os.environ.get("SYSTEMROOT", ""),
        "TEMP": os.environ.get("TEMP", "/tmp"),
        "TMP": os.environ.get("TMP", "/tmp"),
        "ENVIRONMENT": "test",
        "APP_ENV": "test",
        "FRONTEND_URL": "http://localhost:5173",
        "JWT_SECRET": jwt_secret,
        "DATABASE_URL": pg_url,
        "DIRECT_URL": pg_url,
        "REDIS_ENABLED": "true",
        "REDIS_URL": rd_url,
        "REDIS_KEY_PREFIX": redis_prefix,
        "REALTIME_MANAGER": "redis",
        "RATE_LIMIT_BACKEND": "redis",
    }

    # Reset schema and migrate cleanly to head
    eng = create_engine(pg_url)
    with eng.begin() as conn:
        conn.execute(text("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"))
    eng.dispose()

    alembic_bin = Path(sys.executable).with_name("alembic.exe" if os.name == "nt" else "alembic")
    mig_res = subprocess.run(
        [str(alembic_bin), "upgrade", "head"],
        cwd=str(BACKEND_DIR),
        env=env,
        capture_output=True,
        text=True,
    )
    if mig_res.returncode != 0:
        raise RuntimeError(f"alembic upgrade head failed:\n{mig_res.stdout}\n{mig_res.stderr}")

    # Seed synthetic users & private community
    sys.path.insert(0, str(BACKEND_DIR))
    from app.security.jwt import sign_auth_token
    from app.models import UserRole

    eng = create_engine(pg_url)
    with eng.begin() as conn:
        for uid, role, reg in (
            ("u_live_1", "STUDENT", "AP22110011001"),
            ("u_live_2", "STUDENT", "AP22110011002"),
            ("u_live_adm", "ADMIN", "DLINK-LIVE-ADM"),
            ("u_live_sa", "SUPER_ADMIN", "DLINK-LIVE-SA"),
        ):
            conn.execute(text("""
                INSERT INTO "User" (
                    id, email, "registrationNumber", "displayName", handle, department, semester, year,
                    bio, interests, skills, role, "onboardingCompleted", "isSuspended", "strikeCount",
                    "displayNameChangeCount", "defaultAnonymous", discoverable, "mustChangePassword",
                    "createdAt", "updatedAt"
                ) VALUES (
                    :id, :email, :reg, :id, :handle, 'CSE', 'Sem 4', '2',
                    '', '[]', '[]', :role, true, false, 0,
                    0, false, true, false, now(), now()
                )
            """), {"id": uid, "email": f"{uid}@srmap.edu.in", "reg": reg, "handle": f"@{uid}", "role": role})

        conn.execute(text("""
            INSERT INTO "Community" (id, name, description, category, rules, visibility, "isActive", "isArchived", "createdAt", "updatedAt")
            VALUES ('c_live_priv', 'Live Private Club', 'desc', 'CLUB', '[]', 'PRIVATE', true, false, now(), now())
        """))
        conn.execute(text("""
            INSERT INTO "CommunityMember" (id, "userId", "communityId", role, status, "isModerator", "joinedAt")
            VALUES ('cm_live_1', 'u_live_1', 'c_live_priv', 'MEMBER', 'JOINED', false, now())
        """))
    eng.dispose()

    os.environ["JWT_SECRET"] = jwt_secret
    from app.core.config import get_settings
    get_settings.cache_clear()
    tokens = {
        "u1": sign_auth_token("u_live_1", UserRole.STUDENT),
        "u2": sign_auth_token("u_live_2", UserRole.STUDENT),
        "adm": sign_auth_token("u_live_adm", UserRole.ADMIN),
        "sa": sign_auth_token("u_live_sa", UserRole.SUPER_ADMIN),
    }

    port_a = _free_port()
    port_b = _free_port()
    url_a = f"http://127.0.0.1:{port_a}"
    url_b = f"http://127.0.0.1:{port_b}"

    proc_a = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(port_a), "--log-level", "warning"],
        cwd=str(BACKEND_DIR),
        env=env,
    )
    proc_b = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(port_b), "--log-level", "warning"],
        cwd=str(BACKEND_DIR),
        env=env,
    )
    try:
        _wait_ready(url_a)
        _wait_ready(url_b)
        yield {"url_a": url_a, "url_b": url_b, "pg_url": pg_url, "tokens": tokens}
    finally:
        for p in (proc_a, proc_b):
            p.terminate()
        for p in (proc_a, proc_b):
            try:
                p.wait(timeout=5)
            except subprocess.TimeoutExpired:
                p.kill()


def test_live_cross_instance_notification_sync(live_cluster):
    url_a = live_cluster["url_a"]
    url_b = live_cluster["url_b"]
    pg_url = live_cluster["pg_url"]
    t_u1 = live_cluster["tokens"]["u1"]
    t_u2 = live_cluster["tokens"]["u2"]

    eng = create_engine(pg_url)
    with eng.begin() as conn:
        for nid in ("nl_1", "nl_2", "nl_3"):
            conn.execute(text("""
                INSERT INTO "Notification" (id, "userId", category, title, body, "targetSection", read, "createdAt")
                VALUES (:id, 'u_live_1', 'moderation', :id, 'body', 'notifications', false, now())
            """), {"id": nid})
    eng.dispose()

    sio1_a, rec1_a = _connect_client(url_a, t_u1)
    sio1_b, rec1_b = _connect_client(url_b, t_u1)
    sio2_b, rec2_b = _connect_client(url_b, t_u2)
    try:
        h1 = {"Authorization": f"Bearer {t_u1}"}
        # 1. Individual read on Instance A -> delivered to Instance B
        r1 = httpx.patch(f"{url_a}/api/users/notifications/nl_1/read", headers=h1, timeout=5.0)
        assert r1.status_code == 200
        _, p_read = rec1_b.wait_for("notification:read", lambda d: d.get("notificationIds") == ["nl_1"])
        assert p_read["bulk"] is False
        assert rec2_b.count("notification:read") == 0

        # 2. Bulk read-all on Instance A -> delivered to Instance B with exact unread IDs (nl_2, nl_3)
        r_all = httpx.post(f"{url_a}/api/users/notifications/read-all", headers=h1, timeout=5.0)
        assert r_all.status_code == 200
        _, p_bulk = rec1_b.wait_for("notification:read", lambda d: d.get("bulk") is True)
        assert set(p_bulk["notificationIds"]) == {"nl_2", "nl_3"}

        # 3. Individual delete on Instance A -> delivered to Instance B
        r_del = httpx.delete(f"{url_a}/api/users/notifications/nl_1", headers=h1, timeout=5.0)
        assert r_del.status_code == 200
        rec1_b.wait_for("notification:deleted", lambda d: d.get("notificationIds") == ["nl_1"])

        # 4. Non-existent ID produces no event
        before_del = rec1_b.count("notification:deleted")
        r_miss = httpx.delete(f"{url_a}/api/users/notifications/nonexistent_id", headers=h1, timeout=5.0)
        assert r_miss.status_code == 200
        assert r_miss.json()["notificationIds"] == []
        time.sleep(0.2)
        assert rec1_b.count("notification:deleted") == before_del

        # 5. Clear-all on Instance A -> delivered to Instance B; u2 isolated
        r_clr = httpx.delete(f"{url_a}/api/users/notifications", headers=h1, timeout=5.0)
        assert r_clr.status_code == 200
        _, p_clr = rec1_b.wait_for("notification:deleted", lambda d: d.get("bulk") is True)
        assert set(p_clr["notificationIds"]) == {"nl_2", "nl_3"}
        assert rec2_b.count("notification:deleted") == 0
    finally:
        for s in (sio1_a, sio1_b, sio2_b):
            s.disconnect()


def test_live_cross_instance_pink_slip_escalation(live_cluster):
    url_a = live_cluster["url_a"]
    url_b = live_cluster["url_b"]
    t_adm = live_cluster["tokens"]["adm"]
    t_sa = live_cluster["tokens"]["sa"]
    t_u2 = live_cluster["tokens"]["u2"]

    sio_sa_b, rec_sa_b = _connect_client(url_b, t_sa)
    sio_u2_b, rec_u2_b = _connect_client(url_b, t_u2)
    try:
        h_adm = {"Authorization": f"Bearer {t_adm}"}
        h_sa = {"Authorization": f"Bearer {t_sa}"}

        for i in (1, 2):
            r = httpx.post(
                f"{url_a}/api/admin/pink-slips",
                headers=h_adm,
                json={"userId": "u_live_1", "reason": f"Live strike {i}"},
                timeout=5.0,
            )
            assert r.status_code == 201
            assert r.json()["escalatedToSuperAdmin"] is False

        # 3rd Pink Slip on Instance A -> live notification:created on Instance B for Super Admin
        r3 = httpx.post(
            f"{url_a}/api/admin/pink-slips",
            headers=h_adm,
            json={"userId": "u_live_1", "reason": "Live strike 3"},
            timeout=5.0,
        )
        assert r3.status_code == 201
        assert r3.json()["escalatedToSuperAdmin"] is True
        _, p_esc = rec_sa_b.wait_for(
            "notification:created",
            lambda d: (d.get("notification") or {}).get("category") == "moderation_escalation",
        )
        assert p_esc["notification"]["targetSection"] == "admin"
        assert rec_u2_b.count("notification:created") == 0
        assert rec_sa_b.count("notification:created", lambda d: (d.get("notification") or {}).get("category") == "moderation_escalation") == 1

        # 4th Pink Slip fails (409) and emits no escalation
        r4 = httpx.post(
            f"{url_a}/api/admin/pink-slips",
            headers=h_adm,
            json={"userId": "u_live_1", "reason": "Live strike 4"},
            timeout=5.0,
        )
        assert r4.status_code == 409
        time.sleep(0.2)
        assert rec_sa_b.count("notification:created", lambda d: (d.get("notification") or {}).get("category") == "moderation_escalation") == 1

        # Admin suspension rejected (403)
        r_susp_adm = httpx.patch(
            f"{url_a}/api/admin/students/u_live_1/suspend",
            headers=h_adm,
            json={"suspend": True, "reason": "Admin not allowed"},
            timeout=5.0,
        )
        assert r_susp_adm.status_code == 403

        # Reversal recalculates strikeCount
        slip_id = r3.json()["pinkSlip"]["id"]
        r_rev = httpx.post(
            f"{url_a}/api/admin/pink-slips/{slip_id}/reverse",
            headers=h_sa,
            json={"reason": "Live reversal"},
            timeout=5.0,
        )
        assert r_rev.status_code == 200
    finally:
        sio_sa_b.disconnect()
        sio_u2_b.disconnect()


def test_live_cross_instance_membership_revocation_and_suspension(live_cluster):
    url_a = live_cluster["url_a"]
    url_b = live_cluster["url_b"]
    t_u1 = live_cluster["tokens"]["u1"]
    t_u2 = live_cluster["tokens"]["u2"]
    t_adm = live_cluster["tokens"]["adm"]
    t_sa = live_cluster["tokens"]["sa"]

    sio1_a, rec1_a = _connect_client(url_a, t_u1)
    sio1_b, rec1_b = _connect_client(url_b, t_u1)
    sio2_b, rec2_b = _connect_client(url_b, t_u2)
    try:
        sio1_a.emit("community:join", "c_live_priv")
        sio1_b.emit("community:join", "c_live_priv")
        time.sleep(0.2)

        h_adm = {"Authorization": f"Bearer {t_adm}"}
        h_u1 = {"Authorization": f"Bearer {t_u1}"}
        h_sa = {"Authorization": f"Bearer {t_sa}"}

        # Remove member on Instance A -> both devices of u1 receive revocation, u2 does not
        r_rem = httpx.delete(f"{url_a}/api/communities/c_live_priv/members/u_live_1", headers=h_adm, timeout=5.0)
        assert r_rem.status_code == 200
        rec1_a.wait_for("community:membership_revoked", lambda d: d.get("communityId") == "c_live_priv")
        rec1_b.wait_for("community:membership_revoked", lambda d: d.get("communityId") == "c_live_priv")
        assert rec2_b.count("community:membership_revoked") == 0

        # Subsequent HTTP access is denied
        r_msgs = httpx.get(f"{url_b}/api/communities/c_live_priv/messages", headers=h_u1, timeout=5.0)
        assert r_msgs.status_code == 403

        # Suspension on Instance A disconnects u1 on Instance B; u2 remains connected
        r_susp = httpx.patch(
            f"{url_a}/api/admin/students/u_live_1/suspend",
            headers=h_sa,
            json={"suspend": True, "reason": "Live suspension test"},
            timeout=5.0,
        )
        assert r_susp.status_code == 200
        assert rec1_b.disconnected.wait(timeout=5.0)
        assert sio2_b.connected is True

        # Reconnect rejected while suspended
        with pytest.raises(Exception):
            s_rej, _ = _connect_client(url_b, t_u1)
            s_rej.disconnect()

        # Restore -> reconnect succeeds
        r_rest = httpx.patch(
            f"{url_a}/api/admin/students/u_live_1/suspend",
            headers=h_sa,
            json={"suspend": False, "reason": "Live restoration test"},
            timeout=5.0,
        )
        assert r_rest.status_code == 200
        s_ok, _ = _connect_client(url_b, t_u1)
        assert s_ok.connected is True
        s_ok.disconnect()
    finally:
        for s in (sio1_a, sio1_b, sio2_b):
            if s.connected:
                s.disconnect()
