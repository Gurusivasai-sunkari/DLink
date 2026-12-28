"""PERFORMANCE-06 regression tests: finalized disciplinary policy, exact feed cache
engagement delta parity, PostView idempotency, and idle disconnect config.
"""
from __future__ import annotations

import uuid
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.main import fastapi_app
from app.models import (
    AuditLog,
    Bookmark,
    Comment,
    ModerationLog,
    ModerationStatus,
    Notification,
    PinkSlip,
    Post,
    PostReaction,
    PostView,
    Report,
    ReportStatus,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token
from app.services.feed_cache import (
    get_or_load_global_for_you_pool_with_deltas,
    invalidate_global_for_you_pool,
    record_pool_engagement_delta,
    reset_global_for_you_pool_stats,
)


@pytest.fixture()
def isolated_db(tmp_path):
    invalidate_global_for_you_pool()
    reset_global_for_you_pool_stats()
    db_file = tmp_path / "perf06.sqlite3"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    session = TestingSession()

    def _override():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()

    fastapi_app.dependency_overrides[get_db] = _override
    try:
        yield session
    finally:
        session.close()
        fastapi_app.dependency_overrides.pop(get_db, None)
        invalidate_global_for_you_pool()
        engine.dispose()


def _make_user(db, uid: str, role: UserRole = UserRole.STUDENT, **kw) -> User:
    u = User(
        id=uid,
        email=f"{uid}@test.local",
        collegeEmail=f"{uid}@srmap.edu.in",
        registrationNumber=f"AP23{uid.upper()}",
        displayName=f"User {uid}",
        handle=f"@{uid}",
        role=role,
        department="CSE",
        semester="Sem 5",
        year="3 Year",
        interests=["campus"],
        onboardingCompleted=True,
        isSuspended=False,
        tokenVersion=0,
        strikeCount=0,
        **kw,
    )
    db.add(u)
    return u


def _hdr(u: User) -> dict[str, str]:
    return {"Authorization": f"Bearer {sign_auth_token(u.id, u.role)}"}


def _make_post(db, pid: str, author_id: str, *, anon: bool = False, status: ModerationStatus = ModerationStatus.PUBLISHED) -> Post:
    p = Post(
        id=pid,
        authorId=author_id,
        category="General",
        content=f"Content for {pid}",
        isAnonymous=anon,
        isSharedToCampus=True,
        moderationStatus=status,
        isArchived=False,
        tags=["campus"],
    )
    db.add(p)
    return p


def _make_ml_log(db, lid: str, post_id: str, author_id: str) -> ModerationLog:
    ml = ModerationLog(
        id=lid,
        contentId=post_id,
        contentType="post",
        authorId=author_id,
        rawText="flagged content",
        mlScore=0.92,
        source="ml",
        matchedTerms=[],
        adminDecision="pending",
    )
    db.add(ml)
    return ml


def test_feed_cache_engagement_delta_exact_self_exclusion_parity(isolated_db):
    """cached_total + delta - live_own MUST equal live self-excluded total (no -1 drift)."""
    invalidate_global_for_you_pool()
    # Snapshot at t0: post p1 has 10 reactions, 2 comments, 1 bookmark (none by viewer A).
    _, rmap, cmap, bmap, deltas = get_or_load_global_for_you_pool_with_deltas(
        isolated_db,
        lambda: ([{"id": "p1"}], {"p1": 10}, {"p1": 2}, {"p1": 1}),
    )
    assert deltas == {}

    # Viewer A adds a reaction at t1.
    record_pool_engagement_delta(isolated_db, "p1", "r", 1)
    # Viewer A adds a comment and removes a bookmark.
    record_pool_engagement_delta(isolated_db, "p1", "c", 1)
    record_pool_engagement_delta(isolated_db, "p1", "b", -1)

    _, r2, c2, b2, d2 = get_or_load_global_for_you_pool_with_deltas(
        isolated_db,
        lambda: pytest.fail("Should hit fresh cache with deltas, not reload"),
    )
    # Viewer A's live own: r=1, c=1, b=0.
    eff_r_viewer_a = max(0, r2["p1"] + d2.get("r:p1", 0) - 1)
    eff_c_viewer_a = max(0, c2["p1"] + d2.get("c:p1", 0) - 1)
    eff_b_viewer_a = max(0, b2["p1"] + d2.get("b:p1", 0) - 0)
    assert eff_r_viewer_a == 10, f"Expected exact self-excluded 10, got {eff_r_viewer_a}"
    assert eff_c_viewer_a == 2, f"Expected exact self-excluded 2, got {eff_c_viewer_a}"
    assert eff_b_viewer_a == 0, f"Expected exact self-excluded 0, got {eff_b_viewer_a}"

    # Viewer B (live own: r=0, c=0, b=0) sees the updated total 11, 3, 0.
    assert max(0, r2["p1"] + d2.get("r:p1", 0)) == 11
    assert max(0, c2["p1"] + d2.get("c:p1", 0)) == 3
    assert max(0, b2["p1"] + d2.get("b:p1", 0)) == 0

    # Viewer A removes reaction: delta returns to 0.
    record_pool_engagement_delta(isolated_db, "p1", "r", -1)
    _, _, _, _, d3 = get_or_load_global_for_you_pool_with_deltas(
        isolated_db,
        lambda: pytest.fail("Should still hit fresh cache"),
    )
    assert d3.get("r:p1", 0) == 0


def test_ml_removed_strike_progressive_pink_slips_and_never_auto_suspends(isolated_db):
    """Owner policy: 1st -> Pink Slip #1, 2nd -> #2, 3rd -> #3 + Super Admin escalation, NEVER auto-suspend."""
    student = _make_user(isolated_db, "stu1")
    admin = _make_user(isolated_db, "adm1", role=UserRole.ADMIN)
    sa = _make_user(isolated_db, "sa1", role=UserRole.SUPER_ADMIN)
    for i in (1, 2, 3):
        _make_post(isolated_db, f"p_ml_{i}", student.id, anon=(i == 2), status=ModerationStatus.PENDING_REVIEW)
        _make_ml_log(isolated_db, f"ml_{i}", f"p_ml_{i}", student.id)
    isolated_db.commit()

    client = TestClient(fastapi_app)

    # Violation #1 -> Pink Slip #1
    r1 = client.post(
        "/api/admin/moderation/ml-logs/ml_1/decision",
        headers=_hdr(admin),
        json={"decision": "removed_strike", "reason": "First policy violation"},
    )
    assert r1.status_code == 200, r1.text
    j1 = r1.json()
    assert j1["contentRemoved"] is True
    assert j1["pinkSlip"]["slipNumber"] == 1
    assert j1["escalatedToSuperAdmin"] is False

    # Repeated decision -> 409 Conflict
    r1_dup = client.post(
        "/api/admin/moderation/ml-logs/ml_1/decision",
        headers=_hdr(admin),
        json={"decision": "removed_strike", "reason": "Duplicate decision"},
    )
    assert r1_dup.status_code == 409

    # Violation #2 (anonymous post) -> Pink Slip #2
    r2 = client.post(
        "/api/admin/moderation/ml-logs/ml_2/decision",
        headers=_hdr(admin),
        json={"decision": "removed_strike", "reason": "Second policy violation"},
    )
    assert r2.status_code == 200, r2.text
    j2 = r2.json()
    assert j2["pinkSlip"]["slipNumber"] == 2
    assert j2["escalatedToSuperAdmin"] is False

    # Violation #3 -> Pink Slip #3 + Super Admin escalation, NEVER auto-suspended
    r3 = client.post(
        "/api/admin/moderation/ml-logs/ml_3/decision",
        headers=_hdr(admin),
        json={"decision": "removed_strike", "reason": "Third policy violation"},
    )
    assert r3.status_code == 200, r3.text
    j3 = r3.json()
    assert j3["pinkSlip"]["slipNumber"] == 3
    assert j3["escalatedToSuperAdmin"] is True

    isolated_db.expire_all()
    stu_after = isolated_db.query(User).filter(User.id == student.id).one()
    assert stu_after.strikeCount == 3
    assert stu_after.isSuspended is False, "System must NEVER auto-suspend a student"

    sa_escalations = (
        isolated_db.query(Notification)
        .filter(Notification.userId == sa.id, Notification.category == "moderation_escalation")
        .all()
    )
    assert len(sa_escalations) == 1

    # Admin CANNOT suspend; only Super Admin can explicitly suspend.
    adm_susp = client.patch(
        f"/api/admin/students/{student.id}/suspend",
        headers=_hdr(admin),
        json={"suspend": True, "reason": "Attempting admin suspend"},
    )
    assert adm_susp.status_code == 403

    sa_susp = client.patch(
        f"/api/admin/students/{student.id}/suspend",
        headers=_hdr(sa),
        json={"suspend": True, "reason": "Manual Super Admin suspension after 3 slips"},
    )
    assert sa_susp.status_code == 200, sa_susp.text
    assert sa_susp.json()["user"]["isSuspended"] is True


def test_duplicate_report_and_ml_flag_do_not_double_penalize(isolated_db):
    """A user report and an ML flag for the same post must issue at most ONE Pink Slip."""
    student = _make_user(isolated_db, "stu2")
    reporter = _make_user(isolated_db, "rep2")
    admin = _make_user(isolated_db, "adm2", role=UserRole.ADMIN)
    post = _make_post(isolated_db, "p_dup", student.id)
    _make_ml_log(isolated_db, "ml_dup", post.id, student.id)
    rep = Report(
        id="rep_dup",
        reporterId=reporter.id,
        reportedUserId=student.id,
        targetType="Post",
        targetId=post.id,
        snippet="reported snippet",
        reason="Harassment",
        status=ReportStatus.PENDING,
    )
    isolated_db.add(rep)
    isolated_db.commit()

    client = TestClient(fastapi_app)
    r_rep = client.post(
        "/api/admin/reports/rep_dup/moderate",
        headers=_hdr(admin),
        json={"action": "DELETE_AND_PINK_SLIP", "reason": "Violates campus guidelines"},
    )
    assert r_rep.status_code == 200, r_rep.text
    assert r_rep.json()["pinkSlip"]["slipNumber"] == 1

    r_ml = client.post(
        "/api/admin/moderation/ml-logs/ml_dup/decision",
        headers=_hdr(admin),
        json={"decision": "removed_strike", "reason": "ML flag on same post"},
    )
    assert r_ml.status_code == 200, r_ml.text
    assert r_ml.json()["pinkSlip"] is None
    assert r_ml.json()["slipDuplicateSkipped"] is True

    isolated_db.expire_all()
    slips = isolated_db.query(PinkSlip).filter(PinkSlip.userId == student.id).all()
    assert len(slips) == 1


def test_report_remove_without_strike_issues_zero_pink_slips(isolated_db):
    """Remove (DELETE_CONTENT) removes the post without issuing any Pink Slip."""
    student = _make_user(isolated_db, "stu3")
    reporter = _make_user(isolated_db, "rep3")
    admin = _make_user(isolated_db, "adm3", role=UserRole.ADMIN)
    post = _make_post(isolated_db, "p_nostrike", student.id)
    rep = Report(
        id="rep_ns",
        reporterId=reporter.id,
        reportedUserId=student.id,
        targetType="Post",
        targetId=post.id,
        snippet="reported spam snippet",
        reason="Off-topic spam",
        status=ReportStatus.PENDING,
    )
    isolated_db.add(rep)
    isolated_db.commit()

    client = TestClient(fastapi_app)
    resp = client.post(
        "/api/admin/reports/rep_ns/moderate",
        headers=_hdr(admin),
        json={"action": "DELETE_CONTENT", "reason": "Off-topic removal"},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["contentDeleted"] is True
    assert resp.json()["pinkSlip"] is None
    assert isolated_db.query(PinkSlip).filter(PinkSlip.userId == student.id).count() == 0


def test_moderator_cannot_resolve_ml_or_suspend(isolated_db):
    """MODERATOR and COMMUNITY_MODERATOR cannot resolve ML flags or suspend users."""
    student = _make_user(isolated_db, "stu4")
    mod = _make_user(isolated_db, "mod4", role=UserRole.MODERATOR)
    cmod = _make_user(isolated_db, "cmod4", role=UserRole.COMMUNITY_MODERATOR)
    post = _make_post(isolated_db, "p_mod", student.id, status=ModerationStatus.PENDING_REVIEW)
    _make_ml_log(isolated_db, "ml_mod", post.id, student.id)
    isolated_db.commit()

    client = TestClient(fastapi_app)
    for actor in (mod, cmod):
        r1 = client.post(
            "/api/admin/moderation/ml-logs/ml_mod/decision",
            headers=_hdr(actor),
            json={"decision": "removed_strike", "reason": "Unauthorized attempt"},
        )
        assert r1.status_code == 403
        r2 = client.patch(
            f"/api/admin/students/{student.id}/suspend",
            headers=_hdr(actor),
            json={"suspend": True, "reason": "Unauthorized suspend"},
        )
        assert r2.status_code == 403


def test_post_view_idempotent_single_row(isolated_db):
    """Repeated post detail views create exactly one PostView row per (user, post)."""
    author = _make_user(isolated_db, "auth_v")
    viewer = _make_user(isolated_db, "view_v")
    post = _make_post(isolated_db, "p_view", author.id)
    isolated_db.commit()

    client = TestClient(fastapi_app)
    for _ in range(3):
        r = client.get(f"/api/posts/{post.id}?recordView=true", headers=_hdr(viewer))
        assert r.status_code == 200
    assert isolated_db.query(PostView).filter(PostView.userId == viewer.id, PostView.postId == post.id).count() == 1


def test_auth_idle_disconnect_config_default():
    assert get_settings().auth_idle_disconnect_seconds == 0
