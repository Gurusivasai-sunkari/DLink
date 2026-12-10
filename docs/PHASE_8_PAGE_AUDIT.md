# DLink — Phase 8: Page-by-Page Audit

**Date:** 2026-12-10  
**Target Scale:** 6,000–8,000 Registered Members

| Page / Route | Classification | Implementation & Integration Notes |
|---|---|---|
| **Landing Page** (`/`, unauthenticated) | **UI COMPLETE + API CONNECTED** *(External OAuth Pending)* | Preserved dark monochrome landing page (`LandingPage.tsx`, `DustCarousel.tsx`, `MagneticButton.tsx`, `CustomCursor.tsx`, `VariableFontCursorProximity.tsx`). `Get Started` and `Sign In` open Google OAuth modal (or dev preview when `DEV && VITE_ENABLE_DEMO_MODE=true`). |
| **Onboarding** (post-Google sign-in gate) | **UI COMPLETE + API CONNECTED** *(External OAuth Pending)* | `OnboardingPage.tsx` collects college email (no OTP), registration number, official name, display name, DOB, and Terms acceptance via `POST /api/auth/onboarding`. |
| **Home** (`/home`) | **UI COMPLETE + API CONNECTED** | `HomePage.tsx` + `App.tsx` connected to `GET /api/posts` (with `Load more posts` pagination), `POST /api/posts`, `PATCH/DELETE /api/posts/{id}`, reactions, comments/replies, poll votes, bookmarks, and reports; includes loading skeletons, error retry, and empty state. |
| **Communities** (`/communities`) | **UI COMPLETE + API CONNECTED** | `CommunitiesPage.tsx` connected to `GET/POST /api/communities`, join/leave, messages REST + Socket.IO realtime, message reactions, moderator delete, and direct R2 attachment upload (`VITE_API_URL` + R2 credentials required for live uploads). |
| **Study Hub** (`/study-hub`) | **UI COMPLETE + API CONNECTED** | `StudyHubPage.tsx` connected to Doubt Hub (`listDoubts`, `createDoubt`, `addDoubtAnswer`, `upvoteDoubtAnswer`, `acceptDoubtAnswer`, `toggleDoubtSolved`) and Notes Library (`listNotes`, `createNote`, `downloadNote`, `reportNote`). |
| **Fun Zone** (`/fun-zone`) | **UI COMPLETE + API CONNECTED** | `FunZonePage.tsx` connected to QOTD, Campus Memes, Campus Battles, and Creative Corner endpoints (`/api/fun-zone/*`); defaults to empty arrays outside dev demo mode. |
| **Profile** (`/profile`) | **UI COMPLETE + API CONNECTED** | `ProfilePage.tsx` connected to `PATCH /api/users/me` with `useEffect` state sync; no fake `"Verified Student"` badge; private identity fields excluded from public responses. |
| **Settings** (`/settings`) | **UI COMPLETE + API CONNECTED** | `SettingsPage.tsx` connected to `PATCH /api/users/me` with rollback on error; `"Reset Demo Data"` gated to dev demo mode only; clean logout/session clearing. |
| **Search / Notifications / Saved** | **UI COMPLETE + API CONNECTED** | `SearchPage.tsx` searches hydrated entities; `NotificationsPage.tsx` connects `getNotifications`, `markNotificationRead`, `markAllNotificationsRead`; `SavedPage.tsx` manages bookmarked posts and saved notes. |
| **Admin Login & Console** (`/admin/login`, `/admin`) | **UI COMPLETE + API CONNECTED** | Preserved `AdminLoginPage.tsx` (with `Current Password` rotation) and `AdminPage.tsx`; added `apiClient.getModerationQueue()` hydration in `App.tsx` so flagged posts (`pending_review`) load for authorized staff. RBAC enforced server-side. |
| **Access Denied** (`/access-denied`) | **UI COMPLETE + API CONNECTED** | `AccessDeniedPage.tsx` blocks students from `/admin` (`403` on backend) and redirects safely to `/home`. |
