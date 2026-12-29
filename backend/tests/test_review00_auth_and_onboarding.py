"""REVIEW-00 regression tests: strict Google claims, manual college email policy, consolidated onboarding SQL."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.integrations.authentication import google_oauth
from app.main import fastapi_app
from app.models import User, UserRole, UserSession
from app.security.jwt import sign_auth_token


@pytest.fixture()
def auth_env(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'rev00.sqlite3'}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)

    sql_log: list[str] = []

    @event.listens_for(engine, "before_cursor_execute")
    def _rec(_conn, _cur, stmt, _params, _ctx, _many):
        sql_log.append(stmt)

    def _override():
        db = Session()
        try:
            yield db
        finally:
            db.close()

    prev = fastapi_app.dependency_overrides.get(get_db)
    fastapi_app.dependency_overrides[get_db] = _override
    client = TestClient(fastapi_app)
    db = Session()
    try:
        yield client, db, sql_log
    finally:
        db.close()
        if prev is not None:
            fastapi_app.dependency_overrides[get_db] = prev
        else:
            fastapi_app.dependency_overrides.pop(get_db, None)
        engine.dispose()


def _make_session_token(db, user: User) -> str:
    sess = UserSession(id=f"sess_{user.id}", userId=user.id, expiresAt=datetime.now(timezone.utc) + timedelta(days=7))
    db.add(sess)
    db.commit()
    return sign_auth_token(user.id, user.role, token_version=int(user.tokenVersion or 0), session_id=sess.id)


@pytest.mark.parametrize("bad_verified", [False, None, "false", "true", 1, 0, ["yes"], {}])
def test_google_email_verified_requires_strict_boolean_true(bad_verified, monkeypatch):
    """A03-A05: Missing, False, or malformed non-boolean email_verified MUST be rejected."""
    monkeypatch.setattr(get_settings(), "google_client_id", "test-client-id.apps.googleusercontent.com")
    payload = {
        "iss": "https://accounts.google.com",
        "sub": "google-sub-123",
        "email": "student@gmail.com",
        "email_verified": bad_verified,
        "name": "Test Student",
    }
    with patch.object(google_oauth.id_token, "verify_oauth2_token", return_value=payload):
        with pytest.raises(PermissionError):
            google_oauth.verify_google_id_token("fake-token")


def test_google_missing_issuer_rejected(monkeypatch):
    """Missing/empty iss claim MUST be rejected."""
    monkeypatch.setattr(get_settings(), "google_client_id", "test-client-id.apps.googleusercontent.com")
    payload = {
        "iss": "",
        "sub": "google-sub-123",
        "email": "student@gmail.com",
        "email_verified": True,
    }
    with patch.object(google_oauth.id_token, "verify_oauth2_token", return_value=payload):
        with pytest.raises(PermissionError):
            google_oauth.verify_google_id_token("fake-token")


def test_google_personal_gmail_accepted(monkeypatch):
    """A01-A02: Personal verified Gmail account remains supported."""
    monkeypatch.setattr(get_settings(), "google_client_id", "test-client-id.apps.googleusercontent.com")
    payload = {
        "iss": "https://accounts.google.com",
        "sub": "google-sub-personal",
        "email": "  Alice@Gmail.COM  ",
        "email_verified": True,
        "name": "Alice",
    }
    with patch.object(google_oauth.id_token, "verify_oauth2_token", return_value=payload):
        ident = google_oauth.verify_google_id_token("valid-token")
    assert ident.google_id == "google-sub-personal"
    assert ident.email == "alice@gmail.com"


def test_onboarding_manual_college_email_no_otp_and_consolidated_sql(auth_env):
    """A09, A11, A12, A15, A17, A21: Manual college email needs NO OTP and uses 1 combined dup query."""
    client, db, sql_log = auth_env
    domain = get_settings().allowed_email_domain
    u = User(
        id="r00_u1",
        email="alice@gmail.com",
        googleId="gsub_alice",
        displayName="Alice",
        handle="@alice",
        role=UserRole.STUDENT,
        onboardingCompleted=False,
        isSuspended=False,
        tokenVersion=0,
    )
    db.add(u)
    db.commit()
    tok = _make_session_token(db, u)

    sql_log.clear()
    res = client.post(
        "/api/auth/onboarding",
        headers={"Authorization": f"Bearer {tok}"},
        json={
            "collegeEmail": f"  ALICE@{domain.upper()}  ",
            "registrationNumber": "  ap24110010001  ",
            "officialName": "Alice Student",
            "displayName": "Alice S",
            "dateOfBirth": "2005-05-10",
            "termsAccepted": True,
            "termsVersion": "v1.0",
        },
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["ok"] is True
    assert body["user"]["collegeEmail"] == f"alice@{domain}"
    assert body["user"]["registrationNumber"] == "AP24110010001"
    assert body["user"]["onboardingCompleted"] is True

    # Verify consolidated SQL: 1 auth lookup + 1 combined dup check + 1 UPDATE (no separate dup_reg & dup_email!)
    dup_selects = [s for s in sql_log if "upper(" in s.lower() and "lower(" in s.lower() and "collegeEmail" in s]
    assert len(dup_selects) == 1

    # A21: Repeated submission on already-onboarded user is safely idempotent
    res2 = client.post(
        "/api/auth/onboarding",
        headers={"Authorization": f"Bearer {tok}"},
        json={
            "collegeEmail": f"alice@{domain}",
            "registrationNumber": "AP24110010001",
            "officialName": "Alice Student",
            "displayName": "Alice S",
            "dateOfBirth": "2005-05-10",
            "termsAccepted": True,
            "termsVersion": "v1.0",
        },
    )
    assert res2.status_code == 200
    assert res2.json()["ok"] is True


def test_onboarding_rejects_wrong_domain_and_duplicates(auth_env):
    """A10, A13, A14: Wrong domain 400; duplicate reg_no or college email 409 with exact message."""
    client, db, _ = auth_env
    domain = get_settings().allowed_email_domain
    existing = User(
        id="r00_ex",
        email="ex@gmail.com",
        googleId="gsub_ex",
        collegeEmail=f"taken@{domain}",
        registrationNumber="AP24110010999",
        displayName="Existing",
        handle="@existing",
        role=UserRole.STUDENT,
        onboardingCompleted=True,
        isSuspended=False,
        tokenVersion=0,
    )
    u = User(
        id="r00_new",
        email="new@gmail.com",
        googleId="gsub_new",
        displayName="New",
        handle="@newbie",
        role=UserRole.STUDENT,
        onboardingCompleted=False,
        isSuspended=False,
        tokenVersion=0,
    )
    db.add_all([existing, u])
    db.commit()
    tok = _make_session_token(db, u)
    h = {"Authorization": f"Bearer {tok}"}

    bad_dom = client.post(
        "/api/auth/onboarding",
        headers=h,
        json={
            "collegeEmail": "new@wrongdomain.com",
            "registrationNumber": "AP24110010888",
            "officialName": "New Student",
            "displayName": "New S",
            "dateOfBirth": "2005-01-01",
            "termsAccepted": True,
            "termsVersion": "v1.0",
        },
    )
    assert bad_dom.status_code == 400

    dup_reg = client.post(
        "/api/auth/onboarding",
        headers=h,
        json={
            "collegeEmail": f"fresh@{domain}",
            "registrationNumber": "AP24110010999",
            "officialName": "New Student",
            "displayName": "New S",
            "dateOfBirth": "2005-01-01",
            "termsAccepted": True,
            "termsVersion": "v1.0",
        },
    )
    assert dup_reg.status_code == 409
    assert "Registration number" in dup_reg.text

    dup_email = client.post(
        "/api/auth/onboarding",
        headers=h,
        json={
            "collegeEmail": f"taken@{domain}",
            "registrationNumber": "AP24110010777",
            "officialName": "New Student",
            "displayName": "New S",
            "dateOfBirth": "2005-01-01",
            "termsAccepted": True,
            "termsVersion": "v1.0",
        },
    )
    assert dup_email.status_code == 409
    assert "College email" in dup_email.text
