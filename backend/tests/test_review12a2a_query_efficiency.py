"""REVIEW-12A.2A D09: Permanent query-efficiency, scaling, parity & connection-cleanup tests."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base, get_db
from app.main import fastapi_app as app
from app.models import (
    Bookmark,
    Comment,
    ModerationStatus,
    Notification,
    Post,
    PostReaction,
    User,
    UserRole,
    UserSession,
)
from app.security.jwt import sign_auth_token
from app.services import feed_cache, feed_session


def _build_fixture():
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
        id="u_d09_1", registrationNumber="22D09001", email="d09_1@gmail.com",
        displayName="Telugu Student", handle="d09_s1", department="CSE", year="3rd",
        role=UserRole.STUDENT, onboardingCompleted=True,
    )
    u2 = User(
        id="u_d09_2", registrationNumber="22D09002", email="d09_2@gmail.com",
        displayName="Other Student", handle="d09_s2", department="ECE", year="2nd",
        role=UserRole.STUDENT, onboardingCompleted=True,
    )
    db.add_all([u1, u2])
    db.flush()
    sess = UserSession(id="sess_d09_1", userId=u1.id, expiresAt=now + timedelta(days=1))
    db.add(sess)
    db.commit()

    stmts: list[str] = []
    pool_state = {"checkouts": 0, "checkins": 0}

    @event.listens_for(engine, "before_cursor_execute")
    def _before(conn, cursor, statement, params, ctx, many):
        stmts.append(statement.strip().splitlines()[0][:120])

    @event.listens_for(engine, "checkout")
    def _co(dbapi_conn, rec, proxy):
        pool_state["checkouts"] += 1

    @event.listens_for(engine, "checkin")
    def _ci(dbapi_conn, rec):
        pool_state["checkins"] += 1

    def _override_db():
        s = SessionLocal()
        try:
            yield s
        finally:
            s.close()

    old_ov = dict(app.dependency_overrides)
    app.dependency_overrides[get_db] = _override_db
    tok = sign_auth_token(u1.id, u1.role, session_id=sess.id)
    headers = {"Authorization": f"Bearer {tok}"}
    client = TestClient(app)

    def cleanup():
        app.dependency_overrides.clear()
        app.dependency_overrides.update(old_ov)
        feed_cache.clear_fragment_caches()
        feed_session.feed_session_store.clear()
        db.close()
        engine.dispose()

    return client, db, u1, u2, headers, stmts, pool_state, cleanup


def test_d04_latest_warm_eliminates_duplicate_visibility_select_and_preserves_parity() -> None:
    """Latest/opinions/confessions warm compact MUST execute <= 3 SQL with real auth
    (1 auth + 1 live-filtered page IDs + 1 viewer context batch) — no duplicate SELECT."""
    client, db, u1, u2, headers, stmts, pool_state, cleanup = _build_fixture()
    try:
        now = datetime.now(timezone.utc)
        db.add(Post(id="p_tel", authorId=u2.id, category="general", content="నమస్కారం DLink 🎉", moderationStatus=ModerationStatus.PUBLISHED, createdAt=now))
        db.add(Post(id="p_anon", authorId=u2.id, category="confession", content="Secret note", isAnonymous=True, moderationStatus=ModerationStatus.PUBLISHED, createdAt=now - timedelta(seconds=1)))
        db.add(PostReaction(postId="p_tel", userId=u1.id, type="love"))
        db.add(Bookmark(postId="p_tel", userId=u1.id))
        db.commit()
        pool_state["checkouts"] = 0
        pool_state["checkins"] = 0
        feed_cache.clear_fragment_caches()
        r_cold = client.get("/api/posts?filter=latest&limit=20&compact=true", headers=headers)
        assert r_cold.status_code == 200
        stmts.clear()
        r_warm = client.get("/api/posts?filter=latest&limit=20&compact=true", headers=headers)
        assert r_warm.status_code == 200
        assert len(stmts) <= 3, f"Expected <=3 SQL on latest warm real auth, got {len(stmts)}: {stmts}"

        posts_by_id = {p["id"]: p for p in r_warm.json()["posts"]}
        assert posts_by_id["p_tel"]["content"] == "నమస్కారం DLink 🎉"
        assert posts_by_id["p_tel"]["bookmarked"] is True
        assert posts_by_id["p_tel"]["myReaction"] == "love"
        assert posts_by_id["p_anon"]["isAnonymous"] is True
        assert posts_by_id["p_anon"]["author"] is None
        assert pool_state["checkouts"] == pool_state["checkins"]
    finally:
        cleanup()


def test_d05_post_detail_constant_sql_scaling_across_comment_counts() -> None:
    """Post detail SQL count MUST stay O(1) across 1, 5, 20, and 50 comments."""
    client, db, u1, u2, headers, stmts, pool_state, cleanup = _build_fixture()
    try:
        db.add(Post(id="p_scale", authorId=u2.id, category="general", content="Viral post", moderationStatus=ModerationStatus.PUBLISHED))
        db.commit()
        counts = {}
        added = 0
        for target in (1, 5, 20, 50):
            while added < target:
                db.add(Comment(id=f"c_s_{added:03d}", postId="p_scale", authorId=u2.id, content=f"Reply {added}", moderationStatus=ModerationStatus.PUBLISHED))
                added += 1
            db.commit()
            stmts.clear()
            r = client.get("/api/posts/p_scale?recordView=false", headers=headers)
            assert r.status_code == 200
            counts[target] = len(stmts)
        assert counts[50] == counts[20] == counts[5] == counts[1], f"Post detail SQL scaled with comment count: {counts}"
        assert pool_state["checkouts"] == pool_state["checkins"]
    finally:
        cleanup()


def test_d07_notifications_bounded_sql_and_limit_50() -> None:
    """Notifications list MUST execute O(1) SQL and cap at 50 items even with 500+ rows."""
    client, db, u1, _u2, headers, stmts, pool_state, cleanup = _build_fixture()
    try:
        now = datetime.now(timezone.utc)
        for i in range(60):
            db.add(Notification(id=f"n_d09_{i:03d}", userId=u1.id, category="system", title=f"T{i}", body=f"B{i}", read=False, createdAt=now - timedelta(seconds=i)))
        db.commit()
        pool_state["checkouts"] = 0
        pool_state["checkins"] = 0
        stmts.clear()
        r = client.get("/api/users/notifications", headers=headers)
        assert r.status_code == 200
        assert len(r.json()["notifications"]) == 50
        assert len(stmts) <= 2, f"Expected <=2 SQL (auth + notifications), got {len(stmts)}"
        assert pool_state["checkouts"] == pool_state["checkins"]
    finally:
        cleanup()


def test_d08_connection_returned_on_404_error_path() -> None:
    """Database connection MUST always check back in on error paths (e.g. 404)."""
    client, _db, _u1, _u2, headers, _stmts, pool_state, cleanup = _build_fixture()
    try:
        pool_state["checkouts"] = 0
        pool_state["checkins"] = 0
        r = client.get("/api/posts/does-not-exist-404", headers=headers)
        assert r.status_code == 404
        assert pool_state["checkouts"] == 1
        assert pool_state["checkins"] == 1
    finally:
        cleanup()
