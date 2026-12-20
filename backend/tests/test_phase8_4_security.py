from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
import jwt as pyjwt
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.main import create_fastapi_app, fastapi_app
from app.middleware.rate_limit import auth_rate_limiter, content_write_rate_limiter
from app.models import Community, CommunityCategory, CommunityMember, CommunityMessage, User, UserRole
from app.security.jwt import AUDIENCE, ISSUER, sign_auth_token


@pytest.fixture(autouse=True)
def _p84_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "phase84-sec-test-jwt-secret-32chars!!")
    monkeypatch.setenv("ENVIRONMENT", "test")
    auth_rate_limiter._hits.clear()
    content_write_rate_limiter._hits.clear()
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture()
def p84_db():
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


def _user_and_headers(db, uid: str, role: UserRole = UserRole.STUDENT) -> tuple[User, dict[str, str]]:
    u = User(
        id=uid,
        email=f"{uid}@gmail.com",
        collegeEmail=f"private_{uid}@srmapu.edu.in",
        registrationNumber=f"APSEC{uid.upper()}",
        officialName=f"Secret Official {uid}",
        displayName=f"Public {uid}",
        handle=f"@{uid}",
        dateOfBirth="2004-05-15",
        role=role,
        onboardingCompleted=True,
        interests=["security"],
    )
    db.add(u)
    db.commit()
    return u, {"Authorization": f"Bearer {sign_auth_token(u.id, u.role)}"}


def test_community_chat_read_react_and_moderator_scoping(p84_db):
    stu_member, h_mem = _user_and_headers(p84_db, "m1")
    _, h_outsider = _user_and_headers(p84_db, "out1")
    comm_mod, h_cmod = _user_and_headers(p84_db, "cmod1", role=UserRole.COMMUNITY_MODERATOR)

    comm_a = Community(id="ca", name="Comm A", description="Community A", category=CommunityCategory.CLUB, rules=[])
    comm_b = Community(id="cb", name="Comm B", description="Community B", category=CommunityCategory.CLUB, rules=[])
    p84_db.add_all([comm_a, comm_b])
    p84_db.flush()

    p84_db.add_all([
        CommunityMember(userId=stu_member.id, communityId=comm_b.id, isModerator=False),
        CommunityMember(userId=comm_mod.id, communityId=comm_a.id, isModerator=True),
    ])
    msg_b = CommunityMessage(
        id="msg-b1",
        communityId=comm_b.id,
        authorId=stu_member.id,
        isAnonymous=True,
        text="Member-only secret chat",
    )
    p84_db.add(msg_b)
    p84_db.commit()

    client = TestClient(fastapi_app)

    # Outsider cannot read or react to Comm B messages
    assert client.get(f"/api/communities/{comm_b.id}/messages", headers=h_outsider).status_code == 403
    assert (
        client.post(
            f"/api/communities/{comm_b.id}/messages/{msg_b.id}/react",
            headers=h_outsider,
            json={"emoji": "👍"},
        ).status_code
        == 403
    )

    # Member can read and anonymous author is hidden
    mem_msgs = client.get(f"/api/communities/{comm_b.id}/messages", headers=h_mem)
    assert mem_msgs.status_code == 200
    assert mem_msgs.json()["messages"][0]["author"] is None

    # Community moderator of Comm A cannot delete messages in Comm B
    assert (
        client.delete(
            f"/api/communities/{comm_b.id}/messages/{msg_b.id}",
            headers=h_cmod,
        ).status_code
        == 403
    )


def test_jwt_tampering_wrong_alg_expired_and_role_escalation_blocked(p84_db):
    u, h = _user_and_headers(p84_db, "jwt1")
    client = TestClient(fastapi_app)

    # Expired token
    expired = pyjwt.encode(
        {
            "userId": u.id,
            "role": u.role.value,
            "iat": datetime.now(timezone.utc) - timedelta(hours=2),
            "exp": datetime.now(timezone.utc) - timedelta(hours=1),
            "iss": ISSUER,
            "aud": AUDIENCE,
        },
        "phase84-sec-test-jwt-secret-32chars!!",
        algorithm="HS256",
    )
    assert client.get("/api/posts", headers={"Authorization": f"Bearer {expired}"}).status_code == 401

    # Wrong signature
    bad_sig = pyjwt.encode(
        {
            "userId": u.id,
            "role": "SUPER_ADMIN",
            "iat": datetime.now(timezone.utc),
            "exp": datetime.now(timezone.utc) + timedelta(minutes=10),
            "iss": ISSUER,
            "aud": AUDIENCE,
        },
        "wrong-secret-key-that-must-fail-32chars!",
        algorithm="HS256",
    )
    assert client.get("/api/admin/overview", headers={"Authorization": f"Bearer {bad_sig}"}).status_code == 401

    # Role escalation via PATCH /api/users/me is ignored
    res = client.patch(
        "/api/users/me",
        headers=h,
        json={"displayName": "Updated Name", "role": "SUPER_ADMIN", "isSuspended": False},
    )
    assert res.status_code == 200
    p84_db.refresh(u)
    assert u.role == UserRole.STUDENT


def test_anonymous_identity_and_pii_never_exposed_in_student_apis(p84_db):
    _, h_author = _user_and_headers(p84_db, "anon_author")
    _, h_viewer = _user_and_headers(p84_db, "anon_viewer")
    client = TestClient(fastapi_app)

    post_res = client.post(
        "/api/posts",
        headers=h_author,
        json={"category": "confession", "confessionTargetName": "Library Peer", "isAnonymous": True, "content": "Anonymous confession text"},
    )
    assert post_res.status_code == 201
    post_id = post_res.json()["post"]["id"]

    c_res = client.post(
        f"/api/posts/{post_id}/comments",
        headers=h_author,
        json={"content": "Anonymous comment", "isAnonymous": True},
    )
    assert c_res.status_code == 201

    d_res = client.post(
        "/api/study/doubts",
        headers=h_author,
        json={
            "subject": "Algo",
            "department": "CSE",
            "semester": "Sem 4",
            "category": "Concept",
            "title": "Anon Doubt",
            "details": "Anon doubt details",
            "isAnonymous": True,
        },
    )
    assert d_res.status_code == 201

    feed_text = client.get("/api/posts", headers=h_viewer).text
    doubts_text = client.get("/api/study/doubts", headers=h_viewer).text
    for sensitive in [
        "anon_author",
        "private_anon_author@srmapu.edu.in",
        "APSECANON_AUTHOR",
        "Secret Official anon_author",
        "2004-05-15",
    ]:
        assert sensitive not in feed_text
        assert sensitive not in doubts_text


def test_doubt_avatars_are_public_only(p84_db):
    from app.api.routes.study import list_doubts
    from app.models import DoubtAnswer, StudyDoubt
    from app.security.jwt import AuthPayload

    author, _ = _user_and_headers(p84_db, "doubt_avatar_author")
    writer, _ = _user_and_headers(p84_db, "doubt_avatar_writer")
    author.avatarId = "avatar_04"
    writer.avatarId = "avatar_09"

    def doubt(anonymous):
        return StudyDoubt(
            authorId=author.id, subject="Algorithms", department="CSE", semester="Sem 4",
            category="Concept", title="Avatar visibility", details="Public author metadata",
            isAnonymous=anonymous,
        )

    public_doubt, anonymous_doubt = doubt(False), doubt(True)
    p84_db.add_all([public_doubt, anonymous_doubt])
    p84_db.flush()
    p84_db.add_all([
        DoubtAnswer(doubtId=public_doubt.id, authorId=writer.id,
                    content="Avatar visibility test answer.", isAnonymous=anonymous)
        for anonymous in (False, True)
    ])
    p84_db.commit()

    for viewer in (author, writer):
        result = list_doubts(auth=AuthPayload(user_id=viewer.id, role=viewer.role), db=p84_db)
        doubts = {item["id"]: item for item in result["doubts"]}
        assert doubts[public_doubt.id]["author"]["avatarId"] == "avatar_04"
        assert doubts[anonymous_doubt.id]["author"] is None
        answers = {item["isAnonymous"]: item for item in doubts[public_doubt.id]["answers"]}
        assert answers[False]["author"]["avatarId"] == "avatar_09"
        assert answers[True]["author"] is None


def test_production_security_headers_and_docs_disabled(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("FRONTEND_URL", "https://dlink.example.com")
    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://u:p@localhost:5432/db")
    monkeypatch.setenv("JWT_SECRET", "prod-test-secret-with-at-least-32-characters!!")
    get_settings.cache_clear()

    prod_app = create_fastapi_app()
    client = TestClient(prod_app)
    assert client.get("/docs").status_code == 404
    assert client.get("/openapi.json").status_code == 404

    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.headers.get("X-Content-Type-Options") == "nosniff"
    assert health.headers.get("X-Frame-Options") == "DENY"
    assert "max-age=" in (health.headers.get("Strict-Transport-Security") or "")
    assert "default-src 'none'" in (health.headers.get("Content-Security-Policy") or "")
