# DLink — Phase 8.4 Security Audit

> **Important Scope Note:** This is a defensive source-code, configuration, and automated-test security audit of the DLink application. It is **not** a third-party penetration test and does **not** certify production security without real external infrastructure configuration (PostgreSQL, Google OAuth, Cloudflare R2, and distributed Redis rate-limiting).

## 1. Authentication & Session Security
- **JWT Validation (`backend/app/security/jwt.py`):** Enforces `HS256` algorithm, explicit `ISSUER = "dlink-srmap-api"`, `AUDIENCE = "dlink-srmap-web"`, `exp`/`iat` required claims, `LEEWAY_SECONDS = 10`, and minimum 32-character `JWT_SECRET`.
- **Live DB Authorization (`backend/app/security/rbac.py`):** `_decode_and_load_user` queries the database on every request, ignoring token-embedded roles in favor of live `user.role`, and enforces `isSuspended` and `onboardingCompleted` server-side.
- **Session Storage (`frontend/src/features/auth/mockAuth.ts`):** Auth tokens are stored in `sessionStorage` (clears on tab close) and explicitly wiped from legacy `localStorage` keys; `endSession()` clears `sessionStorage` and increments `sessionEpoch` to prevent stale async hydration.
- **Automated Verification:** `test_jwt_tampering_wrong_alg_expired_and_role_escalation_blocked`, `test_suspended_user_expired_invalid_and_role_enforcement`, `test_any_verified_google_account_and_onboarding_gate`.

## 2. RBAC, Ownership & Community Chat Authorization
- **Admin & Super Admin Separation:** `require_roles` enforces server-side RBAC. Only `SUPER_ADMIN` can promote/demote roles (`PATCH /api/admin/students/{id}/role`).
- **Community Chat Findings & Remediations (`backend/app/api/routes/communities.py`):**
  - **[HIGH — Fixed]** `GET /api/communities/{community_id}/messages` (`list_community_messages`) previously lacked a `CommunityMember` check, allowing any authenticated non-member to read community chat via REST. Fixed via shared `_require_community_access(db, community_id, auth)` returning `403` (`"Join this community first."`).
  - **[MEDIUM — Fixed]** `POST /api/communities/{community_id}/messages/{message_id}/react` (`react_community_message`) lacked a `CommunityMember` check. Fixed via `_require_community_access`.
  - **[MEDIUM — Fixed]** `DELETE /api/communities/{community_id}/messages/{message_id}` (`delete_community_message`) previously allowed `UserRole.COMMUNITY_MODERATOR` to delete messages in any community without checking per-community moderator assignment. Fixed by requiring `CommunityMember.isModerator == True` for `COMMUNITY_MODERATOR`, while preserving campus-wide oversight for `MODERATOR`, `ADMIN`, and `SUPER_ADMIN`.
- **Realtime Socket.IO (`backend/app/integrations/realtime/socketio_server.py`):** Verified `connect` validates JWT, `isSuspended`, and `onboardingCompleted`, and `community:join` enforces `CommunityMember` (or staff oversight roles).

## 3. Input Validation, Media Security & Security Configuration
- **XSS & SQL Injection:** React JSX escaping is used consistently; zero `dangerouslySetInnerHTML` or `eval(` calls in `frontend/src` (only `GoogleSignInButton.tsx` clears its container with `innerHTML = ''`). Backend uses SQLAlchemy ORM parameterized queries and Pydantic v2 validation.
- **Media & Image Processing (`backend/app/api/routes/media.py`):** Enforces `ALLOWED_MEDIA_RULES` MIME/extension/size checks, magic-byte validation, `Image.MAX_IMAGE_PIXELS = 40_000_000` decompression-bomb guard, Pillow EXIF/GPS stripping, and owner-or-moderator deletion (`404` for unauthorized probing). Real Cloudflare R2 uploads remain **Blocked by external credentials**.
- **Production Security Headers & Docs (`backend/app/main.py`):** Verified via `test_production_security_headers_and_docs_disabled` that when `ENVIRONMENT=production`, `/docs`, `/redoc`, and `/openapi.json` return `404`, and `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `Strict-Transport-Security`, and `Content-Security-Policy` headers are set.
- **Rate Limiting (`backend/app/middleware/rate_limit.py`):** **[Informational / Architectural]** Sliding-window rate limiters are in-memory (`_hits` dict); single-instance only until Redis-backed rate limiting is deployed at multi-instance scale.
