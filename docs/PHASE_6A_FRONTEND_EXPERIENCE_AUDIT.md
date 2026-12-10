# DLink — Phase 6A Frontend Product Experience Audit

> **Audit Type**: Read-Only Inspection (No source files modified)  
> **Date**: 2026-12-10  
> **Objective**: Assess readiness to transition DLink from a development/demo-enabled prototype shell into a clean, real-user production experience with a public landing page, unrestricted verified Google Sign-In, strict demo-mode isolation, and consistent black-and-white visual polish.

---

## 1. Existing Implementation Inventory

- **Frontend Stack**: React 19, TypeScript 5.7, Vite 6.2, Tailwind CSS v4, Framer Motion, Lucide React, `socket.io-client`.
- **State & Persistence Architecture**:
  - `frontend/src/App.tsx` centralizes all application state using `useLocalStorage` initialized with mock arrays from `frontend/src/data/mockData.ts`.
  - When `VITE_API_URL` is configured and `dlink_auth_token` exists in `localStorage`, `App.tsx` calls `apiClient.getMe()`, connects `realtimeClient` (Socket.IO), and runs `hydrateFromBackend()` to overwrite local state with FastAPI responses.
  - When no JWT token is present, `App.tsx` automatically runs in **Offline Demo Mode** as mock student `"Aarav Mehta"`.

## 2. Existing Files and Routes

- **Primary Navigation (`AppLayout.tsx`, `roleAccess.ts`)**: 4 primary items (`Home` `/home`, `Communities` `/communities`, `Study` `/study-hub`, `Fun Zone` `/fun-zone`).
- **Secondary & Auth Views**: `Saved` (`/saved`), `Profile` (`/profile`), `Notifications` (`/notifications`), `Search` (`/search`), `Settings` (`/settings`), `Admin` (`/admin`, staff-only), `AdminLoginPage` (`/admin/login`), `AccessDeniedPage` (`/access-denied`), and `OnboardingPage` (blocking gate when `onboardingCompleted === false`).
- **Missing Route**: Dedicated public **Landing Page** at `/` for unauthenticated visitors.

## 3. Completed Functionality

- **Backend API & Persistence (Phases 1–5.5)**: FastAPI + SQLAlchemy 2.0 + Alembic (`0001`–`0004`), 25/25 passing tests, Google ID token verification (any verified Google account), onboarding without OTP, 5-tier RBAC, Aho–Corasick moderation, Socket.IO room auth, Pillow WebP + EXIF stripping, Poll Voting, Comment Likes, Doubt Solved, and Fun Zone persistence.
- **Frontend API & Realtime Wiring**: `apiClient` (`src/services/api.ts`), `mappers.ts`, `realtime.ts`, `OnboardingPage.tsx`, `TermsModal.tsx`, `GoogleSignInButton.tsx`.

## 4. Missing Functionality

1. **Public Landing Page (`HIGH`)**: No unauthenticated landing page exists with brand introduction, product purpose, feature overview, `Get Started`, or `Sign In` CTAs. Unauthenticated users at `/` immediately enter `HomePage` as mock user `"Aarav Mehta"`.
2. **Production vs Development Demo Isolation (`HIGH`)**: Demo mode is active unconditionally when unauthenticated, including in production builds (`import.meta.env.PROD`).
3. **Feed Loading Skeletons & Empty States (`MEDIUM`)**: `HomePage.tsx` lacks skeleton loaders during `backendLoading` and an empty state when `visiblePosts` is empty or backend hydration fails.
4. **Profile Edit Form Sync (`LOW`)**: `ProfilePage.tsx` initializes `nameInput`, `bioInput`, etc. once on mount, so async `getMe()` updates do not sync into modal state until remount.

## 5. Incorrect or Outdated UI Messages

| Severity | File & Line | Outdated Text / Behavior |
|---|---|---|
| **HIGH** | `frontend/src/components/GoogleSignInButton.tsx:24` | Passes `hosted_domain: 'srmapu.edu.in'` to Google Identity Services, blocking personal Gmail accounts in the UI picker. |
| **HIGH** | `frontend/src/components/GoogleSignInButton.tsx:70` | `"Google Sign-In (@srmapu.edu.in) requires VITE_GOOGLE_CLIENT_ID."` |
| **HIGH** | `frontend/src/App.tsx:1279` | `"Offline Demo Mode — sample data is stored locally in this browser. Sign in via your @srmapu.edu.in Google account in the profile menu to persist to the backend."` |
| **MEDIUM** | `frontend/src/pages/SettingsPage.tsx:118-123` | `"Frontend Prototype Notice: This interactive prototype demonstrates DLink's anonymous UI and local mock data separation..."` |
| **MEDIUM** | `frontend/src/pages/SettingsPage.tsx:205-209` | `"Reset Prototype Demo Data"` button rendered unconditionally, even for authenticated production users. |
| **MEDIUM** | `frontend/src/pages/ProfilePage.tsx:136-138` | Hardcoded `"Verified Student"` badge on every profile, contradicting Phase 4.5's policy against claiming institutional verification. |
| **LOW** | `frontend/src/layouts/AppLayout.tsx:244` | `"SRM AP Student Sign-In"` header in profile menu (better phrased as `"Student Sign-In (Google)"`). |
| **INFORMATIONAL** | `backend/app/core/config.py:26-28` | Stale comment `# Google OAuth (@srmapu.edu.in only)` and unused `allowed_email_domain` setting. |

## 6. Demo-Mode Risks (`HIGH`)

- **Unintended Demo Activation in Production**: `useLocalStorage` initializes `posts`, `communities`, `doubts`, `notes`, `openMic`, `notifications`, and `CURRENT_USER` (`"Aarav Mehta"`) before `getMe()`/`hydrateFromBackend()` completes.
- **Silent Fallback on API Error**: `hydrateFromBackend()` uses `Promise.allSettled` and leaves `INITIAL_*` mock arrays in state if individual endpoints fail, risking mock data appearing to an authenticated user.
- **Required Separation**:
  - **Development-only Demo Mode**: Gate offline demo mode behind an explicit flag (e.g., `import.meta.env.DEV && import.meta.env.VITE_ENABLE_DEMO_MODE === 'true'`).
  - **Production Behavior**: Unauthenticated users see the public Landing Page (`Get Started` / `Sign In`), never sample feeds or mock user `"Aarav Mehta"`. Authenticated users start with empty arrays + loading skeletons and see explicit error states on API failure.

## 7. Authentication and Onboarding Gaps

- **Google OAuth (`HIGH`)**: Removing `hosted_domain: 'srmapu.edu.in'` from `GoogleSignInButton.tsx` is mandatory so personal Gmail and any verified Google account can sign in.
- **Onboarding Sign-Out (`LOW`)**: `OnboardingPage` `onSignOut` (`App.tsx:1238-1243`) clears the JWT but does not clear `dlink_user` / `storedUser`, unlike the main `onSignOut`.
- **Account Switching**: On sign-out, all `dlink_v1_*` localStorage keys and state should reset cleanly to empty/landing state in production mode.

## 8. Profile and Dashboard Gaps

- **Profile**: Remove the hardcoded `"Verified Student"` badge; sync Edit Profile modal inputs with `user` via `useEffect`; hide `"Reset Prototype Demo Data"` and `"Frontend Prototype Notice"` in authenticated/production mode.
- **Dashboard (`HomePage`)**: Add skeleton loading cards while `backendLoading` is true, explicit retry/error banner when hydration fails, and clean empty states.

## 9. Security / Privacy Concerns

- **Institutional Verification Claim (`MEDIUM`)**: `"Verified Student"` badge in `ProfilePage.tsx:137` implies institutional verification that does not exist (Phase 4.5 policy).
- **Private Fields**: Public profile/feed views correctly omit `email`, `collegeEmail`, `registrationNumber`, `officialName`, and `dateOfBirth`.
- **Admin Route**: `/admin` and `/admin/login` remain unadvertised in student navigation and enforced server-side.

## 10. Recommended Implementation Order

1. **Remove `@srmapu.edu.in` GIS Restriction & Stale Copy**: Remove `hosted_domain` in `GoogleSignInButton.tsx`, clean up outdated `@srmapu.edu.in` / prototype strings in `App.tsx`, `SettingsPage.tsx`, `AppLayout.tsx`, and `config.py`.
2. **Isolate Demo Mode Behind Dev Flag**: Introduce `isDemoModeEnabled()` (`import.meta.env.DEV && import.meta.env.VITE_ENABLE_DEMO_MODE === 'true'`); initialize authenticated/production state with empty arrays instead of `INITIAL_*` mock data.
3. **Build Public Landing Page**: Create `LandingPage.tsx` with black-and-white visual identity, product overview, 4-feature summary, `Get Started` / `GoogleSignInButton`, and responsive mobile layout; route unauthenticated non-demo visitors to `LandingPage` (preserving `/admin/login`).
4. **Fix Profile, Settings & Home States**: Remove `"Verified Student"` badge, sync `ProfilePage` edit inputs, hide prototype reset in production, and add Home skeleton/empty/error states.
5. **Align Black-and-White Design Polish**: Standardize `ProfilePage.tsx`, `SettingsPage.tsx`, and `SearchPage.tsx` tokens from prototype `indigo-*` / `#17171B` to the crisp monochrome `#0F172A` / `#FFFFFF` / `#E5E9F0` palette without redesigning layouts.

## 11. Exact Files Expected to Change

- `frontend/src/pages/LandingPage.tsx` *(new)*
- `frontend/src/components/GoogleSignInButton.tsx`
- `frontend/src/App.tsx`
- `frontend/src/layouts/AppLayout.tsx`
- `frontend/src/pages/HomePage.tsx`
- `frontend/src/pages/ProfilePage.tsx`
- `frontend/src/pages/SettingsPage.tsx`
- `frontend/src/pages/SearchPage.tsx`
- `frontend/src/features/auth/mockAuth.ts` & `roleAccess.ts`
- `frontend/.env.example` (`VITE_ENABLE_DEMO_MODE=false` documentation)
- `backend/app/core/config.py` (comment/unused domain cleanup only)

## 12. Test Cases Required

1. **Unauthenticated Production Mode**: `/` renders `LandingPage`, never `"Aarav Mehta"` or `INITIAL_POSTS`; protected routes redirect/show `LandingPage`; `/admin/login` remains accessible.
2. **Google Sign-In Policy**: `GoogleSignInButton` initializes without `hosted_domain`; personal Gmail and institutional Google accounts both succeed via `POST /api/auth/google`.
3. **Onboarding & Existing Users**: New Google account routes to `OnboardingPage`; completed account routes directly to `HomePage` hydrated from FastAPI (no sample data).
4. **Backend Failure Handling**: Failed API hydration shows error + retry state rather than falling back to `INITIAL_POSTS`.
5. **Logout & Account Switching**: Signing out clears `dlink_user` and all `dlink_v1_*` caches and returns to `LandingPage`.
6. **Build & Backend Regression**: `npm run build` (`tsc -b && vite build`) and `pytest -v` (25+ tests) pass with 0 errors.

## 13. Final Readiness Assessment

- **Audit Status**: Complete.
- **Readiness for Phase 6A Implementation**: **READY** — All blocking UI/auth/demo-isolation issues have been located with exact file paths and a clear 5-step implementation plan.
