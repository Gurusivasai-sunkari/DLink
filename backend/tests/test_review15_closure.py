from __future__ import annotations

from datetime import datetime, timedelta, timezone
import uuid
from typing import Generator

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
    MediaAsset,
    MediaAttachment,
    ModerationKeyword,
    ModerationLog,
    ModerationStatus,
    PinkSlip,
    StudyExperience,
    StudyExperienceReply,
    StudyNote,
    User,
    UserRole,
)
from app.models.enums import KeywordSeverity, MediaStatus
from app.moderation.pipeline import invalidate_moderation_keyword_cache
from app.security.jwt import sign_auth_token


@pytest.fixture(autouse=True)
def _env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-key-at-least-32-chars")
    monkeypatch.setenv("ENVIRONMENT", "test")
    get_settings.cache_clear()
    content_write_rate_limiter._hits.clear()
    report_rate_limiter._hits.clear()
    invalidate_moderation_keyword_cache()
    yield
    content_write_rate_limiter._hits.clear()
    report_rate_limiter._hits.clear()
    invalidate_moderation_keyword_cache()
    get_settings.cache_clear()


@pytest.fixture()
def ctx() -> Generator[tuple[sessionmaker, TestClient], None, None]:
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False)

    def _override():
        req_db = TestingSession()
        try:
            yield req_db
        finally:
            req_db.close()

    fastapi_app.dependency_overrides[get_db] = _override
    try:
        with TestClient(fastapi_app) as client:
            yield TestingSession, client
    finally:
        fastapi_app.dependency_overrides.clear()
        engine.dispose()


def _make_user(sf: sessionmaker, role: UserRole, label: str) -> tuple[str, dict[str, str]]:
    db: Session = sf()
    try:
        uid = f"{label}-{uuid.uuid4().hex[:8]}"
        u = User(
            id=uid,
            email=f"{uid}@dlink.test",
            collegeEmail=f"{uid}@college.test",
            displayName=f"User {label}",
            handle=f"{label}_{uuid.uuid4().hex[:6]}",
            role=role,
            onboardingCompleted=True,
        )
        db.add(u)
        db.commit()
        return uid, {"Authorization": f"Bearer {sign_auth_token(user_id=uid, role=role)}"}
    finally:
        db.close()


def test_f01_ml_moderation_log_approves_and_removes_study_experience_and_reply(ctx):
    sf, client = ctx
    db = sf()
    try:
        db.add(
            ModerationKeyword(
                word="r15flagword",
                language="en",
                classification="TARGETED_HARASSMENT",
                category="test",
                severity=KeywordSeverity.HIGH,
                isEnabled=True,
            )
        )
        db.commit()
    finally:
        db.close()
    invalidate_moderation_keyword_cache()

    ua_id, ha = _make_user(sf, UserRole.STUDENT, "f01a")
    _ub_id, hb = _make_user(sf, UserRole.STUDENT, "f01b")
    _adm_id, hadm = _make_user(sf, UserRole.ADMIN, "f01adm")

    # 1. Flagged StudyExperience creates PENDING_REVIEW row + ModerationLog(study_experience)
    r_exp = client.post(
        "/api/study/experiences",
        json={"category": "Exam Prep", "title": "Flagged r15flagword guide", "content": "Details", "isAnonymous": True},
        headers=ha,
    )
    assert r_exp.status_code == 202
    eid = r_exp.json()["experience"]["id"]

    db = sf()
    try:
        ml_log = db.query(ModerationLog).filter(ModerationLog.contentType == "study_experience", ModerationLog.contentId == eid).first()
        assert ml_log is not None and ml_log.adminDecision == "pending"
        log_id = ml_log.id
    finally:
        db.close()

    # 2. Approve via standard decideMlModerationLog endpoint -> publishes StudyExperience & syncs log
    r_app = client.post(f"/api/admin/moderation/ml-logs/{log_id}/decision", json={"decision": "approved", "reason": "Safe"}, headers=hadm)
    assert r_app.status_code == 200, r_app.text
    assert client.get(f"/api/study/experiences/{eid}", headers=hb).status_code == 200
    assert client.get(f"/api/study/experiences/{eid}", headers=hb).json()["experience"]["author"] is None

    # Duplicate decision rejected with 409
    assert client.post(f"/api/admin/moderation/ml-logs/{log_id}/decision", json={"decision": "removed_strike", "reason": "Dup"}, headers=hadm).status_code == 409

    # 3. Flagged reply -> removed_strike via decideMlModerationLog -> sets StudyExperienceReply REMOVED & PinkSlip targetType=StudyExperienceReply
    r_rep = client.post(f"/api/study/experiences/{eid}/replies", json={"content": "Bad r15flagword reply", "isAnonymous": True}, headers=ha)
    assert r_rep.status_code == 202
    rid = r_rep.json()["reply"]["id"]
    db = sf()
    try:
        rep_log = db.query(ModerationLog).filter(ModerationLog.contentType == "study_exp_reply", ModerationLog.contentId == rid).first()
        assert rep_log is not None
        rep_log_id = rep_log.id
    finally:
        db.close()

    r_rm = client.post(
        f"/api/admin/moderation/ml-logs/{rep_log_id}/decision",
        json={"decision": "removed_strike", "reason": "Violation confirmed"},
        headers=hadm,
    )
    assert r_rm.status_code == 200, r_rm.text
    assert r_rm.json()["contentRemoved"] is True

    db = sf()
    try:
        rep_row = db.query(StudyExperienceReply).filter(StudyExperienceReply.id == rid).first()
        assert rep_row.moderationStatus == ModerationStatus.REMOVED
        slip = db.query(PinkSlip).filter(PinkSlip.userId == ua_id, PinkSlip.targetId == rid).first()
        assert slip is not None
        assert slip.targetType == "StudyExperienceReply"
    finally:
        db.close()

    # 4. Unsupported contentType rejected with 400 (never falls back to Comment)
    db = sf()
    try:
        bad_log = ModerationLog(
            contentId="x-1",
            contentType="unknown_type",
            authorId=ua_id,
            rawText="x",
            mlScore=0.5,
            source="trie",
            matchedTerms=[],
            adminDecision="pending",
        )
        db.add(bad_log)
        db.commit()
        bad_log_id = bad_log.id
    finally:
        db.close()
    assert client.post(f"/api/admin/moderation/ml-logs/{bad_log_id}/decision", json={"decision": "removed_strike"}, headers=hadm).status_code == 400

    # 5. Alternate endpoint /moderate synchronizes ModerationLog
    r_exp2 = client.post("/api/study/experiences", json={"category": "Lab Viva", "title": "Alt r15flagword", "content": "Alt body"}, headers=ha)
    eid2 = r_exp2.json()["experience"]["id"]
    assert client.patch(f"/api/admin/study-experiences/{eid2}/moderate", json={"status": "PUBLISHED", "reason": "Alt ok"}, headers=hadm).status_code == 200
    db = sf()
    try:
        ml2 = db.query(ModerationLog).filter(ModerationLog.contentType == "study_experience", ModerationLog.contentId == eid2).first()
        assert ml2 is not None and ml2.adminDecision == "approved"
    finally:
        db.close()


def test_f02_visibility_endpoint_filters_deleted_and_returns_reply_counts(ctx):
    sf, client = ctx
    _ua, ha = _make_user(sf, UserRole.STUDENT, "f02a")
    _adm, hadm = _make_user(sf, UserRole.ADMIN, "f02adm")

    r1 = client.post("/api/study/experiences", json={"category": "Exam Prep", "title": "Vis Keep", "content": "Keep me"}, headers=ha)
    r2 = client.post("/api/study/experiences", json={"category": "Lab Viva", "title": "Vis Remove", "content": "Remove me"}, headers=ha)
    id1, id2 = r1.json()["experience"]["id"], r2.json()["experience"]["id"]
    client.post(f"/api/study/experiences/{id1}/replies", json={"content": "Reply 1"}, headers=ha)
    client.patch(f"/api/admin/study-experiences/{id2}/moderate", json={"status": "REMOVED"}, headers=hadm)

    vis = client.post("/api/study/experiences/visibility", json={"ids": [id1, id2, "missing-id"]}, headers=ha)
    assert vis.status_code == 200, vis.text
    body = vis.json()
    assert body["visibleIds"] == [id1]
    assert set(body["removedIds"]) == {id2, "missing-id"}
    assert body["replyCounts"][id1] == 1


def test_f09_report_note_prevents_self_and_duplicate_reports(ctx):
    sf, client = ctx
    ua_id, ha = _make_user(sf, UserRole.STUDENT, "f09a")
    _ub_id, hb = _make_user(sf, UserRole.STUDENT, "f09b")
    db = sf()
    try:
        n = StudyNote(
            id="note-f09-1",
            title="DBMS Notes",
            subject="DBMS",
            department="CSE",
            semester="Sem 5",
            description="Complete DBMS notes",
            fileType="PDF",
            uploaderId=ua_id,
        )
        db.add(n)
        db.commit()
    finally:
        db.close()

    # Self-report denied (403)
    assert client.post("/api/study/notes/note-f09-1/report", json={"reason": "Self"}, headers=ha).status_code == 403
    # Valid report from B accepted (201)
    rep = client.post("/api/study/notes/note-f09-1/report", json={"reason": "Broken link"}, headers=hb)
    assert rep.status_code == 201
    rep_id = rep.json()["report"]["id"]
    # Duplicate report denied (409)
    assert client.post("/api/study/notes/note-f09-1/report", json={"reason": "Again"}, headers=hb).status_code == 409

    # REVIEW-15.1 E29: Admin DELETE_CONTENT on a Resource report actually deletes the StudyNote
    _adm_id, hadm = _make_user(sf, UserRole.ADMIN, "f09adm")
    mod = client.post(
        f"/api/admin/reports/{rep_id}/moderate",
        json={"action": "DELETE_CONTENT", "reason": "Verified broken/removed resource"},
        headers=hadm,
    )
    assert mod.status_code == 200, mod.text
    assert mod.json()["contentDeleted"] is True
    db = sf()
    try:
        assert db.query(StudyNote).filter(StudyNote.id == "note-f09-1").first() is None
    finally:
        db.close()
    notes_resp = client.get("/api/study/notes", headers=ha)
    assert notes_resp.status_code == 200
    assert all(n["id"] != "note-f09-1" for n in notes_resp.json().get("notes", []))

    # REVIEW-15.1 G04: MediaAsset lifecycle on StudyNote removal (exclusive vs shared asset)
    db = sf()
    try:
        exp_at = datetime.now(timezone.utc) + timedelta(hours=1)
        excl = MediaAsset(
            id="asset-g04-excl",
            ownerId=ua_id,
            objectKey="study/g04-excl.png",
            publicUrl="https://cdn.dlink.test/study/g04-excl.png",
            mimeType="image/png",
            extension="png",
            sizeBytes=128,
            status=MediaStatus.VERIFIED,
            purpose="study_note",
            expiresAt=exp_at,
        )
        shared = MediaAsset(
            id="asset-g04-shared",
            ownerId=ua_id,
            objectKey="study/g04-shared.png",
            publicUrl="https://cdn.dlink.test/study/g04-shared.png",
            mimeType="image/png",
            extension="png",
            sizeBytes=128,
            status=MediaStatus.VERIFIED,
            purpose="study_note",
            expiresAt=exp_at,
        )
        n_media = StudyNote(
            id="note-g04-media",
            title="OS Notes With Media",
            subject="OS",
            department="CSE",
            semester="Sem 5",
            description="OS notes",
            fileType="IMAGE",
            fileUrl="https://cdn.dlink.test/study/g04-excl.png",
            uploaderId=ua_id,
        )
        n_keep = StudyNote(
            id="note-g04-keep",
            title="OS Notes Shared Ref",
            subject="OS",
            department="CSE",
            semester="Sem 5",
            description="Shared ref note",
            fileType="IMAGE",
            fileUrl="https://cdn.dlink.test/study/g04-shared.png",
            uploaderId=ua_id,
        )
        db.add_all([excl, shared, n_media, n_keep])
        db.flush()
        db.add_all([
            MediaAttachment(mediaId="asset-g04-excl", targetType="study_note", targetId="note-g04-media", position=0),
            MediaAttachment(mediaId="asset-g04-shared", targetType="study_note", targetId="note-g04-media", position=1),
        ])
        db.commit()
    finally:
        db.close()

    rep_m = client.post("/api/study/notes/note-g04-media/report", json={"reason": "Copyright violation"}, headers=hb)
    assert rep_m.status_code == 201
    rep_m_id = rep_m.json()["report"]["id"]
    mod_m = client.post(
        f"/api/admin/reports/{rep_m_id}/moderate",
        json={"action": "DELETE_CONTENT", "reason": "Confirmed copyright violation"},
        headers=hadm,
    )
    assert mod_m.status_code == 200, mod_m.text
    assert mod_m.json()["contentDeleted"] is True
    # Duplicate decision rejected with 409 (no duplicate cleanup)
    assert client.post(
        f"/api/admin/reports/{rep_m_id}/moderate",
        json={"action": "DELETE_CONTENT", "reason": "Duplicate"},
        headers=hadm,
    ).status_code == 409

    db = sf()
    try:
        assert db.query(StudyNote).filter(StudyNote.id == "note-g04-media").first() is None
        assert db.query(MediaAttachment).filter(MediaAttachment.targetType == "study_note", MediaAttachment.targetId == "note-g04-media").count() == 0
        excl_after = db.query(MediaAsset).filter(MediaAsset.id == "asset-g04-excl").first()
        shared_after = db.query(MediaAsset).filter(MediaAsset.id == "asset-g04-shared").first()
        assert excl_after.status == MediaStatus.DELETED
        assert shared_after.status == MediaStatus.VERIFIED
    finally:
        db.close()
