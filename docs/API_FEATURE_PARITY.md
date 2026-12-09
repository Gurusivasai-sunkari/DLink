# DLink — Phase 2 API Feature Parity Matrix

Every FastAPI route in `backend/app/api/routes/` was compared against the original Node.js/Express routes in Git history (`backend/src/routes/*.ts`) and `frontend/src/services/api.ts`.

## 1. Endpoint Parity Matrix

| Area | Original Express | FastAPI Endpoint | Method | Auth | Required Role | Request / Response Parity | Test Status |
|---|---|---|---|---|---|---|---|
| System | `/api/health` | `/api/health` | `GET` | Public | — | `ok`, `service`, `database`, `storage`, `videoStreamEnabled` | Verified (pytest + live) |
| Docs | `/api/docs` (Swagger) | `/docs` | `GET` | Public | — | FastAPI OpenAPI UI | Verified (pytest + live) |
| Auth | `/api/auth/google` | `/api/auth/google` | `POST` | Public | `@srmapu.edu.in` | `idToken` -> `{token, user}` | Mock-tested (pytest) |
| Auth | `/api/auth/admin/login` | `/api/auth/admin/login` | `POST` | Public | Staff/Admin | `{registrationNumber, password}` -> `{token, user, mustChangePassword}` | Verified (pytest) |
| Auth | `/api/auth/admin/change-password` | `/api/auth/admin/change-password` | `POST` | JWT | Any authenticated | `{newPassword}` -> `{ok: true}` | Verified (pytest) |
| Auth | `/api/auth/me` | `/api/auth/me` | `GET` | JWT | Any authenticated | `{user}` | Implemented |
| Users | `/api/users/me` | `/api/users/me` | `PATCH` | JWT | Any authenticated | Profile fields update | Implemented |
| Users | `/api/users/notifications` | `/api/users/notifications` | `GET` | JWT | Any authenticated | User notifications list | Implemented |
| Users | `/api/users/notifications/:id/read` | `/api/users/notifications/{id}/read` | `PATCH` | JWT | Owner | Mark read | Implemented |
| Users | `/api/users/notifications/read-all` | `/api/users/notifications/read-all` | `POST` | JWT | Owner | Mark all read | Implemented |
| Users | `/api/users/appeals` | `/api/users/appeals` | `POST` | JWT | Any authenticated | `{reason}` -> `{appeal}` | Verified (pytest) |
| Posts | `/api/posts` | `/api/posts` | `GET` | JWT | Any authenticated | `page`, `limit`, `communityId`, `filter`, `category` (fixed case-insensitive `opinions` filter) | Verified (pytest) |
| Posts | `/api/posts/bookmarks/me` | `/api/posts/bookmarks/me` | `GET` | JWT | Any authenticated | `{bookmarks}` | Verified (pytest) |
| Posts | `/api/posts/:id/bookmark` | `/api/posts/{id}/bookmark` | `POST` | JWT | Any authenticated | `{bookmarked}` | Verified (pytest) |
| Posts | `/api/posts` | `/api/posts` | `POST` | JWT | Any authenticated | Creates post + moderation pipeline | Verified (pytest) |
| Posts | `/api/posts/:id` | `/api/posts/{id}` | `PATCH` | JWT | Author only | `{title, content}` -> `{post, heldForReview}` | Verified (pytest) |
| Posts | `/api/posts/:id` | `/api/posts/{id}` | `DELETE` | JWT | Author only | `{ok: true}` | Verified (pytest) |
| Posts | `/api/posts/:id/comments` | `/api/posts/{id}/comments` | `POST` | JWT | Any authenticated | Nested `parentId` + moderation | Verified (pytest) |
| Posts | `/api/posts/:id/react` | `/api/posts/{id}/react` | `POST` | JWT | Any authenticated | Toggle/switch reaction | Verified (pytest) |
| Posts | `/api/posts/:id/report` | `/api/posts/{id}/report` | `POST` | JWT | Any authenticated | Duplicate report -> `409` | Verified (pytest) |
| Communities | `/api/communities` | `/api/communities` | `GET` | JWT | Any authenticated | Community list | Implemented |
| Communities | `/api/communities` | `/api/communities` | `POST` | JWT | Admin / Mod | Creates community | Verified (pytest) |
| Communities | `/api/communities/:id` | `/api/communities/{id}` | `GET` | JWT | Any authenticated | Community details | Implemented |
| Communities | `/api/communities/:id/join` | `/api/communities/{id}/join` | `POST` | JWT | Any authenticated | Toggle membership | Verified (pytest) |
| Communities | `/api/communities/:id/messages` | `/api/communities/{id}/messages` | `GET` | JWT | Any authenticated | Last 100 published messages | Implemented |
| Communities | `/api/communities/:id/messages` | `/api/communities/{id}/messages` | `POST` | JWT | Any authenticated | Moderated + Socket.IO `community:message` emit | Verified (pytest) |
| Communities | `/api/communities/:id/messages/:msgId/react` | `/api/communities/{id}/messages/{msg_id}/react` | `POST` | JWT | Any authenticated | Emoji reaction | Verified (pytest) |
| Communities | `/api/communities/:id/messages/:msgId` | `/api/communities/{id}/messages/{msg_id}` | `DELETE` | JWT | Author / Mod | Delete message | Implemented |
| Study | `/api/study/doubts` | `/api/study/doubts` | `GET`/`POST` | JWT | Any authenticated | Doubt Hub CRUD | Verified (pytest) |
| Study | `/api/study/doubts/:id/answers` | `/api/study/doubts/{id}/answers` | `POST` | JWT | Any authenticated | Answer creation | Verified (pytest) |
| Study | `/api/study/doubts/:id/answers/:aId/upvote` | `/api/study/doubts/{id}/answers/{a_id}/upvote` | `POST` | JWT | Any authenticated | Upvote answer | Implemented |
| Study | `/api/study/doubts/:id/answers/:aId/accept` | `/api/study/doubts/{id}/answers/{a_id}/accept` | `POST` | JWT | Doubt author | Marks `solved=True` | Verified (pytest) |
| Study | `/api/study/notes` | `/api/study/notes` | `GET`/`POST` | JWT | Any authenticated | Notes library | Verified (pytest) |
| Study | `/api/study/notes/:id/download` | `/api/study/notes/{id}/download` | `POST` | JWT | Any authenticated | Increments `downloads` | Verified (pytest) |
| Study | `/api/study/notes/:id/report` | `/api/study/notes/{id}/report` | `POST` | JWT | Any authenticated | Report note | Implemented |
| Events | `/api/events` & `/:id` | `/api/events` & `/{id}` | `GET`/`POST`/`PATCH`/`DELETE` | JWT | Read: All; Write: Admin/SuperAdmin | Calendar events CRUD | Verified (pytest) |
| Events | `/api/events/:id/interest` & `/reminder` | `/api/events/{id}/interest` & `/reminder` | `POST` | JWT | Any authenticated | `{interested}`, `{reminderSet}` | Verified (pytest) |
| Media | `/api/media/presign` | `/api/media/presign` | `POST` | JWT | Any authenticated | `{mediaId, uploadUrl, objectKey, expiresAt, requiredHeaders}` | Verified (mock storage) |
| Media | `/api/media/:id/complete` | `/api/media/{id}/complete` | `POST` | JWT | Owner | Size, expiry `410`, magic bytes `400` -> `VERIFIED` | Verified (mock storage) |
| Media | `/api/media/:id` | `/api/media/{id}` | `DELETE` | JWT | Owner / Admin | Deletes object & marks `DELETED` | Verified (mock storage) |
| Media | `/api/media/cleanup/expired` | `/api/media/cleanup/expired` | `POST` | JWT | Admin / SuperAdmin | Cleans expired pending uploads | Implemented |
| Admin | `/api/admin/*` (16 endpoints) | `/api/admin/*` | Various | JWT | Mod / Admin / SuperAdmin | Role promotion restricted to `SUPER_ADMIN`; audit logs recorded | Verified (pytest) |

## 2. Frontend Integration Gaps Found

- `frontend/src/services/api.ts` currently wires only **Auth** (`/api/auth/*`) and **Media** (`/api/media/*`) endpoints.
- Feed, Communities, Study Hub, Events, Notifications, and Admin UI views in `frontend/src/` still use local state/mock data and have not yet been wired to the new FastAPI endpoints or `socket.io-client`.
- **Bug Fixed During Audit**: `GET /api/posts?filter=Opinions` previously failed to filter because `posts.py` checked `filter == "opinions"` case-sensitively and only matched lowercase `["opinion", "confession"]`. Normalized to case-insensitive matching including `"opinions"`.
