# DLink — Phase 4.6 Security Audit

## Findings Summary

| Severity | File & Location | Issue | Risk | Status |
|---|---|---|---|---|
| **High** | `backend/app/api/routes/admin.py` (`GET /students`, `GET /appeals`, `GET /audit-logs`) | Router-level dependency allowed `COMMUNITY_MODERATOR` & `MODERATOR`, and these 3 read endpoints lacked tighter route-level `require_roles(ADMIN, SUPER_ADMIN)`. | Community Moderators could list all students' `email` & `registrationNumber`, appeal emails, and admin audit logs. | **FIXED & RETESTED** |
| **Medium** | `backend/app/integrations/realtime/socketio_server.py` (`connect` handler) | Socket.IO `connect` verified JWT signature/expiry without checking `User.isSuspended` or `User.onboardingCompleted` in DB. | A newly suspended or un-onboarded student with an active JWT could complete a Socket.IO handshake. | **FIXED & RETESTED** |
| **Low** | `frontend/src/services/api.ts` (`listStudents`) | Sent `?search=...` while FastAPI `GET /api/admin/students` reads `q: str = ""`. | Admin student search filter query param would be ignored. | **FIXED & BUILD-VERIFIED** |
| **Informational** | `backend/app/api/routes/auth.py` (`google_sign_in`) | Matches existing user by `googleId` OR verified Google `email` (`email_verified=True`). | Safe for verified Google accounts, though if a staff account shares a Google email it could link `googleId`. | Documented |
| **Informational** | `backend/app/middleware/rate_limit.py` | In-memory sliding-window rate limiter per process. | Not shared across multiple Uvicorn workers without Redis. | Documented |

## Verified Controls

- **Google Auth**: Verifies ID token signature, issuer (`accounts.google.com` / `https://accounts.google.com`), audience (`GOOGLE_CLIENT_ID`), expiration, and `email_verified == True` for any valid Google account (no college-domain lock).
- **Onboarding & College Email Privacy**: Un-onboarded `STUDENT` accounts are blocked (`403`) from all main app APIs (`get_current_user` in `rbac.py`); Staff/Admin accounts are unaffected; `PATCH /api/users/me` cannot modify `collegeEmail`, `registrationNumber`, `officialName`, or `dateOfBirth`; public feeds/doubts/chat/notifications never expose those fields.
- **Anonymous Content**: Public REST and live Socket.IO broadcasts return `"author": None` on anonymous posts, comments, replies, doubts, answers, and chat messages; `authorId` is exposed only in `GET /api/admin/moderation/queue` for authorized staff.
- **Injection & Headers**: SQLAlchemy parameterized ORM queries throughout; CORS restricted to `FRONTEND_URL`; `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy` headers applied.
