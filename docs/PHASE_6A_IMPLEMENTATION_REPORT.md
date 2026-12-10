# DLink Phase 6A — Implementation Report

**Date:** 2026-12-10  
**Scope:** Product Experience Completion (Landing Page, Google Sign-In, Onboarding, Demo Mode Separation, Home States, Profile & Settings Cleanup)

---

## 1. Summary of Changes

Phase 6A transitions DLink from a development/prototype default experience into a real-user product flow without altering the existing backend architecture, database migrations, or 4-item primary navigation (`Home`, `Communities`, `Study`, `Fun Zone`).

### 1.1 Public Landing Page
- **Added:** `frontend/src/pages/LandingPage.tsx`
- Provides a monochrome (`#0F172A`, `#FFFFFF`, `#F7F8FA`, `#E5E9F0`) public entry page for unauthenticated visitors.
- Introduces DLink and its four core spaces (`Home Feed`, `Communities`, `Study Hub`, `Fun Zone`), includes `Get Started`, `GoogleSignInButton`, and a Terms & Community Guidelines modal, and links to `/admin/login`.
- Explicitly avoids claiming official SRM AP institutional endorsement.
- When `VITE_ENABLE_DEMO_MODE=true` in Vite dev mode (`import.meta.env.DEV`), an optional development preview button allows entering local demo mode.

### 1.2 Google Sign-In Policy Alignment
- **Modified:** `frontend/src/components/GoogleSignInButton.tsx`
  - Removed `hosted_domain: 'srmapu.edu.in'` from Google Identity Services initialization so any valid Google account with `email_verified=true` can authenticate.
  - Updated fallback message to `Google Sign-In requires VITE_GOOGLE_CLIENT_ID.`
- **Modified:** `frontend/src/layouts/AppLayout.tsx`
  - Updated profile menu sign-in header from `"SRM AP Student Sign-In"` to `"Student Sign-In (Google)"`.
- **Modified:** `backend/app/core/config.py`
  - Removed stale `@srmapu.edu.in only` comment and unused `allowed_email_domain` setting.

### 1.3 Demo Mode Isolation & State Cleanup
- **Modified:** `frontend/src/features/auth/mockAuth.ts`
  - Added `isDemoModeEnabled()` returning `Boolean(import.meta.env.DEV && import.meta.env.VITE_ENABLE_DEMO_MODE === 'true')`.
- **Modified:** `frontend/.env.example`
  - Added `VITE_ENABLE_DEMO_MODE=false`.
- **Modified:** `frontend/src/App.tsx`
  - Replaced unconditional `CURRENT_USER` (`Aarav Mehta`) and `INITIAL_*` mock data defaults with `GUEST_USER` and empty arrays (`[]`) unless explicit dev demo mode is activated.
  - Routed unauthenticated non-demo visitors (outside `/admin/login`) to `<LandingPage />`.
  - Removed the `"Offline Demo Mode — ... @srmapu.edu.in ..."` banner from real-user mode; kept a minimal `"Development Demo Mode — local browser preview only."` banner only when `demoActive && !hasBackendAuth()`.
  - Added `clearAllUserState()` for logout, onboarding sign-out, and expired/invalid session restoration cleanup so no previous user's `dlink_user` or `dlink_v1_*` state persists across account switches.
  - Surfaced `backendError` in `hydrateFromBackend()` when `listPosts` fails rather than silently retaining stale or mock data.

### 1.4 Home, Profile & Settings Polish
- **Modified:** `frontend/src/pages/HomePage.tsx`
  - Added `isLoading`, `loadError`, and `onRetry` props with skeleton loading cards, backend error retry state, and empty state (`Create Post` CTA).
  - Updated active feed filter pills to `#0F172A` monochrome styling.
- **Modified:** `frontend/src/pages/ProfilePage.tsx`
  - Removed the hardcoded `"Verified Student"` badge.
  - Added `useEffect` synchronization so profile edit inputs (`nameInput`, `bioInput`, `deptInput`, `yearInput`, `skillsInput`, `interestsInput`) update when `user` changes after backend hydration or account switching.
  - Replaced `indigo-*` prototype accents with `#0F172A` / `#E5E9F0` / `#F7F8FA` monochrome styling.
- **Modified:** `frontend/src/pages/SettingsPage.tsx`
  - Removed `"Frontend Prototype Notice"`.
  - Gated `"Reset Demo Data"` behind `isDemoMode` so it does not appear in production/authenticated sessions.
  - Replaced `indigo-*` prototype accents with monochrome styling.

---

## 2. Routes & Access Behavior

- **Unauthenticated visitor (`!hasBackendAuth() && !demoActive`):** Renders `<LandingPage />` (except `/admin/login`, which renders `<AdminLoginPage />`).
- **Authenticated student with `onboardingCompleted === false`:** Enforces `<OnboardingPage />` before accessing main app sections.
- **Authenticated onboarded user or Admin/Moderator/Super Admin:** Renders `<AppLayout />` with the 4 primary navigation items (`Home`, `Communities`, `Study`, `Fun Zone`) and existing RBAC protections (`canAccessSection`).

---

## 3. Known Limitations & Pending Infrastructure

- Live Google Sign-In in the browser requires configuring `VITE_GOOGLE_CLIENT_ID` (frontend) and `GOOGLE_CLIENT_ID` (backend) in Phase 6B.
- Live PostgreSQL (`DATABASE_URL`) and S3/R2 media storage credentials are deferred to Phase 6B; backend tests run against SQLite with mocked Google ID token verification.
