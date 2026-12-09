# DLink — Node.js/TypeScript to Python FastAPI Migration Plan

## 1. Existing Architecture Overview
- **Frontend (`frontend/`):** React 19, TypeScript, Vite 6, Tailwind CSS v4, `framer-motion`, `lucide-react`, `socket.io-client`. Four primary navigation tabs (`Home`, `Communities`, `Study`, `Discover`) plus secondary routes (`Saved`, `Profile`, `Notifications`, `Search`, `Settings`, `/admin`, `/admin/login`).
- **Existing Backend (`backend/`):** Node.js v24 + Express 4 + TypeScript + Prisma 6 + Socket.IO 4 + Zod + `jsonwebtoken` + `bcryptjs` + `google-auth-library` + `@aws-sdk/client-s3` + `sharp`.
- **Current Integration Status:** `frontend/src/services/api.ts` calls `/api/auth/*` and `/api/media/*` when `VITE_API_URL` is configured; feed, communities, study hub, discover, and admin state in `App.tsx` currently fall back to `window.localStorage` + `mockData.ts` when offline.

---

## 2. Existing Backend Modules & Endpoints Inventory

| Node.js Module | Responsibility | Target FastAPI Module |
| :--- | :--- | :--- |
| `src/server.ts` | Express app, Helmet, CORS, Socket.IO, `/api/health`, `/api/docs` | `app/main.py`, `app/core/config.py`, `app/integrations/realtime/socketio.py` |
| `src/db.ts` | Singleton `PrismaClient`, `checkDatabaseReadiness()` | `app/database/session.py` (SQLAlchemy 2.0 `Engine` + `SessionLocal`) |
| `src/middleware/auth.ts` | JWT verification, RBAC `requireRole`, rate limiters | `app/security/jwt.py`, `app/security/rbac.py`, `app/middleware/rate_limit.py` |
| `src/middleware/errorHandler.ts` | Prisma/Multer/generic error normalization | `app/middleware/error_handler.py` |
| `src/utils/moderationEngine.ts` | Aho-Corasick Trie, Unicode/leetspeak/obfuscation normalizer | `app/moderation/engine.py` |
| `src/services/moderationPipeline.ts` | `ModerationClassifier` interface + `PENDING_REVIEW` evidence | `app/moderation/pipeline.py` |
| `src/services/bootstrap.ts` | One-time `DLINK-SUPER-001` Super Admin bootstrap | `app/services/bootstrap.py` |
| `src/services/storage/*` | Provider-independent `MediaStorageProvider` + R2 adapter | `app/integrations/storage/base.py`, `s3_compatible.py`, `local_stub.py` |
| `src/services/imageProcessor.ts` | `sharp` WebP thumbnail/feed variants + EXIF strip | `app/services/image_processor.py` (Pillow) |
| `src/routes/auth.ts` | Google OAuth (`@srmapu.edu.in`), Admin login, change-password, `/me` | `app/api/routes/auth.py` |
| `src/routes/users.ts` | Profile update, notifications, suspension appeals | `app/api/routes/users.py` |
| `src/routes/posts.ts` | Feed filters, pagination, CRUD, comments/replies, reactions, bookmarks, reports | `app/api/routes/posts.py` |
| `src/routes/communities.ts` | Communities CRUD, join/leave, messages, reactions, moderator delete | `app/api/routes/communities.py` |
| `src/routes/study.ts` | Doubt Hub (ask/answer/upvote/accept) & Notes Library (upload/download/report) | `app/api/routes/study.py` |
| `src/routes/events.ts` | Campus Calendar CRUD, RSVP interest, reminders | `app/api/routes/events.py` |
| `src/routes/media.ts` | Presigned upload, magic-byte completion verification, delete, cleanup | `app/api/routes/media.py` |
| `src/routes/admin.ts` | Overview, student search, Super Admin role promotion, suspension, reports, dictionary, appeals, audit logs | `app/api/routes/admin.py` |

---

## 3. Database Models Mapping (20 Prisma Models → SQLAlchemy 2.0)
All 20 models in `backend/prisma/schema.prisma` (`User`, `Community`, `CommunityMember`, `Post`, `Bookmark`, `PostReaction`, `Comment`, `CommunityMessage`, `ModerationKeyword`, `Report`, `Appeal`, `AuditLog`, `StudyDoubt`, `DoubtAnswer`, `StudyNote`, `CampusEvent`, `EventInterest`, `EventReminder`, `Notification`, `MediaAsset`) plus all enums (`UserRole`, `ModerationStatus`, `CommunityCategory`, `KeywordSeverity`, `ReportStatus`, `MediaStatus`), unique constraints, composite indexes, and `CASCADE` / `SET NULL` foreign-key behaviors map 1:1 to SQLAlchemy 2.0 `DeclarativeBase` models and Alembic initial revision `0001_initial_schema`.

---

## 4. Node.js Dependencies → Python Equivalents

| Node.js Package | Python Equivalent |
| :--- | :--- |
| `express`, `cors`, `helmet` | `fastapi`, `uvicorn[standard]`, `starlette` CORS + security headers middleware |
| `zod` | `pydantic>=2.10`, `pydantic-settings` |
| `prisma`, `@prisma/client` | `sqlalchemy>=2.0`, `alembic`, `psycopg[binary]` |
| `jsonwebtoken`, `bcryptjs` | `PyJWT`, `pwdlib[argon2]` / `passlib[bcrypt]` / `bcrypt` |
| `google-auth-library` | `google-auth` (`google.oauth2.id_token.verify_oauth2_token`) |
| `socket.io` | `python-socketio` (ASGI app mounted with FastAPI) |
| `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` | `boto3` (behind provider-independent `MediaStorageProvider` ABC) |
| `sharp` | `Pillow` (auto-orient, EXIF strip, WebP thumbnail & feed variants) |
| `express-rate-limit` | Custom FastAPI sliding-window rate-limit dependency |
| `node:test` | `pytest`, `httpx` (`TestClient`) |

---

## 5. Missing / Incomplete Implementations Identified
1. **Live PostgreSQL connection:** Neither `DATABASE_URL` nor a local Postgres instance is currently running; Alembic migrations will be generated and verified against the SQLAlchemy metadata, with live `alembic upgrade head` documented for when `DATABASE_URL` is supplied.
2. **Feed Ranking Extension Point:** Currently coupled inside `posts.ts` `orderBy`; will be extracted into `app/recommendations/ranker.py` (`FeedRanker` interface) so ML-based ranking can plug in cleanly later.
3. **Video Streaming:** Kept provider-independent via `VideoAsset` / `VideoStreamingProvider` abstraction (`CLOUDFLARE_STREAM_ENABLED=false` by default).
4. **Frontend `localStorage` fallback:** Preserved in `App.tsx` for offline preview; `frontend/src/services/api.ts` remains 100% compatible with FastAPI's `/api/*` endpoints.

---

## 6. Migration Order & Verification Strategy
1. Create Python virtual environment (`backend/.venv`) and install `requirements.txt`.
2. Implement `app/core/config.py`, `app/database/session.py`, and all 20 SQLAlchemy 2.0 models + Alembic `0001_initial_schema.py` migration + idempotent `seed.py`.
3. Port `app/moderation/engine.py` (Aho-Corasick + Unicode/leetspeak/obfuscation normalizer) and `app/moderation/pipeline.py`.
4. Port `app/security/` (JWT, bcrypt, RBAC) and `app/integrations/` (Google OAuth, provider-independent Storage + Video abstractions, Socket.IO).
5. Implement `app/recommendations/ranker.py` and all FastAPI routers (`auth`, `users`, `posts`, `communities`, `study`, `events`, `media`, `admin`).
6. Port & expand `pytest` suite covering all auth, RBAC, CRUD, moderation bypass/false-positive, media presign/magic-byte/expiry, and DB error cases.
7. Verify FastAPI startup, `/api/health`, `/docs` (Swagger UI), remove obsolete Node.js backend files, and verify `frontend` `npm run build` still passes.
