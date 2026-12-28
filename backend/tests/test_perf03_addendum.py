"""Regression tests for PERFORMANCE-03 Addendum A findings."""
from __future__ import annotations

import os
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database.session import Base, get_db
from app.main import fastapi_app
from app.models import ModerationLog, ModerationStatus, Post, User, UserRole
from app.security.jwt import sign_auth_token


@pytest.fixture()
def test_db(tmp_path):
    os.environ.setdefault("ENVIRONMENT", "test")
    db_file = tmp_path / "perf03_addendum.sqlite3"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    session = TestingSessionLocal()

    def _override_get_db():
        s = TestingSessionLocal()
        try:
            yield s
        finally:
            s.close()

    fastapi_app.dependency_overrides[get_db] = _override_get_db
    try:
        yield session
    finally:
        session.close()
        fastapi_app.dependency_overrides.pop(get_db, None)
        engine.dispose()


def _make_user(db, uid: str, role: UserRole = UserRole.STUDENT) -> User:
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
    )
    db.add(u)
    return u


def _auth(user: User) -> dict[str, str]:
    return {"Authorization": f"Bearer {sign_auth_token(user.id, user.role)}"}


def test_archive_and_restore_emit_post_archived_and_support_explicit_state(test_db):
    author = _make_user(test_db, "p3a_arch_auth")
    post = Post(
        id="p3a-arch-post",
        authorId=author.id,
        category="campus_voice",
        content="Archive realtime test",
        moderationStatus=ModerationStatus.PUBLISHED,
        isArchived=False,
    )
    test_db.add(post)
    test_db.commit()

    client = TestClient(fastapi_app)
    emits: list[tuple[str, dict, list[str] | None]] = []
    with patch("app.api.routes.posts.emit_realtime_sync", side_effect=lambda ev, pl, rooms=None: emits.append((ev, pl, rooms))):
        r1 = client.patch(f"/api/posts/{post.id}/archive?isArchived=true", headers=_auth(author))
        # Repeating same desired state is idempotent (no duplicate broadcast)
        r_dup = client.patch(f"/api/posts/{post.id}/archive?isArchived=true", headers=_auth(author))
        r2 = client.patch(f"/api/posts/{post.id}/archive?isArchived=false", headers=_auth(author))

    assert r1.status_code == 200 and r1.json()["isArchived"] is True
    assert r_dup.status_code == 200 and r_dup.json()["isArchived"] is True
    assert r2.status_code == 200 and r2.json()["isArchived"] is False
    arch_emits = [e for e in emits if e[0] == "post:archived"]
    assert len(arch_emits) == 2
    assert arch_emits[0][1]["isArchived"] is True
    assert arch_emits[1][1]["isArchived"] is False
    assert arch_emits[1][1]["version"] > arch_emits[0][1]["version"]
    assert f"user:{author.id}" in (arch_emits[0][2] or [])


def test_approved_anonymous_post_sends_private_owner_event_only_to_author(test_db):
    author = _make_user(test_db, "p3a_anon_auth")
    admin = _make_user(test_db, "p3a_anon_adm", role=UserRole.ADMIN)
    post = Post(
        id="p3a-anon-post",
        authorId=author.id,
        category="confession",
        isAnonymous=True,
        content="Anonymous confession pending review",
        moderationStatus=ModerationStatus.PENDING_REVIEW,
    )
    test_db.add(post)
    log = ModerationLog(
        id="p3a-anon-log",
        contentId=post.id,
        contentType="post",
        authorId=author.id,
        rawText=post.content,
        mlScore=0.72,
        source="ml",
        adminDecision="pending",
    )
    test_db.add(log)
    test_db.commit()

    client = TestClient(fastapi_app)
    emits: list[tuple[str, dict, list[str] | None]] = []
    with patch("app.api.routes.admin.emit_realtime_sync", side_effect=lambda ev, pl, rooms=None: emits.append((ev, pl, rooms))):
        r = client.post(
            f"/api/admin/moderation/ml-logs/{log.id}/decision",
            json={"decision": "approved", "reason": "Benign confession"},
            headers=_auth(admin),
        )
    assert r.status_code == 200
    public_emits = [e for e in emits if e[0] == "post:created"]
    owner_emits = [e for e in emits if e[0] == "post:owned"]
    assert len(public_emits) == 1
    assert public_emits[0][1]["post"]["isOwnPost"] is False
    assert public_emits[0][1]["post"]["author"] is None
    assert len(owner_emits) == 1
    assert owner_emits[0][1] == {"postId": post.id, "isOwnPost": True}
    assert owner_emits[0][2] == [f"user:{author.id}"]
