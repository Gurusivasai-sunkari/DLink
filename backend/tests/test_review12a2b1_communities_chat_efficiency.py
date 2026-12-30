"""REVIEW-12A.2B.1 C09: Communities, Chat, Membership & Socket.IO DB efficiency tests."""
from __future__ import annotations

import json
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base, get_db
from app.integrations.realtime import socketio_server
from app.main import fastapi_app as app
from app.models import (
    Community,
    CommunityCategory,
    CommunityMember,
    CommunityMessage,
    ModerationStatus,
    User,
    UserRole,
    UserSession,
)
from app.security.jwt import sign_auth_token

EVIDENCE_DIR = Path(r"D:\Programming\Dlink\review_closure\review12")


def _setup():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    db = SessionLocal()
    now = datetime.now(timezone.utc)
    u_member = User(
        id="u_c_mem", registrationNumber="22C0001", email="c_mem@gmail.com",
        displayName="Member User", handle="c_mem", department="CSE", year="3rd",
        role=UserRole.STUDENT, onboardingCompleted=True,
    )
    u_other = User(
        id="u_c_oth", registrationNumber="22C0002", email="c_oth@gmail.com",
        displayName="Other User", handle="c_oth", department="ECE", year="2nd",
        role=UserRole.STUDENT, onboardingCompleted=True,
    )
    db.add_all([u_member, u_other])
    db.flush()
    sess = UserSession(id="sess_c_mem", userId=u_member.id, expiresAt=now + timedelta(days=1))
    sess_o = UserSession(id="sess_c_oth", userId=u_other.id, expiresAt=now + timedelta(days=1))
    db.add_all([sess, sess_o])
    db.commit()

    stmts: list[str] = []
    pool_state = {"checkouts": 0, "checkins": 0, "holdMs": 0.0, "_t": None}

    @event.listens_for(engine, "before_cursor_execute")
    def _before(conn, cursor, statement, params, ctx, many):
        stmts.append(statement.strip().splitlines()[0][:120])

    @event.listens_for(engine, "checkout")
    def _co(c, r, p):
        pool_state["checkouts"] += 1
        pool_state["_t"] = time.perf_counter()

    @event.listens_for(engine, "checkin")
    def _ci(c, r):
        pool_state["checkins"] += 1
        if pool_state["_t"] is not None:
            pool_state["holdMs"] += (time.perf_counter() - pool_state["_t"]) * 1000.0
            pool_state["_t"] = None

    def _override_db():
        s = SessionLocal()
        try:
            yield s
        finally:
            s.close()

    old_ov = dict(app.dependency_overrides)
    app.dependency_overrides[get_db] = _override_db
    client = TestClient(app)
    h_mem = {"Authorization": f"Bearer {sign_auth_token(u_member.id, u_member.role, session_id=sess.id)}"}
    h_oth = {"Authorization": f"Bearer {sign_auth_token(u_other.id, u_other.role, session_id=sess_o.id)}"}

    def cleanup():
        app.dependency_overrides.clear()
        app.dependency_overrides.update(old_ov)
        db.close()
        engine.dispose()

    return client, db, SessionLocal, u_member, u_other, h_mem, h_oth, stmts, pool_state, cleanup


def test_c02_community_discovery_constant_sql_scaling() -> None:
    """Community listing SQL MUST stay O(1) across 1, 5, 20, and 50 communities."""
    client, db, _SL, u_mem, _u_oth, h_mem, _h_oth, stmts, pool_state, cleanup = _setup()
    try:
        counts = {}
        created = 0
        for target in (1, 5, 20, 50):
            while created < target:
                cid = f"comm_{created:03d}"
                db.add(Community(id=cid, name=f"Club {created:03d}", description="Desc", category=CommunityCategory.CLUB, visibility="PUBLIC", isActive=True, isArchived=False))
                db.flush()
                db.add(CommunityMember(communityId=cid, userId=u_mem.id, status="JOINED", role="MEMBER"))
                created += 1
            db.commit()
            stmts.clear()
            pool_state.update(checkouts=0, checkins=0, holdMs=0.0)
            r = client.get("/api/communities", headers=h_mem)
            assert r.status_code == 200
            assert len(r.json()["communities"]) == target
            counts[target] = len(stmts)
            assert pool_state["checkouts"] == 1 and pool_state["checkins"] == 1
        assert counts[50] == counts[20] == counts[5] == counts[1], f"Community listing scaled: {counts}"
    finally:
        cleanup()


def test_c04_chat_history_constant_sql_scaling_and_privacy() -> None:
    """Chat history SQL MUST stay O(1) across 1, 20, 50, 100, and 500 messages."""
    client, db, _SL, u_mem, u_oth, h_mem, h_oth, stmts, pool_state, cleanup = _setup()
    try:
        now = datetime.now(timezone.utc)
        db.add(Community(id="comm_chat", name="Chat Club", description="Desc", category=CommunityCategory.CLUB, visibility="PRIVATE", isActive=True, isArchived=False))
        db.flush()
        db.add(CommunityMember(communityId="comm_chat", userId=u_mem.id, status="JOINED", role="MEMBER"))
        db.commit()

        counts = {}
        created = 0
        for target in (1, 20, 50, 100, 500):
            while created < target:
                db.add(CommunityMessage(
                    id=f"m_{created:04d}", communityId="comm_chat", authorId=u_mem.id,
                    text=f"Message {created}", isAnonymous=(created % 2 == 0),
                    moderationStatus=ModerationStatus.PUBLISHED,
                    createdAt=now + timedelta(seconds=created),
                ))
                created += 1
            db.commit()
            stmts.clear()
            pool_state.update(checkouts=0, checkins=0, holdMs=0.0)
            r = client.get("/api/communities/comm_chat/messages?limit=50", headers=h_mem)
            assert r.status_code == 200
            msgs = r.json()["messages"]
            assert len(msgs) == min(50, target)
            for m in msgs:
                if m["isAnonymous"]:
                    assert m["author"] is None
            counts[target] = len(stmts)
            assert pool_state["checkouts"] == 1 and pool_state["checkins"] == 1
        assert counts[500] == counts[100] == counts[50] == counts[20] == counts[1], f"Chat history scaled: {counts}"

        # Non-member MUST be denied access to private community chat
        r_denied = client.get("/api/communities/comm_chat/messages?limit=50", headers=h_oth)
        assert r_denied.status_code in (403, 404)
    finally:
        cleanup()


def test_c05_reply_message_reuses_preview_without_duplicate_select() -> None:
    """Sending a reply MUST reuse validated reply_preview instead of re-querying after commit."""
    client, db, _SL, u_mem, _u_oth, h_mem, _h_oth, stmts, pool_state, cleanup = _setup()
    try:
        db.add(Community(id="comm_rep", name="Reply Club", description="Desc", category=CommunityCategory.CLUB, visibility="PUBLIC", isActive=True, isArchived=False))
        db.flush()
        db.add(CommunityMember(communityId="comm_rep", userId=u_mem.id, status="JOINED", role="MEMBER"))
        db.add(CommunityMessage(id="m_parent", communityId="comm_rep", authorId=u_mem.id, text="Parent message", isAnonymous=True, moderationStatus=ModerationStatus.PUBLISHED))
        db.commit()

        emitted = []
        with patch("app.api.routes.communities.emit_realtime_sync", side_effect=lambda ev, payload, rooms=None: emitted.append((ev, payload, rooms))):
            stmts.clear()
            r = client.post(
                "/api/communities/comm_rep/messages",
                json={"text": "Reply body", "replyToId": "m_parent", "isAnonymous": False},
                headers=h_mem,
            )
        assert r.status_code == 201, r.text
        assert len(emitted) == 1
        assert emitted[0][0] == "community:message"
        assert emitted[0][1]["replyTo"]["id"] == "m_parent"
        assert emitted[0][1]["replyTo"]["authorLabel"] == "Anonymous Student"
        # Verify _get_visible_reply_parent() was NOT queried a second time after commit
        parent_preview_selects = [s for s in stmts if 'SELECT "CommunityMessage".id AS "CommunityMessage_id"' in s]
        assert len(parent_preview_selects) == 1, f"Expected single parent preview SELECT, got {len(parent_preview_selects)}: {parent_preview_selects}"
    finally:
        cleanup()


def test_c06_socketio_bulk_join_constant_sql_scaling() -> None:
    """_authorize_community_join_many MUST execute O(1) SQL for 1, 5, 10, 25, and 50 rooms."""
    _client, db, SessionLocal, u_mem, _u_oth, _h_mem, _h_oth, stmts, _ps, cleanup = _setup()
    try:
        comm_ids = []
        for i in range(50):
            cid = f"sc_{i:02d}"
            comm_ids.append(cid)
            db.add(Community(id=cid, name=f"SC {i}", description="Desc", category=CommunityCategory.CLUB, visibility="PRIVATE", isActive=True, isArchived=False))
            db.flush()
            if i < 40:
                db.add(CommunityMember(communityId=cid, userId=u_mem.id, status="JOINED", role="MEMBER"))
        db.commit()

        scaling = {}
        with patch.object(socketio_server, "get_session_factory", return_value=SessionLocal):
            for n in (1, 5, 10, 25, 50):
                stmts.clear()
                results, _role = socketio_server._authorize_community_join_many(u_mem.id, comm_ids[:n])
                assert len(results) == n
                scaling[n] = len(stmts)
                # Rooms >= 40 MUST be denied for non-member
                for cid in comm_ids[:n]:
                    idx = int(cid.split("_")[1])
                    assert results[cid][0] is (idx < 40)
        # n=1 may take <=4 SQL (live user + room + membership); n=5..50 strictly batch into 3 SQL.
        assert max(scaling.values()) <= 4 and scaling[50] == scaling[25] == scaling[10] == scaling[5], f"Bulk join scaled: {scaling}"
        EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)
        with open(EVIDENCE_DIR / "REVIEW_12A2B1_SOCKET_DB.json", "w", encoding="utf-8") as f:
            json.dump({"generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "bulkJoinSqlScaling": scaling, "maxBatch": 50}, f, indent=2)
    finally:
        cleanup()
