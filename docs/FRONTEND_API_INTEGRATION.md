# DLink — Frontend API & Socket.IO Integration Map

## 1. API Client & Mappers

- **Client**: [api.ts](file:///d:/Programming/Dlink/DLink/frontend/src/services/api.ts) — Typed `apiClient` covering Auth, Users, Notifications, Appeals, Posts, Comments, Reactions, Bookmarks, Reports, Communities, Chat Messages, Study Hub Doubts/Notes, Events, Admin/Moderation/Dictionary, and Media presigned uploads.
- **Mappers**: [mappers.ts](file:///d:/Programming/Dlink/DLink/frontend/src/services/mappers.ts) — Converts FastAPI payloads into existing frontend TypeScript interfaces (`CommunityPost`, `Community`, `CommunityMessage`, `StudyDoubt`, `StudyNote`, `CampusEvent`, `AppNotification`, `ModerationReport`, `ModerationKeyword`, `UserAppeal`, `AuditLog`, `UserProfile`) without altering UI components.
- **Realtime**: [realtime.ts](file:///d:/Programming/Dlink/DLink/frontend/src/services/realtime.ts) — `socket.io-client` wrapper connecting with `auth: { token }`, tracking joined `community:{id}` rooms, handling reconnects/`connect_error`, and deduplicating incoming `community:message` events in `App.tsx`.

## 2. Connected Modules in `frontend/src/App.tsx`

| Module | Backend Endpoints Connected | Persistence Mode When Authenticated |
|---|---|---|
| Auth & Session Restore | `POST /api/auth/admin/login`, `POST /api/auth/admin/change-password`, `GET /api/auth/me`, `POST /api/auth/google` | JWT stored in `localStorage` (`dlink_auth_token`), validated on mount via `/api/auth/me` |
| Home Feed & Posts | `GET /api/posts`, `POST /api/posts`, `PATCH /api/posts/{id}`, `DELETE /api/posts/{id}` | Hydrated on session restore; mutations persisted via FastAPI |
| Comments, Replies & Reactions | `POST /api/posts/{id}/comments`, `POST /api/posts/{id}/react` | Persisted to FastAPI |
| Bookmarks & Reports | `POST /api/posts/{id}/bookmark`, `POST /api/posts/{id}/report` | Persisted to FastAPI |
| Communities & Chat | `GET /api/communities`, `POST /api/communities`, `POST /api/communities/{id}/join`, `GET/POST /api/communities/{id}/messages`, `POST .../react`, `DELETE .../messages/{msgId}` | Hydrated from FastAPI + real-time updates over Socket.IO |
| Study Hub (Doubts & Notes) | `GET/POST /api/study/doubts`, `POST .../answers`, `POST .../upvote`, `POST .../accept`, `GET/POST /api/study/notes`, `POST .../download`, `POST .../report` | Hydrated & persisted via FastAPI |
| Campus Events & Calendar | `GET/POST/DELETE /api/events`, `POST /api/events/{id}/interest`, `POST /api/events/{id}/reminder` | Hydrated & persisted via FastAPI |
| Profile, Settings & Notifications | `PATCH /api/users/me`, `GET /api/users/notifications`, `PATCH .../read`, `POST .../read-all` | Hydrated & persisted via FastAPI |
| Admin & Moderation | `GET /api/admin/students`, `PATCH .../role`, `PATCH .../suspend`, `GET/PATCH /api/admin/reports`, `PATCH /api/admin/moderation/posts/{id}`, `GET/POST/PATCH/DELETE /api/admin/dictionary`, `POST .../bulk`, `GET/PATCH /api/admin/appeals`, `GET /api/admin/audit-logs` | Hydrated & persisted for admin roles |
| Media Upload | `POST /api/media/presign`, `PUT` direct upload, `POST /api/media/{id}/complete`, `DELETE /api/media/{id}` | Implemented in `apiClient` |

## 3. Remaining `localStorage` / `mockData` Usage

- **Client Preferences / Demo Fallback**: `useLocalStorage` keys (`dlink_user`, `dlink_v1_*`, `dlink_v1_searches`) remain as offline/unauthenticated demo fallback when `VITE_API_URL` is unset or no JWT is present.
- **Fun Zone (`FunZonePage.tsx`)**: Question of the Day, Campus Memes, and Campus Battles (`dlink_v1_qotd`, `dlink_v1_memes`, `dlink_v1_battles`) and Creative Corner (`openMic`) remain client-local in V1 (no dedicated backend Fun Zone endpoints exist).
- **Student Google Sign-In Button UI**: `apiClient.googleSignIn(idToken)` is implemented and tested on the backend; a student-facing Google Identity Services button still needs `VITE_GOOGLE_CLIENT_ID` configured to render a live OAuth popup in the browser.
