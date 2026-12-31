"""REVIEW-17 permanent backend regression tests (F05, F06).

Exercises the real FastAPI routes against an isolated SQLite session:
- F05: Pending moderation lifecycle for Daily Pulse responses and replies
  (ModerationLog creation on flagged submit, HTTP 202, admin approve,
  admin remove+strike with Pink Slip, hidden parent 409 conflict,
  and realtime emits without leaking isOwn=true).
- F06: Keyset pagination for GET /api/fun-zone/qotd/responses/{id}/replies
  across 505 replies including equal-timestamp tie-breaking, zero duplicates,
  accurate totalCount, hasMore, and hidden parent 404.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from typing import Generator
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.main import fastapi_app
from app.middleware.rate_limit import content_write_rate_limiter, report_rate_limiter
from app.models import (
    AuditLog,
    DailyQuestion,
    DailyQuestionResponse,
    DailyQuestionResponseReply,
    ModerationLog,
    ModerationStatus,
    PinkSlip,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token
from app.moderation.pipeline import ModerationDecision


@pytest.fixture(autouse=True)
def _env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-key-at-least-32-chars")
    monkeypatch.setenv("ENVIRONMENT", "test")
    get_settings.cache_clear()
    content_write_rate_limiter._hits.clear()
    report_rate_limiter._hits.clear()
    yield
    get_settings.cache_clear()


@pytest.fixture()
def session_factory():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine, expire_on_commit=False)
    try:
        yield TestingSession
    finally:
        Base.metadata.drop_all(bind=engine)
        engine.dispose()


@pytest.fixture()
def db_session(session_factory) -> Generator[Session, None, None]:
    db = session_factory()
    try:
        yield db
    finally:
        db.close()


@pytest.fixture()
def client(session_factory) -> Generator[TestClient, None, None]:
    def _override_get_db():
        s = session_factory()
        try:
            yield s
        finally:
            s.close()

    fastapi_app.dependency_overrides[get_db] = _override_get_db
    try:
        with TestClient(fastapi_app) as c:
            yield c
    finally:
        fastapi_app.dependency_overrides.pop(get_db, None)


def _make_user(db: Session, role: UserRole = UserRole.STUDENT, prefix: str = "u") -> User:
    uid = f"{prefix}-{uuid.uuid4().hex[:8]}"
    u = User(
        id=uid,
        email=f"{uid}@srmapu.edu.in",
        collegeEmail=f"{uid}@srmapu.edu.in",
        displayName=f"User {uid}",
        handle=uid,
        role=role,
        isSuspended=False,
        onboardingCompleted=True,
    )
    db.add(u)
    db.commit()
    db.refresh(u)
    return u


def _auth_header(user: User) -> dict[str, str]:
    tok = sign_auth_token(user.id, user.role)
    return {"Authorization": f"Bearer {tok}"}


def _make_active_qotd(db: Session, prompt: str = "Best campus spot?") -> DailyQuestion:
    q = DailyQuestion(prompt=prompt, isActive=True, status="active", isAnonymous=False)
    db.add(q)
    db.commit()
    db.refresh(q)
    return q


def test_f05_qotd_response_flagged_creates_pending_log_and_admin_approves(client: TestClient, db_session: Session):
    student = _make_user(db_session, UserRole.STUDENT, "st")
    admin = _make_user(db_session, UserRole.ADMIN, "ad")
    q = _make_active_qotd(db_session)

    flagged_decision = ModerationDecision(
        status=ModerationStatus.PENDING_REVIEW,
        flagged=True,
        ml_score=0.91,
        source="trie",
        evidence={"reason": "test_flag"},
    )
    emits: list[tuple[str, dict, list[str] | None]] = []

    def _capture_emit(event: str, payload: dict, rooms=None):
        emits.append((event, payload, list(rooms) if rooms is not None else None))

    with (
        patch("app.api.routes.fun_zone.moderation_pipeline.evaluate", return_value=flagged_decision),
        patch("app.api.routes.fun_zone.emit_realtime_sync", side_effect=_capture_emit),
        patch("app.api.routes.admin.emit_realtime_sync", side_effect=_capture_emit),
    ):
        res = client.post(
            "/api/fun-zone/qotd/responses",
            json={"text": "Flagged Daily Pulse answer", "isAnonymous": True},
            headers=_auth_header(student),
        )
        assert res.status_code == 202, res.text
        data = res.json()
        assert data["heldForReview"] is True
        resp_id = data["response"]["id"]

        log = (
            db_session.query(ModerationLog)
            .filter(ModerationLog.contentId == resp_id, ModerationLog.contentType == "qotd_response")
            .first()
        )
        assert log is not None
        assert log.adminDecision == "pending"
        assert log.authorId == student.id
        assert any(e[0] == "fun_zone:response_pending" and e[2] == ["role:admin"] for e in emits)

        emits.clear()
        dec = client.post(
            f"/api/admin/moderation/ml-logs/{log.id}/decision",
            json={"decision": "approved", "reason": "Safe upon review"},
            headers=_auth_header(admin),
        )
        assert dec.status_code == 200, dec.text

        db_session.expire_all()
        updated_resp = db_session.get(DailyQuestionResponse, resp_id)
        assert updated_resp is not None
        assert updated_resp.moderationStatus == ModerationStatus.PUBLISHED

        created_events = [e for e in emits if e[0] == "fun_zone:response_created"]
        assert len(created_events) == 1
        assert created_events[0][1]["questionId"] == q.id
        assert created_events[0][1]["response"]["isOwn"] is False
        assert created_events[0][1]["response"]["authorLabel"] == "Anonymous Student"
        owned_events = [e for e in emits if e[0] == "fun_zone:response_owned"]
        assert len(owned_events) == 1
        assert owned_events[0][2] == [f"user:{student.id}"]


def test_f05_qotd_reply_flagged_remove_strike_issues_pink_slip(client: TestClient, db_session: Session):
    owner = _make_user(db_session, UserRole.STUDENT, "own")
    replier = _make_user(db_session, UserRole.STUDENT, "rep")
    admin = _make_user(db_session, UserRole.ADMIN, "ad")
    q = _make_active_qotd(db_session)

    parent = DailyQuestionResponse(
        questionId=q.id,
        authorId=owner.id,
        isAnonymous=False,
        text="Parent answer",
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    db_session.add(parent)
    db_session.commit()
    db_session.refresh(parent)

    flagged_decision = ModerationDecision(
        status=ModerationStatus.PENDING_REVIEW,
        flagged=True,
        ml_score=0.95,
        source="trie",
        evidence={"reason": "test_flag"},
    )
    emits: list[tuple[str, dict, list[str] | None]] = []

    with (
        patch("app.api.routes.fun_zone.moderation_pipeline.evaluate", return_value=flagged_decision),
        patch("app.api.routes.fun_zone.emit_realtime_sync", side_effect=lambda ev, pl, rooms=None: emits.append((ev, pl, list(rooms) if rooms else None))),
        patch("app.api.routes.admin.emit_realtime_sync", side_effect=lambda ev, pl, rooms=None: emits.append((ev, pl, list(rooms) if rooms else None))),
    ):
        res = client.post(
            f"/api/fun-zone/qotd/responses/{parent.id}/replies",
            json={"text": "Flagged abusive reply", "isAnonymous": False},
            headers=_auth_header(replier),
        )
        assert res.status_code == 202, res.text
        reply_id = res.json()["reply"]["id"]

        log = (
            db_session.query(ModerationLog)
            .filter(ModerationLog.contentId == reply_id, ModerationLog.contentType == "qotd_reply")
            .first()
        )
        assert log is not None
        assert log.adminDecision == "pending"

        dec = client.post(
            f"/api/admin/moderation/ml-logs/{log.id}/decision",
            json={"decision": "removed_strike", "reason": "Confirmed policy violation"},
            headers=_auth_header(admin),
        )
        assert dec.status_code == 200, dec.text

        db_session.expire_all()
        updated_reply = db_session.get(DailyQuestionResponseReply, reply_id)
        assert updated_reply is not None
        assert updated_reply.moderationStatus == ModerationStatus.REMOVED

        slip = (
            db_session.query(PinkSlip)
            .filter(PinkSlip.userId == replier.id, PinkSlip.targetId == reply_id, PinkSlip.targetType == "DailyQuestionReply")
            .first()
        )
        assert slip is not None

        audit = (
            db_session.query(AuditLog)
            .filter(AuditLog.action == "ML_FLAG_REMOVED_STRIKE", AuditLog.targetId == reply_id)
            .first()
        )
        assert audit is not None


def test_f05_qotd_reply_approve_blocked_when_parent_removed(client: TestClient, db_session: Session):
    owner = _make_user(db_session, UserRole.STUDENT, "own")
    replier = _make_user(db_session, UserRole.STUDENT, "rep")
    admin = _make_user(db_session, UserRole.ADMIN, "ad")
    q = _make_active_qotd(db_session)

    parent = DailyQuestionResponse(
        questionId=q.id,
        authorId=owner.id,
        isAnonymous=False,
        text="Removed parent",
        moderationStatus=ModerationStatus.REMOVED,
    )
    db_session.add(parent)
    db_session.commit()
    db_session.refresh(parent)

    reply = DailyQuestionResponseReply(
        responseId=parent.id,
        authorId=replier.id,
        isAnonymous=False,
        text="Pending reply on removed parent",
        moderationStatus=ModerationStatus.PENDING_REVIEW,
    )
    db_session.add(reply)
    db_session.commit()
    db_session.refresh(reply)

    log = ModerationLog(
        contentId=reply.id,
        contentType="qotd_reply",
        authorId=replier.id,
        rawText=reply.text,
        mlScore=0.88,
        source="rule_engine",
        adminDecision="pending",
    )
    db_session.add(log)
    db_session.commit()
    db_session.refresh(log)

    with patch("app.api.routes.admin.emit_realtime_sync"):
        dec = client.post(
            f"/api/admin/moderation/ml-logs/{log.id}/decision",
            json={"decision": "approved", "reason": "Attempt approve"},
            headers=_auth_header(admin),
        )
    assert dec.status_code == 409, dec.text

    db_session.expire_all()
    assert db_session.get(DailyQuestionResponseReply, reply.id).moderationStatus == ModerationStatus.PENDING_REVIEW
    assert db_session.get(ModerationLog, log.id).adminDecision == "pending"


def test_f06_qotd_replies_keyset_pagination_505_with_equal_timestamps(client: TestClient, db_session: Session):
    author = _make_user(db_session, UserRole.STUDENT, "auth")
    viewer = _make_user(db_session, UserRole.STUDENT, "view")
    q = _make_active_qotd(db_session)

    parent = DailyQuestionResponse(
        questionId=q.id,
        authorId=author.id,
        isAnonymous=False,
        text="Popular answer",
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    db_session.add(parent)
    db_session.commit()
    db_session.refresh(parent)

    base_dt = datetime(2026, 12, 1, 12, 0, 0, tzinfo=timezone.utc)
    total_replies = 505
    rows = []
    for i in range(total_replies):
        # First 10 replies share the exact same timestamp to test tie-breaking by id.
        ts = base_dt if i < 10 else base_dt + timedelta(seconds=i)
        rows.append(
            DailyQuestionResponseReply(
                id=f"rep-{i:04d}",
                responseId=parent.id,
                authorId=author.id,
                isAnonymous=(i % 2 == 0),
                text=f"Reply {i}",
                moderationStatus=ModerationStatus.PUBLISHED,
                createdAt=ts,
            )
        )
    db_session.bulk_save_objects(rows)
    db_session.commit()

    # Hidden parent returns 404
    hidden_parent = DailyQuestionResponse(
        questionId=q.id,
        authorId=viewer.id,
        isAnonymous=False,
        text="Hidden",
        moderationStatus=ModerationStatus.REMOVED,
    )
    db_session.add(hidden_parent)
    db_session.commit()
    assert client.get(f"/api/fun-zone/qotd/responses/{hidden_parent.id}/replies", headers=_auth_header(viewer)).status_code == 404

    # Check get_qotd reports exact total replyCount=505 and repliesHasMore=True
    qotd_res = client.get("/api/fun-zone/qotd", headers=_auth_header(viewer))
    assert qotd_res.status_code == 200
    ans_entry = next(r for r in qotd_res.json()["responses"] if r["id"] == parent.id)
    assert ans_entry["replyCount"] == total_replies
    assert ans_entry["repliesHasMore"] is True
    assert len(ans_entry["replies"]) == 500

    # Walk all pages with limit=100
    seen_ids: list[str] = []
    cursor = None
    pages = 0
    while True:
        params = {"limit": 100}
        if cursor:
            params["afterCreatedAt"] = cursor["afterCreatedAt"]
            params["afterId"] = cursor["afterId"]
        page_res = client.get(
            f"/api/fun-zone/qotd/responses/{parent.id}/replies",
            params=params,
            headers=_auth_header(viewer),
        )
        assert page_res.status_code == 200, page_res.text
        body = page_res.json()
        assert body["totalCount"] == total_replies
        for rep in body["replies"]:
            seen_ids.append(rep["id"])
        pages += 1
        if not body["hasMore"]:
            assert body["nextCursor"] is None
            break
        cursor = body["nextCursor"]
        assert cursor is not None
        assert pages <= 10

    assert pages == 6
    assert len(seen_ids) == total_replies
    assert len(set(seen_ids)) == total_replies
    assert seen_ids[:10] == [f"rep-{i:04d}" for i in range(10)]
