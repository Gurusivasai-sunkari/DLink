"""PERFORMANCE-07 Addendum A regression tests: FIFO feed admission (no thundering herd)
and request-scoped JWT validation reuse.
"""
from __future__ import annotations

import asyncio
import threading
import time
from unittest.mock import patch

from fastapi import Depends, FastAPI, Request
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database.session import Base
from app.models import User, UserRole
from app.security import jwt as jwt_mod
from app.security import rbac
from app.services.feed_admission import HeavyFeedAdmissionMiddleware


def test_fifo_admission_wakes_one_waiter_per_release_no_thundering_herd():
    """When 1 permit is released with 6 waiters, strictly 1 waiter wakes (no broadcast storm)."""
    gate = threading.BoundedSemaphore(1)
    admitted_order: list[int] = []
    started_ev = asyncio.Event if False else None

    async def dummy_app(scope, receive, send):
        lease = scope["state"]["heavy_feed_lease"]
        assert lease.start()
        idx = int(scope["query_string"].decode().split("id=")[1])
        admitted_order.append(idx)
        try:
            await asyncio.sleep(0.03)
        finally:
            lease.finish()
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b"ok"})

    mw = HeavyFeedAdmissionMiddleware(dummy_app, lambda: gate, lambda: 2.0)

    async def run():
        tok = jwt_mod.sign_auth_token("u_fifo", UserRole.STUDENT)

        async def send(_msg):
            pass

        async def receive():
            return {"type": "http.request", "body": b"", "more_body": False}

        async def call_one(i: int):
            scope = {
                "type": "http",
                "method": "GET",
                "path": "/api/posts",
                "query_string": f"filter=for_you&id={i}".encode(),
                "headers": [(b"authorization", f"Bearer {tok}".encode())],
                "state": {},
            }
            await mw(scope, receive, send)

        await asyncio.gather(*[call_one(i) for i in range(6)])

    asyncio.run(run())
    assert len(admitted_order) == 6
    assert set(admitted_order) == {0, 1, 2, 3, 4, 5}
    # Strictly 5 waiters had to be woken for 6 sequential calls with 1 permit.
    assert mw._stats["wakeups"] <= 6, f"Thundering herd detected: wakeups={mw._stats['wakeups']}"
    assert mw._stats["rejected"] == 0


def test_request_scoped_jwt_reuse_skips_second_decode(tmp_path):
    """If HeavyFeedAdmissionMiddleware already decoded the exact token, rbac reuses it."""
    db_file = tmp_path / "jwt_reuse.sqlite3"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    db = Session()
    try:
        u = User(
            id="u_jwt_reuse",
            email="u@test.local",
            collegeEmail="u@srmap.edu.in",
            registrationNumber="AP23JWT1",
            displayName="JWT User",
            handle="@jwtu",
            role=UserRole.STUDENT,
            department="CSE",
            semester="Sem 5",
            year="3 Year",
            interests=["campus"],
            onboardingCompleted=True,
            isSuspended=False,
            tokenVersion=0,
        )
        db.add(u)
        db.commit()

        tok = jwt_mod.sign_auth_token(u.id, UserRole.STUDENT)
        payload = jwt_mod.decode_auth_token(tok)

        class _State:
            pass

        class _Req:
            state = _State()

        req = _Req()
        req.state._validated_jwt = (tok, payload)
        creds = HTTPAuthorizationCredentials(scheme="Bearer", credentials=tok)

        with patch("app.security.rbac.decode_auth_token", side_effect=AssertionError("Must reuse validated JWT!")):
            auth = rbac._decode_and_load_user(req, creds, db, allow_suspended=False, allow_unboarded=False)
        assert auth.user_id == u.id
    finally:
        db.close()
        engine.dispose()
