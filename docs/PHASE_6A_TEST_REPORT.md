# DLink Phase 6A — Test Report

**Date:** 2026-12-10  
**Scope:** Backend pytest suite (including Phase 6A tests) and Frontend TypeScript + Vite production build

---

## 1. Backend Verification (`pytest`)

- **Command:** `.\.venv\Scripts\python.exe -m pytest -v` (run in `DLink/backend`)
- **Result:** **28 passed, 0 failed** (1 Starlette `httpx` deprecation warning) in 22.33s
- **Environment:** Isolated SQLite in-memory database (`sqlite://` with `StaticPool`) and mocked Google OAuth ID token verification (`app.integrations.authentication.google_oauth.id_token.verify_oauth2_token`).

### Phase 6A Backend Tests Added (`backend/tests/test_phase6a_experience.py`)
1. `test_unauthenticated_routes_rejected` — Verifies `GET /api/auth/me` and `GET /api/posts` return `401` without a JWT.
2. `test_any_verified_google_account_and_onboarding_gate` — Verifies unverified Google accounts are rejected, personal Gmail accounts (`@gmail.com`) are accepted, un-onboarded students receive `403` on `/api/posts`, onboarding succeeds without OTP verification, and `GET /api/auth/me` restores the session and unlocks `/api/posts`.
3. `test_account_switching_and_profile_privacy` — Verifies switching from Google Account A (`@gmail.com`) to Account B (`@outlook.com`) returns Account B's profile and ensures Account A's `officialName`, `collegeEmail`, `registrationNumber`, and `dateOfBirth` never appear in feed responses.

### Existing Regression Coverage Maintained (25/25)
- `test_api_and_db.py` (7 passed)
- `test_moderation.py` (4 passed)
- `test_phase2_audit.py` (5 passed)
- `test_phase3_e2e.py` (3 passed)
- `test_phase4_5_regression.py` (2 passed)
- `test_phase4_realtime_live.py` (2 passed)
- `test_phase5_persistence.py` (2 passed)

---

## 2. Frontend Verification (`tsc -b && vite build`)

- **Command:** `npm run build` (run in `DLink/frontend`)
- **Result:** **Passed** (`2095 modules transformed`, built in `7.69s`)
- **Output:** `dist/index.html`, `dist/assets/index-Bede_59m.css`, `dist/assets/index-C4brfgym.js`

---

## 3. Scope & Limitations

- No live browser E2E runner (Playwright/Cypress) or Vitest unit suite is configured in `frontend/package.json`; frontend UI changes (`LandingPage.tsx`, `App.tsx`, `HomePage.tsx`, `ProfilePage.tsx`, `SettingsPage.tsx`, `GoogleSignInButton.tsx`, `AppLayout.tsx`) are verified via TypeScript strict compilation (`tsc -b`) and Vite production bundling (`vite build`), alongside backend API contract tests.
- Live Google OAuth (`VITE_GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_ID`) and managed PostgreSQL (`DATABASE_URL`) remain deferred to Phase 6B.
