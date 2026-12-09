# DLink — Phase 4 Security & Anonymous Identity Privacy Audit

## 1. Authentication & RBAC Classification

| Check | Classification | Evidence |
|---|---|---|
| Google `@srmapu.edu.in` + `email_verified` enforcement | **Passed with mocks** | `test_google_auth_domain_and_verification` (mocked `verify_oauth2_token`); rejects `@gmail.com` and unverified emails (`403`) |
| Live Google OAuth token verification | **Not tested** | Requires real `GOOGLE_CLIENT_ID` & `VITE_GOOGLE_CLIENT_ID` |
| Admin RegNo + `bcrypt` + `DLINK-SUPER-001` bootstrap + forced password rotation | **Passed with SQLite / real FastAPI** | `test_admin_login_password_change_and_rbac`, `test_five_rbac_levels_and_super_admin_bootstrap` |
| All 5 RBAC levels (`STUDENT`, `COMMUNITY_MODERATOR`, `MODERATOR`, `ADMIN`, `SUPER_ADMIN`) | **Passed with SQLite / real FastAPI** | `test_five_rbac_levels_and_super_admin_bootstrap` |
| Mid-session suspended user `403` enforcement + `/me` & `/appeals` allowance | **Passed with SQLite / real FastAPI** | `test_suspended_user_expired_invalid_and_role_enforcement` |
| Expired & invalid JWT rejection (`401`) | **Passed with SQLite / real FastAPI** | `test_suspended_user_expired_invalid_and_role_enforcement` |
| Sliding-window rate limiting (`429`) | **Passed (in-memory unit test)** | `test_sliding_window_rate_limiter` |

## 2. Anonymous Identity Privacy Audit

Inspected all public, realtime, and moderation endpoints:
- **Posts (`GET /api/posts`, `GET /api/posts/bookmarks/me`)**: Returns `"author": None` when `isAnonymous=True`. `isOwnPost` is boolean for the requesting author only so they can edit/delete their own post without exposing identity to others.
- **Comments & Replies (`GET /api/posts`)**: Returns `"author": None` when `isAnonymous=True`.
- **Study Hub (`GET /api/study/doubts`)**: Returns `"author": None` on anonymous doubts and anonymous answers.
- **Community Chat (`GET /api/communities/{id}/messages` & Socket.IO `community:message`)**: Returns `"author": None` when `isAnonymous=True`; verified in live 2-user Socket.IO test (`test_live_two_user_socketio_and_rest_chat`).
- **Authorized Moderation Traceability (`GET /api/admin/moderation/queue`)**: Exposes `authorId` only to `COMMUNITY_MODERATOR`, `MODERATOR`, `ADMIN`, `SUPER_ADMIN`.
