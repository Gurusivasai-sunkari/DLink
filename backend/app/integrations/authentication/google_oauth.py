from dataclasses import dataclass

from google.auth.transport import requests as google_requests
from google.oauth2 import id_token

from app.core.config import get_settings

VALID_GOOGLE_ISSUERS = {"accounts.google.com", "https://accounts.google.com"}
_GOOGLE_REQUEST = google_requests.Request()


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
    if issuer and issuer not in VALID_GOOGLE_ISSUERS:
        raise PermissionError("Invalid Google token issuer.")

    google_id = str(payload.get("sub", "")).strip()
    if not google_id:
        raise PermissionError("Google subject identifier is missing.")

    email = str(payload.get("email", "")).lower().strip()
    email_verified = bool(payload.get("email_verified", False))
    if not email or not email_verified:
        raise PermissionError("Verified Google account email is required.")

    return VerifiedGoogleIdentity(
        google_id=google_id,
        email=email,
        name=str(payload.get("name") or email.split("@")[0]),
    )
