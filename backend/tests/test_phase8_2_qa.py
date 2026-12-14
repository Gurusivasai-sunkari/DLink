from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.main import fastapi_app
from app.middleware.rate_limit import auth_rate_limiter, content_write_rate_limiter
from app.models import ModerationStatus, Post, User, UserRole
from app.security.jwt import sign_auth_token


@pytest.fixture(autouse=True)
def _p82_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "phase82-qa-test-jwt-secret-32chars!!")
    monkeypatch.setenv("ENVIRONMENT", "test")
    auth_rate_limiter._hits.clear()
    content_write_rate_limiter._hits.clear()
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture()
def p82_db():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    Base.metadata.create_all(bind=engine)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    fastapi_app.dependency_overrides[get_db] = override_get_db
    db = TestingSessionLocal()
    try:
        yield db
    finally:
        db.close()
        fastapi_app.dependency_overrides.clear()


def _make_user(
    db,
    uid: str,
    role: UserRole = UserRole.STUDENT,
    email: str | None = None,
    reg: str | None = None,
    college_email: str | None = None,
) -> tuple[User, dict[str, str]]:
    user = User(
        id=uid,
        email=email or f"{uid}@gmail.com",
        collegeEmail=college_email or f"{uid}@srmapu.edu.in",
        registrationNumber=reg or f"AP{uid.upper()}",
        officialName=f"Official {uid}",
        displayName=f"User {uid}",
        handle=f"@{uid}",
        role=role,
        onboardingCompleted=True,
        interests=["coding"],
    )
    db.add(user)
    db.commit()
    token = sign_auth_token(user.id, user.role)
    return user, {"Authorization": f"Bearer {token}"}


def test_home_feed_crud_reactions_comments_replies_bookmarks_polls(p82_db):
    _, h1 = _make_user(p82_db, "u1")
    _, h2 = _make_user(p82_db, "u2")
    client = TestClient(fastapi_app)

    # Create post + poll
    create_res = client.post(
        "/api/posts",
        headers=h1,
        json={
            "category": "poll",
            "isAnonymous": False,
            "title": "Campus Canteen Poll",
            "content": "Which snack should be added?",
            "tags": ["canteen"],
            "pollJson": {
                "question": "Best evening snack?",
                "options": [
                    {"id": "opt-1", "text": "Samosa", "votes": 0},
                    {"id": "opt-2", "text": "Momos", "votes": 0},
                ],
            },
        },
    )
    assert create_res.status_code == 201, create_res.text
    post_id = create_res.json()["post"]["id"]

    # Non-author cannot edit
    forbidden_edit = client.patch(
        f"/api/posts/{post_id}",
        headers=h2,
        json={"content": "Hacked content"},
    )
    assert forbidden_edit.status_code in (403, 404)

    # Author can edit
    edit_res = client.patch(
        f"/api/posts/{post_id}",
        headers=h1,
        json={"title": "Updated Poll", "content": "Updated snack options"},
    )
    assert edit_res.status_code == 200
    feed_after_edit = client.get("/api/posts", headers=h1)
    assert feed_after_edit.status_code == 200
    assert any(p["id"] == post_id and p["title"] == "Updated Poll" for p in feed_after_edit.json()["posts"])

    # Reactions: add, switch, toggle off
    r1 = client.post(f"/api/posts/{post_id}/react", headers=h2, json={"type": "like"})
    assert r1.status_code == 200 and r1.json()["reacted"] == "like"
    r2 = client.post(f"/api/posts/{post_id}/react", headers=h2, json={"type": "love"})
    assert r2.status_code == 200 and r2.json()["reacted"] == "love"
    r3 = client.post(f"/api/posts/{post_id}/react", headers=h2, json={"type": "love"})
    assert r3.status_code == 200 and r3.json()["reacted"] is None

    # Poll vote
    vote_res = client.post(
        f"/api/posts/{post_id}/poll/vote",
        headers=h2,
        json={"optionId": "opt-1"},
    )
    assert vote_res.status_code == 200
    assert vote_res.json()["poll"]["votedOptionId"] == "opt-1"
    assert vote_res.json()["poll"]["options"][0]["votes"] == 1

    # Comment, threaded reply, comment like
    c_res = client.post(
        f"/api/posts/{post_id}/comments",
        headers=h2,
        json={"content": "Samosa for sure!", "isAnonymous": True},
    )
    assert c_res.status_code == 201
    comment_id = c_res.json()["comment"]["id"]

    reply_res = client.post(
        f"/api/posts/{post_id}/comments",
        headers=h1,
        json={"content": "Agreed!", "isAnonymous": False, "parentId": comment_id},
    )
    assert reply_res.status_code == 201

    like_c = client.post(f"/api/posts/{post_id}/comments/{comment_id}/like", headers=h1)
    assert like_c.status_code == 200 and like_c.json()["liked"] is True and like_c.json()["likes"] == 1

    # Bookmark & list bookmarks
    bm = client.post(f"/api/posts/{post_id}/bookmark", headers=h2)
    assert bm.status_code == 200 and bm.json()["bookmarked"] is True
    bm_list = client.get("/api/posts/bookmarks/me", headers=h2)
    assert bm_list.status_code == 200
    assert any(p["id"] == post_id for p in bm_list.json()["bookmarks"])

    # Delete own post
    del_res = client.delete(f"/api/posts/{post_id}", headers=h1)
    assert del_res.status_code == 200


def test_communities_membership_chat_and_non_member_rejection(p82_db):
    _, h_adm = _make_user(p82_db, "c1", role=UserRole.ADMIN)
    _, h2 = _make_user(p82_db, "c2")
    client = TestClient(fastapi_app)

    # Students cannot create communities; admins can
    assert (
        client.post(
            "/api/communities",
            headers=h2,
            json={"name": "Unauthorized", "description": "No access", "category": "CLUB"},
        ).status_code
        == 403
    )

    comm_res = client.post(
        "/api/communities",
        headers=h_adm,
        json={
            "name": "AI Builders",
            "description": "ML and systems club",
            "category": "CLUB",
            "rules": ["Be respectful"],
        },
    )
    assert comm_res.status_code == 201
    comm_id = comm_res.json()["community"]["id"]

    # Non-member cannot send chat message
    denied_msg = client.post(
        f"/api/communities/{comm_id}/messages",
        headers=h2,
        json={"text": "Hello!", "isAnonymous": False},
    )
    assert denied_msg.status_code == 403

    # Join community -> can chat & react
    join_res = client.post(f"/api/communities/{comm_id}/join", headers=h2)
    assert join_res.status_code == 200 and join_res.json()["joined"] is True

    msg_res = client.post(
        f"/api/communities/{comm_id}/messages",
        headers=h2,
        json={"text": "Joined and excited!", "isAnonymous": False},
    )
    assert msg_res.status_code == 201
    msg_id = msg_res.json()["id"]

    react_res = client.post(
        f"/api/communities/{comm_id}/messages/{msg_id}/react",
        headers=h_adm,
        json={"emoji": "🔥"},
    )
    assert react_res.status_code == 200


def test_study_hub_doubts_answers_solved_and_notes_persistence(p82_db):
    _, h1 = _make_user(p82_db, "s1")
    _, h2 = _make_user(p82_db, "s2")
    client = TestClient(fastapi_app)

    doubt_res = client.post(
        "/api/study/doubts",
        headers=h1,
        json={
            "subject": "DBMS",
            "department": "CSE",
            "semester": "Sem 4",
            "category": "Concept",
            "title": "BCNF vs 3NF",
            "details": "When does 3NF not imply BCNF?",
            "isAnonymous": False,
        },
    )
    assert doubt_res.status_code == 201
    doubt_id = doubt_res.json()["doubt"]["id"]

    ans_res = client.post(
        f"/api/study/doubts/{doubt_id}/answers",
        headers=h2,
        json={"content": "When a prime attribute depends on a non-superkey.", "isAnonymous": False},
    )
    assert ans_res.status_code == 201
    ans_id = ans_res.json()["answer"]["id"]

    upvote_res = client.post(f"/api/study/doubts/{doubt_id}/answers/{ans_id}/upvote", headers=h1)
    assert upvote_res.status_code == 200 and upvote_res.json()["answer"]["upvotes"] == 1

    # Non-author cannot toggle solved or accept answer
    assert client.patch(f"/api/study/doubts/{doubt_id}/solved", headers=h2).status_code == 403
    assert client.post(f"/api/study/doubts/{doubt_id}/answers/{ans_id}/accept", headers=h2).status_code == 403

    # Author accepts answer -> solved
    accept_res = client.post(f"/api/study/doubts/{doubt_id}/answers/{ans_id}/accept", headers=h1)
    assert accept_res.status_code == 200 and accept_res.json()["solved"] is True

    # Notes create + download + report
    note_res = client.post(
        "/api/study/notes",
        headers=h1,
        json={
            "title": "OS Cheat Sheet",
            "subject": "Operating Systems",
            "department": "CSE",
            "semester": "Sem 5",
            "description": "Deadlocks and scheduling",
            "fileType": "PDF",
            "previewText": "Banker's algorithm notes",
        },
    )
    assert note_res.status_code == 201
    note_id = note_res.json()["note"]["id"]

    dl_res = client.post(f"/api/study/notes/{note_id}/download", headers=h2)
    assert dl_res.status_code == 200 and dl_res.json()["downloads"] == 1

    rep_res = client.post(
        f"/api/study/notes/{note_id}/report",
        headers=h2,
        json={"reason": "Outdated syllabus"},
    )
    assert rep_res.status_code == 201


def test_profile_notifications_appeals_and_college_email_privacy(p82_db):
    _, h1 = _make_user(p82_db, "p1", college_email="secret_p1@srmapu.edu.in")
    _, h2 = _make_user(p82_db, "p2")
    client = TestClient(fastapi_app)

    # Profile update preserves protected fields and cannot escalate role
    patch_res = client.patch(
        "/api/users/me",
        headers=h1,
        json={
            "displayName": "Updated P1",
            "bio": "Systems enthusiast",
            "interests": ["Tech & Coding", "Academics"],
        },
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["user"]["displayName"] == "Updated P1"
    assert patch_res.json()["user"]["role"].lower() == "student"

    # Appeal submission
    appeal_res = client.post(
        "/api/users/appeals",
        headers=h1,
        json={"reason": "False positive moderation flag"},
    )
    assert appeal_res.status_code == 201
    assert appeal_res.json()["appeal"]["status"].upper() == "PENDING"

    # Ordinary student feed must not leak collegeEmail
    post_res = client.post(
        "/api/posts",
        headers=h1,
        json={"category": "campus_voice", "isAnonymous": False, "content": "Hello campus"},
    )
    assert post_res.status_code == 201
    feed_res = client.get("/api/posts", headers=h2)
    assert feed_res.status_code == 200
    assert "secret_p1@srmapu.edu.in" not in feed_res.text


def test_admin_rbac_moderation_dictionary_and_dismiss_behavior(p82_db):
    stu, h_stu = _make_user(p82_db, "stu1", role=UserRole.STUDENT)
    _, h_adm = _make_user(p82_db, "adm1", role=UserRole.ADMIN)
    _, h_sup = _make_user(p82_db, "sup1", role=UserRole.SUPER_ADMIN)
    client = TestClient(fastapi_app)

    # Student blocked from admin endpoints
    assert client.get("/api/admin/overview", headers=h_stu).status_code == 403
    assert client.get("/api/admin/students", headers=h_stu).status_code == 403
    assert client.get("/api/admin/moderation/queue", headers=h_stu).status_code == 403

    # Only SUPER_ADMIN can promote/demote roles
    assert (
        client.patch(
            f"/api/admin/students/{stu.id}/role",
            headers=h_adm,
            json={"role": "MODERATOR"},
        ).status_code
        == 403
    )
    assert (
        client.patch(
            f"/api/admin/students/{stu.id}/role",
            headers=h_sup,
            json={"role": "MODERATOR"},
        ).status_code
        == 200
    )

    # Create a published post, report it, remove it, then dismiss report -> must NOT resurrect removed post
    pub_post = Post(
        id="post-rem-1",
        authorId=stu.id,
        category="campus_voice",
        isAnonymous=False,
        content="Flagged post content",
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    p82_db.add(pub_post)
    p82_db.commit()

    rep = client.post(
        f"/api/posts/{pub_post.id}/report",
        headers=h_adm,
        json={"reason": "Spam"},
    )
    assert rep.status_code == 201
    rep_id = rep.json()["report"]["id"]

    mod_res = client.patch(
        f"/api/admin/moderation/posts/{pub_post.id}",
        headers=h_adm,
        json={"status": "REMOVED"},
    )
    assert mod_res.status_code == 200

    dismiss_res = client.patch(
        f"/api/admin/reports/{rep_id}",
        headers=h_adm,
        json={"status": "DISMISSED"},
    )
    assert dismiss_res.status_code == 200
    p82_db.refresh(pub_post)
    assert pub_post.moderationStatus == ModerationStatus.REMOVED

    # Dictionary CRUD (ADMIN & SUPER_ADMIN allowed)
    kw_res = client.post(
        "/api/admin/dictionary",
        headers=h_adm,
        json={"word": "badword82", "category": "spam", "severity": "HIGH"},
    )
    assert kw_res.status_code == 201
    kw_id = kw_res.json()["keyword"]["id"]
    assert client.patch(f"/api/admin/dictionary/{kw_id}", headers=h_sup, json={"isEnabled": False}).status_code == 200
    assert client.delete(f"/api/admin/dictionary/{kw_id}", headers=h_adm).status_code == 200
