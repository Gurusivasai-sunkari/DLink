"""Permanent regression tests for bounded comment pagination & lightweight post state (FINAL-HOTFIX-06)."""
from __future__ import annotations

import os
import uuid

os.environ.setdefault("ENVIRONMENT", "test")
os.environ.setdefault("JWT_SECRET", "test_hotfix06_jwt_secret_minimum_32_characters_long_012345")
os.environ.setdefault("DATABASE_URL", "sqlite://")

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base, get_db
from app.main import fastapi_app
from app.models import Comment, ModerationStatus, Post, PostReaction, User, UserRole, UserSession
from app.security.jwt import sign_auth_token


def _build_env():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )
    Base.metadata.create_all(engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    db = SessionLocal()

    user = User(
        id="u-pag-1",
        email="pag1@gmail.com",
        collegeEmail="pag1@srmap.edu.in",
        googleId="gid-pag-1",
        registrationNumber="AP24110099901",
        displayName="Pag Tester",
        handle="pag_tester",
        department="CSE",
        semester="4",
        year="2",
        role=UserRole.STUDENT,
        onboardingCompleted=True,
        tokenVersion=1,
    )
    sess = UserSession(id="s-pag-1", userId=user.id)
    from datetime import datetime, timedelta, timezone
    sess.expiresAt = datetime.now(timezone.utc) + timedelta(days=1)
    db.add_all([user, sess])
    db.flush()

    post = Post(
        id=f"p-pag-{uuid.uuid4().hex[:8]}",
        category="campus",
        isAnonymous=False,
        authorId=user.id,
        title="Pagination Test Post",
        content="Testing bounded keyset pagination.",
        imageUrls=[],
        tags=[],
        isAnnouncement=False,
        moderationStatus=ModerationStatus.PUBLISHED,
        isArchived=False,
        isSharedToCampus=True,
    )
    db.add(post)
    db.flush()

    base_ts = datetime.now(timezone.utc) - timedelta(minutes=60)
    top_ids = []
    for i in range(25):
        cid = f"c-top-{i:03d}"
        top_ids.append(cid)
        db.add(Comment(
            id=cid,
            postId=post.id,
            authorId=user.id,
            isAnonymous=(i == 0),
            content=f"Top comment {i}",
            moderationStatus=ModerationStatus.PUBLISHED,
            createdAt=base_ts + timedelta(seconds=i * 10),
        ))
    db.flush()
    for j in range(5):
        db.add(Comment(
            id=f"c-rep-{j:03d}",
            postId=post.id,
            parentId=top_ids[0],
            authorId=user.id,
            isAnonymous=(j == 0),
            content=f"Reply {j}",
            moderationStatus=ModerationStatus.PUBLISHED,
            createdAt=base_ts + timedelta(seconds=1000 + j * 10),
        ))
    db.add(PostReaction(id="rx-pag-1", postId=post.id, userId=user.id, type="like"))
    db.commit()

    def _override_db():
        s = SessionLocal()
        try:
            yield s
        finally:
            s.close()

    token = sign_auth_token(user.id, UserRole.STUDENT, token_version=1, session_id=sess.id)
    headers = {"Authorization": f"Bearer {token}"}
    fastapi_app.dependency_overrides[get_db] = _override_db
    return TestClient(fastapi_app, raise_server_exceptions=False), headers, post.id, top_ids[0], db, engine


def test_post_state_returns_lightweight_aggregates_without_comments():
    client, headers, post_id, _, db, engine = _build_env()
    try:
        r = client.get(f"/api/posts/{post_id}/state", headers=headers)
        assert r.status_code == 200
        body = r.json()
        assert body["id"] == post_id
        assert body["likes"] == 1
        assert body["myReaction"] == "like"
        assert body["commentCount"] == 30
        assert "comments" not in body
    finally:
        fastapi_app.dependency_overrides.clear()
        db.close()
        engine.dispose()


def test_bounded_comment_pagination_and_nested_replies():
    client, headers, post_id, first_parent, db, engine = _build_env()
    try:
        r1 = client.get(f"/api/posts/{post_id}?recordView=false&commentLimit=20&replyLimit=2", headers=headers)
        assert r1.status_code == 200
        p = r1.json()["post"]
        assert p["commentsPaginated"] is True
        assert len(p["comments"]) == 20
        assert p["commentCount"] == 30
        assert p["topLevelCommentCount"] == 25
        assert p["replyCount"] == 5
        assert p["hasMoreComments"] is True
        assert p["nextCommentCursor"]
        assert p["comments"][0]["isAnonymous"] is True
        assert p["comments"][0]["author"] is None
        assert len(p["comments"][0]["replies"]) == 2
        assert p["comments"][0]["hasMoreReplies"] is True
        assert p["comments"][0]["replyCount"] == 5

        r2 = client.get(f"/api/posts/{post_id}/comments?limit=20&cursor={p['nextCommentCursor']}", headers=headers)
        assert r2.status_code == 200
        page2 = r2.json()
        assert len(page2["comments"]) == 5
        assert page2["hasMoreComments"] is False
        assert {c["id"] for c in p["comments"]}.isdisjoint({c["id"] for c in page2["comments"]})

        rr = client.get(
            f"/api/posts/{post_id}/comments?parentId={first_parent}&limit=10&cursor={p['comments'][0]['nextReplyCursor']}",
            headers=headers,
        )
        assert rr.status_code == 200
        rep_data = rr.json()
        assert len(rep_data["replies"]) == 3
        assert rep_data["hasMoreReplies"] is False
        assert rep_data["replyCount"] == 5

        bad = client.get(f"/api/posts/{post_id}/comments?cursor=invalid-cursor", headers=headers)
        assert bad.status_code == 400

        # Target-specific state works for deep comments beyond page 1 (comment #24)
        deep_r = client.get(f"/api/posts/{post_id}/comments/c-top-024/state", headers=headers)
        assert deep_r.status_code == 200
        deep_body = deep_r.json()
        assert deep_body["exists"] is True
        assert deep_body["id"] == "c-top-024"
        assert deep_body["likedByMe"] is False
        assert deep_body["likes"] == 0

        # Anonymous comment privacy preserved on /state
        anon_r = client.get(f"/api/posts/{post_id}/comments/c-top-000/state", headers=headers)
        assert anon_r.status_code == 200
        assert anon_r.json()["isAnonymous"] is True
        assert "author" not in anon_r.json()

        # Nonexistent / wrong-post comment returns 404 (never falsely reports likedByMe=false)
        miss_r = client.get(f"/api/posts/{post_id}/comments/c-does-not-exist/state", headers=headers)
        assert miss_r.status_code == 404
    finally:
        fastapi_app.dependency_overrides.clear()
        db.close()
        engine.dispose()
