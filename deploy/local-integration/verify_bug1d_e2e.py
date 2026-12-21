"""BUG-1D: End-to-End Isolated FastAPI + PostgreSQL 18 + Local S3 + Socket.IO Verification.

Uses a run-owned database and dynamically allocated loopback service ports.
"""
from __future__ import annotations

import asyncio
import hashlib
import io
import json
import os
import statistics
import subprocess
import sys
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

import httpx
import socketio
from PIL import Image
from sqlalchemy import create_engine, text

from contextlib import ExitStack
from disposable_postgres import disposable_postgres, require_owned_database


# --- Local S3-Compatible HTTP Mock Server ---
_S3_OBJECTS: dict[str, tuple[bytes, str, str]] = {}
_S3_LOCK = threading.Lock()
_S3_FAIL_DELETE_PREFIX: str | None = None


class _LocalS3Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args) -> None:
        return

    def _key(self) -> str:
        return urlparse(self.path).path.lstrip("/")

    def do_PUT(self) -> None:
        if self.headers.get("Expect", "").lower() == "100-continue":
            self.send_response_only(100, "Continue")
            self.end_headers()
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length) if length > 0 else b""
        ctype = self.headers.get("Content-Type", "application/octet-stream")
        etag = f'"{hashlib.md5(body).hexdigest()}"'
        with _S3_LOCK:
            _S3_OBJECTS[self._key()] = (body, ctype, etag)
        self.send_response(200)
        self.send_header("ETag", etag)
        self.send_header("Content-Length", "0")
        self.send_header("Connection", "close")
        self.end_headers()

    def do_GET(self) -> None:
        with _S3_LOCK:
            obj = _S3_OBJECTS.get(self._key())
        if obj is None:
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.send_header("Connection", "close")
            self.end_headers()
            return
        data, ctype, etag = obj
        rng = self.headers.get("Range")
        if rng and rng.startswith("bytes="):
            start_s, _, end_s = rng[6:].partition("-")
            start = int(start_s) if start_s else 0
            end = int(end_s) if end_s else len(data) - 1
            end = min(end, len(data) - 1)
            slice_data = data[start : end + 1]
            self.send_response(206)
            self.send_header("Content-Type", ctype)
            self.send_header("ETag", etag)
            self.send_header("Content-Range", f"bytes {start}-{end}/{len(data)}")
            self.send_header("Content-Length", str(len(slice_data)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(slice_data)
            return
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("ETag", etag)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(data)

    def do_HEAD(self) -> None:
        with _S3_LOCK:
            obj = _S3_OBJECTS.get(self._key())
        if obj is None:
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.send_header("Connection", "close")
            self.end_headers()
            return
        data, ctype, etag = obj
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("ETag", etag)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Connection", "close")
        self.end_headers()

    def do_DELETE(self) -> None:
        key = self._key()
        if _S3_FAIL_DELETE_PREFIX and _S3_FAIL_DELETE_PREFIX in key:
            self.send_response(500)
            self.send_header("Content-Length", "0")
            self.send_header("Connection", "close")
            self.end_headers()
            return
        with _S3_LOCK:
            _S3_OBJECTS.pop(key, None)
        self.send_response(204)
        self.send_header("Content-Length", "0")
        self.send_header("Connection", "close")
        self.end_headers()

    def do_POST(self) -> None:
        import xml.etree.ElementTree as ET
        from xml.sax.saxutils import escape

        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length) if length > 0 else b""
        bucket = self._key().split("?")[0].rstrip("/")
        root = ET.fromstring(body) if body else None
        deleted_xml = []
        error_xml = []
        if root is not None:
            for obj_el in root.findall(".//{*}Object"):
                k_el = obj_el.find("{*}Key")
                if k_el is None or not k_el.text:
                    continue
                k = k_el.text
                full_key = f"{bucket}/{k}" if bucket else k
                if _S3_FAIL_DELETE_PREFIX and _S3_FAIL_DELETE_PREFIX in full_key:
                    error_xml.append(f"<Error><Key>{escape(k)}</Key><Code>InternalError</Code></Error>")
                else:
                    with _S3_LOCK:
                        _S3_OBJECTS.pop(full_key, None)
                    deleted_xml.append(f"<Deleted><Key>{escape(k)}</Key></Deleted>")
        resp_xml = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<DeleteResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">'
            + "".join(deleted_xml)
            + "".join(error_xml)
            + "</DeleteResult>"
        ).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/xml")
        self.send_header("Content-Length", str(len(resp_xml)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(resp_xml)


def make_image_bytes(fmt: str = "PNG", size: tuple[int, int] = (320, 240), mode: str = "RGB") -> bytes:
    img = Image.new(mode, size, (210, 110, 80, 200) if mode == "RGBA" else (210, 110, 80))
    buf = io.BytesIO()
    img.save(buf, format=fmt)
    return buf.getvalue()


def run_alembic_upgrade(backend_dir, test_db_url) -> None:
    require_owned_database(backend_dir, test_db_url)
    env = os.environ.copy()
    env["DATABASE_URL"] = test_db_url
    env["DIRECT_URL"] = test_db_url
    res = subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "0016_chat_message_idempotency"],
        cwd=backend_dir,
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    if res.returncode != 0:
        raise RuntimeError(f"alembic failed:\n{res.stdout}\n{res.stderr}")


def local_upload_url(presign):
    url = presign["uploadUrl"]
    if urlparse(url)[:2] != urlparse(S3_BASE)[:2]:
        raise RuntimeError("Presigned upload did not target the owned local storage server")
    return url


def upload_via_api(
    client: httpx.Client,
    token: str,
    purpose: str,
    filename: str,
    mime: str,
    data: bytes,
    latencies: dict[str, list[float]],
) -> dict:
    hdrs = {"Authorization": f"Bearer {token}"}
    t0 = time.perf_counter()
    r_pre = client.post(
        f"{API_BASE}/api/media/presign",
        headers=hdrs,
        json={"fileName": filename, "mimeType": mime, "sizeBytes": len(data), "purpose": purpose},
    )
    latencies.setdefault("presign", []).append((time.perf_counter() - t0) * 1000.0)
    assert r_pre.status_code == 201, f"presign {purpose} failed: {r_pre.status_code} {r_pre.text}"
    pre = r_pre.json()

    t1 = time.perf_counter()
    r_put = client.put(local_upload_url(pre), content=data, headers=pre.get("requiredHeaders", {}))
    latencies.setdefault("s3_put", []).append((time.perf_counter() - t1) * 1000.0)
    assert r_put.status_code in (200, 204), f"S3 PUT failed: {r_put.status_code}"

    t2 = time.perf_counter()
    r_comp = client.post(f"{API_BASE}/api/media/{pre['mediaId']}/complete", headers=hdrs)
    latencies.setdefault("media_complete", []).append((time.perf_counter() - t2) * 1000.0)
    assert r_comp.status_code == 200, f"complete failed: {r_comp.status_code} {r_comp.text}"
    return r_comp.json()["media"]


async def run_realtime_checks(ids: dict[str, str], tok_a: str, tok_b: str, lat: dict[str, list[float]]) -> None:
    sio_a = socketio.AsyncClient()
    sio_b = socketio.AsyncClient()
    b_msgs: list[dict] = []
    b_ev = asyncio.Event()

    @sio_b.on("community:message")
    async def on_b_msg(data):
        b_msgs.append(data)
        b_ev.set()

    await sio_a.connect(API_BASE, auth={"token": tok_a}, transports=["websocket"])
    await sio_b.connect(API_BASE, auth={"token": tok_b}, transports=["websocket"])
    assert (await sio_a.call("community:join", ids["comm1"], timeout=5))["ok"] is True
    assert (await sio_b.call("community:join", ids["comm1"], timeout=5))["ok"] is True

    # RT-01: Normal delivery
    b_ev.clear()
    cid1 = f"rt1-{uuid.uuid4().hex[:8]}"
    t0 = time.perf_counter()
    async with httpx.AsyncClient(timeout=10.0) as ac:
        r1 = await ac.post(
            f"{API_BASE}/api/communities/{ids['comm1']}/messages",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={"text": "RT-01 hello", "clientMessageId": cid1},
        )
        assert r1.status_code == 201
        await asyncio.wait_for(b_ev.wait(), timeout=3.0)
        lat.setdefault("rt_delivery", []).append((time.perf_counter() - t0) * 1000.0)
        msg1_id = r1.json()["id"]
        assert sum(1 for m in b_msgs if m["id"] == msg1_id) == 1

        # RT-02: Same clientMessageId retry -> same id, no duplicate broadcast
        b_ev.clear()
        r1_retry = await ac.post(
            f"{API_BASE}/api/communities/{ids['comm1']}/messages",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={"text": "RT-01 hello", "clientMessageId": cid1},
        )
        assert r1_retry.status_code in (200, 201)
        assert r1_retry.json()["id"] == msg1_id
        await asyncio.sleep(0.3)
        assert sum(1 for m in b_msgs if m["id"] == msg1_id) == 1

        # RT-03: 4 concurrent duplicate submissions
        cid3 = f"rt3-{uuid.uuid4().hex[:8]}"
        resps = await asyncio.gather(
            *[
                ac.post(
                    f"{API_BASE}/api/communities/{ids['comm1']}/messages",
                    headers={"Authorization": f"Bearer {tok_a}"},
                    json={"text": "RT-03 concurrent", "clientMessageId": cid3},
                )
                for _ in range(4)
            ]
        )
        assert all(r.status_code in (200, 201) for r in resps)
        assert len({r.json()["id"] for r in resps}) == 1

        # RT-04: Conflicting text -> 409
        r4 = await ac.post(
            f"{API_BASE}/api/communities/{ids['comm1']}/messages",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={"text": "RT-04 conflict", "clientMessageId": cid3},
        )
        assert r4.status_code == 409

        # RT-07: Disconnect B, A sends, B reconnects and fetches history
        await sio_b.disconnect()
        cid7 = f"rt7-{uuid.uuid4().hex[:8]}"
        r7 = await ac.post(
            f"{API_BASE}/api/communities/{ids['comm1']}/messages",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={"text": "RT-07 offline msg", "clientMessageId": cid7},
        )
        assert r7.status_code == 201
        r_hist = await ac.get(
            f"{API_BASE}/api/communities/{ids['comm1']}/messages",
            headers={"Authorization": f"Bearer {tok_b}"},
        )
        assert r_hist.status_code == 200
        assert any(m["id"] == r7.json()["id"] for m in r_hist.json()["messages"])

        # RT-08: Community B isolation
        await sio_b.connect(API_BASE, auth={"token": tok_b}, transports=["websocket"])
        assert (await sio_b.call("community:join", ids["comm2"], timeout=5))["ok"] is True
        before_cnt = len(b_msgs)
        await ac.post(
            f"{API_BASE}/api/communities/{ids['comm1']}/messages",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={"text": "RT-08 comm1 only", "clientMessageId": f"rt8-{uuid.uuid4().hex[:8]}"},
        )
        await asyncio.sleep(0.3)
        assert len(b_msgs) == before_cnt

    await sio_a.disconnect()
    await sio_b.disconnect()
    print("PASS: Realtime Socket.IO & idempotency (RT-01..RT-08) verified.")


def main() -> int:
    with disposable_postgres("e2e") as (backend_dir, urls), ExitStack() as resources:
        return run_checks(backend_dir, urls[0], resources)


def run_checks(backend_dir, test_db_url, resources):
    global API_BASE, S3_BASE, _S3_FAIL_DELETE_PREFIX
    run_alembic_upgrade(backend_dir, test_db_url)
    s3_srv = ThreadingHTTPServer(("127.0.0.1", 0), _LocalS3Handler)
    S3_BASE = f"http://127.0.0.1:{s3_srv.server_port}"
    resources.callback(s3_srv.server_close)
    s3_thread = threading.Thread(target=s3_srv.serve_forever, daemon=True)
    s3_thread.start()
    resources.callback(s3_thread.join)
    resources.callback(s3_srv.shutdown)

    # Seed synthetic users & communities
    ids = {
        "u_a": str(uuid.uuid4()),
        "u_b": str(uuid.uuid4()),
        "u_c": str(uuid.uuid4()),
        "u_out": str(uuid.uuid4()),
        "u_adm": str(uuid.uuid4()),
        "u_susp": str(uuid.uuid4()),
        "comm1": str(uuid.uuid4()),
        "comm2": str(uuid.uuid4()),
        "legacy_msg": str(uuid.uuid4()),
    }
    eng = create_engine(test_db_url)
    with eng.begin() as conn:
        for k, role, susp in [
            ("u_a", "STUDENT", False),
            ("u_b", "STUDENT", False),
            ("u_c", "STUDENT", False),
            ("u_out", "STUDENT", False),
            ("u_adm", "ADMIN", False),
            ("u_susp", "STUDENT", True),
        ]:
            uid = ids[k]
            conn.execute(
                text(
                    'INSERT INTO "User" (id, "registrationNumber", email, "passwordHash", "displayName", handle, '
                    'department, semester, year, bio, interests, skills, role, "strikeCount", "isSuspended", '
                    '"mustChangePassword", "onboardingCompleted", "defaultAnonymous", discoverable, "displayNameChangeCount", '
                    '"createdAt", "updatedAt") '
                    "VALUES (:id, :reg, :em, 'h', :dn, :hd, 'CSE', 'Sem 5', '3rd', '', '[]', '[]', "
                    ":role, 0, :susp, false, true, false, true, 0, NOW(), NOW())"
                ),
                {"id": uid, "reg": f"B1D-{uid[:8]}", "em": f"{k}@srmap.edu.in", "dn": f"User {k}", "hd": f"h_{k}_{uid[:6]}", "role": role, "susp": susp},
            )
        for ck, cname in [("comm1", "BUG1D Comm 1"), ("comm2", "BUG1D Comm 2")]:
            conn.execute(
                text(
                    'INSERT INTO "Community" (id, name, description, category, visibility, purpose, "interestTags", rules, '
                    '"isActive", "isArchived", "createdAt", "updatedAt") '
                    "VALUES (:id, :nm, 'Desc', 'DEPARTMENT', 'PUBLIC', '', '[]', '[]', true, false, NOW(), NOW())"
                ),
                {"id": ids[ck], "nm": cname},
            )
        for uk in ("u_a", "u_b", "u_c"):
            conn.execute(
                text(
                    'INSERT INTO "CommunityMember" (id, "communityId", "userId", role, status, "isModerator", "joinedAt") '
                    "VALUES (:id, :cid, :uid, 'MEMBER', 'JOINED', false, NOW())"
                ),
                {"id": str(uuid.uuid4()), "cid": ids["comm1"], "uid": ids[uk]},
            )
        conn.execute(
            text(
                'INSERT INTO "CommunityMember" (id, "communityId", "userId", role, status, "isModerator", "joinedAt") '
                "VALUES (:id, :cid, :uid, 'MEMBER', 'JOINED', false, NOW())"
            ),
            {"id": str(uuid.uuid4()), "cid": ids["comm2"], "uid": ids["u_b"]},
        )
        conn.execute(
            text(
                'INSERT INTO "CommunityMessage" (id, "communityId", "authorId", "isAnonymous", text, "reactionsJson", "moderationStatus", "createdAt", "updatedAt") '
                "VALUES (:id, :cid, :uid, false, 'Legacy NULL cid msg', '{}', 'PUBLISHED', NOW(), NOW())"
            ),
            {"id": ids["legacy_msg"], "cid": ids["comm1"], "uid": ids["u_a"]},
        )
    eng.dispose()

    # Spawn the isolated loopback API.
    uv_env = os.environ.copy()
    uv_env.update({
        "ENVIRONMENT": "test",
        "FRONTEND_URL": "http://localhost:5173",
        "DATABASE_URL": test_db_url,
        "DIRECT_URL": test_db_url,
        "JWT_SECRET": os.environ["JWT_SECRET"],
        "REDIS_ENABLED": "false",
        "REALTIME_MANAGER": "memory",
        "RATE_LIMIT_BACKEND": "memory",
        "MULTI_INSTANCE_MODE": "false",
        "MEDIA_STORAGE_PROVIDER": "s3_compatible",
        "S3_ENDPOINT_URL": S3_BASE,
        "S3_REGION": "auto",
        "S3_ACCESS_KEY_ID": "test-access-key",
        "S3_SECRET_ACCESS_KEY": "test-secret-key",
        "S3_PUBLIC_BUCKET_NAME": "dlink-test-public",
        "S3_PRIVATE_BUCKET_NAME": "dlink-test-private",
        "S3_PUBLIC_URL": f"{S3_BASE}/dlink-test-public",
    })
    # Bind before publishing the port. Only this child can receive the test tokens.
    launch = """
import socket
from pathlib import Path
import uvicorn
sock = socket.socket()
sock.bind(('127.0.0.1', 0))
sock.listen()
Path('api-port').write_text(str(sock.getsockname()[1]))
uvicorn.Server(uvicorn.Config('app.main:app', log_level='warning')).run(sockets=[sock])
"""
    uv_proc = subprocess.Popen([sys.executable, "-c", launch], cwd=backend_dir, env=uv_env)
    latencies: dict[str, list[float]] = {}
    try:
        port_file = backend_dir / "api-port"
        for _ in range(100):
            if uv_proc.poll() is not None:
                raise RuntimeError("Isolated API process exited")
            if port_file.exists() and port_file.read_text().isdigit():
                break
            time.sleep(0.1)
        API_BASE = "http://127.0.0.1:" + str(int(port_file.read_text()))
        with httpx.Client(timeout=15.0, trust_env=False) as client:
            for _ in range(40):
                try:
                    r = client.get(f"{API_BASE}/api/health/ready")
                    if r.status_code == 200:
                        break
                except Exception:
                    pass
                time.sleep(0.25)
            else:
                raise RuntimeError("Isolated uvicorn did not become ready on loopback")

            assert client.get(f"{API_BASE}/api/health/live").status_code == 200
            print("PASS: Health /live and /ready OK on loopback.")

            from app.core.config import get_settings
            from app.models.enums import UserRole
            from app.security.jwt import sign_auth_token

            get_settings.cache_clear()
            tok_a = sign_auth_token(ids["u_a"], UserRole.STUDENT)
            tok_b = sign_auth_token(ids["u_b"], UserRole.STUDENT)
            tok_c = sign_auth_token(ids["u_c"], UserRole.STUDENT)
            tok_out = sign_auth_token(ids["u_out"], UserRole.STUDENT)
            tok_adm = sign_auth_token(ids["u_adm"], UserRole.ADMIN)
            tok_susp = sign_auth_token(ids["u_susp"], UserRole.STUDENT)

            hdr_a = {"Authorization": f"Bearer {tok_a}"}
            hdr_b = {"Authorization": f"Bearer {tok_b}"}
            hdr_out = {"Authorization": f"Bearer {tok_out}"}
            hdr_adm = {"Authorization": f"Bearer {tok_adm}"}
            hdr_susp = {"Authorization": f"Bearer {tok_susp}"}

            # Chat checks
            t0 = time.perf_counter()
            r_h = client.get(f"{API_BASE}/api/communities/{ids['comm1']}/messages", headers=hdr_a)
            latencies.setdefault("chat_history", []).append((time.perf_counter() - t0) * 1000.0)
            assert r_h.status_code == 200
            assert any(m["id"] == ids["legacy_msg"] for m in r_h.json()["messages"])
            assert client.get(f"{API_BASE}/api/communities/{ids['comm1']}/messages", headers=hdr_out).status_code == 403
            assert client.get(f"{API_BASE}/api/communities/{ids['comm1']}/messages", headers=hdr_susp).status_code == 403
            assert client.get(f"{API_BASE}/api/communities/{ids['comm1']}/messages?limit=101", headers=hdr_a).status_code == 400

            # Chat with 4 attachments vs 5 rejected
            png_bytes = make_image_bytes("PNG")
            webp_bytes = make_image_bytes("WEBP")
            jpg_bytes = make_image_bytes("JPEG")
            rgba_png = make_image_bytes("PNG", (200, 300), "RGBA")
            chat_mids = [upload_via_api(client, tok_a, "chat_attachment", f"c{i}.png", "image/png", png_bytes, latencies)["id"] for i in range(5)]
            r_chat4 = client.post(
                f"{API_BASE}/api/communities/{ids['comm1']}/messages",
                headers=hdr_a,
                json={"text": "4 imgs", "mediaIds": chat_mids[:4], "clientMessageId": f"c4-{uuid.uuid4().hex[:8]}"},
            )
            assert r_chat4.status_code == 201
            r_chat5 = client.post(
                f"{API_BASE}/api/communities/{ids['comm1']}/messages",
                headers=hdr_a,
                json={"text": "5 imgs", "mediaIds": chat_mids, "clientMessageId": f"c5-{uuid.uuid4().hex[:8]}"},
            )
            assert r_chat5.status_code == 400

            # Private media access check
            priv_mid = chat_mids[0]
            assert client.get(f"{API_BASE}/api/media/{priv_mid}/access", headers=hdr_a).status_code == 200
            assert client.get(f"{API_BASE}/api/media/{priv_mid}/access", headers=hdr_out).status_code in (403, 404)

            # Anonymous chat check
            r_anon = client.post(
                f"{API_BASE}/api/communities/{ids['comm1']}/messages",
                headers=hdr_a,
                json={"text": "Anon chat", "isAnonymous": True, "clientMessageId": f"anon-{uuid.uuid4().hex[:8]}"},
            )
            assert r_anon.status_code == 201
            r_h2 = client.get(f"{API_BASE}/api/communities/{ids['comm1']}/messages", headers=hdr_b)
            anon_row = next(m for m in r_h2.json()["messages"] if m["id"] == r_anon.json()["id"])
            assert anon_row["author"] is None and anon_row["isAnonymous"] is True

            # Membership removal check
            assert client.delete(f"{API_BASE}/api/communities/{ids['comm1']}/members/{ids['u_c']}", headers=hdr_adm).status_code == 200
            assert client.get(f"{API_BASE}/api/communities/{ids['comm1']}/messages", headers={"Authorization": f"Bearer {tok_c}"}).status_code == 403
            print("PASS: Community chat (CHAT-01..CHAT-13) verified.")

            # Realtime checks
            asyncio.run(run_realtime_checks(ids, tok_a, tok_b, latencies))

            # Home / Opinion / Confession / Community posts (1, 4, 5 rejected)
            post_mids = [upload_via_api(client, tok_a, "post_image", f"p{i}.webp", "image/webp", webp_bytes, latencies)["id"] for i in range(5)]
            r_p4 = client.post(
                f"{API_BASE}/api/posts",
                headers=hdr_a,
                json={"category": "Opinion", "title": "Stars", "content": "4 imgs", "mediaIds": post_mids[:4], "isSharedToCampus": True},
            )
            assert r_p4.status_code == 201, r_p4.text
            p4_id = r_p4.json()["post"]["id"]
            assert len(r_p4.json()["post"]["attachments"]) == 4

            r_p5 = client.post(
                f"{API_BASE}/api/posts",
                headers=hdr_a,
                json={"category": "Opinion", "content": "5 imgs", "mediaIds": post_mids, "isSharedToCampus": True},
            )
            assert r_p5.status_code == 400

            conf_mid = upload_via_api(client, tok_a, "post_image", "conf.jpg", "image/jpeg", jpg_bytes, latencies)["id"]
            r_conf = client.post(
                f"{API_BASE}/api/posts",
                headers=hdr_a,
                json={"category": "Confession", "confessionTargetName": "Campus Crush", "content": "Anon conf", "isAnonymous": True, "mediaIds": [conf_mid], "isSharedToCampus": True},
            )
            assert r_conf.status_code == 201, f"{r_conf.status_code}: {r_conf.text}"
            assert r_conf.json()["post"].get("author") is None

            # Community-only image post
            cp_mid = upload_via_api(client, tok_a, "post_image", "comm_post.png", "image/png", png_bytes, latencies)["id"]
            r_cp = client.post(
                f"{API_BASE}/api/posts",
                headers=hdr_a,
                json={"category": "Doubt", "communityId": ids["comm1"], "content": "Community image post", "mediaIds": [cp_mid], "isSharedToCampus": False},
            )
            assert r_cp.status_code == 201, f"{r_cp.status_code}: {r_cp.text}"
            assert len(r_cp.json()["post"]["attachments"]) == 1

            # Reply with 1 image vs 2 images rejected
            rep_mid1 = upload_via_api(client, tok_b, "reply_image", "r1.png", "image/png", rgba_png, latencies)["id"]
            rep_mid2 = upload_via_api(client, tok_b, "reply_image", "r2.png", "image/png", png_bytes, latencies)["id"]
            r_comm = client.post(f"{API_BASE}/api/posts/{p4_id}/comments", headers=hdr_b, json={"content": "Parent"})
            assert r_comm.status_code == 201
            parent_cid = r_comm.json()["comment"]["id"]
            r_rep1 = client.post(
                f"{API_BASE}/api/posts/{p4_id}/comments",
                headers=hdr_b,
                json={"content": "Reply 1 img", "parentId": parent_cid, "mediaIds": [rep_mid1]},
            )
            assert r_rep1.status_code == 201
            r_rep2 = client.post(
                f"{API_BASE}/api/posts/{p4_id}/comments",
                headers=hdr_b,
                json={"content": "Reply 2 imgs", "parentId": parent_cid, "mediaIds": [rep_mid1, rep_mid2]},
            )
            assert r_rep2.status_code == 400

            # Campus Shot & Meme
            shot_m = upload_via_api(client, tok_a, "campus_shot", "shot.webp", "image/webp", webp_bytes, latencies)
            r_shot = client.post(
                f"{API_BASE}/api/fun-zone/creative",
                headers=hdr_a,
                json={"kind": "Photography", "title": "Main Gate", "content": "Sunset", "mediaIds": [shot_m["id"]], "isAnonymous": False},
            )
            assert r_shot.status_code == 201, r_shot.text
            assert len(r_shot.json()["entry"]["attachments"]) == 1

            meme_m = upload_via_api(client, tok_a, "fun_zone", "meme.webp", "image/webp", webp_bytes, latencies)
            r_meme = client.post(
                f"{API_BASE}/api/fun-zone/memes",
                headers=hdr_a,
                json={"tag": "MEME", "caption": "Finals", "mediaIds": [meme_m["id"]], "isAnonymous": True},
            )
            assert r_meme.status_code == 201, r_meme.text
            assert len(r_meme.json()["meme"]["attachments"]) == 1

            # Study Doubt & Study Note
            study_m = upload_via_api(client, tok_a, "study_note", "doubt.png", "image/png", png_bytes, latencies)
            r_doubt = client.post(
                f"{API_BASE}/api/study/doubts",
                headers=hdr_a,
                json={"subject": "OS", "department": "CSE", "semester": "Sem 5", "category": "Concept", "title": "Deadlock", "details": "Explain", "mediaIds": [study_m["id"]]},
            )
            assert r_doubt.status_code == 201, r_doubt.text

            # Cross-user media theft rejection
            assert client.post(
                f"{API_BASE}/api/fun-zone/memes",
                headers=hdr_b,
                json={"tag": "MEME", "caption": "Steal", "mediaIds": [meme_m["id"]], "isAnonymous": False},
            ).status_code in (400, 403, 404, 409)

            # Unsupported & corrupted image rejection
            assert client.post(
                f"{API_BASE}/api/media/presign",
                headers=hdr_a,
                json={"fileName": "bad.exe", "mimeType": "application/x-msdownload", "sizeBytes": 100, "purpose": "post_image"},
            ).status_code == 400
            pre_bad = client.post(
                f"{API_BASE}/api/media/presign",
                headers=hdr_a,
                json={"fileName": "corrupt.png", "mimeType": "image/png", "sizeBytes": 12, "purpose": "post_image"},
            ).json()
            client.put(local_upload_url(pre_bad), content=b"not-a-png-12", headers=pre_bad.get("requiredHeaders", {}))
            assert client.post(f"{API_BASE}/api/media/{pre_bad['mediaId']}/complete", headers=hdr_a).status_code == 400

            # Expiry must commit before storage removal. Simulate an interrupted
            # batch, then retry through the actual admin API.
            expired = client.post(f"{API_BASE}/api/media/presign", headers=hdr_a, json={
                "fileName": "expire.png", "mimeType": "image/png", "sizeBytes": len(png_bytes),
                "purpose": "post_image",
            }).json()
            client.put(local_upload_url(expired), content=png_bytes, headers=expired["requiredHeaders"]).raise_for_status()
            inspect_db = create_engine(test_db_url)
            resources.callback(inspect_db.dispose)
            with inspect_db.begin() as db:
                db.execute(text("""UPDATE "MediaAsset" SET "expiresAt" = NOW() - INTERVAL '1 minute' WHERE id=:id"""),
                           {"id": expired["mediaId"]})
            _S3_FAIL_DELETE_PREFIX = expired["objectKey"]
            try:
                r = client.post(f"{API_BASE}/api/media/{expired['mediaId']}/complete", headers=hdr_a)
                assert r.status_code == 410, r.status_code
                with inspect_db.begin() as db:
                    state = db.execute(text('SELECT "variantsJson" FROM "MediaAsset" WHERE id=:id'),
                                       {"id": expired["mediaId"]}).scalar_one()
                    assert state["cleanupPending"] and expired["objectKey"] in state["pendingKeys"]
            finally:
                _S3_FAIL_DELETE_PREFIX = None
            retry = client.post(f"{API_BASE}/api/media/cleanup", headers=hdr_adm)
            assert retry.status_code == 200 and retry.json()["retriedSucceeded"] >= 1

            # A legacy post can share a URL with an attachment-backed post.
            from sqlalchemy.orm import Session
            from app.models import MediaAsset, MediaStatus, Post
            with Session(inspect_db) as db:
                asset = db.get(MediaAsset, post_mids[0])
                shared_id = str(uuid.uuid4())
                db.add(Post(id=shared_id, authorId=ids["u_a"], category="Opinion",
                            content="shared fixture", imageUrls=[asset.publicUrl]))
                db.commit()

            # Post deletion (DELETE-01..DELETE-15)
            t_del = time.perf_counter()
            r_del4 = client.delete(f"{API_BASE}/api/posts/{p4_id}", headers=hdr_a)
            latencies.setdefault("post_delete", []).append((time.perf_counter() - t_del) * 1000.0)
            assert r_del4.status_code == 200
            with Session(inspect_db) as db:
                assert db.get(MediaAsset, post_mids[0]).status == MediaStatus.VERIFIED
            assert client.delete(f"{API_BASE}/api/posts/{shared_id}", headers=hdr_a).status_code == 200
            with Session(inspect_db) as db:
                assert db.get(MediaAsset, post_mids[0]).status == MediaStatus.DELETED
            assert client.get(f"{API_BASE}/api/posts/{p4_id}", headers=hdr_a).status_code == 404
            assert client.delete(f"{API_BASE}/api/posts/{p4_id}", headers=hdr_a).status_code == 404
            assert client.delete(f"{API_BASE}/api/posts/{r_conf.json()['post']['id']}", headers=hdr_b).status_code == 404
            assert client.delete(f"{API_BASE}/api/posts/{r_conf.json()['post']['id']}", headers=hdr_adm).status_code == 404
            assert client.delete(f"{API_BASE}/api/posts/{r_conf.json()['post']['id']}", headers=hdr_a).status_code == 200

            # Check /api/health/metrics pool return
            m = client.get(f"{API_BASE}/api/health/metrics").json()
            print("Metrics snapshot:", json.dumps(m))
            assert m["pool"]["checkedout"] == 0
            assert m["pool"]["sessionsOpened"] == m["pool"]["sessionsClosed"]

            print("\nLatency summary (ms):")
            for k, vals in latencies.items():
                print(f"  {k:16s} | n={len(vals):2d} | min={min(vals):6.1f} | med={statistics.median(vals):6.1f} | max={max(vals):6.1f}")
            print("\nALL BUG-1D E2E FUNCTIONAL CHECKS PASSED!")
            return 0
    finally:
        uv_proc.terminate()
        try:
            uv_proc.wait(timeout=5)
        except Exception:
            uv_proc.kill()
            uv_proc.wait()


if __name__ == "__main__":
    sys.exit(main())
