# DLink — Phase 8.6 Release Candidate Checklist

Classification Legend: **PASS**, **PASS WITH LIMITATIONS**, **BLOCKED**, **FAIL**, **NOT IMPLEMENTED**, **DEFERRED**.

| Area / Requirement | Classification | Evidence / Justification |
|---|---|---|
| Landing Page & Auth Routing | **PASS** | Verified in Chrome E2E (`19/19`) and `tsc -b && vite build`. |
| Local Demo Preview Separation | **PASS** | Requires `import.meta.env.DEV && VITE_ENABLE_DEMO_MODE === 'true'`; production fails closed if `VITE_API_URL` is missing. |
| Google Sign-In (Real OAuth) | **BLOCKED** | Backend `/api/auth/google` + onboarding tests pass with mocked tokens; live flow requires `GOOGLE_CLIENT_ID` & `VITE_GOOGLE_CLIENT_ID`. |
| Admin Login & Super Admin RBAC | **PASS** | Verified via `pytest` (`test_phase8_2_qa.py`, `test_phase8_4_security.py`) and real Chrome login (`AP8888888888`). |
| Home Feed (Filters, Pagination, CRUD, Polls, Reactions, Comments, Bookmarks) | **PASS** | Verified via `pytest` (`test_phase7_2_performance.py`, `test_phase8_2_qa.py`) and Chrome E2E. |
| Communities & Group Chat (REST + Socket.IO + Membership Guards) | **PASS** | Verified via `pytest` (`test_phase4_realtime_live.py`, `test_phase8_4_security.py`). |
| Study Hub (Doubts, Answers, Solved, Notes) | **PASS** | Verified via `pytest` (`test_phase5_persistence.py`, `test_phase8_2_qa.py`). |
| Fun Zone (QOTD, Memes, Battles, Creative Corner) | **PASS** | Verified via `pytest` (`test_phase5_persistence.py`). |
| Profile, Settings, Notifications & Moderation Appeals | **PASS WITH LIMITATIONS** | Core profile, notifications, and appeals persist to backend; blocked accounts list and `Clear All` notifications are client-local. |
| Anonymous Identity & PII Privacy | **PASS** | Verified via `test_phase8_4_security.py` and Chrome DOM inspection. |
| Media Upload & Image Processing | **BLOCKED** | Pillow EXIF stripping, magic-byte & size checks verified via `pytest`; live presigned uploads require Cloudflare R2 credentials. |
| Alembic Migration Chain (`0001` → `0004`) | **PASS WITH LIMITATIONS** | Offline PostgreSQL SQL and isolated SQLite upgrade verified; live managed PostgreSQL migration requires database credentials. |
| Production Security Headers & Docs Disablement | **PASS** | Verified via `test_production_security_headers_and_docs_disabled`. |
| Rate Limiting & Socket.IO Scaling | **PASS WITH LIMITATIONS** | Single-instance in-memory sliding-window rate limiter & Socket.IO verified; multi-instance deployment will require Redis. |
| Responsive Layouts (`360px`–`1440px`) | **PASS** | `25/25` viewport/page checks passed in Chrome with `0` horizontal overflow. |
| Audio Spaces & Guess Campus Spot | **DEFERRED / PLACEHOLDER** | Audio Spaces (`Coming Soon`) and Guess Campus Spot (`Local Daily Puzzle`) preserved per V1 scope. |
| 1:1 Direct Messages, Campus Events Nav, Discover Nav | **DEFERRED** | Intentionally excluded from V1 scope. |
