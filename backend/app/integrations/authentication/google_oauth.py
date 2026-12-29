from dataclasses import dataclass

from google.auth import exceptions as google_exceptions
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token

from app.core.config import get_settings

VALID_GOOGLE_ISSUERS = {"accounts.google.com", "https://accounts.google.com"}
_GOOGLE_REQUEST = google_requests.Request()


def google_verification_failure_category(exc: Exception) -> str:
    """Return only fixed labels; library messages may contain audience values."""
    try:
        message = str(exc)
    except Exception:
        return "verification_error"
    if isinstance(exc, google_exceptions.InvalidValue):
        for prefix, category in (
            ("Token used too early,", "issued_in_future"),
            ("Token expired,", "expired"),
            ("Token has wrong audience ", "audience_mismatch"),
            ("Unsupported signature algorithm ", "unsupported_algorithm"),
            ("Certificate key type does not match signature algorithm ", "certificate_algorithm_mismatch"),
        ):
            if message.startswith(prefix):
                return category
        if message.startswith("The key algorithm ") and "requires the cryptography package" in message:
            return "cryptography_dependency_missing"
        return "invalid_value"
    if isinstance(exc, google_exceptions.MalformedError):
        if message == "Could not verify token signature.":
            return "invalid_signature"
        if message.startswith("Certificate for key id "):
            return "signing_key_not_found"
        return "malformed_token"
    if isinstance(exc, google_exceptions.TransportError):
        return "certificate_fetch_failed"
    if isinstance(exc, google_exceptions.GoogleAuthError) and message.startswith("Wrong issuer."):
        return "invalid_issuer"
    return "verification_error"


@dataclass
class VerifiedGoogleIdentity:
    google_id: str
    email: str
    name: str


def verify_google_id_token(token: str) -> VerifiedGoogleIdentity:
    """
    Verify Google ID token signature, audience, expiration, issuer, and email_verified.
    Accepts ANY valid verified Google account (personal Gmail, institutional, etc.).
    College email ownership is collected separately during onboarding.
    """
    settings = get_settings()
    client_id = settings.google_client_id.strip().strip('"').strip("'")

    if not client_id:
        raise RuntimeError("Google OAuth is not configured (missing GOOGLE_CLIENT_ID).")

    payload = id_token.verify_oauth2_token(
        token,
        _GOOGLE_REQUEST,
        client_id,
    )

    issuer = str(payload.get("iss", "")).strip()
    if not issuer or issuer not in VALID_GOOGLE_ISSUERS:
        raise PermissionError("Invalid Google token issuer.")

    google_id = str(payload.get("sub", "")).strip()
    if not google_id:
        raise PermissionError("Google subject identifier is missing.")

    email = str(payload.get("email", "")).lower().strip()
    # Strict boolean identity: reject strings like "false", ints, or malformed claims.
    raw_verified = payload.get("email_verified")
    email_verified = raw_verified is True
    if not email or not email_verified:
        raise PermissionError("Verified Google account email is required.")

    return VerifiedGoogleIdentity(
        google_id=google_id,
        email=email,
        name=str(payload.get("name") or email.split("@")[0]),
    )
