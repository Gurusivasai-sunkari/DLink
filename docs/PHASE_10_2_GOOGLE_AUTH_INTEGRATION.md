# DLink — Phase 10.2: Google Authentication & User Onboarding Integration

**Status:** Root causes fixed and verified locally (`55 passed` backend pytest, `tsc` + Vite build passing, `uvicorn` live `/api/health` connected to Neon `neondb`). Live interactive Google OAuth browser sign-in remains for manual browser testing with your Google account.

---

## 1. Root Causes Identified & Fixed

1. **Onboarding `400 Bad Request` (`Invalid request payload.`):**
   - `backend/app/core/config.py` (`allowed_email_domain`) and `backend/.env` (`ALLOWED_EMAIL_DOMAIN`) were configured as `"srmapu.edu.in"` instead of **`"srmap.edu.in"`**. Entering a real `@srmap.edu.in` college email failed Pydantic's `_check_college_email` validator.
   - Additionally, `backend/app/main.py` (`validation_exception_handler`) returned a generic `"Invalid request payload."` in `error`, and `frontend/src/services/api.ts` prioritized `data.error` over `data.detail`, hiding the exact field validation message from the user.
2. **Custom Display Name Unexpected Prefill:**
   - `POST /api/auth/google` initialized new users with `displayName` set from the Google profile name, and `OnboardingPage.tsx` initialized `useState(user.displayName || '')`, prefilling Custom Display Name.
   - Updated `OnboardingPage.tsx` so `displayName` starts empty (`''`) with placeholder `"Enter your display name"`.
3. **PowerShell `uvicorn` Startup Error:**
   - `uvicorn` is installed inside `DLink/backend/.venv`, not globally in `PATH`. Calling `.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 4000` (or activating `.venv`) resolves it cleanly.

---

## 2. Files Modified

- `backend/app/core/config.py` — Changed default `allowed_email_domain` from `"srmapu.edu.in"` to `"srmap.edu.in"`.
- `backend/.env` — Updated `ALLOWED_EMAIL_DOMAIN="srmap.edu.in"` (local only, never committed).
- `backend/app/main.py` — Updated `validation_exception_handler` to format field-specific validation messages into `error` while preserving `detail` and stripping `input`/`ctx`.
- `backend/app/integrations/authentication/google_oauth.py` — Reused module-level `google_requests.Request()` for JWK caching and validated non-empty `sub`.
- `backend/app/api/routes/auth.py` — Added concurrent `IntegrityError` recovery for `POST /api/auth/google` and added `POST /api/auth/logout`.
- `frontend/src/pages/OnboardingPage.tsx` — Initialized Custom Display Name to empty (`''`) with placeholder `"Enter your display name"`, updated college email placeholder/hint to `@srmap.edu.in`, and added client-side `@srmap.edu.in` validation.
- `frontend/src/pages/AdminPage.tsx` & `frontend/src/data/mockData.ts` — Updated `@srmapu.edu.in` references to `@srmap.edu.in`.
- `frontend/src/services/api.ts` — Improved `RequestValidationError` `detail` extraction when `data.error` is generic, and added `apiClient.logout()`.
- `frontend/src/components/GoogleSignInButton.tsx` — Added loading state, cancellation/empty-token error handling, and async error surfacing.
- `backend/tests/test_phase10_2_google_auth.py` (and existing test files `test_api_and_db.py`, `test_phase3_e2e.py`, `test_phase4_5_regression.py`, `test_phase6a_experience.py`) — Aligned domain to `srmap.edu.in` and added explicit rejection test for `@srmapu.edu.in`.

---

## 3. Verification Results

- **Backend Compile & Test Suite (isolated SQLite, mocked Google ID tokens):**
  - `python -m compileall -q app alembic tests`: **Passed**.
  - `pytest -q` (from `DLink/backend`): **55 passed, 3 warnings in 74.19s**.
- **Frontend TypeScript & Build:**
  - `npx tsc --noEmit` & `npm run build` (from `DLink/frontend`): **Passed** (`✓ built in 15.44s`).
- **Local Backend Startup & Live Neon Health Check:**
  - `.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 4000` started cleanly and `GET http://127.0.0.1:4000/api/health` returned `200`:
    `{"ok":true,"service":"dlink-fastapi-backend","campus":"SRM AP","database":"connected","storage":"not_configured","videoStreamEnabled":false}`.
- **Google OAuth Credentials:**
  - `GOOGLE_CLIENT_ID` (`backend/.env`) and `VITE_GOOGLE_CLIENT_ID` (`frontend/.env`) are both configured and matching (`*.apps.googleusercontent.com`).
  - Live interactive Google browser sign-in was **not** automated in headless tests (automated tests mock `google.oauth2.id_token.verify_oauth2_token`); manual browser sign-in is ready to run using the startup commands below.

---

## 4. Windows PowerShell Startup Commands

**Terminal 1 — Backend (`http://localhost:4000`):**
```powershell
cd D:\Programming\Dlink\DLink\backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 4000
```

**Terminal 2 — Frontend (`http://localhost:5173`):**
```powershell
cd D:\Programming\Dlink\DLink\frontend
npm run dev
```
