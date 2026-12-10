# DLink — Phase 8.1: Local Authentication Flow & Demo Preview Separation

**Date:** 2026-12-10

---

## 1. Root Cause of the Previous Redirect / Bypass

Previously, in `frontend/src/pages/LandingPage.tsx`, `handleEntryAction` checked `if (demoEnabled && onEnterDemo) { onEnterDemo(); return; }` whenever `VITE_ENABLE_DEMO_MODE=true` in development. As a result, clicking **Get Started** or **Sign In** bypassed the authentication modal completely and navigated directly into `/home` with mock data. In addition, `GoogleSignInButton.tsx` rendered a passive `<div>` instead of a clickable Google button when `VITE_GOOGLE_CLIENT_ID` was unset.

---

## 2. Files Changed

- **`frontend/src/pages/LandingPage.tsx`:**
  - Removed the `onEnterDemo()` shortcut from `handleEntryAction`; clicking **Get Started** or **Sign In** now **always** opens the Login / Authentication modal (`openAuthModal`).
  - Kept Demo Preview strictly separated as an explicit, dev-only action (`Enter Local Demo Preview (Dev Only)` inside the Login modal and `Local Demo Preview` in the footer when `demoEnabled && onEnterDemo` is true).
- **`frontend/src/components/GoogleSignInButton.tsx`:**
  - When `VITE_GOOGLE_CLIENT_ID` is unset, renders a visible, clickable **Continue with Google** button; clicking it displays an explicit alert explaining that `VITE_GOOGLE_CLIENT_ID` must be configured in `frontend/.env`, without generating fake JWTs or navigating to Home.
- **`frontend/src/App.tsx`:**
  - Ensured `onEnterDemo` forces `role: 'student'` (never granting admin permissions in demo mode) and updated the preview banner to `"Local Development Preview — exploring with mock data only (not real authentication or production deployment)."`.

---

## 3. Updated Routing & Demo-Mode Behavior

- **Unauthenticated default:** Shows `LandingPage` (except `/admin/login`). Never initializes a fake authenticated session or redirects to `/home`.
- **Get Started / Sign In:** Always opens the Login modal with `GoogleSignInButton`.
- **Authenticated + incomplete onboarding:** Redirects to `OnboardingPage` (`user.role === 'student' && !user.onboardingCompleted`).
- **Authenticated + completed onboarding:** Hydrates from FastAPI and renders `/home`.
- **Demo Mode Activation Conditions:** Requires **both** `import.meta.env.DEV === true` and `import.meta.env.VITE_ENABLE_DEMO_MODE === 'true'`, AND an explicit click on **Local Demo Preview**. Production builds (`import.meta.env.DEV === false`) cannot activate demo mode.

---

## 4. Test & Build Results

- **Backend (`pytest`):** Ran `.\.venv\Scripts\python.exe -m pytest -v` in `DLink/backend` — **29 passed, 0 failed** (`24.22s`, SQLite in-memory + mocked Google OAuth).
- **Frontend (`tsc -b && vite build`):** Ran `npm run build` in `DLink/frontend` with `VITE_API_URL=http://localhost:4000` — **Passed** (`2103 modules transformed`, built in `6.49s`).
- **Live Browser Verification:** Not run in Chrome (Chrome remote debugging unavailable).

---

## 5. Remaining OAuth Configuration Requirements

- Create a Google Cloud OAuth 2.0 Web Client ID (`Authorized JavaScript origins` matching local/production frontend origin).
- Set `VITE_GOOGLE_CLIENT_ID` in `frontend/.env` (public) and `GOOGLE_CLIENT_ID` in `backend/.env` (server-side `aud` verification).
