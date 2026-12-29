from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.main import fastapi_app
from app.middleware.rate_limit import auth_rate_limiter, content_write_rate_limiter
from app.models import User, UserRole
from app.security.passwords import hash_password


@pytest.fixture(autouse=True)
def _p45_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "phase45-regression-jwt-secret-32chars")
    monkeypatch.setenv("ENVIRONMENT", "test")
    auth_rate_limiter._hits.clear()
    content_write_rate_limiter._hits.clear()
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture()
def p45_db():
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
        Base.metadata.drop_all(bind=engine)


def test_any_verified_google_account_and_onboarding_gate(p45_db, monkeypatch: pytest.MonkeyPatch):
    client = TestClient(fastapi_app)
    monkeypatch.setattr(
        "app.integrations.authentication.google_oauth.get_settings",
        lambda: SimpleNamespace(google_client_id="mock-google-client-id"),
    )

    def fake_verify(token: str, _req, _aud: str):
        if token == "gmail-user-1":
            return {
                "sub": "sub-gmail-101",
                "iss": "accounts.google.com",
                "email": "personal.user@gmail.com",
                "email_verified": True,
                "name": "Personal Gmail",
            }
        if token == "gmail-user-2":
            return {
                "sub": "sub-gmail-102",
                "iss": "accounts.google.com",
                "email": "second.user@gmail.com",
                "email_verified": True,
                "name": "Second Gmail",
            }
        return {
            "sub": "sub-unverified",
            "iss": "accounts.google.com",
            "email": "unverified@gmail.com",
            "email_verified": False,
            "name": "Unverified",
        }

    monkeypatch.setattr("app.integrations.authentication.google_oauth.id_token.verify_oauth2_token", fake_verify)

    # Personal Gmail accepted, unverified rejected
    assert client.post("/api/auth/google", json={"idToken": "unverified-token"}).status_code == 403
    g1 = client.post("/api/auth/google", json={"idToken": "gmail-user-1"})
    assert g1.status_code == 200
    assert g1.json()["onboardingCompleted"] is False
    h1 = {"Authorization": f"Bearer {g1.json()['token']}"}

    # Un-onboarded student is blocked from main app endpoints
    assert client.get("/api/posts", headers=h1).status_code == 403
    assert client.get("/api/communities", headers=h1).status_code == 403

    # Policies endpoint returns Terms & Guidelines without claiming official affiliation
    pol = client.get("/api/auth/policies")
    assert pol.status_code == 200
    assert "not an official" in pol.json()["officialAffiliation"].lower()

    # Removed OTP endpoints must return 404
    assert (
        client.post(
            "/api/auth/college-email/request-code",
            headers=h1,
            json={"collegeEmail": "student1@srmap.edu.in"},
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/auth/college-email/verify",
            headers=h1,
            json={"collegeEmail": "student1@srmap.edu.in", "code": "123456"},
        ).status_code
        == 404
    )

    # Rejects missing collegeEmail, missing terms, & future DOB
    assert (
        client.post(
            "/api/auth/onboarding",
            headers=h1,
            json={
                "collegeEmail": "",
                "registrationNumber": "AP23110010101",
                "officialName": "Student One Official",
                "displayName": "StuOne",
                "dateOfBirth": "2004-06-10",
                "termsAccepted": True,
            },
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/auth/onboarding",
            headers=h1,
            json={
                "collegeEmail": "student1@srmap.edu.in",
                "registrationNumber": "AP23110010101",
                "officialName": "Student One Official",
                "displayName": "StuOne",
                "dateOfBirth": "2004-06-10",
                "termsAccepted": False,
            },
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/auth/onboarding",
            headers=h1,
            json={
                "collegeEmail": "student1@srmap.edu.in",
                "registrationNumber": "AP23110010101",
                "officialName": "Student One Official",
                "displayName": "StuOne",
                "dateOfBirth": "2099-01-01",
                "termsAccepted": True,
            },
        ).status_code
        == 400
    )

    # Valid onboarding succeeds WITHOUT OTP/email verification & unlocks app
    ok = client.post(
        "/api/auth/onboarding",
        headers=h1,
        json={
            "collegeEmail": "student1@srmap.edu.in",
            "registrationNumber": "AP23110010101",
            "officialName": "Student One Official",
            "displayName": "StuOne",
            "dateOfBirth": "2004-06-10",
            "termsAccepted": True,
            "termsVersion": "v1.0",
        },
    )
    assert ok.status_code == 200
    assert ok.json()["user"]["onboardingCompleted"] is True
    assert ok.json()["user"]["termsAcceptedVersion"] == "v1.0"
    assert client.get("/api/posts", headers=h1).status_code == 200

    # Ordinary profile update cannot alter registrationNumber, officialName, collegeEmail, or DOB
    client.patch(
        "/api/users/me",
        headers=h1,
        json={
            "displayName": "StuOneUpdated",
            "registrationNumber": "HACKED999",
            "officialName": "Hacked Name",
        },
    )
    me = client.get("/api/auth/me", headers=h1).json()["user"]
    assert me["displayName"] == "StuOneUpdated"
    assert me["registrationNumber"] == "AP23110010101"
    assert me["officialName"] == "Student One Official"

    # Public post API never exposes sensitive registration fields
    post_res = client.post(
        "/api/posts",
        headers=h1,
        json={"category": "Discussion", "content": "Hello campus!"},
    )
    assert post_res.status_code == 201
    feed_author = client.get("/api/posts", headers=h1).json()["posts"][0]["author"]
    for sensitive in ("registrationNumber", "officialName", "dateOfBirth", "email", "collegeEmail"):
        assert sensitive not in feed_author

    # Second student cannot claim same college email (409) or same registrationNumber (409)
    g2 = client.post("/api/auth/google", json={"idToken": "gmail-user-2"})
    h2 = {"Authorization": f"Bearer {g2.json()['token']}"}
    assert (
        client.post(
            "/api/auth/onboarding",
            headers=h2,
            json={
                "collegeEmail": "student1@srmap.edu.in",
                "registrationNumber": "AP23110010102",
                "officialName": "Student Two Official",
                "displayName": "StuTwo",
                "dateOfBirth": "2005-02-20",
                "termsAccepted": True,
            },
        ).status_code
        == 409
    )
    assert (
        client.post(
            "/api/auth/onboarding",
            headers=h2,
            json={
                "collegeEmail": "student2@srmap.edu.in",
                "registrationNumber": "AP23110010101",
                "officialName": "Student Two Official",
                "displayName": "StuTwo",
                "dateOfBirth": "2005-02-20",
                "termsAccepted": True,
            },
        ).status_code
        == 409
    )


def test_admin_login_preserved_alongside_student_onboarding(p45_db):
    client = TestClient(fastapi_app)
    admin = User(
        registrationNumber="DLINK-SUPER-001",
        passwordHash=hash_password("SuperAdminPass123!"),
        displayName="Super Admin",
        handle="@superadmin",
        role=UserRole.SUPER_ADMIN,
        onboardingCompleted=True,
    )
    cmod = User(
        email="cmod@srmap.edu.in",
        displayName="Community Mod",
        handle="@cmod",
        role=UserRole.COMMUNITY_MODERATOR,
        onboardingCompleted=True,
    )
    p45_db.add_all([admin, cmod])
    p45_db.commit()
    p45_db.refresh(cmod)

    res = client.post(
        "/api/auth/admin/login",
        json={"registrationNumber": "DLINK-SUPER-001", "password": "SuperAdminPass123!"},
    )
    assert res.status_code == 200
    headers = {"Authorization": f"Bearer {res.json()['token']}"}
    assert client.get("/api/admin/overview", headers=headers).status_code == 200
    assert client.get("/api/admin/students", headers=headers).status_code == 200

    from app.security.jwt import sign_auth_token
    cmod_headers = {"Authorization": f"Bearer {sign_auth_token(cmod.id, cmod.role)}"}
    assert client.get("/api/admin/moderation/queue", headers=cmod_headers).status_code == 403
    assert client.get("/api/admin/students", headers=cmod_headers).status_code == 403
    assert client.get("/api/admin/appeals", headers=cmod_headers).status_code == 403
    assert client.get("/api/admin/audit-logs", headers=cmod_headers).status_code == 403
