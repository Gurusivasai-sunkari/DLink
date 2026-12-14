from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base, get_db
from app.main import fastapi_app
from app.models import Bookmark, Comment, ModerationStatus, Post, User, UserRole
from app.security.jwt import sign_auth_token


def _setup_db():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    fastapi_app.dependency_overrides[get_db] = override_get_db
    return TestingSessionLocal


def test_profile_redesign_stats_avatars_interests_and_privacy():
    SessionLocal = _setup_db()
    db = SessionLocal()
    try:
        u1 = User(
            email="u1@srmap.edu.in",
            displayName="User One",
            handle="@user1",
            role=UserRole.STUDENT,
            onboardingCompleted=True,
        )
        u2 = User(
            email="u2@srmap.edu.in",
            displayName="User Two",
            handle="@user2",
            role=UserRole.STUDENT,
            onboardingCompleted=True,
        )
        db.add_all([u1, u2])
        db.commit()
        db.refresh(u1)
        db.refresh(u2)

        client = TestClient(fastapi_app)
        h1 = {"Authorization": f"Bearer {sign_auth_token(u1.id, u1.role)}"}
        h2 = {"Authorization": f"Bearer {sign_auth_token(u2.id, u2.role)}"}

        # Unauthenticated stats rejected
        assert client.get("/api/users/me/stats").status_code == 401

        # Validation: invalid branch, year, avatar, interest
        assert client.patch("/api/users/me", json={"department": "INVALID"}, headers=h1).status_code == 400
        assert client.patch("/api/users/me", json={"year": "99th Year"}, headers=h1).status_code == 400
        assert client.patch("/api/users/me", json={"avatarId": "https://evil.example/a.png"}, headers=h1).status_code == 400
        assert client.patch("/api/users/me", json={"interests": ["UnknownTopic"]}, headers=h1).status_code == 400

        # Valid first-time setup save + interest deduplication
        res = client.patch(
            "/api/users/me",
            json={
                "department": "AI & ML",
                "year": "3rd Year",
                "avatarId": "avatar_03",
                "interests": ["Tech & Coding", "Tech & Coding", "Startups"],
                "profileSetupState": "completed",
                "defaultAnonymous": True,
                "discoverable": False,
            },
            headers=h1,
        )
        assert res.status_code == 200
        user_data = res.json()["user"]
        assert user_data["department"] == "AI & ML"
        assert user_data["year"] == "3rd Year"
        assert user_data["avatarId"] == "avatar_03"
        assert user_data["interests"] == ["Tech & Coding", "Startups"]
        assert user_data["profileSetupState"] == "completed"
        assert user_data["defaultAnonymous"] is True
        assert user_data["discoverable"] is False

        # Skip setup flow for u2
        skip_res = client.patch("/api/users/me", json={"profileSetupState": "skipped"}, headers=h2)
        assert skip_res.status_code == 200
        assert skip_res.json()["user"]["profileSetupState"] == "skipped"

        # Seed posts for u1 (1 active, 1 archived, 1 removed) and 1 active post for u2 (bookmarked by u1)
        p_active = Post(authorId=u1.id, category="opinion", content="Active post", moderationStatus=ModerationStatus.PUBLISHED)
        p_archived = Post(authorId=u1.id, category="opinion", content="Archived post", isArchived=True, moderationStatus=ModerationStatus.PUBLISHED)
        p_removed = Post(authorId=u1.id, category="opinion", content="Removed post", moderationStatus=ModerationStatus.REMOVED)
        p_other = Post(authorId=u2.id, category="opinion", content="Other user post", moderationStatus=ModerationStatus.PUBLISHED)
        db.add_all([p_active, p_archived, p_removed, p_other])
        db.flush()

        # Comment on p_other by u1 should NOT be counted as authored post
        db.add(Comment(postId=p_other.id, authorId=u1.id, content="Nice post"))
        # Bookmark on p_other by u1
        db.add(Bookmark(userId=u1.id, postId=p_other.id))
        db.commit()

        # Owner stats check
        stats_u1 = client.get("/api/users/me/stats", headers=h1)
        assert stats_u1.status_code == 200
        assert stats_u1.json()["stats"] == {
            "myPostsCount": 2,  # active + archived, excludes REMOVED and comments
            "archivedCount": 1,
            "savedCount": 1,
        }

        # u2 stats must only reflect u2's own data (isolated)
        stats_u2 = client.get("/api/users/me/stats", headers=h2)
        assert stats_u2.status_code == 200
        assert stats_u2.json()["stats"] == {
            "myPostsCount": 1,
            "archivedCount": 0,
            "savedCount": 0,
        }

        # Public feed excludes archived posts and never leaks private stats
        feed = client.get("/api/posts", headers=h2)
        assert feed.status_code == 200
        feed_posts = feed.json()["posts"]
        feed_ids = {p["id"] for p in feed_posts}
        assert p_active.id in feed_ids
        assert p_archived.id not in feed_ids
        assert p_removed.id not in feed_ids
        for p in feed_posts:
            if p["author"]:
                assert "myPostsCount" not in p["author"]
                assert "archivedCount" not in p["author"]
                assert "savedCount" not in p["author"]

        # Archive toggle: non-author forbidden (403), author succeeds (200)
        assert client.patch(f"/api/posts/{p_active.id}/archive", headers=h2).status_code == 403
        tog = client.patch(f"/api/posts/{p_active.id}/archive", headers=h1)
        assert tog.status_code == 200 and tog.json()["isArchived"] is True

        # Display name 3-free-changes limit preserved
        for i in range(3):
            r = client.patch("/api/users/me", json={"displayName": f"User One {i}"}, headers=h1)
            assert r.status_code == 200
        r4 = client.patch("/api/users/me", json={"displayName": "User One 4th"}, headers=h1)
        assert r4.status_code == 403
    finally:
        db.close()
        fastapi_app.dependency_overrides.clear()
