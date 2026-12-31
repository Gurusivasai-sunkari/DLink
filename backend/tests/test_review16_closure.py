"""REVIEW-16 permanent backend regression tests (A01, A02, A04, A05, B03, C01, C03, D01).

All tests exercise the real FastAPI routes against an isolated SQLAlchemy session
without weakening auth, RBAC, moderation, or rate limiting.
"""

from __future__ import annotations

import uuid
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
    Community,
    CommunityCategory,
    CommunityMember,
    CommunityMessage,
    CreativeEntry,
    CreativeEntryLike,
    CreativeEntryReaction,
    DailyQuestion,
    DailyQuestionResponse,
    DailyQuestionResponseReply,
    DoubtAnswer,
    ModerationLog,
    ModerationStatus,
    Notification,
    StudyDoubt,
    StudyExperience,
    StudyExperienceReply,
    StudyNote,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token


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
    with TestClient(fastapi_app) as c:
        yield c
    fastapi_app.dependency_overrides.clear()


def make_user(db: Session, *, email: str, role: UserRole = UserRole.STUDENT) -> User:
    uid = str(uuid.uuid4())
    u = User(
        id=uid,
        email=email,
        collegeEmail=email,
        displayName=email.split("@")[0],
        handle=f"h_{uid[:8]}",
        role=role,
        department="CSE",
        year="3rd Year",
        onboardingCompleted=True,
    )
    db.add(u)
    db.commit()
    return u


def make_auth_headers(user: User) -> dict[str, str]:
    token = sign_auth_token(user_id=user.id, role=user.role)
    return {"Authorization": f"Bearer {token}"}


def _make_community(db, owner_id: str, visibility: str = "PUBLIC") -> Community:
    c = Community(
        name=f"Review16 Room {owner_id[:6]}",
        description="Test community",
        category=list(CommunityCategory)[0],
        visibility=visibility,
    )
    db.add(c)
    db.flush()
    db.add(CommunityMember(communityId=c.id, userId=owner_id, status="JOINED"))
    db.commit()
    return c


def test_a01_community_message_report_full_lifecycle(client, db_session):
    author = make_user(db_session, email="a01_author@srmap.edu.in", role=UserRole.STUDENT)
    reporter = make_user(db_session, email="a01_reporter@srmap.edu.in", role=UserRole.STUDENT)
    admin = make_user(db_session, email="a01_admin@srmap.edu.in", role=UserRole.ADMIN)
    comm = _make_community(db_session, author.id)
    msg = CommunityMessage(
        communityId=comm.id,
        authorId=author.id,
        text="Abusive test chat message",
        isAnonymous=True,
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    db_session.add(msg)
    db_session.commit()

    # Self-report rejected (403)
    self_resp = client.post(
        "/api/reports",
        json={"targetType": "CommunityMessage", "targetId": msg.id, "reason": "self report attempt"},
        headers=make_auth_headers(author),
    )
    assert self_resp.status_code == 403

    # Valid report persisted (201)
    with patch("app.api.routes.reports.emit_report_notifications_sync") as emit_mock:
        r = client.post(
            "/api/reports",
            json={"targetType": "CommunityMessage", "targetId": msg.id, "reason": "harassment in chat"},
            headers=make_auth_headers(reporter),
        )
    assert r.status_code == 201
    data = r.json()["report"]
    assert data["targetType"] == "CommunityMessage"
    assert data["targetId"] == msg.id
    assert data["targetSnippet"]
    assert emit_mock.called

    # Duplicate report rejected (409)
    dup = client.post(
        "/api/reports",
        json={"targetType": "CommunityMessage", "targetId": msg.id, "reason": "duplicate report"},
        headers=make_auth_headers(reporter),
    )
    assert dup.status_code == 409

    # Admin deletes content & issues Pink Slip
    with patch("app.api.routes.admin.emit_realtime_sync") as admin_emit:
        mod = client.post(
            f"/api/admin/reports/{data['id']}/moderate",
            json={"action": "DELETE_AND_PINK_SLIP", "reason": "Confirmed harassment in chat"},
            headers=make_auth_headers(admin),
        )
    assert mod.status_code == 200
    assert mod.json()["contentDeleted"] is True
    assert mod.json()["pinkSlip"]["userId"] == author.id
    db_session.refresh(msg)
    assert msg.moderationStatus == ModerationStatus.REMOVED
    assert any(call.args[0] == "community:message:deleted" for call in admin_emit.call_args_list)


def test_a04_reply_approval_blocked_when_parent_not_published(client, db_session):
    student = make_user(db_session, email="a04_stu@srmap.edu.in", role=UserRole.STUDENT)
    admin = make_user(db_session, email="a04_adm@srmap.edu.in", role=UserRole.ADMIN)
    exp = StudyExperience(
        authorId=student.id,
        category="Exam Prep",
        title="Hidden Parent",
        content="Removed experience",
        moderationStatus=ModerationStatus.REMOVED,
    )
    db_session.add(exp)
    db_session.flush()
    rep = StudyExperienceReply(
        experienceId=exp.id,
        authorId=student.id,
        content="Pending reply under removed parent",
        moderationStatus=ModerationStatus.PENDING_REVIEW,
    )
    db_session.add(rep)
    db_session.flush()
    ml = ModerationLog(
        contentId=rep.id,
        contentType="study_exp_reply",
        authorId=student.id,
        rawText=rep.content,
        mlScore=0.8,
        source="rule_engine",
        adminDecision="pending",
    )
    db_session.add(ml)
    db_session.commit()

    # Dedicated reply moderation endpoint must reject with 409 and NOT mutate reply or ModerationLog
    r = client.patch(
        f"/api/admin/study-experience-replies/{rep.id}/moderate",
        json={"status": "PUBLISHED", "reason": "trying to approve"},
        headers=make_auth_headers(admin),
    )
    assert r.status_code == 409
    db_session.refresh(rep)
    db_session.refresh(ml)
    assert rep.moderationStatus == ModerationStatus.PENDING_REVIEW
    assert ml.adminDecision == "pending"

    # Non-strike removal records removed_no_strike (not removed_strike)
    r_rem = client.patch(
        f"/api/admin/study-experience-replies/{rep.id}/moderate",
        json={"status": "REMOVED", "reason": "cleanup without strike"},
        headers=make_auth_headers(admin),
    )
    assert r_rem.status_code == 200
    db_session.refresh(ml)
    assert ml.adminDecision == "removed_no_strike"


def test_a05_report_note_parity_and_realtime_deletions(client, db_session):
    uploader = make_user(db_session, email="a05_up@srmap.edu.in", role=UserRole.STUDENT)
    reporter = make_user(db_session, email="a05_rep@srmap.edu.in", role=UserRole.STUDENT)
    admin = make_user(db_session, email="a05_adm@srmap.edu.in", role=UserRole.ADMIN)
    note = StudyNote(
        uploaderId=uploader.id,
        title="DSA Notes",
        subject="CS101",
        department="CSE",
        semester="Sem 2",
        description="Notes desc",
        fileType="PDF",
        fileUrl="/api/fake/note.pdf",
    )
    doubt = StudyDoubt(
        authorId=uploader.id,
        subject="CS101",
        department="CSE",
        semester="Sem 2",
        category="Algorithms",
        title="What is Dijkstra?",
        details="Need help with shortest path",
    )
    db_session.add_all([note, doubt])
    db_session.flush()
    ans = DoubtAnswer(doubtId=doubt.id, authorId=uploader.id, content="Use a min-heap.")
    db_session.add(ans)
    db_session.commit()

    with patch("app.services.notifications.emit_report_notifications_sync") as emit_note:
        rn = client.post(
            f"/api/study/notes/{note.id}/report",
            json={"reason": "wrong subject file"},
            headers=make_auth_headers(reporter),
        )
    assert rn.status_code == 201
    rep_body = rn.json()["report"]
    assert rep_body["targetType"] == "Resource"
    assert rep_body["targetId"] == note.id
    assert rep_body["targetSnippet"]
    assert rep_body["reason"] == "wrong subject file"
    assert emit_note.called
    assert db_session.query(AuditLog).filter(AuditLog.targetId == rep_body["id"], AuditLog.action == "REPORT_SUBMITTED").first() is not None
    assert db_session.query(Notification).filter(Notification.userId == admin.id).first() is not None

    with patch("app.api.routes.admin.emit_realtime_sync") as admin_emit:
        md = client.post(
            f"/api/admin/reports/{rep_body['id']}/moderate",
            json={"action": "DELETE_CONTENT", "reason": "Wrong resource"},
            headers=make_auth_headers(admin),
        )
    assert md.status_code == 200
    assert any(c.args[0] == "study:note_deleted" for c in admin_emit.call_args_list)

    # DoubtAnswer report + delete emits study:doubt_answer_deleted
    ra = client.post(
        "/api/reports",
        json={"targetType": "DoubtAnswer", "targetId": ans.id, "reason": "spam answer"},
        headers=make_auth_headers(reporter),
    )
    assert ra.status_code == 201
    with patch("app.api.routes.admin.emit_realtime_sync") as admin_emit2:
        ma = client.post(
            f"/api/admin/reports/{ra.json()['report']['id']}/moderate",
            json={"action": "DELETE_CONTENT", "reason": "Spam answer"},
            headers=make_auth_headers(admin),
        )
    assert ma.status_code == 200
    assert any(c.args[0] == "study:doubt_answer_deleted" for c in admin_emit2.call_args_list)


def test_b03_pending_reply_delete_does_not_broadcast_public_deletion(client, db_session):
    author = make_user(db_session, email="b03_author@srmap.edu.in", role=UserRole.STUDENT)
    exp = StudyExperience(
        authorId=author.id,
        category="Placements",
        title="Interview Notes",
        content="Notes",
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    db_session.add(exp)
    db_session.flush()
    pending_rep = StudyExperienceReply(
        experienceId=exp.id,
        authorId=author.id,
        content="Held reply",
        moderationStatus=ModerationStatus.PENDING_REVIEW,
    )
    db_session.add(pending_rep)
    db_session.commit()

    with patch("app.api.routes.study.emit_realtime_sync") as emit_mock:
        d = client.delete(
            f"/api/study/experiences/{exp.id}/replies/{pending_rep.id}",
            headers=make_auth_headers(author),
        )
    assert d.status_code == 200
    assert d.json()["wasPublished"] is False
    assert not emit_mock.called


def test_c01_c03_a02_fun_zone_replies_reactions_and_reporting(client, db_session):
    u1 = make_user(db_session, email="c01_u1@srmap.edu.in", role=UserRole.STUDENT)
    u2 = make_user(db_session, email="c01_u2@srmap.edu.in", role=UserRole.STUDENT)
    admin = make_user(db_session, email="c01_admin@srmap.edu.in", role=UserRole.ADMIN)

    q = DailyQuestion(prompt="Best chai spot?", isActive=True, status="live")
    db_session.add(q)
    db_session.flush()
    resp = DailyQuestionResponse(
        questionId=q.id,
        authorId=u1.id,
        text="Block 2 canteen!",
        isAnonymous=False,
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    entry = CreativeEntry(
        authorId=u1.id,
        kind="Poetry",
        title="Rainy Quad",
        content="Clouds above the campus gate",
        isAnonymous=False,
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    db_session.add_all([resp, entry])
    db_session.commit()

    # C01: Response reaction set -> switch -> remove
    r1 = client.post(f"/api/fun-zone/qotd/responses/{resp.id}/react", json={"type": "fire"}, headers=make_auth_headers(u2))
    assert r1.status_code == 200 and r1.json()["myReaction"] == "fire" and r1.json()["reactions"]["fire"] == 1
    r2 = client.post(f"/api/fun-zone/qotd/responses/{resp.id}/react", json={"type": "laugh"}, headers=make_auth_headers(u2))
    assert r2.status_code == 200 and r2.json()["myReaction"] == "laugh" and r2.json()["reactions"]["fire"] == 0
    r3 = client.post(f"/api/fun-zone/qotd/responses/{resp.id}/react", json={"type": "laugh"}, headers=make_auth_headers(u2))
    assert r3.status_code == 200 and r3.json()["myReaction"] == "" and r3.json()["reactions"]["laugh"] == 0

    # C01: Anonymous reply persists and masks author while preserving isOwn for author
    rep = client.post(
        f"/api/fun-zone/qotd/responses/{resp.id}/replies",
        json={"text": "Totally agree!", "isAnonymous": True},
        headers=make_auth_headers(u2),
    )
    assert rep.status_code == 201
    reply_id = rep.json()["reply"]["id"]
    assert rep.json()["reply"]["isOwn"] is True
    assert rep.json()["reply"]["author"] is None

    # C01: Reply reaction persists
    rr = client.post(
        f"/api/fun-zone/qotd/replies/{reply_id}/react",
        json={"type": "like"},
        headers=make_auth_headers(u1),
    )
    assert rr.status_code == 200 and rr.json()["reactions"]["like"] == 1

    # GET /qotd returns nested replies & reaction counts
    gq = client.get("/api/fun-zone/qotd", headers=make_auth_headers(u2))
    assert gq.status_code == 200
    found_resp = next(x for x in gq.json()["responses"] if x["id"] == resp.id)
    assert len(found_resp["replies"]) == 1
    assert found_resp["replies"][0]["isOwn"] is True
    assert found_resp["replies"][0]["reactions"]["like"] == 1

    # A02: Report DailyQuestionReply + Admin delete
    rep_report = client.post(
        "/api/reports",
        json={"targetType": "DailyQuestionReply", "targetId": reply_id, "reason": "off topic reply"},
        headers=make_auth_headers(u1),
    )
    assert rep_report.status_code == 201
    with patch("app.api.routes.admin.emit_realtime_sync") as adm_emit:
        mod = client.post(
            f"/api/admin/reports/{rep_report.json()['report']['id']}/moderate",
            json={"action": "DELETE_CONTENT", "reason": "Removed reply"},
            headers=make_auth_headers(admin),
        )
    assert mod.status_code == 200
    assert any(c.args[0] == "fun_zone:reply_deleted" for c in adm_emit.call_args_list)
    db_row = db_session.query(DailyQuestionResponseReply).filter_by(id=reply_id).first()
    assert db_row.moderationStatus == ModerationStatus.REMOVED

    # C03: CreativeEntry reaction persistence & legacy CreativeEntryLike sync
    cr1 = client.post(f"/api/fun-zone/creative/{entry.id}/react", json={"type": "skull"}, headers=make_auth_headers(u2))
    assert cr1.status_code == 200 and cr1.json()["reactions"]["skull"] == 1 and cr1.json()["myReaction"] == "skull"
    assert db_session.query(CreativeEntryLike).filter_by(entryId=entry.id, userId=u2.id).first() is None

    cr2 = client.post(f"/api/fun-zone/creative/{entry.id}/react", json={"type": "laugh"}, headers=make_auth_headers(u2))
    assert cr2.status_code == 200 and cr2.json()["reactions"]["laugh"] == 1 and cr2.json()["reactions"]["skull"] == 0
    assert db_session.query(CreativeEntryLike).filter_by(entryId=entry.id, userId=u2.id).first() is not None
    assert db_session.query(CreativeEntryReaction).filter_by(entryId=entry.id, userId=u2.id).first().type == "laugh"

    gc = client.get("/api/fun-zone/creative", headers=make_auth_headers(u2))
    assert gc.status_code == 200
    found_entry = next(x for x in gc.json()["entries"] if x["id"] == entry.id)
    assert found_entry["reactions"]["laugh"] == 1
    assert found_entry["myReaction"] == "laugh"
    assert found_entry["likedByMe"] is True


def test_d01_ml_moderation_releases_db_before_emit(client, db_session):
    student = make_user(db_session, email="d01_stu@srmap.edu.in", role=UserRole.STUDENT)
    admin = make_user(db_session, email="d01_adm@srmap.edu.in", role=UserRole.ADMIN)
    exp = StudyExperience(
        authorId=student.id,
        category="Course Review",
        title="OS Course",
        content="Great professor",
        moderationStatus=ModerationStatus.PENDING_REVIEW,
    )
    db_session.add(exp)
    db_session.flush()
    ml = ModerationLog(
        contentId=exp.id,
        contentType="study_experience",
        authorId=student.id,
        rawText=exp.content,
        mlScore=0.65,
        source="rule_engine",
        adminDecision="pending",
    )
    db_session.add(ml)
    db_session.commit()

    closed_before_emit = {"called": False, "closed_at_emit": False}
    from sqlalchemy.orm import Session as _SASession
    orig_close = _SASession.close

    def tracked_close(self_sess):
        closed_before_emit["called"] = True
        return orig_close(self_sess)

    def tracked_emit(*args, **kwargs):
        if closed_before_emit["called"]:
            closed_before_emit["closed_at_emit"] = True

    with patch.object(_SASession, "close", tracked_close), patch(
        "app.api.routes.admin.emit_realtime_sync", side_effect=tracked_emit
    ):
        res = client.post(
            f"/api/admin/moderation/ml-logs/{ml.id}/decision",
            json={"decision": "approved", "reason": "Safe review"},
            headers=make_auth_headers(admin),
        )
    assert res.status_code == 200
    assert closed_before_emit["closed_at_emit"] is True


def test_p04_p07_qotd_bounded_sql_and_exact_aggregates(client, db_session):
    from sqlalchemy import event
    from app.models import DailyQuestionReplyReaction, DailyQuestionResponseReaction

    u1 = make_user(db_session, email="p04_u1@srmap.edu.in", role=UserRole.STUDENT)
    u2 = make_user(db_session, email="p04_u2@srmap.edu.in", role=UserRole.STUDENT)
    q = DailyQuestion(prompt="P04 bounded SQL?", isActive=True, status="live")
    db_session.add(q)
    db_session.flush()
    r1 = DailyQuestionResponse(questionId=q.id, authorId=u1.id, text="Resp 1", isAnonymous=False, moderationStatus=ModerationStatus.PUBLISHED)
    r2 = DailyQuestionResponse(questionId=q.id, authorId=u2.id, text="Resp 2", isAnonymous=True, moderationStatus=ModerationStatus.PUBLISHED)
    db_session.add_all([r1, r2])
    db_session.flush()
    rp1 = DailyQuestionResponseReply(responseId=r1.id, authorId=u2.id, text="Reply 1", isAnonymous=True, moderationStatus=ModerationStatus.PUBLISHED)
    rp2 = DailyQuestionResponseReply(responseId=r1.id, authorId=u1.id, text="Reply 2", isAnonymous=False, moderationStatus=ModerationStatus.PUBLISHED)
    db_session.add_all([rp1, rp2])
    db_session.flush()
    db_session.add_all([
        DailyQuestionResponseReaction(responseId=r1.id, userId=u1.id, type="fire"),
        DailyQuestionResponseReaction(responseId=r1.id, userId=u2.id, type="fire"),
        DailyQuestionReplyReaction(replyId=rp1.id, userId=u1.id, type="like"),
        DailyQuestionReplyReaction(replyId=rp1.id, userId=u2.id, type="laugh"),
    ])
    db_session.commit()

    eng = db_session.get_bind()
    stmts = []

    def _cnt(conn, cursor, stmt, params, ctx, em):
        stmts.append(stmt)

    event.listen(eng, "before_cursor_execute", _cnt)
    try:
        res = client.get("/api/fun-zone/qotd", headers=make_auth_headers(u2))
    finally:
        event.remove(eng, "before_cursor_execute", _cnt)

    assert res.status_code == 200
    body = res.json()
    # Auth (1) + Question (1) + Responses joinedload User (1) + Replies joinedload User (1) + UNION ALL reactions (1) <= 6 SQL
    assert len(stmts) <= 6, f"Expected <=6 total SQL (including auth), got {len(stmts)}"
    by_id = {r["id"]: r for r in body["responses"]}
    assert by_id[r1.id]["reactions"]["fire"] == 2
    assert by_id[r1.id]["myReaction"] == "fire"
    assert len(by_id[r1.id]["replies"]) == 2
    rp1_json = next(x for x in by_id[r1.id]["replies"] if x["id"] == rp1.id)
    assert rp1_json["isOwn"] is True
    assert rp1_json["author"] is None
    assert rp1_json["reactions"]["like"] == 1
    assert rp1_json["reactions"]["laugh"] == 1
    assert rp1_json["myReaction"] == "laugh"
    assert by_id[r2.id]["isOwn"] is True
    assert by_id[r2.id]["authorLabel"] == "Anonymous Student"
