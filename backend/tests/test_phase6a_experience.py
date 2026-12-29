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


@pytest.fixture(autouse=True)
def _p6a_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "phase6a-experience-jwt-secret-32chars")
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-google-client-id")
    monkeypatch.setenv("ENVIRONMENT", "test")
    auth_rate_limiter._hits.clear()
    content_write_rate_limiter._hits.clear()
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture()
def p6a_db():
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


def _mock_google(monkeypatch: pytest.MonkeyPatch, email: str, name: str, sub: str, verified: bool = True):
    monkeypatch.setattr(
        "app.integrations.authentication.google_oauth.get_settings",
        lambda: SimpleNamespace(google_client_id="mock-google-client-id"),
    )
    monkeypatch.setattr(
        "app.integrations.authentication.google_oauth.id_token.verify_oauth2_token",
        lambda _token, _req, _aud: {
            "email": email,
            "name": name,
            "sub": sub,
            "iss": "accounts.google.com",
            "email_verified": verified,
        },
    )


def test_unauthenticated_routes_rejected(p6a_db):
    client = TestClient(fastapi_app)
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/posts").status_code == 401


def test_any_verified_google_account_and_onboarding_gate(p6a_db, monkeypatch: pytest.MonkeyPatch):
    client = TestClient(fastapi_app)

    # Unverified Google account rejected
    _mock_google(monkeypatch, "unverified@gmail.com", "Unverified User", "sub-unv", verified=False)
    res_unv = client.post("/api/auth/google", json={"idToken": "mock-google-id-token-unv"})
    assert res_unv.status_code in (400, 401, 403)

    # Personal Gmail account accepted
    _mock_google(monkeypatch, "student.personal@gmail.com", "Personal Name", "sub-p6a-1", verified=True)
    res_login = client.post("/api/auth/google", json={"idToken": "mock-google-id-token-1"})
    assert res_login.status_code == 200
    body = res_login.json()
    token = body["token"]
    assert body["user"]["onboardingCompleted"] is False

    # Protected feed blocked until onboarding completes
    headers = {"Authorization": f"Bearer {token}"}
    assert client.get("/api/posts", headers=headers).status_code == 403

    # Complete onboarding without OTP verification
    res_onboard = client.post(
        "/api/auth/onboarding",
        headers=headers,
        json={
            "collegeEmail": "student.one@srmap.edu.in",
            "registrationNumber": "AP23110010991",
            "officialName": "Student Official One",
            "displayName": "CampusOne",
            "dateOfBirth": "2005-04-12",
            "termsAccepted": True,
        },
    )
    assert res_onboard.status_code == 200
    assert res_onboard.json()["user"]["onboardingCompleted"] is True
    assert res_onboard.json()["user"]["displayName"] == "CampusOne"

    # Session restoration via /api/auth/me succeeds and main feed is accessible
    res_me = client.get("/api/auth/me", headers=headers)
    assert res_me.status_code == 200
    assert res_me.json()["user"]["displayName"] == "CampusOne"
    assert client.get("/api/posts", headers=headers).status_code == 200


def test_account_switching_and_profile_privacy(p6a_db, monkeypatch: pytest.MonkeyPatch):
    client = TestClient(fastapi_app)

    # Account A
    _mock_google(monkeypatch, "alpha.user@gmail.com", "Alpha G", "sub-alpha", verified=True)
    tok_a = client.post("/api/auth/google", json={"idToken": "mock-google-id-token-a"}).json()["token"]
    hdr_a = {"Authorization": f"Bearer {tok_a}"}
    assert client.post(
        "/api/auth/onboarding",
        headers=hdr_a,
        json={
            "collegeEmail": "alpha@srmap.edu.in",
            "registrationNumber": "AP23110010992",
            "officialName": "Alpha Secret Official",
            "displayName": "AlphaPublic",
            "dateOfBirth": "2004-08-21",
            "termsAccepted": True,
        },
    ).status_code == 200

    # Account A creates a public post
    post_res = client.post(
        "/api/posts",
        headers=hdr_a,
        json={
            "title": "Hello DLink",
            "content": "Testing real backend feed",
            "category": "campus",
            "isAnonymous": False,
        },
    )
    assert post_res.status_code in (200, 201)

    # Switch to Account B
    _mock_google(monkeypatch, "beta.user@outlook.com", "Beta O", "sub-beta", verified=True)
    tok_b = client.post("/api/auth/google", json={"idToken": "mock-google-id-token-b"}).json()["token"]
    hdr_b = {"Authorization": f"Bearer {tok_b}"}
    assert client.post(
        "/api/auth/onboarding",
        headers=hdr_b,
        json={
            "collegeEmail": "beta@srmap.edu.in",
            "registrationNumber": "AP23110010993",
            "officialName": "Beta Secret Official",
            "displayName": "BetaPublic",
            "dateOfBirth": "2005-01-15",
            "termsAccepted": True,
        },
    ).status_code == 200

    me_b = client.get("/api/auth/me", headers=hdr_b).json()["user"]
    assert me_b["displayName"] == "BetaPublic"
    assert me_b["email"] == "beta.user@outlook.com"

    # Account B reads feed; Account A's private fields must never appear
    feed = client.get("/api/posts", headers=hdr_b).json()
    feed_text = str(feed)
    assert "AlphaPublic" in feed_text
    assert "Alpha Secret Official" not in feed_text
    assert "alpha@srmap.edu.in" not in feed_text
    assert "AP23110010992" not in feed_text
    assert "2004-08-21" not in feed_text
