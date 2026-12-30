"""REVIEW-12A.2C.1 H05: Assert DB connections are released BEFORE realtime emissions."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base, get_db
from app.main import fastapi_app as app
from app.middleware.rate_limit import content_write_rate_limiter
from app.models import (
    CampusBattle,
    Community,
    CommunityCategory,
    CommunityMember,
    CommunityMessage,
    ModerationStatus,
    Post,
    User,
    UserRole,
    UserSession,
)
from app.security.jwt import sign_auth_token


def _setup():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    active = {"leases": 0}

    @event.listens_for(engine, "checkout")
    def _co(c, r, p):
        active["leases"] += 1

    @event.listens_for(engine, "checkin")
    def _ci(c, r):
        active["leases"] = max(0, active["leases"] - 1)

    now = datetime.now(timezone.utc)
    s0 = SessionLocal()
    u = User(id="u_h05", registrationNumber="22H0501", email="h05@gmail.com", displayName="H05", handle="h05_u", department="CSE", year="3rd", role=UserRole.STUDENT, onboardingCompleted=True)
    s0.add(u)
    s0.flush()
    s0.add(UserSession(id="sess_h05", userId=u.id, expiresAt=now + timedelta(days=1)))
    s0.add(Community(id="c_h05", name="H05 Club", description="D", category=CommunityCategory.CLUB, visibility="PUBLIC", isActive=True, isArchived=False))
    s0.flush()
    s0.add(CommunityMember(communityId="c_h05", userId=u.id, status="JOINED", role="MEMBER"))
    s0.add(Post(id="p_h05", authorId=u.id, category="general", content="H05 Post", moderationStatus=ModerationStatus.PUBLISHED))
    s0.add(CommunityMessage(id="m_h05", communityId="c_h05", authorId=u.id, text="H05 Msg", moderationStatus=ModerationStatus.PUBLISHED))
    s0.add(CampusBattle(id="b_h05", title="A vs B", leftLabel="A", rightLabel="B", isActive=True, status="live"))
    s0.commit()
    headers = {"Authorization": f"Bearer {sign_auth_token(u.id, u.role, session_id='sess_h05')}"}
    s0.close()

    def _override_db():
        s = SessionLocal()
        try:
            yield s
        finally:
            s.close()

    old_ov = dict(app.dependency_overrides)
    app.dependency_overrides[get_db] = _override_db
    client = TestClient(app)

    def cleanup():
        app.dependency_overrides.clear()
        app.dependency_overrides.update(old_ov)
        if hasattr(content_write_rate_limiter, "_hits"):
            content_write_rate_limiter._hits.clear()
        engine.dispose()

    return client, headers, active, cleanup


def test_h05_realtime_emits_happen_after_db_checkin() -> None:
    """Every realtime-emitting write path MUST release its pooled DB connection before emit."""
    client, headers, active, cleanup = _setup()
    try:
        cases = [
            ("post_react", "app.api.routes.posts.emit_realtime_sync", "/api/posts/p_h05/react", {"type": "like"}, 200),
            ("post_comment", "app.api.routes.posts.emit_realtime_sync", "/api/posts/p_h05/comments", {"content": "Hi h05"}, 201),
            ("chat_msg", "app.api.routes.communities.emit_realtime_sync", "/api/communities/c_h05/messages", {"text": "Hi chat"}, 201),
            ("chat_react", "app.api.routes.communities.emit_realtime_sync", "/api/communities/c_h05/messages/m_h05/react", {"emoji": "fire"}, 200),
            ("study_note", "app.api.routes.study.emit_realtime_sync", "/api/study/notes", {"title": "Note H05", "subject": "OS", "department": "CSE", "semester": "Sem 4", "description": "Note desc", "fileType": "PDF", "previewText": "Prev"}, 201),
            ("battle_vote", "app.api.routes.fun_zone.emit_realtime_sync", "/api/fun-zone/battles/b_h05/vote", {"side": "left"}, 200),
        ]
        for label, target, url, payload, exp_status in cases:
            if hasattr(content_write_rate_limiter, "_hits"):
                content_write_rate_limiter._hits.clear()
            seen = {"called": False, "active_during_emit": None}

            def _hook(*a, **kw):
                seen["called"] = True
                seen["active_during_emit"] = active["leases"]

            with patch(target, side_effect=_hook):
                r = client.post(url, json=payload, headers=headers)
            assert r.status_code == exp_status, f"{label}: {r.status_code} {r.text}"
            assert seen["called"] is True, f"{label}: emit was not called"
            assert seen["active_during_emit"] == 0, (
                f"{label}: DB connection still checked out ({seen['active_during_emit']}) during realtime emit!"
            )
    finally:
        cleanup()
