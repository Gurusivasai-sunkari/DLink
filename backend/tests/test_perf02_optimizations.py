"""Regression tests for PERFORMANCE-02 optimizations and correctness fixes."""
from __future__ import annotations

import os
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database.session import Base, get_db
from app.main import app, fastapi_app
from app.models import (
    CampusEvent,
    Comment,
    Community,
    CommunityCategory,
    CommunityMember,
    CommunityMessage,
    DoubtAnswer,
    EventInterest,
    EventReminder,
    ModerationLog,
    ModerationStatus,
    Post,
    PostReaction,
    StudyDoubt,
    StudyNote,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token
from app.services.feed_session import decode_cursor, feed_session_store, make_scope_key


@pytest.fixture()
def test_db(tmp_path):
    os.environ.setdefault("ENVIRONMENT", "test")
    db_file = tmp_path / "perf02_test.sqlite3"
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


def _make_user(db, uid: str, *, role: UserRole = UserRole.STUDENT, reg: str | None = None, handle: str | None = None) -> User:
    u = User(
        id=uid,
        email=f"{uid}@test.local",
        collegeEmail=f"{uid}@srmap.edu.in",
        registrationNumber=reg or f"AP23{uid.upper()}",
        displayName=f"User {uid}",
        handle=handle or f"@{uid}",
        role=role,
        department="CSE",
        semester="Sem 5",
        year="3 Year",
        interests=["campus", "cse"],
        onboardingCompleted=True,
        isSuspended=False,
        tokenVersion=0,
    )
    db.add(u)
    return u


def _auth_header(user: User) -> dict[str, str]:
    return {"Authorization": f"Bearer {sign_auth_token(user.id, user.role)}"}


def test_feed_session_cursor_prevents_duplicates_and_respects_deletions(test_db):
    feed_session_store.clear()
    author = _make_user(test_db, "p2_fs_auth")
    viewer = _make_user(test_db, "p2_fs_view")
    posts = []
    for i in range(15):
        p = Post(
            id=f"p2-fs-post-{i:02d}",
            authorId=author.id,
            category="campus_voice",
            content=f"Feed session post {i}",
            tags=["campus"],
            moderationStatus=ModerationStatus.PUBLISHED,
        )
        test_db.add(p)
        posts.append(p)
    test_db.commit()

    client = TestClient(app)
    r1 = client.get("/api/posts?filter=for_you&page=1&limit=5", headers=_auth_header(viewer))
    assert r1.status_code == 200
    d1 = r1.json()
    assert len(d1["posts"]) == 5
    assert d1["cursor"]
    assert d1["hasMore"] is True
    assert d1["feedSessionId"]
    ids_p1 = [p["id"] for p in d1["posts"]]

    # Insert brand-new posts mid-browse and delete one unseen candidate from page 2
    for j in range(3):
        test_db.add(
            Post(
                id=f"p2-fs-new-{j}",
                authorId=author.id,
                category="campus_voice",
                content=f"New arriving post {j}",
                tags=["campus"],
                moderationStatus=ModerationStatus.PUBLISHED,
            )
        )
    # Remove one post that was NOT on page 1
    victim_id = next(p.id for p in posts if p.id not in ids_p1)
    victim = test_db.get(Post, victim_id)
    victim.moderationStatus = ModerationStatus.REMOVED
    test_db.commit()

    r2 = client.get(
        f"/api/posts?filter=for_you&page=2&limit=5&cursor={d1['cursor']}",
        headers=_auth_header(viewer),
    )
    assert r2.status_code == 200
    d2 = r2.json()
    ids_p2 = [p["id"] for p in d2["posts"]]
    assert not (set(ids_p1) & set(ids_p2)), "Duplicate post across cursor pages!"
    assert victim_id not in ids_p2, "Removed post leaked through frozen session!"
    assert all(not pid.startswith("p2-fs-new-") for pid in ids_p2), "New post inserted mid-pagination!"


def test_feed_session_cursor_viewer_and_scope_isolation(test_db):
    feed_session_store.clear()
    u1 = _make_user(test_db, "p2_cur_u1")
    u2 = _make_user(test_db, "p2_cur_u2")
    for i in range(6):
        test_db.add(
            Post(
                id=f"p2-cur-p-{i}",
                authorId=u1.id,
                category="campus_voice",
                content=f"Cursor isolation post {i}",
                moderationStatus=ModerationStatus.PUBLISHED,
            )
        )
    test_db.commit()

    client = TestClient(app)
    r1 = client.get("/api/posts?filter=for_you&page=1&limit=3", headers=_auth_header(u1))
    assert r1.status_code == 200
    cursor = r1.json()["cursor"]
    scope_for_you = make_scope_key(filter_norm="for_you", community_id=None, category=None, tag_slug=None)
    scope_latest = make_scope_key(filter_norm="latest", community_id=None, category=None, tag_slug=None)

    assert decode_cursor(cursor, user_id=u1.id, expected_scope_key=scope_for_you) is not None
    assert decode_cursor(cursor, user_id=u2.id, expected_scope_key=scope_for_you) is None
    assert decode_cursor(cursor, user_id=u1.id, expected_scope_key=scope_latest) is None


def test_feed_compact_contract_v2(test_db):
    author = _make_user(test_db, "p2_cmp_auth")
    viewer = _make_user(test_db, "p2_cmp_view")
    p = Post(
        id="p2-cmp-post",
        authorId=author.id,
        category="campus_voice",
        content="Popular post with lots of engagement",
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    test_db.add(p)
    test_db.add(PostReaction(id="p2-r-1", postId=p.id, userId=author.id, type="love"))
    test_db.add(PostReaction(id="p2-r-2", postId=p.id, userId=viewer.id, type="fire"))
    for i in range(6):
        test_db.add(
            Comment(
                id=f"p2-c-{i}",
                postId=p.id,
                authorId=author.id,
                content=f"Comment {i}",
                moderationStatus=ModerationStatus.PUBLISHED,
            )
        )
    test_db.commit()

    client = TestClient(app)
    r_compact = client.get("/api/posts?filter=latest&compact=true", headers=_auth_header(viewer))
    assert r_compact.status_code == 200
    body = r_compact.json()
    assert body["responseVersion"] == 2
    item = next(x for x in body["posts"] if x["id"] == p.id)
    assert "reactions" not in item
    assert item["reactionCounts"] == {"love": 1, "fire": 1}
    assert item["likes"] == 2
    assert item["myReaction"] == "fire"
    assert item["commentCount"] == 6
    assert len(item["comments"]) <= 3
    assert item["commentsTruncated"] is True

    # Default (non-compact) remains backward compatible
    r_full = client.get("/api/posts?filter=latest", headers=_auth_header(viewer))
    assert r_full.status_code == 200
    item_full = next(x for x in r_full.json()["posts"] if x["id"] == p.id)
    assert len(item_full["reactions"]) == 2
    assert len(item_full["comments"]) == 6


def test_reaction_version_monotonic(test_db):
    u = _make_user(test_db, "p2_rv_u")
    p = Post(
        id="p2-rv-post",
        authorId=u.id,
        category="campus_voice",
        content="Reaction version post",
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    test_db.add(p)
    test_db.commit()

    client = TestClient(app)
    emits: list[tuple[str, dict]] = []
    with patch("app.api.routes.posts.emit_realtime_sync", side_effect=lambda ev, payload, rooms=None: emits.append((ev, payload))):
        r1 = client.post(f"/api/posts/{p.id}/react", json={"type": "love"}, headers=_auth_header(u))
        r2 = client.post(f"/api/posts/{p.id}/react", json={"type": "fire"}, headers=_auth_header(u))
    assert r1.status_code == 200 and r2.status_code == 200
    v1, v2 = r1.json()["version"], r2.json()["version"]
    assert isinstance(v1, int) and isinstance(v2, int) and v2 > v1
    rx_emits = [pl for name, pl in emits if name == "reaction:updated"]
    assert len(rx_emits) == 2 and rx_emits[0]["version"] == v1 and rx_emits[1]["version"] == v2


def test_admin_approved_post_ownership_and_concurrent_conflict(test_db):
    author = _make_user(test_db, "p2_adm_auth")
    admin = _make_user(test_db, "p2_adm_staff", role=UserRole.ADMIN)
    post = Post(
        id="p2-adm-post",
        authorId=author.id,
        category="campus_voice",
        content="Pending review post",
        moderationStatus=ModerationStatus.PENDING_REVIEW,
    )
    test_db.add(post)
    log = ModerationLog(
        id="p2-adm-log",
        contentId=post.id,
        contentType="post",
        authorId=author.id,
        rawText=post.content,
        mlScore=0.81,
        source="ml",
        adminDecision="pending",
    )
    test_db.add(log)
    test_db.commit()

    client = TestClient(app)
    emits: list[tuple[str, dict]] = []
    with patch("app.api.routes.admin.emit_realtime_sync", side_effect=lambda ev, payload, rooms=None: emits.append((ev, payload))):
        r1 = client.post(
            f"/api/admin/moderation/ml-logs/{log.id}/decision",
            json={"decision": "approved", "reason": "Safe context"},
            headers=_auth_header(admin),
        )
        r2 = client.post(
            f"/api/admin/moderation/ml-logs/{log.id}/decision",
            json={"decision": "removed_strike", "reason": "Double review"},
            headers=_auth_header(admin),
        )
    assert r1.status_code == 200
    assert r2.status_code == 409
    created_emits = [pl for name, pl in emits if name == "post:created"]
    assert len(created_emits) == 1
    assert created_emits[0]["post"]["isOwnPost"] is False, "Broadcast leaked author isOwnPost=True!"


def test_admin_list_students_pagination_and_handle_search(test_db):
    admin = _make_user(test_db, "p2_dir_adm", role=UserRole.ADMIN)
    for i in range(58):
        _make_user(
            test_db,
            f"p2_dir_{i:03d}",
            reg=f"AP23DIR{i:04d}",
            handle=f"@diruser{i:03d}",
        )
    test_db.commit()

    client = TestClient(app)
    r1 = client.get("/api/admin/students?page=1&pageSize=25", headers=_auth_header(admin))
    assert r1.status_code == 200
    d1 = r1.json()
    assert len(d1["students"]) == 25
    assert d1["total"] >= 59
    assert d1["hasMore"] is True

    r_handle = client.get("/api/admin/students?q=diruser057", headers=_auth_header(admin))
    assert r_handle.status_code == 200
    assert any(s["handle"] == "@diruser057" for s in r_handle.json()["students"])

    r_reg = client.get("/api/admin/students?q=AP23DIR0000", headers=_auth_header(admin))
    assert r_reg.status_code == 200
    assert any(s["registrationNumber"] == "AP23DIR0000" for s in r_reg.json()["students"])


def test_study_upvote_and_delete_emit_minimal_actions(test_db):
    u = _make_user(test_db, "p2_st_u")
    doubt = StudyDoubt(
        id="p2-st-doubt",
        authorId=u.id,
        subject="DSA",
        department="CSE",
        semester="Sem 5",
        category="Concept",
        title="How does Dijkstra handle negative edges?",
        details="Checking proof details.",
        isAnonymous=False,
    )
    ans = DoubtAnswer(
        id="p2-st-ans",
        doubtId=doubt.id,
        authorId=u.id,
        content="Use Bellman-Ford for negative weights.",
        isAnonymous=False,
        upvotes=0,
    )
    note = StudyNote(
        id="p2-st-note",
        uploaderId=u.id,
        title="Graph Theory Notes",
        subject="DSA",
        department="CSE",
        semester="Sem 5",
        fileType="PDF",
        description="Complete summary",
        fileUrl="https://example.local/graph.pdf",
        downloads=0,
    )
    test_db.add_all([doubt, ans, note])
    test_db.commit()

    client = TestClient(app)
    emits: list[tuple[str, dict]] = []
    with patch("app.api.routes.study.emit_realtime_sync", side_effect=lambda ev, payload, rooms=None: emits.append((ev, payload))):
        ru = client.post(f"/api/study/doubts/{doubt.id}/answers/{ans.id}/upvote", headers=_auth_header(u))
        rd = client.post(f"/api/study/notes/{note.id}/download", headers=_auth_header(u))
        rdel = client.delete(f"/api/study/doubts/{doubt.id}/answers/{ans.id}", headers=_auth_header(u))
    assert ru.status_code == 200 and ru.json()["answer"]["upvotes"] == 1
    assert rd.status_code == 200 and rd.json()["downloads"] == 1
    assert rdel.status_code == 200
    assert emits[0][0] == "study:doubt_updated" and emits[0][1]["action"] == "answer_upvoted"
    assert emits[1][0] == "study:doubt_updated" and emits[1][1]["action"] == "answer_deleted"


def test_community_message_react_emits_realtime(test_db):
    u = _make_user(test_db, "p2_cm_u")
    comm = Community(
        id="p2-cm-comm",
        name="Perf02 Club",
        category=CommunityCategory.CLUB,
        description="Test club",
        visibility="PUBLIC",
        isActive=True,
        isArchived=False,
    )
    mem = CommunityMember(
        id="p2-cm-mem",
        userId=u.id,
        communityId=comm.id,
        role="MEMBER",
        status="JOINED",
    )
    msg = CommunityMessage(
        id="p2-cm-msg",
        communityId=comm.id,
        authorId=u.id,
        text="Hello perf02!",
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    test_db.add_all([comm, mem, msg])
    test_db.commit()

    client = TestClient(app)
    emits: list[tuple[str, dict]] = []
    with patch("app.api.routes.communities.emit_realtime_sync", side_effect=lambda ev, payload, rooms=None: emits.append((ev, payload))):
        r = client.post(
            f"/api/communities/{comm.id}/messages/{msg.id}/react",
            json={"emoji": "🔥"},
            headers=_auth_header(u),
        )
    assert r.status_code == 200
    assert r.json()["reactions"]["🔥"] == 1
    assert any(name == "community:message:reacted" and pl["messageId"] == msg.id for name, pl in emits)


def test_events_list_aggregates_counts_and_viewer_flags(test_db):
    u1 = _make_user(test_db, "p2_ev_u1")
    u2 = _make_user(test_db, "p2_ev_u2")
    ev = CampusEvent(
        id="p2-ev-1",
        title="Hackathon",
        description="24h campus build",
        date="2027-01-15",
        time="09:00",
        venue="Auditorium",
        category="Tech",
        organizer="CSE Club",
    )
    test_db.add(ev)
    test_db.add(EventInterest(id="p2-evi-1", userId=u1.id, eventId=ev.id))
    test_db.add(EventInterest(id="p2-evi-2", userId=u2.id, eventId=ev.id))
    test_db.add(EventReminder(id="p2-evr-1", userId=u1.id, eventId=ev.id))
    test_db.commit()

    client = TestClient(app)
    r1 = client.get("/api/events", headers=_auth_header(u1))
    r2 = client.get("/api/events", headers=_auth_header(u2))
    e1 = next(x for x in r1.json()["events"] if x["id"] == ev.id)
    e2 = next(x for x in r2.json()["events"] if x["id"] == ev.id)
    assert e1["interestedCount"] == 2 and e1["interested"] is True and e1["reminderSet"] is True
    assert e2["interestedCount"] == 2 and e2["interested"] is True and e2["reminderSet"] is False


def test_my_profile_posts_pagination_metadata(test_db):
    u = _make_user(test_db, "p2_mp_u")
    for i in range(4):
        test_db.add(
            Post(
                id=f"p2-mp-p-{i}",
                authorId=u.id,
                category="campus_voice",
                content=f"My post {i}",
                moderationStatus=ModerationStatus.PUBLISHED,
            )
        )
    test_db.commit()

    client = TestClient(app)
    r = client.get("/api/users/me/posts?page=1&limit=2", headers=_auth_header(u))
    assert r.status_code == 200
    body = r.json()
    assert len(body["posts"]) == 2
    assert body["page"] == 1
    assert body["limit"] == 2
    assert body["total"] == 4
    assert body["hasMore"] is True
