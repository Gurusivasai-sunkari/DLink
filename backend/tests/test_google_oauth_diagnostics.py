import logging
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from google.auth import exceptions as google_exceptions

from app.api.routes import auth
from app.integrations.authentication import google_oauth


@pytest.mark.parametrize(
    "error,category",
    [
        (google_exceptions.InvalidValue("Token used too early, 1 < 2"), "issued_in_future"),
        (google_exceptions.InvalidValue("Token expired, 1 < 2"), "expired"),
        (google_exceptions.InvalidValue("Token has wrong audience PRIVATE, expected one of SECRET"), "audience_mismatch"),
        (google_exceptions.MalformedError("Could not verify token signature."), "invalid_signature"),
        (google_exceptions.MalformedError("Certificate for key id PRIVATE not found."), "signing_key_not_found"),
        (google_exceptions.MalformedError("PRIVATE malformed token"), "malformed_token"),
        (google_exceptions.GoogleAuthError("Wrong issuer. PRIVATE"), "invalid_issuer"),
        (google_exceptions.TransportError("PRIVATE URL"), "certificate_fetch_failed"),
        (google_exceptions.InvalidValue("Unsupported signature algorithm PRIVATE"), "unsupported_algorithm"),
        (google_exceptions.InvalidValue("Certificate key type does not match signature algorithm PRIVATE."), "certificate_algorithm_mismatch"),
        (google_exceptions.InvalidValue("The key algorithm PRIVATE requires the cryptography package to be installed."), "cryptography_dependency_missing"),
        (google_exceptions.InvalidValue("PRIVATE unknown value"), "invalid_value"),
        (ValueError("PRIVATE unexpected error"), "verification_error"),
    ],
)
def test_failure_logs_only_fixed_category(monkeypatch, caplog, error, category):
    def reject(_token):
        raise error

    monkeypatch.setattr(auth, "verify_google_id_token", reject)
    with caplog.at_level(logging.WARNING, logger="dlink.auth"):
        with pytest.raises(HTTPException) as caught:
            # Direct route call: no lifespan, database, network, or real credentials.
            auth.google_sign_in(auth.GoogleSignInRequest(idToken="PRIVATE-fake-token"), db=None)
    assert caught.value.status_code == 401
    assert caught.value.detail == "Google token verification failed."
    assert f"category={category}" in caplog.text
    assert "PRIVATE" not in caplog.text
    assert "SECRET" not in caplog.text
    assert all(record.exc_info is None for record in caplog.records)


def test_broken_exception_formatting_preserves_401(monkeypatch, caplog):
    class UnprintableError(Exception):
        def __str__(self):
            raise ValueError("PRIVATE formatting failure")

    test_failure_logs_only_fixed_category(
        monkeypatch, caplog, UnprintableError(), "verification_error"
    )


def test_missing_configuration_remains_503_without_traceback(monkeypatch, caplog):
    monkeypatch.setattr(google_oauth, "get_settings", lambda: SimpleNamespace(google_client_id=""))
    with caplog.at_level(logging.WARNING, logger="dlink.auth"):
        with pytest.raises(HTTPException) as caught:
            auth.google_sign_in(auth.GoogleSignInRequest(idToken="PRIVATE-fake-token"), db=None)
    assert caught.value.status_code == 503
    assert caught.value.detail == "Sign-in is temporarily unavailable."
    assert "category=configuration_error" in caplog.text
    assert "PRIVATE" not in caplog.text
    assert all(record.exc_info is None for record in caplog.records)


def test_runtime_error_does_not_log_sensitive_details(monkeypatch, caplog):
    def reject(_token):
        raise RuntimeError("PRIVATE exception contents")

    monkeypatch.setattr(auth, "verify_google_id_token", reject)
    with caplog.at_level(logging.WARNING, logger="dlink.auth"):
        with pytest.raises(HTTPException) as caught:
            auth.google_sign_in(auth.GoogleSignInRequest(idToken="PRIVATE-fake-token"), db=None)
    assert caught.value.status_code == 503
    assert "PRIVATE" not in caplog.text
    assert all(record.exc_info is None for record in caplog.records)


def test_verifier_retains_audience_and_default_clock_validation(monkeypatch):
    monkeypatch.setattr(google_oauth, "get_settings", lambda: SimpleNamespace(google_client_id="configured-client"))
    original_error = google_exceptions.InvalidValue("Token used too early, 1 < 2")

    def reject(token, request, audience):
        # No extra clock-skew argument or bypass can be passed to this signature.
        assert token == "fake-token"
        assert request is google_oauth._GOOGLE_REQUEST
        assert audience == "configured-client"
        raise original_error

    monkeypatch.setattr(google_oauth.id_token, "verify_oauth2_token", reject)
    with pytest.raises(google_exceptions.InvalidValue) as caught:
        google_oauth.verify_google_id_token("fake-token")
    assert caught.value is original_error


@pytest.mark.parametrize("verified", [True, False])
def test_verified_email_policy_preserved(monkeypatch, verified):
    monkeypatch.setattr(google_oauth, "get_settings", lambda: SimpleNamespace(google_client_id="configured-client"))
    monkeypatch.setattr(google_oauth.id_token, "verify_oauth2_token", lambda *_: {
        "iss": "https://accounts.google.com", "sub": "test-sub",
        "email": "student@gmail.com", "email_verified": verified,
    })
    if verified:
        assert google_oauth.verify_google_id_token("fake-token").email == "student@gmail.com"
    else:
        with pytest.raises(PermissionError, match="Verified Google account email is required"):
            google_oauth.verify_google_id_token("fake-token")
