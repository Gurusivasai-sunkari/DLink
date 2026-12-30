"""REVIEW-12A.2B.2 S08: Study Hub & Fun Zone SQL scaling, viral aggregation & lifecycle tests."""
from __future__ import annotations

import json
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base, get_db
from app.main import fastapi_app as app
from app.models import (
    CampusBattle,
    CampusBattleVote,
    CampusMeme,
    CampusMemeReaction,
    CreativeEntry,
    ModerationStatus,
    StudyDoubt,
    StudyNote,
    User,
    UserRole,
    UserSession,
)
from app.security.jwt import sign_auth_token
from app.services import fun_zone_lifecycle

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
    u1 = User(
        id="u_sf_1", registrationNumber="22SF001", email="sf1@gmail.com",
        displayName="SF Student", handle="sf_1", department="CSE", year="3rd",
        role=UserRole.STUDENT, onboardingCompleted=True,
    )
    db.add(u1)
    db.flush()
    sess = UserSession(id="sess_sf_1", userId=u1.id, expiresAt=now + timedelta(days=1))
    db.add(sess)
    db.commit()

    stmts: list[str] = []
    pool = {"checkouts": 0, "checkins": 0, "holdMs": 0.0, "_t": None}

    @event.listens_for(engine, "before_cursor_execute")
    def _before(conn, cursor, statement, params, ctx, many):
        stmts.append(statement.strip().splitlines()[0][:120])

    @event.listens_for(engine, "checkout")
    def _co(c, r, p):
        pool["checkouts"] += 1
        pool["_t"] = time.perf_counter()

    @event.listens_for(engine, "checkin")
    def _ci(c, r):
        pool["checkins"] += 1
        if pool["_t"] is not None:
            pool["holdMs"] += (time.perf_counter() - pool["_t"]) * 1000.0
            pool["_t"] = None

    def _override_db():
        s = SessionLocal()
        try:
            yield s
        finally:
            s.close()

    old_ov = dict(app.dependency_overrides)
    app.dependency_overrides[get_db] = _override_db
    client = TestClient(app)
    headers = {"Authorization": f"Bearer {sign_auth_token(u1.id, u1.role, session_id=sess.id)}"}

    def cleanup():
        app.dependency_overrides.clear()
        app.dependency_overrides.update(old_ov)
        db.close()
        engine.dispose()

    return client, db, u1, headers, stmts, pool, cleanup


def test_s02_s03_study_hub_constant_sql_scaling() -> None:
    """Study Hub /doubts and /notes MUST stay O(1) SQL across 1, 5, 20, and 50 items."""
    client, db, u1, headers, stmts, pool, cleanup = _setup()
    try:
        doubt_counts, note_counts, durations = {}, {}, {}
        created = 0
        for target in (1, 5, 20, 50):
            while created < target:
                db.add(StudyDoubt(id=f"d_{created:03d}", authorId=u1.id, subject="OS", department="CSE", semester="Sem 4", category="Concept", title=f"Doubt {created}", details="Details", isAnonymous=(created % 2 == 0)))
                db.add(StudyNote(id=f"sn_{created:03d}", uploaderId=u1.id, title=f"Note {created}", subject="OS", department="CSE", semester="Sem 4", description="Desc", fileType="PDF", previewText="Preview"))
                created += 1
            db.commit()

            stmts.clear(); pool.update(checkouts=0, checkins=0, holdMs=0.0)
            r_d = client.get("/api/study/doubts", headers=headers)
            assert r_d.status_code == 200
            assert len(r_d.json()["doubts"]) == target
            for d in r_d.json()["doubts"]:
                if d["isAnonymous"]:
                    assert d["author"] is None
            doubt_counts[target] = len(stmts)
            durations[f"doubts_{target}"] = round(pool["holdMs"], 3)
            assert pool["checkouts"] == 1 and pool["checkins"] == 1

            stmts.clear(); pool.update(checkouts=0, checkins=0, holdMs=0.0)
            r_n = client.get("/api/study/notes", headers=headers)
            assert r_n.status_code == 200
            assert len(r_n.json()["notes"]) == target
            note_counts[target] = len(stmts)
            durations[f"notes_{target}"] = round(pool["holdMs"], 3)
            assert pool["checkouts"] == 1 and pool["checkins"] == 1

        assert doubt_counts[50] == doubt_counts[20] == doubt_counts[5] == doubt_counts[1], doubt_counts
        assert note_counts[50] == note_counts[20] == note_counts[5] == note_counts[1], note_counts
        EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)
        with open(EVIDENCE_DIR / "REVIEW_12A2B2_CONNECTION_DURATION.json", "w", encoding="utf-8") as f:
            json.dump({"generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "studyHoldMs": durations, "doubtSql": doubt_counts, "noteSql": note_counts}, f, indent=2)
    finally:
        cleanup()


def test_s05_fun_zone_viral_meme_and_battle_constant_sql() -> None:
    """Fun Zone /memes, /battles, and /creative MUST stay O(1) SQL even with 1,000 votes/reactions."""
    client, db, u1, headers, stmts, pool, cleanup = _setup()
    try:
        db.add(CampusMeme(id="meme_viral", authorId=u1.id, tag="Campus", caption="Viral meme", isAnonymous=True, moderationStatus=ModerationStatus.PUBLISHED))
        db.add(CampusBattle(id="bat_viral", title="Tea vs Coffee", leftLabel="Tea", rightLabel="Coffee", isActive=True, status="live"))
        db.add(CreativeEntry(id="cr_1", authorId=u1.id, kind="poem", title="Poem", content="Hello", isAnonymous=True, moderationStatus=ModerationStatus.PUBLISHED))
        db.flush()
        # Seed 1,000 lightweight reactions and 1,000 lightweight votes using synthetic users
        bulk_users = [User(id=f"uv_{i}", registrationNumber=f"22UV{i:04d}", email=f"uv{i}@gmail.com", displayName=f"V{i}", handle=f"uv_{i}", department="CSE", year="1st", role=UserRole.STUDENT, onboardingCompleted=True) for i in range(1000)]
        db.bulk_save_objects(bulk_users)
        db.flush()
        db.bulk_save_objects([CampusMemeReaction(memeId="meme_viral", userId=f"uv_{i}", type="fire" if i % 2 == 0 else "laugh") for i in range(1000)])
        db.bulk_save_objects([CampusBattleVote(battleId="bat_viral", userId=f"uv_{i}", side="left" if i < 600 else "right") for i in range(1000)])
        db.commit()

        stmts.clear(); pool.update(checkouts=0, checkins=0, holdMs=0.0)
        r_m = client.get("/api/fun-zone/memes", headers=headers)
        assert r_m.status_code == 200
        m = r_m.json()["memes"][0]
        assert m["reactions"]["fire"] == 500 and m["reactions"]["laugh"] == 500
        assert m["authorLabel"] == "Anonymous Student"
        meme_sql = len(stmts)
        assert meme_sql <= 5, f"Expected <=5 SQL for viral meme, got {meme_sql}"

        stmts.clear(); pool.update(checkouts=0, checkins=0, holdMs=0.0)
        r_b = client.get("/api/fun-zone/battles", headers=headers)
        assert r_b.status_code == 200
        b = r_b.json()["battles"][0]
        assert b["left"]["votes"] == 600 and b["right"]["votes"] == 400
        battle_sql = len(stmts)
        assert battle_sql <= 5, f"Expected <=5 SQL for viral battle (auth + lifecycle + battles + GROUP BY), got {battle_sql}"

        stmts.clear(); pool.update(checkouts=0, checkins=0, holdMs=0.0)
        r_c = client.get("/api/fun-zone/creative", headers=headers)
        assert r_c.status_code == 200
        assert r_c.json()["entries"][0]["author"] is None
        creative_sql = len(stmts)
        assert creative_sql <= 5, f"Expected <=5 SQL for creative list, got {creative_sql}"
    finally:
        cleanup()


def test_s06_fun_zone_lifecycle_throttled_zero_sql_within_window() -> None:
    """Repeated sync_scheduled_fun_zone() calls inside the 15s throttle MUST issue 0 SQL."""
    _client, db, _u1, _headers, stmts, _pool, cleanup = _setup()
    try:
        fun_zone_lifecycle._last_sync_by_bind.clear()
        stmts.clear()
        fun_zone_lifecycle.sync_scheduled_fun_zone(db, force=False)
        first_sql = len(stmts)
        assert first_sql >= 1

        stmts.clear()
        fun_zone_lifecycle.sync_scheduled_fun_zone(db, force=False)
        second_sql = len(stmts)
        assert second_sql == 0, f"Expected 0 SQL inside 15s throttle window, got {second_sql}"
    finally:
        fun_zone_lifecycle._last_sync_by_bind.clear()
        cleanup()
