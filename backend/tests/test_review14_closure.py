from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Generator
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.main import fastapi_app
from app.middleware.rate_limit import content_write_rate_limiter, report_rate_limiter
from app.models import (
    ModerationKeyword,
    ModerationStatus,
    Report,
    StudyExperience,
    StudyExperienceReply,
    User,
    UserRole,
)
from app.models.enums import KeywordSeverity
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


def _make_user(sf: sessionmaker, role: UserRole = UserRole.STUDENT, label: str = "u") -> tuple[str, dict[str, str], str]:
    db: Session = sf()
    try:
        uid = f"{label}-{uuid.uuid4().hex[:8]}"
        name = f"User {label}"
        u = User(
            id=uid,
            email=f"{label}-{uuid.uuid4().hex[:6]}@dlink.test",
            collegeEmail=f"{label}-{uuid.uuid4().hex[:6]}@college.test",
            displayName=name,
            handle=f"{label}_{uuid.uuid4().hex[:6]}",
            role=role,
            onboardingCompleted=True,
        )
        db.add(u)
        db.commit()
        tok = sign_auth_token(user_id=uid, role=role)
        return uid, {"Authorization": f"Bearer {tok}"}, name
    finally:
        db.close()


def test_a02_category_contract_and_legacy_mapping(ctx):
    sf, client = ctx
    _, ha, _ = _make_user(sf, UserRole.STUDENT, "cat")

    # All 3 active frontend categories accepted and persisted verbatim
    for cat in ("Exam Prep", "Lab Viva", "Placements"):
        r = client.post(
            "/api/study/experiences",
            json={"category": f"  {cat}  ", "title": f"Guide for {cat}", "content": f"Detailed tips for {cat}."},
            headers=ha,
        )
        assert r.status_code == 201, r.text
        assert r.json()["experience"]["category"] == cat

    # Legacy equivalent categories map cleanly
    r_leg = client.post(
        "/api/study/experiences",
        json={"category": "Exam Tips", "title": "Legacy Exam Tips", "content": "Old category still works."},
        headers=ha,
    )
    assert r_leg.status_code == 201
    assert r_leg.json()["experience"]["category"] == "Exam Prep"

    # Invalid category rejected with 400 (never silently converted to General)
    r_bad = client.post(
        "/api/study/experiences",
        json={"category": "TotallyBogusCategory", "title": "Bad Category", "content": "Should fail validation."},
        headers=ha,
    )
    assert r_bad.status_code == 400

    # Filtering by canonical Exam Prep returns both Exam Prep and legacy Exam Tips
    r_filt = client.get("/api/study/experiences?category=Exam%20Prep", headers=ha)
    assert r_filt.status_code == 200
    titles = {x["title"] for x in r_filt.json()["experiences"]}
    assert "Guide for Exam Prep" in titles
    assert "Legacy Exam Tips" in titles
    assert "Guide for Lab Viva" not in titles


def test_a04_real_study_hub_reporting_and_admin_moderation(ctx):
    sf, client = ctx
    ua_id, ha, ua_name = _make_user(sf, UserRole.STUDENT, "ra")
    _ub_id, hb, _ = _make_user(sf, UserRole.STUDENT, "rb")
    _adm_id, hadm, _ = _make_user(sf, UserRole.ADMIN, "adm")

    # Student A creates anonymous experience + reply
    r_exp = client.post(
        "/api/study/experiences",
        json={"category": "Lab Viva", "title": "Reportable Anon Exp", "content": "Some questionable content", "isAnonymous": True},
        headers=ha,
    )
    assert r_exp.status_code == 201
    eid = r_exp.json()["experience"]["id"]

    # Self-reporting denied (403)
    assert client.post(
        "/api/reports",
        json={"targetType": "StudyExperience", "targetId": eid, "reason": "Self report test"},
        headers=ha,
    ).status_code == 403

    # Student B reports the anonymous experience
    r_rep = client.post(
        "/api/reports",
        json={"targetType": "StudyExperience", "targetId": eid, "reason": "Inappropriate content"},
        headers=hb,
    )
    assert r_rep.status_code == 201, r_rep.text
    report_id = r_rep.json()["report"]["id"]
    assert r_rep.json()["report"]["targetType"] == "StudyExperience"

    # Duplicate report denied (409)
    assert client.post(
        "/api/reports",
        json={"targetType": "StudyExperience", "targetId": eid, "reason": "Duplicate report test"},
        headers=hb,
    ).status_code == 409

    # Student cannot access admin queue
    assert client.get("/api/admin/reports", headers=hb).status_code == 403

    # Admin sees pending report with correct targetType
    q = client.get("/api/admin/reports?status=PENDING", headers=hadm)
    assert q.status_code == 200
    matching = [r for r in q.json()["reports"] if r["id"] == report_id]
    assert len(matching) == 1
    assert matching[0]["targetType"] == "StudyExperience"
    assert matching[0]["targetId"] == eid

    # Admin removes reported content via unified moderation action
    mod = client.post(
        f"/api/admin/reports/{report_id}/moderate",
        json={"action": "DELETE_CONTENT", "reason": "Confirmed violation"},
        headers=hadm,
    )
    assert mod.status_code == 200, mod.text
    assert mod.json()["contentDeleted"] is True
    assert mod.json()["report"]["status"] == "RESOLVED"

    # Experience is now hidden from public GET
    assert client.get(f"/api/study/experiences/{eid}", headers=hb).status_code == 404

    # Duplicate moderation returns 409
    assert client.post(
        f"/api/admin/reports/{report_id}/moderate",
        json={"action": "DISMISS", "reason": "Second try"},
        headers=hadm,
    ).status_code == 409


def test_a05_flagged_content_persisted_pending_and_moderated(ctx):
    sf, client = ctx
    db = sf()
    try:
        db.add(
            ModerationKeyword(
                word="badwordxyz",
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

    _ua, ha, _ = _make_user(sf, UserRole.STUDENT, "flga")
    _ub, hb, _ = _make_user(sf, UserRole.STUDENT, "flgb")
    _adm, hadm, _ = _make_user(sf, UserRole.ADMIN, "flgadm")

    # Flagged title persisted as PENDING_REVIEW, returns 202
    r_flag = client.post(
        "/api/study/experiences",
        json={"category": "Exam Prep", "title": "Contains badwordxyz here", "content": "Clean body"},
        headers=ha,
    )
    assert r_flag.status_code == 202, r_flag.text
    body = r_flag.json()
    assert body["pendingReview"] is True
    assert body["status"] == "PENDING_REVIEW"
    eid = body["experience"]["id"]

    # Not visible publicly before approval
    assert client.get(f"/api/study/experiences/{eid}", headers=hb).status_code == 404
    pub_list = client.get("/api/study/experiences", headers=hb).json()["experiences"]
    assert all(x["id"] != eid for x in pub_list)

    # Admin sees it in pending queue
    pend = client.get("/api/admin/study-experiences/pending", headers=hadm)
    assert pend.status_code == 200
    assert any(x["id"] == eid for x in pend.json()["experiences"])

    # Admin approves it -> becomes publicly visible
    app_r = client.patch(
        f"/api/admin/study-experiences/{eid}/moderate",
        json={"status": "PUBLISHED", "reason": "False positive"},
        headers=hadm,
    )
    assert app_r.status_code == 200
    assert app_r.json()["experience"]["moderationStatus"] == "PUBLISHED"
    assert client.get(f"/api/study/experiences/{eid}", headers=hb).status_code == 200

    # Duplicate approval is idempotent (unchanged: True)
    dup = client.patch(
        f"/api/admin/study-experiences/{eid}/moderate",
        json={"status": "PUBLISHED", "reason": "Duplicate click"},
        headers=hadm,
    )
    assert dup.status_code == 200 and dup.json()["unchanged"] is True

    # Flagged reply enters PENDING_REVIEW and is hidden until approved
    r_rep_flag = client.post(
        f"/api/study/experiences/{eid}/replies",
        json={"content": "Reply with badwordxyz"},
        headers=hb,
    )
    assert r_rep_flag.status_code == 202
    assert r_rep_flag.json()["pendingReview"] is True
    rid = r_rep_flag.json()["reply"]["id"]
    rep_list = client.get(f"/api/study/experiences/{eid}/replies", headers=ha).json()["replies"]
    assert all(x["id"] != rid for x in rep_list)


def test_a07_a08_pagination_search_and_reply_visibility(ctx):
    sf, client = ctx
    _ua, ha, _ = _make_user(sf, UserRole.STUDENT, "pgs")
    _adm, hadm, _ = _make_user(sf, UserRole.ADMIN, "pgadm")

    # Seed 35 experiences including Telugu Unicode text beyond page 1
    db = sf()
    same_ts = datetime(2026, 12, 1, 10, 0, 0, tzinfo=timezone.utc)
    try:
        for i in range(35):
            db.add(
                StudyExperience(
                    id=f"exp-{i:03d}",
                    authorId=_ua,
                    category="Placements" if i % 2 == 0 else "Lab Viva",
                    title=f"Experience {i:02d}" + (" తెలుగు గైడ్" if i == 0 else ""),
                    topic="DSA" if i == 0 else "General",
                    content=f"Detailed notes for record {i:02d}" + (" unique_deep_token_42" if i == 0 else ""),
                    isAnonymous=(i % 3 == 0),
                    moderationStatus=ModerationStatus.PUBLISHED,
                    createdAt=same_ts,
                    updatedAt=same_ts,
                )
            )
        db.commit()
    finally:
        db.close()

    # Walk all pages with limit=10 -> exactly 35 unique IDs, no duplicates, no cursor loops
    collected = []
    cursor = None
    for _ in range(10):
        params = {"limit": 10}
        if cursor:
            params["beforeCreatedAt"] = cursor["beforeCreatedAt"]
            params["beforeId"] = cursor["beforeId"]
        res = client.get("/api/study/experiences", params=params, headers=ha)
        assert res.status_code == 200
        data = res.json()
        collected.extend(x["id"] for x in data["experiences"])
        if not data["hasMore"]:
            break
        cursor = data["nextCursor"]
    assert len(collected) == 35
    assert len(set(collected)) == 35

    # Server-side search finds record beyond page 1 (including Telugu text)
    s1 = client.get("/api/study/experiences?q=unique_deep_token_42", headers=ha).json()["experiences"]
    assert len(s1) == 1 and s1[0]["id"] == "exp-000"
    s2 = client.get("/api/study/experiences?q=తెలుగు", headers=ha).json()["experiences"]
    assert len(s2) == 1 and s2[0]["id"] == "exp-000"

    # Invalid / incomplete cursor rejected
    assert client.get("/api/study/experiences?beforeCreatedAt=not-a-date&beforeId=x", headers=ha).status_code == 400
    assert client.get("/api/study/experiences?beforeCreatedAt=2026-12-01T10:00:00Z", headers=ha).status_code == 400

    # Reply pagination & parent visibility after removal
    for j in range(5):
        rr = client.post("/api/study/experiences/exp-001/replies", json={"content": f"Reply {j}"}, headers=ha)
        assert rr.status_code == 201
    rp1 = client.get("/api/study/experiences/exp-001/replies?limit=2", headers=ha).json()
    assert len(rp1["replies"]) == 2 and rp1["hasMore"] is True and rp1["totalCount"] == 5
    ac = rp1["nextCursor"]
    rp2 = client.get(
        f"/api/study/experiences/exp-001/replies?limit=2&afterCreatedAt={ac['afterCreatedAt']}&afterId={ac['afterId']}",
        headers=ha,
    ).json()
    assert len(rp2["replies"]) == 2
    assert {r["id"] for r in rp1["replies"]}.isdisjoint({r["id"] for r in rp2["replies"]})

    # Hide parent -> reading replies returns 404
    client.patch("/api/admin/study-experiences/exp-001/moderate", json={"status": "REMOVED"}, headers=hadm)
    assert client.get("/api/study/experiences/exp-001/replies", headers=ha).status_code == 404


def test_a12_no_db_transaction_open_during_realtime_emit(ctx):
    sf, client = ctx
    _ua, ha, _ = _make_user(sf, UserRole.STUDENT, "conn")

    events_seen = []

    def _fake_emit(event_name, payload, rooms=None):
        events_seen.append(event_name)
        return None

    with patch("app.api.routes.study.emit_realtime_sync", side_effect=_fake_emit):
        r1 = client.post(
            "/api/study/experiences",
            json={"category": "Exam Prep", "title": "Conn Hold Test", "content": "Checking DB release"},
            headers=ha,
        )
        assert r1.status_code == 201
        eid = r1.json()["experience"]["id"]
        assert client.post(f"/api/study/experiences/{eid}/like", headers=ha).status_code == 200
        rr = client.post(f"/api/study/experiences/{eid}/replies", json={"content": "Reply check"}, headers=ha)
        assert rr.status_code == 201
        rid = rr.json()["reply"]["id"]
        assert client.delete(f"/api/study/experiences/{eid}/replies/{rid}", headers=ha).status_code == 200
        assert client.delete(f"/api/study/experiences/{eid}", headers=ha).status_code == 200

    assert events_seen == [
        "study:experience_created",
        "study:experience_like_updated",
        "study:experience_reply_created",
        "study:experience_reply_deleted",
        "study:experience_deleted",
    ]


def test_a14_migration_0021_enum_labels_match_orm():
    from pathlib import Path
    from app.models.enums import ModerationStatus

    mig = Path(__file__).resolve().parents[1] / "alembic" / "versions" / "0021_study_experiences.py"
    text = mig.read_text(encoding="utf-8")
    for member in ModerationStatus:
        assert f'"{member.value}"' in text
    assert '"PENDING",' not in text
    assert '"FLAGGED"' not in text
