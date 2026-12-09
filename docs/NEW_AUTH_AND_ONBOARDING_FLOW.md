# DLink — New Authentication & Onboarding Flow

## 1. Student Google Sign-In (`POST /api/auth/google`)

1. Student clicks Google Sign-In (`GoogleSignInButton.tsx`).
2. Backend `verify_google_id_token()` verifies Google ID token signature, audience (`GOOGLE_CLIENT_ID`), issuer (`accounts.google.com`), expiration, and `email_verified == True` — **accepting any valid Google account**.
3. Backend creates or loads the `User` record (`User.email = google_email`, `onboardingCompleted = False` for new accounts) and returns a signed JWT + `onboardingCompleted` flag.

## 2. Mandatory Registration (`POST /api/auth/onboarding`)

- **College Email (Mandatory, No OTP Verification)**:
  - Collected during onboarding and stored in `User.collegeEmail` (unique constraint prevents duplicate claims, but uniqueness is NOT treated as proof of ownership).
  - No OTPs or verification links are sent, and onboarding is never blocked on email verification.
  - Purpose: security-related contact, institutional contact retention, and authorized manual cross-checking against `officialName` when legitimately required.
- **Identity & Policy Fields**:
  - Unique `registrationNumber` (`409` on duplicate), `officialName` (as entered from college portal, not auto-verified), `displayName` (public identity), valid non-future `dateOfBirth` (`YYYY-MM-DD`, age 15–100 computed dynamically without storing an age column), and `termsAccepted == True`.
  - Records `termsAcceptedVersion` (`"v1.0"`) and `termsAcceptedAt` (UTC timestamp) and sets `onboardingCompleted = True`.
- `get_current_user` in `rbac.py` blocks un-onboarded `STUDENT` users (`403`) from all main app APIs (`posts`, `communities`, `study`, `media`, etc.) until onboarding completes.
- `PATCH /api/users/me` restricts edits to mutable profile fields only; `registrationNumber`, `officialName`, `collegeEmail`, `dateOfBirth`, and `email` cannot be altered through ordinary profile updates.

## 3. Privacy Guarantees

- Public student endpoints (`GET /api/posts`, `GET /api/study/doubts`, `GET /api/communities/{id}/messages`, `GET /api/users/notifications`, search) never include `email`, `collegeEmail`, `registrationNumber`, `officialName`, or `dateOfBirth` — only `displayName` (`author.displayName`/`name`).
