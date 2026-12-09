# DLink — Phase 2 Security & Moderation Audit

## 1. Authentication & Authorization Findings

- **Google OAuth (`backend/app/integrations/authentication/google_oauth.py`)**:
  - Verifies Google ID tokens server-side via `google.oauth2.id_token.verify_oauth2_token`.
  - Enforces `email_verified == True` and exact `@srmapu.edu.in` domain match (`ALLOWED_EMAIL_DOMAIN`).
  - Mock-tested in `pytest` (`test_google_auth_domain_and_verification`); **live verification requires `GOOGLE_CLIENT_ID`**.
- **Admin Login & Super Admin Bootstrap (`auth.py`, `bootstrap.py`, `passwords.py`)**:
  - Uses `bcrypt` password hashing and `PyJWT` (`HS256`).
  - `ensure_super_admin_bootstrap()` creates `DLINK-SUPER-001` once with `mustChangePassword=True` and generates a random one-time password if `SUPER_ADMIN_INITIAL_PASSWORD` is unset.
  - Mandatory password change endpoint (`POST /api/auth/admin/change-password`) verified in `pytest`.
- **5-Tier RBAC (`rbac.py`)**:
  - All 5 roles (`STUDENT`, `COMMUNITY_MODERATOR`, `MODERATOR`, `ADMIN`, `SUPER_ADMIN`) verified in `test_five_rbac_levels_and_super_admin_bootstrap`.
  - Ordinary students receive `403` on moderation, event creation, and admin routes; regular `ADMIN` receives `403` on `SUPER_ADMIN`-only role promotion.
- **Known Residual Risk**:
  - `get_current_user` validates the stateless JWT signature and expiry without querying `User.isSuspended` on every request; therefore, a user suspended *after* login retains API access until their JWT expires (login endpoints do block suspended users).
- **Rate Limiting (`app/middleware/rate_limit.py`)**:
  - `SlidingWindowRateLimiter` returns `429` when thresholds are exceeded (verified in `test_sliding_window_rate_limiter`). Note: in-memory per-process storage resets on restart and is not shared across multiple workers without Redis.

## 2. Anonymous Identity Protection

- `GET /api/posts` and `GET /api/communities/{id}/messages` return `"author": None` when `isAnonymous=True`.
- Underlying `authorId` remains stored in PostgreSQL and is exposed only in `GET /api/admin/moderation/queue` for authorized moderators/admins.

## 3. Moderation Engine Verification (`app/moderation/engine.py`, `pipeline.py`)

- **Parity with Original Node.js Engine**:
  - Preserves zero-width character stripping (`\u200B-\u200D\uFEFF`), NFKD/NFKC Unicode + diacritic stripping, configurable leetspeak substitution (`@`, `4`, `3`, `1`, `!`, `0`, `$`, `5`, `7`), repeated character collapse, separator/punctuation obfuscation collapse (`s p a m`, `s.c.a.m`, `c-h-e-a-t-i-n-g`), word-boundary guards, and safe-word exclusions.
- **No Auto-Punishment**:
  - Keyword matches set `moderationStatus=PENDING_REVIEW` and store `moderationEvidence` JSON without incrementing `User.strikeCount` or suspending the author automatically.
- **Test Coverage (`tests/test_moderation.py`)**:
  - 10 bypass/obfuscation cases passed.
  - 8 benign false-positive cases (`classic`, `passion`, `assessment`, `grass`, `scunthorpe`, `therapist`, `analyst`, etc.) passed.
  - 6,008-keyword trie build + scan passed within performance thresholds.
