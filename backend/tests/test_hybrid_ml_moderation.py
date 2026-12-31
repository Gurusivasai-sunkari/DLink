"""Tests for hybrid Aho-Corasick trie + TF-IDF/LogReg ML moderation."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

import numpy as np
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from app.api.routes.admin import (
    MlModerationDecisionRequest,
    decide_ml_moderation_log,
    list_ml_moderation_logs,
)
from app.database.session import Base
from app.models import (
    AuditLog,
    ModerationKeyword,
    ModerationLog,
    ModerationStatus,
    Notification,
    Post,
    User,
    UserRole,
)
from app.moderation.pipeline import (
    HybridModerationClassifier,
    invalidate_moderation_keyword_cache,
)
from app.security.jwt import AuthPayload
from app.services.notifications import notify_admins_on_ml_flag, record_moderation_flag


class _FakePipeline:
    """Minimal scikit-learn Pipeline stand-in for deterministic threshold tests."""

    def __init__(self, prob_flag: float):
        self._prob_flag = prob_flag
        self.named_steps = {}

    def predict_proba(self, texts):
        return np.array([[1.0 - self._prob_flag, self._prob_flag] for _ in texts])


@pytest.fixture()
def db_session() -> Session:
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    SessionLocal = sessionmaker(bind=engine, autocommit=False, autoflush=False)
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


def _seed_users(db: Session) -> tuple[User, User, User]:
    student = User(
        id="stu-1",
        displayName="Aarav Student",
        handle="aarav",
        email="aarav@srmap.edu.in",
        role=UserRole.STUDENT,
        onboardingCompleted=True,
    )
    admin = User(
        id="adm-1",
        displayName="Campus Admin",
        handle="campus_admin",
        email="admin@srmap.edu.in",
        role=UserRole.ADMIN,
        onboardingCompleted=True,
    )
    super_admin = User(
        id="sup-1",
        displayName="Super Admin",
        handle="super_admin",
        email="super@srmap.edu.in",
        role=UserRole.SUPER_ADMIN,
        onboardingCompleted=True,
    )
    db.add_all([student, admin, super_admin])
    db.commit()
    return student, admin, super_admin


def test_clean_ml_below_threshold_publishes_unflagged(db_session: Session):
    clf = HybridModerationClassifier(model_path=Path("nonexistent_model.joblib"))
    clf._model_load_attempted = True
    clf._model = _FakePipeline(0.20)

    decision = clf.evaluate(db_session, "Great lecture on algorithms today!", "post")
    assert decision.status == ModerationStatus.PUBLISHED
    assert decision.flagged is False
    assert decision.high_risk is False
    assert decision.source is None
    assert decision.ml_score == pytest.approx(0.20, abs=1e-4)


def test_ml_flag_threshold_between_045_and_079(db_session: Session):
    clf = HybridModerationClassifier(model_path=Path("nonexistent_model.joblib"))
    clf._model_load_attempted = True
    clf._model = _FakePipeline(0.74)

    decision = clf.evaluate(db_session, "borderline toxic message", "post")
    assert decision.status == ModerationStatus.PENDING_REVIEW  # Review before publication
    assert decision.flagged is True
    assert decision.high_risk is False
    assert decision.source == "ml"
    assert decision.ml_score == pytest.approx(0.74, abs=1e-4)


def test_ml_high_risk_threshold_ge_080(db_session: Session):
    clf = HybridModerationClassifier(model_path=Path("nonexistent_model.joblib"))
    clf._model_load_attempted = True
    clf._model = _FakePipeline(0.91)

    decision = clf.evaluate(db_session, "severe abusive message", "post")
    assert decision.status == ModerationStatus.PENDING_REVIEW  # Review before publication
    assert decision.flagged is True
    assert decision.high_risk is True
    assert decision.source == "ml"
    assert decision.ml_score == pytest.approx(0.91, abs=1e-4)


def test_hybrid_source_when_trie_and_ml_both_match(db_session: Session):
    db_session.add(
        ModerationKeyword(
            word="badword",
            severity="HIGH",
            category="harassment",
            source="ADMIN",
            isEnabled=True,
        )
    )
    db_session.commit()
    invalidate_moderation_keyword_cache()

    clf = HybridModerationClassifier(model_path=Path("nonexistent_model.joblib"))
    clf._model_load_attempted = True
    clf._model = _FakePipeline(0.75)

    decision = clf.evaluate(db_session, "this contains b@dword inside", "post")
    assert decision.status == ModerationStatus.PENDING_REVIEW
    assert decision.flagged is True
    assert decision.source == "hybrid"
    assert "badword" in decision.matched_terms


def test_missing_joblib_falls_back_cleanly_to_trie_only(db_session: Session, caplog):
    db_session.add(
        ModerationKeyword(
            word="customslur",
            severity="HIGH",
            category="harassment",
            source="ADMIN",
            isEnabled=True,
        )
    )
    db_session.commit()
    invalidate_moderation_keyword_cache()

    clf = HybridModerationClassifier(model_path=Path("backend/ml/does_not_exist_12345.joblib"))
    with caplog.at_level("WARNING"):
        decision = clf.evaluate(db_session, "avoid customslur please", "post")

    assert decision.status == ModerationStatus.PENDING_REVIEW
    assert decision.flagged is True
    assert decision.source == "trie"
    assert decision.ml_score == 0.0
    assert "customslur" in decision.matched_terms
    assert any("falling back to trie-only" in rec.message for rec in caplog.records)


def test_flagged_post_notifies_admins_and_records_log(db_session: Session):
    student, admin, super_admin = _seed_users(db_session)
    post = Post(
        id="post-ml-1",
        authorId=student.id,
        category="opinion",
        content="somewhat offensive text",
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    db_session.add(post)
    db_session.flush()

    clf = HybridModerationClassifier(model_path=Path("nonexistent_model.joblib"))
    clf._model_load_attempted = True
    clf._model = _FakePipeline(0.72)
    decision = clf.evaluate(db_session, post.content, "post")

    log = record_moderation_flag(
        db_session,
        content_id=post.id,
        content_type="post",
        author_id=student.id,
        raw_text=post.content,
        decision=decision,
    )
    assert log is not None
    notified = notify_admins_on_ml_flag(db_session, log)
    db_session.commit()

    assert set(notified) == {admin.id, super_admin.id}
    admin_notifs = db_session.query(Notification).filter(Notification.userId == admin.id).all()
    assert len(admin_notifs) == 1
    assert "ML: 72%" in admin_notifs[0].title


def test_admin_approve_and_remove_strike_persist_and_track_author_history(db_session: Session):
    student, admin, _super_admin = _seed_users(db_session)
    student_id, admin_id = student.id, admin.id
    admin_auth = AuthPayload(user_id=admin_id, role=UserRole.ADMIN)

    # Prior rejected log for student
    prior_post = Post(
        id="post-prior",
        authorId=student.id,
        category="opinion",
        content="old rejected bad post",
        moderationStatus=ModerationStatus.REMOVED,
    )
    prior_log = ModerationLog(
        id="log-prior",
        contentId=prior_post.id,
        contentType="post",
        authorId=student.id,
        rawText=prior_post.content,
        mlScore=0.88,
        source="ml",
        matchedTerms=["bad"],
        adminDecision="removed_strike",
        finalLabel=1,
        reviewedBy=admin.id,
        reviewedAt=datetime.now(timezone.utc),
    )

    # Pending post to be removed with strike
    bad_post = Post(
        id="post-bad",
        authorId=student.id,
        category="opinion",
        content="abusive post needing removal",
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    bad_log = ModerationLog(
        id="log-bad",
        contentId=bad_post.id,
        contentType="post",
        authorId=student.id,
        rawText=bad_post.content,
        mlScore=0.84,
        source="ml",
        matchedTerms=["abusive"],
        adminDecision="pending",
        finalLabel=None,
    )

    # Pending post to be approved/kept
    ok_post = Post(
        id="post-ok",
        authorId=student.id,
        category="opinion",
        content="heated but acceptable debate",
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    ok_log = ModerationLog(
        id="log-ok",
        contentId=ok_post.id,
        contentType="post",
        authorId=student.id,
        rawText=ok_post.content,
        mlScore=0.51,
        source="ml",
        matchedTerms=["heated"],
        adminDecision="pending",
        finalLabel=None,
    )

    db_session.add_all([prior_post, prior_log, bad_post, bad_log, ok_post, ok_log])
    db_session.commit()

    # Check queue returns accurate prior rejection count & history before deciding
    queue_res = list_ml_moderation_logs(
        decision_filter="pending",
        min_score=0.0,
        source_filter=None,
        limit=100,
        auth=admin_auth,
        db=db_session,
    )
    by_id = {row["id"]: row for row in queue_res["logs"]}
    assert by_id["log-bad"]["authorRejectionCount"] == 1
    assert len(by_id["log-bad"]["authorRejectedHistory"]) == 1
    assert by_id["log-bad"]["authorRejectedHistory"][0]["rawText"] == "old rejected bad post"

    # Admin approves ok_log -> keeps post live & finalLabel=0
    res_approve = decide_ml_moderation_log(
        "log-ok",
        MlModerationDecisionRequest(decision="approved", reason="Valid campus debate"),
        auth=admin_auth,
        db=db_session,
    )
    assert res_approve["contentRemoved"] is False
    ok_log = db_session.query(ModerationLog).filter(ModerationLog.id == "log-ok").one()
    ok_post = db_session.query(Post).filter(Post.id == "post-ok").one()
    assert ok_log.adminDecision == "approved"
    assert ok_log.finalLabel == 0
    assert ok_log.reviewedBy == admin_id
    assert ok_log.reviewedAt is not None
    assert ok_post.moderationStatus == ModerationStatus.PUBLISHED

    # Admin removes bad_log with strike -> hides post, notifies author, finalLabel=1
    with patch("app.api.routes.admin.emit_realtime_sync"), patch(
        "app.api.routes.admin._emit_created_notifications"
    ):
        res_remove = decide_ml_moderation_log(
            "log-bad",
            MlModerationDecisionRequest(decision="removed_strike", reason="Harassment"),
            auth=admin_auth,
            db=db_session,
        )
    assert res_remove["contentRemoved"] is True
    bad_log = db_session.query(ModerationLog).filter(ModerationLog.id == "log-bad").one()
    bad_post = db_session.query(Post).filter(Post.id == "post-bad").one()
    assert bad_log.adminDecision == "removed_strike"
    assert bad_log.finalLabel == 1
    assert bad_log.reviewedBy == admin_id
    assert bad_log.reviewedAt is not None
    assert bad_post.moderationStatus == ModerationStatus.REMOVED

    # Author received removal notification with snippet + Pink Slip #1 (finalized policy)
    author_notifs = db_session.query(Notification).filter(Notification.userId == student_id).all()
    assert len(author_notifs) == 2
    assert any("Pink Slip #1" in n.title for n in author_notifs)
    removal_notif = next(n for n in author_notifs if n.category == "moderation_removed")
    assert "abusive post needing removal" in removal_notif.body

    # Audit log entries persisted with finalLabel / adminDecision / reviewedBy / reviewedAt
    audits = db_session.query(AuditLog).all()
    assert {a.action for a in audits} >= {"ML_FLAG_APPROVED", "ML_FLAG_REMOVED_STRIKE"}


def test_real_trained_model_artifact_loads_and_scores():
    model_path = Path(__file__).resolve().parents[1] / "ml" / "moderation_model.joblib"
    assert model_path.exists(), "Expected backend/ml/moderation_model.joblib to be generated"
    clf = HybridModerationClassifier(model_path=model_path)
    model = clf._get_model()
    assert model is not None
    clean_p = float(model.predict_proba(["Happy birthday to my wonderful friend!"])[0][1])
    assert 0.0 <= clean_p <= 1.0
