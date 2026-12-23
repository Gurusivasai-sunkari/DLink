import asyncio
import io
import os
import subprocess
import sys
import time
from pathlib import Path

import httpx
import pytest
import socketio
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import get_settings
from app.database.session import Base
from app.integrations.storage.registry import set_media_storage_for_tests
from app.models import Community, CommunityCategory, CommunityMember, User, UserRole
from app.security.jwt import sign_auth_token
from app.services.image_processor import process_image_variants
from tests.test_api_and_db import FakeStorageProvider


def test_pillow_strips_exif_from_generated_webp_variants():
    storage = FakeStorageProvider(configured=True)
    set_media_storage_for_tests(storage)
    try:
        img = Image.new("RGB", (600, 400), color=(20, 80, 160))
        exif = Image.Exif()
        exif[0x010F] = "SecretPhoneModel"
        exif[0x0112] = 6  # Orientation tag
        buf = io.BytesIO()
        img.save(buf, format="JPEG", exif=exif.tobytes())

        process_image_variants(buf.getvalue(), "post_image/u1/exif_test.jpg")

        thumb_bytes = storage.raw_data["post_image/u1/exif_test_thumb.webp"]
        feed_bytes = storage.raw_data["post_image/u1/exif_test_feed.webp"]
        with Image.open(io.BytesIO(thumb_bytes)) as t_img:
            assert t_img.format == "WEBP"
            assert t_img.info.get("exif") is None
            assert max(t_img.size) <= 320
        with Image.open(io.BytesIO(feed_bytes)) as f_img:
            assert f_img.format == "WEBP"
            assert f_img.info.get("exif") is None
            assert max(f_img.size) <= 1080
    finally:
        set_media_storage_for_tests(None)


def test_live_two_user_socketio_and_rest_chat(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_path = tmp_path / "live_sio.db"
    db_url = f"sqlite:///{db_path.as_posix()}"
    jwt_secret = "live-socketio-test-jwt-secret-32chars"

    monkeypatch.setenv("DATABASE_URL", db_url)
    monkeypatch.setenv("JWT_SECRET", jwt_secret)
    get_settings.cache_clear()

    engine = create_engine(db_url, connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    db = SessionLocal()

    member = User(email="sio.mem@srmapu.edu.in", displayName="SIO Member", handle="@siomem", role=UserRole.STUDENT, onboardingCompleted=True)
    outsider = User(email="sio.out@srmapu.edu.in", displayName="SIO Outsider", handle="@sioout", role=UserRole.STUDENT, onboardingCompleted=True)
    suspended = User(
        email="sio.susp@srmapu.edu.in",
        displayName="SIO Suspended",
        handle="@siosusp",
        role=UserRole.STUDENT,
        isSuspended=True,
        onboardingCompleted=True,
    )
    comm = Community(name="Live SocketIO Club", description="Realtime test", category=CommunityCategory.CLUB)
    db.add_all([member, outsider, suspended, comm])
    db.commit()
    db.refresh(member)
    db.refresh(outsider)
    db.refresh(suspended)
    db.refresh(comm)
    db.add(CommunityMember(userId=member.id, communityId=comm.id))
    db.commit()

    member_token = sign_auth_token(member.id, member.role)
    outsider_token = sign_auth_token(outsider.id, outsider.role)
    suspended_token = sign_auth_token(suspended.id, suspended.role)
    comm_id = comm.id
    db.close()
    engine.dispose()

    env = os.environ.copy()
    env["DATABASE_URL"] = db_url
    env["JWT_SECRET"] = jwt_secret
    env["ENVIRONMENT"] = "test"
    env["FRONTEND_URL"] = "http://localhost:5173"

    # The child owns its bound ephemeral socket for its entire lifetime. A fixed port can
    # collide with another isolated suite or accidentally target a developer's service.
    port_file = tmp_path / "owned_socket_port.txt"
    startup_log = tmp_path / "owned_socket_server.log"
    launch = """import socket,sys,uvicorn
from pathlib import Path
sock=socket.socket(socket.AF_INET,socket.SOCK_STREAM)
sock.bind(('127.0.0.1',0))
assert sock.getsockname()[1] not in (4000,5173)
Path(sys.argv[1]).write_text(str(sock.getsockname()[1]))
uvicorn.Server(uvicorn.Config('app.main:app',host='127.0.0.1',port=0)).run(sockets=[sock])
"""
    log_handle = startup_log.open("w", encoding="utf-8")
    proc = subprocess.Popen(
        [sys.executable, "-c", launch, str(port_file)],
        env=env,
        stdout=log_handle,
        stderr=subprocess.STDOUT,
    )

    try:
        startup_deadline = time.monotonic() + 60
        while not port_file.exists() and proc.poll() is None and time.monotonic() < startup_deadline:
            time.sleep(0.05)
        assert port_file.exists(), startup_log.read_text(encoding="utf-8", errors="replace")
        port = int(port_file.read_text())
        base_url = f"http://127.0.0.1:{port}"
        ready = False
        while time.monotonic() < startup_deadline and proc.poll() is None:
            try:
                r = httpx.get(f"{base_url}/api/health/ready", timeout=1.0)
                if r.status_code == 200 and r.json().get("database") == "connected":
                    ready = True
                    break
            except Exception:
                time.sleep(0.2)
        assert ready, startup_log.read_text(encoding="utf-8", errors="replace")

        async def run_live_clients():
            # 1. Unauthenticated and suspended handshakes rejected
            anon_client = socketio.AsyncClient()
            with pytest.raises(socketio.exceptions.ConnectionError):
                await anon_client.connect(base_url, wait_timeout=3)

            susp_client = socketio.AsyncClient()
            with pytest.raises(socketio.exceptions.ConnectionError):
                await susp_client.connect(base_url, auth={"token": suspended_token}, wait_timeout=3)

            # 2. Two authenticated clients connect
            c_member = socketio.AsyncClient()
            c_outsider = socketio.AsyncClient()
            member_received: list[dict] = []
            outsider_received: list[dict] = []

            @c_member.on("community:message")
            async def on_mem_msg(data):
                member_received.append(data)

            @c_outsider.on("community:message")
            async def on_out_msg(data):
                outsider_received.append(data)

            await c_member.connect(base_url, auth={"token": member_token}, wait_timeout=5)
            await c_outsider.connect(base_url, auth={"token": outsider_token}, wait_timeout=5)

            # 3. Outsider denied room join; member allowed
            out_join = await c_outsider.call("community:join", comm_id, timeout=5)
            assert out_join["ok"] is False

            mem_join = await c_member.call("community:join", comm_id, timeout=5)
            assert mem_join == {"ok": True, "room": f"community:{comm_id}"}

            # 4. Send normal message & anonymous message via REST -> member receives both, outsider receives neither
            async with httpx.AsyncClient() as http:
                r1 = await http.post(
                    f"{base_url}/api/communities/{comm_id}/messages",
                    headers={"Authorization": f"Bearer {member_token}"},
                    json={"text": "Hello realtime room!", "isAnonymous": False},
                )
                assert r1.status_code == 201

                r2 = await http.post(
                    f"{base_url}/api/communities/{comm_id}/messages",
                    headers={"Authorization": f"Bearer {member_token}"},
                    json={"text": "Anonymous realtime hello", "isAnonymous": True},
                )
                assert r2.status_code == 201

                # Suspended user blocked from sending chat messages
                r_susp = await http.post(
                    f"{base_url}/api/communities/{comm_id}/messages",
                    headers={"Authorization": f"Bearer {suspended_token}"},
                    json={"text": "Should fail"},
                )
                assert r_susp.status_code == 403

            await asyncio.sleep(0.5)
            assert len(member_received) == 2
            assert member_received[0]["text"] == "Hello realtime room!"
            assert member_received[1]["isAnonymous"] is True
            assert member_received[1]["author"] is None
            assert len(outsider_received) == 0

            await c_member.disconnect()
            await c_outsider.disconnect()

        asyncio.run(run_live_clients())
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)
        log_handle.close()
        get_settings.cache_clear()
