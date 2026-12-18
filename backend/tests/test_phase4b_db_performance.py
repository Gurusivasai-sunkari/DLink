import asyncio
import threading
from datetime import datetime, timedelta, timezone
from typing import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base, get_db
from app.integrations.realtime import socketio_server as sio_mod
from app.main import fastapi_app
from app.models import (
    Bookmark,
    Community,
    CommunityCategory,
    CommunityMember,
    CommunityMessage,
    MediaAsset,
    MediaStatus,
    ModerationStatus,
    PollVote,
    Post,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token
from app.services.media_cleanup import find_assets_for_urls


@pytest.fixture()
def phase4b_env():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(
        bind=engine,
        autoflush=False,
        autocommit=False,
        expire_on_commit=False,
    )

    def _override_db() -> Generator[Session, None, None]:
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    fastapi_app.dependency_overrides[get_db] = _override_db
    try:
        yield engine, TestingSession
    finally:
        fastapi_app.dependency_overrides.pop(get_db, None)
        engine.dispose()


def test_run_async_from_thread_uses_registered_main_loop():
    """Calling run_async_from_thread from a non-AnyIO thread must execute on _main_loop."""
    loop = asyncio.new_event_loop()
    loop_thread_id: int | None = None
    observed_loop_id: int | None = None
    ready = threading.Event()

    def _run_loop():
        nonlocal loop_thread_id
        asyncio.set_event_loop(loop)
        loop_thread_id = threading.get_ident()
        sio_mod.set_socketio_event_loop(loop)
        ready.set()
        loop.run_forever()

    t = threading.Thread(target=_run_loop, daemon=True)
    t.start()
    ready.wait(timeout=2)

    async def _probe():
        nonlocal observed_loop_id
        observed_loop_id = threading.get_ident()
        return "ok"

    try:
        res = sio_mod.run_async_from_thread(_probe)
        assert res == "ok"
        assert observed_loop_id == loop_thread_id
    finally:
        sio_mod.set_socketio_event_loop(None)
        loop.call_soon_threadsafe(loop.stop)
        t.join(timeout=2)
        loop.close()


def test_find_assets_for_urls_targeted_sql(phase4b_env):
    _engine, TestingSession = phase4b_env
    with TestingSession() as db:
        u = User(
            email="p4b_media@srmap.edu.in",
            displayName="Media User",
            handle="@p4bmedia",
            role=UserRole.STUDENT,
            onboardingCompleted=True,
        )
        db.add(u)
        db.flush()
        exp = datetime.now(timezone.utc) + timedelta(hours=1)
        a_pub = MediaAsset(
            ownerId=u.id,
            objectKey="uploads/post_image/u/pub.jpg",
            publicUrl="https://cdn.example.com/pub.jpg",
            mimeType="image/jpeg",
            extension="jpg",
            sizeBytes=100,
            purpose="post_image",
            status=MediaStatus.VERIFIED,
            variantsJson={
                "feedUrl": "https://cdn.example.com/pub_feed.webp",
                "thumbnailUrl": "https://cdn.example.com/pub_thumb.webp",
            },
            expiresAt=exp,
        )
        a_priv = MediaAsset(
            ownerId=u.id,
            objectKey="uploads/chat_attachment/u/priv.png",
            publicUrl=None,
            mimeType="image/png",
            extension="png",
            sizeBytes=100,
            purpose="chat_attachment",
            status=MediaStatus.VERIFIED,
            expiresAt=exp,
        )
        a_deleted = MediaAsset(
            ownerId=u.id,
            objectKey="uploads/post_image/u/del.jpg",
            publicUrl="https://cdn.example.com/del.jpg",
            mimeType="image/jpeg",
            extension="jpg",
            sizeBytes=100,
            purpose="post_image",
            status=MediaStatus.DELETED,
            expiresAt=exp,
        )
        a_other = MediaAsset(
            ownerId=u.id,
            objectKey="uploads/post_image/u/other.jpg",
            publicUrl="https://cdn.example.com/other.jpg",
            mimeType="image/jpeg",
            extension="jpg",
            sizeBytes=100,
            purpose="post_image",
            status=MediaStatus.VERIFIED,
            expiresAt=exp,
        )
        db.add_all([a_pub, a_priv, a_deleted, a_other])
        db.commit()

        assert find_assets_for_urls(db, []) == []
        matched = find_assets_for_urls(
            db,
            [
                "https://cdn.example.com/pub_feed.webp",
                f"/api/media/{a_priv.id}/access?variant=feed",
                "https://cdn.example.com/del.jpg",
            ],
        )
        matched_ids = {m.id for m in matched}
        assert matched_ids == {a_pub.id, a_priv.id}


def test_community_members_cap_and_newest_100_messages(phase4b_env):
    _engine, TestingSession = phase4b_env
    with TestingSession() as db:
        comm = Community(
            name="Large Community",
            description="More than 100 members and messages",
            category=CommunityCategory.INTEREST,
            visibility="PUBLIC",
            isActive=True,
            isArchived=False,
        )
        db.add(comm)
        db.flush()

        users: list[User] = []
        base_ts = datetime(2026, 1, 1, tzinfo=timezone.utc)
        for i in range(105):
            usr = User(
                email=f"p4b_u{i}@srmap.edu.in",
                displayName=f"User {i}",
                handle=f"@p4bu{i}",
                role=UserRole.STUDENT,
                onboardingCompleted=True,
            )
            users.append(usr)
        db.add_all(users)
        db.flush()

        for i, usr in enumerate(users):
            db.add(
                CommunityMember(
                    userId=usr.id,
                    communityId=comm.id,
                    role="COMMUNITY_OWNER" if i == 0 else "MEMBER",
                    status="JOINED",
                    isModerator=(i == 0),
                    joinedAt=base_ts + timedelta(seconds=i),
                )
            )

        for i in range(120):
            db.add(
                CommunityMessage(
                    communityId=comm.id,
                    authorId=users[0].id,
                    text=f"msg-{i}",
                    moderationStatus=ModerationStatus.PUBLISHED,
                    createdAt=base_ts + timedelta(seconds=i),
                )
            )
        db.commit()
        uid = users[0].id
        cid = comm.id

    token = sign_auth_token(uid, UserRole.STUDENT)
    headers = {"Authorization": f"Bearer {token}"}
    with TestClient(fastapi_app) as client:
        comm_resp = client.get(f"/api/communities/{cid}", headers=headers)
        assert comm_resp.status_code == 200
        cdata = comm_resp.json()["community"]
        assert cdata["memberCount"] == 105
        assert len(cdata["members"]) == 100
        assert len(cdata["managers"]) == 1

        msg_resp = client.get(f"/api/communities/{cid}/messages", headers=headers)
        assert msg_resp.status_code == 200
        texts = [m["text"] for m in msg_resp.json()["messages"]]
        assert len(texts) == 100
        # Must be newest 100 (msg-20 .. msg-119) in chronological order
        assert texts[0] == "msg-20"
        assert texts[-1] == "msg-119"


def test_list_posts_preserves_bookmarks_and_polls_without_n_plus_one(phase4b_env):
    engine, TestingSession = phase4b_env
    with TestingSession() as db:
        u1 = User(
            email="p4b_feed1@srmap.edu.in",
            displayName="Feed User 1",
            handle="@p4bfeed1",
            role=UserRole.STUDENT,
            onboardingCompleted=True,
        )
        u2 = User(
            email="p4b_feed2@srmap.edu.in",
            displayName="Feed User 2",
            handle="@p4bfeed2",
            role=UserRole.STUDENT,
            onboardingCompleted=True,
        )
        db.add_all([u1, u2])
        db.flush()

        p_poll = Post(
            authorId=u1.id,
            category="opinion",
            content="Poll post",
            pollJson={
                "question": "Best editor?",
                "endsIn": "24h",
                "options": [{"id": "opt-1", "text": "VS Code"}, {"id": "opt-2", "text": "Neovim"}],
            },
            moderationStatus=ModerationStatus.PUBLISHED,
        )
        p_plain = Post(
            authorId=u2.id,
            category="opinion",
            content="Plain post",
            moderationStatus=ModerationStatus.PUBLISHED,
        )
        db.add_all([p_poll, p_plain])
        db.flush()

        db.add(Bookmark(userId=u1.id, postId=p_poll.id))
        db.add(Bookmark(userId=u2.id, postId=p_plain.id))
        db.add(PollVote(postId=p_poll.id, userId=u1.id, optionId="opt-1"))
        db.add(PollVote(postId=p_poll.id, userId=u2.id, optionId="opt-2"))
        db.commit()
        u1_id = u1.id
        poll_id = p_poll.id
        plain_id = p_plain.id

    token = sign_auth_token(u1_id, UserRole.STUDENT)
    headers = {"Authorization": f"Bearer {token}"}

    sql_statements: list[str] = []

    def _count_sql(_conn, _cursor, statement, _params, _context, _executemany):
        sql_statements.append(statement)

    event.listen(engine, "before_cursor_execute", _count_sql)
    try:
        with TestClient(fastapi_app) as client:
            resp = client.get("/api/posts?filter=latest&limit=20", headers=headers)
    finally:
        event.remove(engine, "before_cursor_execute", _count_sql)

    assert resp.status_code == 200
    posts_by_id = {p["id"]: p for p in resp.json()["posts"]}
    assert posts_by_id[poll_id]["bookmarked"] is True
    assert posts_by_id[plain_id]["bookmarked"] is False
    assert posts_by_id[poll_id]["poll"]["totalVotes"] == 2
    assert posts_by_id[poll_id]["poll"]["votedOptionId"] == "opt-1"
    # Verify no per-post N+1 queries for Bookmark or PollVote
    bookmark_queries = [s for s in sql_statements if '"Bookmark"' in s]
    poll_queries = [s for s in sql_statements if '"PollVote"' in s]
    assert len(bookmark_queries) == 1
    assert len(poll_queries) == 2
