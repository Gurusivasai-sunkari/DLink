from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Generator

import jwt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.integrations.authentication import google_oauth
from app.main import fastapi_app
from app.middleware.rate_limit import auth_rate_limiter, content_write_rate_limiter
from app.security.jwt import ALGORITHM, AUDIENCE, ISSUER


@pytest.fixture(autouse=True)
def _test_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-key-at-least-32-chars")
    monkeypatch.setenv("ENVIRONMENT", "test")
    get_settings.cache_clear()
    auth_rate_limiter._hits.clear()
    content_write_rate_limiter._hits.clear()
    yield
    auth_rate_limiter._hits.clear()
    content_write_rate_limiter._hits.clear()
    get_settings.cache_clear()


@pytest.fixture()
def client() -> Generator[TestClient, None, None]:
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    Base.metadata.create_all(bind=engine)

    def override_get_db() -> Generator[Session, None, None]:
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    fastapi_app.dependency_overrides[get_db] = override_get_db
    with TestClient(fastapi_app) as test_client:
        yield test_client
    fastapi_app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=engine)
    engine.dispose()


def _mock_google_payload(
    monkeypatch: pytest.MonkeyPatch,
    *,
    sub: str = "google_sub_10_2",
    email: str = "personal.student@gmail.com",
    email_verified: bool = True,
    name: str = "Test Student",
    iss: str = "https://accounts.google.com",
    error: Exception | None = None,
):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-google-client-id.apps.googleusercontent.com")
    get_settings.cache_clear()

    def _fake_verify(token: str, _request, audience: str):
        assert audience == "test-google-client-id.apps.googleusercontent.com"
        if error is not None:
            raise error
        return {
            "sub": sub,
            "email": email,
            "email_verified": email_verified,
            "name": name,
            "iss": iss,
            "aud": audience,
        }

    monkeypatch.setattr(google_oauth.id_token, "verify_oauth2_token", _fake_verify)


def test_google_signin_accepts_any_verified_google_account_and_routes_onboarding(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    # 1. Valid Google ID token with personal @gmail.com (no domain restriction)
    _mock_google_payload(
        monkeypatch,
        sub="sub_gmail_user_1",
        email="anyone.person@gmail.com",
        email_verified=True,
        name="Anyone Person",
    )
    res = client.post("/api/auth/google", json={"idToken": "valid-mock-google-id-token"})
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["onboardingCompleted"] is False
    assert data["user"]["email"] == "anyone.person@gmail.com"
    assert data["user"]["role"] == "student"
    token = data["token"]

    # 11. Incomplete onboarding blocks protected routes, allows /api/auth/me and /api/auth/onboarding
    blocked = client.get("/api/posts", headers={"Authorization": f"Bearer {token}"})
    assert blocked.status_code == 403

    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200
    assert me.json()["user"]["onboardingCompleted"] is False

    # Wrong college email domain (e.g. srmapu.edu.in) rejected with field-specific message
    wrong_domain = client.post(
        "/api/auth/onboarding",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "collegeEmail": "anyone@srmapu.edu.in",
            "registrationNumber": "AP23110010001",
            "officialName": "Anyone Person",
            "displayName": "Anyone",
            "dateOfBirth": "2004-05-10",
            "termsAccepted": True,
            "termsVersion": "v1.0",
        },
    )
    assert wrong_domain.status_code == 400
    assert "@srmap.edu.in" in wrong_domain.json()["error"]

    # 13. Missing Terms acceptance rejected
    no_terms = client.post(
        "/api/auth/onboarding",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "collegeEmail": "anyone@srmap.edu.in",
            "registrationNumber": "AP23110010001",
            "officialName": "Anyone Person",
            "displayName": "Anyone",
            "dateOfBirth": "2004-05-10",
            "termsAccepted": False,
            "termsVersion": "v1.0",
        },
    )
    assert no_terms.status_code == 400

    # 14. Future DOB rejected
    future_dob = (datetime.now(timezone.utc).date() + timedelta(days=30)).isoformat()
    bad_dob = client.post(
        "/api/auth/onboarding",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "collegeEmail": "anyone@srmap.edu.in",
            "registrationNumber": "AP23110010001",
            "officialName": "Anyone Person",
            "displayName": "Anyone",
            "dateOfBirth": future_dob,
            "termsAccepted": True,
            "termsVersion": "v1.0",
        },
    )
    assert bad_dob.status_code == 400

    # 12. Valid onboarding completion records termsVersion & termsAcceptedAt
    done = client.post(
        "/api/auth/onboarding",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "collegeEmail": "anyone@srmap.edu.in",
            "registrationNumber": "AP23110010001",
            "officialName": "Anyone Person",
            "displayName": "Anyone Public",
            "dateOfBirth": "2004-05-10",
            "termsAccepted": True,
            "termsVersion": "v1.0",
        },
    )
    assert done.status_code == 200, done.text
    done_user = done.json()["user"]
    assert done_user["onboardingCompleted"] is True
    assert done_user["termsAcceptedVersion"] == "v1.0"
    assert done_user["termsAcceptedAt"] is not None

    # Protected route now succeeds
    posts = client.get("/api/posts", headers={"Authorization": f"Bearer {token}"})
    assert posts.status_code == 200

    # 6. Existing user login by Google sub returns completed onboarding & preserves identity
    rel = client.post("/api/auth/google", json={"idToken": "valid-mock-google-id-token"})
    assert rel.status_code == 200
    assert rel.json()["onboardingCompleted"] is True
    assert rel.json()["user"]["id"] == done_user["id"]

    # 20. Logout endpoint works when authenticated, 401 when unauthenticated
    assert client.post("/api/auth/logout").status_code == 401
    assert client.post("/api/auth/logout", headers={"Authorization": f"Bearer {token}"}).status_code == 200


def test_google_token_rejection_cases(client: TestClient, monkeypatch: pytest.MonkeyPatch):
    # 2. Invalid token
    _mock_google_payload(monkeypatch, error=ValueError("Invalid token"))
    assert client.post("/api/auth/google", json={"idToken": "bad-token-12345"}).status_code == 401

    # 3. Expired token
    _mock_google_payload(monkeypatch, error=ValueError("Token expired"))
    assert client.post("/api/auth/google", json={"idToken": "expired-token-12345"}).status_code == 401

    # 4. Wrong audience
    _mock_google_payload(monkeypatch, error=ValueError("Token has wrong audience"))
    assert client.post("/api/auth/google", json={"idToken": "wrong-aud-token-12345"}).status_code == 401

    # 5. Unverified Google email
    _mock_google_payload(monkeypatch, email="unverified@gmail.com", email_verified=False)
    assert client.post("/api/auth/google", json={"idToken": "unverified-token-12345"}).status_code == 403


def test_duplicate_identities_and_onboarding_uniqueness(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    # User A signs in and completes onboarding
    _mock_google_payload(monkeypatch, sub="sub_dup_a", email="dupa@gmail.com")
    tok_a = client.post("/api/auth/google", json={"idToken": "tok-dup-a-12345"}).json()["token"]
    r_a = client.post(
        "/api/auth/onboarding",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={
            "collegeEmail": "dupa@srmap.edu.in",
            "registrationNumber": "AP23110010099",
            "officialName": "Dup A",
            "displayName": "Dup A",
            "dateOfBirth": "2004-01-01",
            "termsAccepted": True,
            "termsVersion": "v1.0",
        },
    )
    assert r_a.status_code == 200

    # 8. Different Google sub trying to claim same email -> rejected (403)
    _mock_google_payload(monkeypatch, sub="sub_attacker", email="dupa@gmail.com")
    assert client.post("/api/auth/google", json={"idToken": "tok-attacker-12345"}).status_code == 403

    # User B signs in
    _mock_google_payload(monkeypatch, sub="sub_dup_b", email="dupb@gmail.com")
    tok_b = client.post("/api/auth/google", json={"idToken": "tok-dup-b-12345"}).json()["token"]

    # 9. Duplicate collegeEmail -> 409
    dup_email_res = client.post(
        "/api/auth/onboarding",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={
            "collegeEmail": "dupa@srmap.edu.in",
            "registrationNumber": "AP23110010100",
            "officialName": "Dup B",
            "displayName": "Dup B",
            "dateOfBirth": "2004-02-02",
            "termsAccepted": True,
            "termsVersion": "v1.0",
        },
    )
    assert dup_email_res.status_code == 409

    # 10. Duplicate registrationNumber -> 409
    dup_reg_res = client.post(
        "/api/auth/onboarding",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={
            "collegeEmail": "dupb@srmap.edu.in",
            "registrationNumber": "AP23110010099",
            "officialName": "Dup B",
            "displayName": "Dup B",
            "dateOfBirth": "2004-02-02",
            "termsAccepted": True,
            "termsVersion": "v1.0",
        },
    )
    assert dup_reg_res.status_code == 409


def test_session_security_role_escalation_and_privacy(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    # 15. Unauthenticated protected API -> 401
    assert client.get("/api/posts").status_code == 401

    # 16. Expired DLink JWT -> 401
    secret = get_settings().jwt_secret
    expired_jwt = jwt.encode(
        {
            "userId": "student_1",
            "role": "STUDENT",
            "iat": datetime.now(timezone.utc) - timedelta(hours=2),
            "exp": datetime.now(timezone.utc) - timedelta(hours=1),
            "iss": ISSUER,
            "aud": AUDIENCE,
        },
        secret,
        algorithm=ALGORITHM,
    )
    assert client.get("/api/posts", headers={"Authorization": f"Bearer {expired_jwt}"}).status_code == 401
    assert client.get("/api/posts", headers={"Authorization": "Bearer invalid.jwt.token"}).status_code == 401

    # Create two onboarded students
    _mock_google_payload(monkeypatch, sub="sub_priv_1", email="priv1@gmail.com")
    tok_1 = client.post("/api/auth/google", json={"idToken": "tok-priv-1-12345"}).json()["token"]
    client.post(
        "/api/auth/onboarding",
        headers={"Authorization": f"Bearer {tok_1}"},
        json={
            "collegeEmail": "priv1@srmap.edu.in",
            "registrationNumber": "AP23110010201",
            "officialName": "Secret Official One",
            "displayName": "Public One",
            "dateOfBirth": "2004-03-15",
            "termsAccepted": True,
            "termsVersion": "v1.0",
        },
    )

    _mock_google_payload(monkeypatch, sub="sub_priv_2", email="priv2@gmail.com")
    tok_2 = client.post("/api/auth/google", json={"idToken": "tok-priv-2-12345"}).json()["token"]
    client.post(
        "/api/auth/onboarding",
        headers={"Authorization": f"Bearer {tok_2}"},
        json={
            "collegeEmail": "priv2@srmap.edu.in",
            "registrationNumber": "AP23110010202",
            "officialName": "Secret Official Two",
            "displayName": "Public Two",
            "dateOfBirth": "2004-04-16",
            "termsAccepted": True,
            "termsVersion": "v1.0",
        },
    )

    # 17. Role escalation attempt: student cannot access admin endpoints or PATCH protected fields
    assert client.get("/api/admin/overview", headers={"Authorization": f"Bearer {tok_1}"}).status_code == 403
    patch_res = client.patch(
        "/api/users/me",
        headers={"Authorization": f"Bearer {tok_1}"},
        json={
            "displayName": "Public One Renamed",
            "role": "super_admin",
            "registrationNumber": "HACKED999",
            "collegeEmail": "hacked@srmap.edu.in",
        },
    )
    assert patch_res.status_code == 200
    me_after = client.get("/api/auth/me", headers={"Authorization": f"Bearer {tok_1}"}).json()["user"]
    assert me_after["role"] == "student"
    assert me_after["registrationNumber"] == "AP23110010201"
    assert me_after["collegeEmail"] == "priv1@srmap.edu.in"

    # 18 & 19. Public feed & anonymous post privacy
    created_post = client.post(
        "/api/posts",
        headers={"Authorization": f"Bearer {tok_1}"},
        json={
            "content": "Anonymous question from student 1",
            "category": "question",
            "isAnonymous": True,
        },
    )
    assert created_post.status_code == 201, created_post.text

    feed_res = client.get("/api/posts", headers={"Authorization": f"Bearer {tok_2}"})
    assert feed_res.status_code == 200
    feed_text = feed_res.text
    assert "priv1@gmail.com" not in feed_text
    assert "priv1@srmap.edu.in" not in feed_text
    assert "AP23110010201" not in feed_text
    assert "Secret Official One" not in feed_text
    assert "2004-03-15" not in feed_text
    assert "Public One Renamed" not in feed_text


@pytest.mark.parametrize(
    "bad_email",
    [
        "",
        "   ",
        "student@gmail.com",
        "student@yahoo.com",
        "student@srmapu.edu.in",
        "student@srmap.in",
        "student@students.srmap.edu.in",
        "student@srmap.edu.in.example.com",
        "student@fakesrmap.edu.in",
        "student@srmap.edu.in.com",
        "student@srmap.edu",
        "@srmap.edu.in",
        "student@@srmap.edu.in",
        "student@srmap.edu.in,other@srmap.edu.in",
        "stu dent@srmap.edu.in",
    ],
)
def test_onboarding_rejects_invalid_and_lookalike_college_emails(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, bad_email: str
):
    _mock_google_payload(monkeypatch, sub="sub_bad_email_check", email="valid.workspace@acme.org")
    res = client.post("/api/auth/google", json={"idToken": "tok-workspace-12345"})
    assert res.status_code == 200
    token = res.json()["token"]

    bad = client.post(
        "/api/auth/onboarding",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "collegeEmail": bad_email,
            "registrationNumber": "AP23110010501",
            "officialName": "Workspace Student",
            "displayName": "Workspace Student",
            "dateOfBirth": "2004-06-15",
            "termsAccepted": True,
            "termsVersion": "v1.0",
        },
    )
    assert bad.status_code == 400, f"Expected 400 for {bad_email!r}, got {bad.status_code}: {bad.text}"


def test_onboarding_normalizes_valid_institutional_email_and_handles_missing_google_email(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    # Missing Google email is rejected
    _mock_google_payload(monkeypatch, sub="sub_no_email", email="", email_verified=True)
    assert client.post("/api/auth/google", json={"idToken": "tok-no-email-12345"}).status_code == 403

    # Verified Google Workspace identity with uppercase + surrounding whitespace college email
    _mock_google_payload(monkeypatch, sub="sub_norm_1", email="alice.smith@company.org", email_verified=True)
    tok_1 = client.post("/api/auth/google", json={"idToken": "tok-norm-1-12345"}).json()["token"]
    ok = client.post(
        "/api/auth/onboarding",
        headers={"Authorization": f"Bearer {tok_1}"},
        json={
            "collegeEmail": "  Alice_Smith@SRMAP.EDU.IN  ",
            "registrationNumber": "  ap23110010601  ",
            "officialName": "Alice Smith",
            "displayName": "Alice",
            "dateOfBirth": "2004-07-01",
            "termsAccepted": True,
            "termsVersion": "v1.0",
        },
    )
    assert ok.status_code == 200, ok.text
    user = ok.json()["user"]
    assert user["email"] == "alice.smith@company.org"
    assert user["collegeEmail"] == "alice_smith@srmap.edu.in"
    assert user["registrationNumber"] == "AP23110010601"

    # Case/whitespace duplicate college email rejected
    _mock_google_payload(monkeypatch, sub="sub_norm_2", email="bob.smith@gmail.com", email_verified=True)
    tok_2 = client.post("/api/auth/google", json={"idToken": "tok-norm-2-12345"}).json()["token"]
    dup = client.post(
        "/api/auth/onboarding",
        headers={"Authorization": f"Bearer {tok_2}"},
        json={
            "collegeEmail": "alice_smith@srmap.edu.in",
            "registrationNumber": "AP23110010602",
            "officialName": "Bob Smith",
            "displayName": "Bob",
            "dateOfBirth": "2004-07-02",
            "termsAccepted": True,
            "termsVersion": "v1.0",
        },
    )
    assert dup.status_code == 409


def test_onboarding_integrity_error_returns_conflict(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    from sqlalchemy.exc import IntegrityError

    _mock_google_payload(monkeypatch, sub="sub_race_1", email="race1@gmail.com", email_verified=True)
    tok = client.post("/api/auth/google", json={"idToken": "tok-race-1-12345"}).json()["token"]

    orig_commit = Session.commit

    def _boom(self):
        raise IntegrityError("INSERT", {}, Exception("UNIQUE constraint failed"))

    monkeypatch.setattr(Session, "commit", _boom)
    res = client.post(
        "/api/auth/onboarding",
        headers={"Authorization": f"Bearer {tok}"},
        json={
            "collegeEmail": "race.student@srmap.edu.in",
            "registrationNumber": "AP23110010777",
            "officialName": "Race Student",
            "displayName": "Race",
            "dateOfBirth": "2004-08-08",
            "termsAccepted": True,
            "termsVersion": "v1.0",
        },
    )
    monkeypatch.setattr(Session, "commit", orig_commit)
    assert res.status_code == 409
