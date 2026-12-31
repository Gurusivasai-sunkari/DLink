"""Permanent backend regression tests for FINAL-HOTFIX-04 (F02 read-only reaction-state & F03 deep reply visibility)."""

from __future__ import annotations

import uuid
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.api.routes.auth import get_current_user
from app.database.session import Base, get_db
from app.main import fastapi_app
from app.models import (
    CreativeEntry,
    CreativeEntryReaction,
    DailyQuestion,
    DailyQuestionReplyReaction,
    DailyQuestionResponse,
    DailyQuestionResponseReaction,
    DailyQuestionResponseReply,
    ModerationStatus,
    User,
    UserRole,
)
from app.security.jwt import AuthPayload


def _make_sqlite_session(tmp_path: Path):
    db_file = tmp_path / f"fh04_{uuid.uuid4().hex[:6]}.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    return engine, sessionmaker(autocommit=False, autoflush=False, bind=engine)()


def _make_user(db, prefix: str = "fh04") -> User:
    uid = f"{prefix}-{uuid.uuid4().hex[:8]}"
    u = User(
        id=uid,
        email=f"{uid}@gmail.com",
        collegeEmail=f"{uid}@srmap.edu.in",
        displayName=uid,
        handle=uid.replace("-", "_"),
        role=UserRole.STUDENT,
        department="CSE",
        year="3rd Year",
        onboardingCompleted=True,
    )
    db.add(u)
    db.flush()
    return u


def _client_as(db, user: User) -> TestClient:
    fastapi_app.dependency_overrides[get_db] = lambda: db
    fastapi_app.dependency_overrides[get_current_user] = lambda: AuthPayload(
        user_id=user.id,
        role=user.role.value,
        token_version=user.tokenVersion or 0,
    )
    return TestClient(fastapi_app)


def test_f02_read_only_reaction_state_endpoints(tmp_path: Path):
    engine, db = _make_sqlite_session(tmp_path)
    try:
        u1 = _make_user(db, "fh04-r1")
        u2 = _make_user(db, "fh04-r2")
        q = DailyQuestion(
            id=f"fh04-q-{uuid.uuid4().hex[:8]}",
            prompt="FH04 reaction state question?",
            isActive=False,
            status="active",
        )
        db.add(q)
        db.flush()
        resp = DailyQuestionResponse(
            id=f"fh04-ans-{uuid.uuid4().hex[:8]}",
            questionId=q.id,
            authorId=u1.id,
            text="Answer text",
            moderationStatus=ModerationStatus.PUBLISHED,
        )
        db.add(resp)
        db.flush()
        rep = DailyQuestionResponseReply(
            id=f"fh04-rep-{uuid.uuid4().hex[:8]}",
            responseId=resp.id,
            authorId=u1.id,
            text="Reply text",
            moderationStatus=ModerationStatus.PUBLISHED,
        )
        cr = CreativeEntry(
            id=f"fh04-cr-{uuid.uuid4().hex[:8]}",
            authorId=u1.id,
            kind="Poetry",
            title="Poem",
            content="Poem body",
            isAnonymous=False,
            moderationStatus=ModerationStatus.PUBLISHED,
        )
        db.add_all([rep, cr])
        db.flush()
        db.add_all([
            DailyQuestionResponseReaction(responseId=resp.id, userId=u1.id, type="fire"),
            DailyQuestionResponseReaction(responseId=resp.id, userId=u2.id, type="like"),
            DailyQuestionReplyReaction(replyId=rep.id, userId=u1.id, type="laugh"),
            CreativeEntryReaction(entryId=cr.id, userId=u1.id, type="laugh"),
            CreativeEntryReaction(entryId=cr.id, userId=u2.id, type="fire"),
        ])
        db.commit()

        client = _client_as(db, u1)
        r_ans = client.get(f"/api/fun-zone/qotd/responses/{resp.id}/reaction-state")
        assert r_ans.status_code == 200
        assert r_ans.json() == {"reactions": {"like": 1, "fire": 1, "laugh": 0}, "myReaction": "fire"}

        r_rep = client.get(f"/api/fun-zone/qotd/replies/{rep.id}/reaction-state")
        assert r_rep.status_code == 200
        assert r_rep.json() == {"reactions": {"like": 0, "fire": 0, "laugh": 1}, "myReaction": "laugh"}

        r_cr = client.get(f"/api/fun-zone/creative/{cr.id}/reaction-state")
        assert r_cr.status_code == 200
        assert r_cr.json() == {
            "reactions": {"laugh": 1, "fire": 1, "skull": 0},
            "myReaction": "laugh",
            "likes": 1,
            "likedByMe": True,
        }

        assert client.get("/api/fun-zone/qotd/responses/nonexistent-id/reaction-state").status_code == 404
        assert client.get("/api/fun-zone/qotd/replies/nonexistent-id/reaction-state").status_code == 404
        assert client.get("/api/fun-zone/creative/nonexistent-id/reaction-state").status_code == 404
    finally:
        fastapi_app.dependency_overrides.clear()
        db.close()
        engine.dispose()


def test_f03_qotd_reply_visibility_enforces_parent_child_moderation_and_question(tmp_path: Path):
    engine, db = _make_sqlite_session(tmp_path)
    try:
        u1 = _make_user(db, "fh04-v1")
        u2 = _make_user(db, "fh04-v2")
        q1 = DailyQuestion(id=f"fh04-q1-{uuid.uuid4().hex[:8]}", prompt="Q1?", isActive=False, status="active")
        q2 = DailyQuestion(id=f"fh04-q2-{uuid.uuid4().hex[:8]}", prompt="Q2?", isActive=False, status="active")
        db.add_all([q1, q2])
        db.flush()
        ans_pub = DailyQuestionResponse(
            id=f"fh04-ap-{uuid.uuid4().hex[:8]}", questionId=q1.id, authorId=u1.id, text="Pub", moderationStatus=ModerationStatus.PUBLISHED
        )
        ans_rem = DailyQuestionResponse(
            id=f"fh04-ar-{uuid.uuid4().hex[:8]}", questionId=q1.id, authorId=u2.id, text="Rem", moderationStatus=ModerationStatus.REMOVED
        )
        ans_q2 = DailyQuestionResponse(
            id=f"fh04-a2-{uuid.uuid4().hex[:8]}", questionId=q2.id, authorId=u1.id, text="Q2", moderationStatus=ModerationStatus.PUBLISHED
        )
        db.add_all([ans_pub, ans_rem, ans_q2])
        db.flush()
        r_ok = DailyQuestionResponseReply(
            id=f"fh04-rok-{uuid.uuid4().hex[:8]}", responseId=ans_pub.id, authorId=u1.id, text="ok", moderationStatus=ModerationStatus.PUBLISHED
        )
        r_mod = DailyQuestionResponseReply(
            id=f"fh04-rmod-{uuid.uuid4().hex[:8]}", responseId=ans_pub.id, authorId=u1.id, text="mod", moderationStatus=ModerationStatus.REMOVED
        )
        r_parent_rem = DailyQuestionResponseReply(
            id=f"fh04-rpr-{uuid.uuid4().hex[:8]}", responseId=ans_rem.id, authorId=u1.id, text="pr", moderationStatus=ModerationStatus.PUBLISHED
        )
        r_wrong_q = DailyQuestionResponseReply(
            id=f"fh04-rwq-{uuid.uuid4().hex[:8]}", responseId=ans_q2.id, authorId=u1.id, text="wq", moderationStatus=ModerationStatus.PUBLISHED
        )
        db.add_all([r_ok, r_mod, r_parent_rem, r_wrong_q])
        db.commit()

        client = _client_as(db, u1)
        res = client.post(
            "/api/fun-zone/qotd/replies/visibility",
            json={
                "questionId": q1.id,
                "replyIds": [r_ok.id, r_ok.id, r_mod.id, r_parent_rem.id, r_wrong_q.id, "missing-id"],
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["checkedIds"] == [r_ok.id, r_mod.id, r_parent_rem.id, r_wrong_q.id, "missing-id"]
        assert body["visibleIds"] == [r_ok.id]
        assert set(body["removedIds"]) == {r_mod.id, r_parent_rem.id, r_wrong_q.id, "missing-id"}
        assert body["replyCounts"] == {ans_pub.id: 1}
        assert ans_rem.id not in body["replyCounts"]
    finally:
        fastapi_app.dependency_overrides.clear()
        db.close()
        engine.dispose()
