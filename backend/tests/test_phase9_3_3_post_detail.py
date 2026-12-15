from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.main import fastapi_app
from app.middleware.rate_limit import auth_rate_limiter, content_write_rate_limiter
from app.models import (
    Comment,
    Community,
    CommunityCategory,
    ModerationStatus,
    Post,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token


@pytest.fixture(autouse=True)
def _p933_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "phase933-post-detail-test-secret-32c!!")
    monkeypatch.setenv("ENVIRONMENT", "test")
    auth_rate_limiter._hits.clear()
    content_write_rate_limiter._hits.clear()
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture()
def p933_db():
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
        engine.dispose()


def _make_user(db, user_id: str, handle: str, role: UserRole = UserRole.STUDENT) -> User:
    u = User(
        id=user_id,
        googleId=f"gid-{user_id}",
        email=f"{handle}@gmail.com",
        collegeEmail=f"{handle}@srmap.edu.in",
        registrationNumber=f"AP23{user_id[:6].upper()}",
        officialName=f"Official {handle}",
        displayName=f"Display {handle}",
        handle=f"@{handle}",
        department="CSE",
        year="3rd Year",
        role=role,
        onboardingCompleted=True,
    )
    db.add(u)
    db.commit()
    return u


def _auth_header(user: User) -> dict[str, str]:
    token = sign_auth_token(user.id, user.role)
    return {"Authorization": f"Bearer {token}"}


def test_post_detail_returns_full_post_nested_comments_and_hides_anonymous_author(p933_db):
    author = _make_user(p933_db, "u-author", "author1")
    viewer = _make_user(p933_db, "u-viewer", "viewer1")

    long_text = "Paragraph one.\n" * 10
    post = Post(
        id="post-detail-1",
        authorId=author.id,
        category="confession",
        isAnonymous=True,
        title="Long Anonymous Reflection",
        content=long_text,
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    p933_db.add(post)
    p933_db.flush()

    top_comment = Comment(
        id="c-top-1",
        postId=post.id,
        authorId=viewer.id,
        isAnonymous=False,
        content="Top level comment",
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    reply_comment = Comment(
        id="c-rep-1",
        postId=post.id,
        authorId=author.id,
        parentId=top_comment.id,
        isAnonymous=True,
        content="Anonymous nested reply",
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    p933_db.add_all([top_comment, reply_comment])
    p933_db.commit()

    client = TestClient(fastapi_app)
    res = client.get(f"/api/posts/{post.id}", headers=_auth_header(viewer))
    assert res.status_code == 200
    payload = res.json()["post"]
    assert payload["id"] == post.id
    assert payload["content"] == long_text
    assert payload["author"] is None
    assert "email" not in str(payload)
    assert len(payload["comments"]) == 1
    assert len(payload["comments"][0]["replies"]) == 1
    assert payload["comments"][0]["replies"][0]["author"] is None


def test_post_detail_enforces_404_pending_403_and_community_metadata(p933_db):
    author = _make_user(p933_db, "u-a2", "author2")
    outsider = _make_user(p933_db, "u-out", "outsider2")
    admin = _make_user(p933_db, "u-adm", "admin2", role=UserRole.ADMIN)

    comm = Community(
        id="comm-club-1",
        name="Robotics Club",
        description="Campus Robotics",
        category=CommunityCategory.CLUB,
    )
    p933_db.add(comm)
    p933_db.flush()

    comm_post = Post(
        id="post-comm-1",
        authorId=author.id,
        communityId=comm.id,
        category="opinion",
        isAnonymous=False,
        content="Community post content",
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    pending_post = Post(
        id="post-pend-1",
        authorId=author.id,
        category="opinion",
        isAnonymous=False,
        content="Pending moderation post",
        moderationStatus=ModerationStatus.PENDING_REVIEW,
    )
    removed_post = Post(
        id="post-rem-1",
        authorId=author.id,
        category="opinion",
        isAnonymous=False,
        content="Removed post",
        moderationStatus=ModerationStatus.REMOVED,
    )
    p933_db.add_all([comm_post, pending_post, removed_post])
    p933_db.commit()

    client = TestClient(fastapi_app)
    assert client.get("/api/posts/does-not-exist", headers=_auth_header(outsider)).status_code == 404
    assert client.get(f"/api/posts/{removed_post.id}", headers=_auth_header(author)).status_code == 404
    assert client.get(f"/api/posts/{pending_post.id}", headers=_auth_header(outsider)).status_code == 403
    assert client.get(f"/api/posts/{pending_post.id}", headers=_auth_header(author)).status_code == 200
    assert client.get(f"/api/posts/{pending_post.id}", headers=_auth_header(admin)).status_code == 200

    # Community-only post is restricted to joined members / admins (404 for outsider)
    res_restricted = client.get(f"/api/posts/{comm_post.id}", headers=_auth_header(outsider))
    assert res_restricted.status_code == 404

    # When explicitly shared to campus in a PUBLIC community, outsider can view it
    comm_post.isSharedToCampus = True
    p933_db.commit()
    res = client.get(f"/api/posts/{comm_post.id}", headers=_auth_header(outsider))
    assert res.status_code == 200
    assert res.json()["post"]["communityName"] == "Robotics Club"
