# DLink — Phase 8: API Integration Matrix

**Date:** 2026-12-10

| Feature | Frontend | Backend API | Status |
|---|---|---|---|
| Google Sign-In | `GoogleSignInButton.tsx`, `App.tsx` (`apiClient.googleSignIn`) | `POST /api/auth/google` | **Connected (Needs `GOOGLE_CLIENT_ID`)** |
| Student Onboarding & Policies | `OnboardingPage.tsx` (`completeOnboarding`), `TermsModal.tsx` | `POST /api/auth/onboarding`, `GET /api/auth/policies` | **Connected** |
| Session Restore & Logout | `App.tsx` (`getMe`, `endSession`, `clearAllUserState`, `setUnauthorizedHandler`) | `GET /api/auth/me` | **Connected** |
| Admin Login & Password Rotation | `AdminLoginPage.tsx` (`adminLogin`, `changeAdminPassword`) | `POST /api/auth/admin/login`, `POST /api/auth/admin/change-password` | **Connected** |
| Home Feed & Pagination | `HomePage.tsx`, `App.tsx` (`listPosts`, `loadMorePosts`) | `GET /api/posts?page=&limit=` | **Connected (Phase 8 Pagination Added)** |
| Posts, Comments, Reactions, Polls, Bookmarks | `PostCard.tsx`, `CreatePostModal.tsx`, `ReportModal.tsx`, `App.tsx` | `/api/posts/*` (`POST`, `PATCH`, `DELETE`, `/comments`, `/react`, `/bookmark`, `/poll/vote`, `/report`) | **Connected** |
| Direct Media Upload | `CreatePostModal.tsx`, `CommunitiesPage.tsx`, `api.ts` (`uploadFileDirectToR2`) | `POST /api/media/presign`, `POST /api/media/{id}/complete`, `DELETE /api/media/{id}` | **Connected (Needs R2/S3 Credentials)** |
| Communities & Realtime Chat | `CommunitiesPage.tsx`, `realtime.ts`, `App.tsx` | `/api/communities/*` + Socket.IO (`community:join`, `community:message`) | **Connected** |
| Study Hub (Doubts & Notes) | `StudyHubPage.tsx`, `App.tsx` | `/api/study/doubts/*`, `/api/study/notes/*` | **Connected** |
| Fun Zone (QOTD, Memes, Battles, Creative) | `FunZonePage.tsx`, `App.tsx` | `/api/fun-zone/qotd*`, `/memes*`, `/battles*`, `/creative*` | **Connected** |
| Profile, Settings & Notifications | `ProfilePage.tsx`, `SettingsPage.tsx`, `NotificationsPage.tsx` | `PATCH /api/users/me`, `/api/users/notifications*`, `POST /api/users/appeals` | **Connected** |
| Admin Overview, Queue, Users, Appeals, Audit | `AdminPage.tsx`, `App.tsx` (`getModerationQueue`, `listStudents`, `listReports`, etc.) | `/api/admin/*` | **Connected (Moderation Queue Added in Phase 8)** |
