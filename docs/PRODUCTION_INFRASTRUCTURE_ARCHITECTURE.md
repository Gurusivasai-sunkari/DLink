# DLink — Production Infrastructure Architecture

**Date:** 2026-12-10  
**Scope:** End-to-End Request, Auth, Realtime, Media, and Environment Architecture

---

## 1. System Topology

```text
Student / Staff Browser (HTTPS / WSS)
   ├── Static React SPA ──────────► Vercel (Global CDN + HTTPS)
   ├── API & Auth (HTTPS) ────────► Render (Uvicorn 1 Worker: FastAPI + Socket.IO ASGI)
   │                                    ├── PostgreSQL (Neon: Pooled DATABASE_URL / Direct DIRECT_URL)
   │                                    └── S3 API (Cloudflare R2 via boto3 presigned URLs)
   └── Direct Media PUT / GET ────► Cloudflare R2 Bucket (CORS-restricted to Frontend Origin)
```

---

## 2. Core Communication Flows

### A. Google OAuth & JWT Session Flow
1. Browser loads Google Identity Services using `VITE_GOOGLE_CLIENT_ID` (public).
2. Google returns an ID token (`credential`) to the browser.
3. Browser sends `POST /api/auth/google` (`{ idToken }`) over HTTPS to FastAPI.
4. FastAPI verifies signature, issuer, audience (`GOOGLE_CLIENT_ID`), expiration, and `email_verified=true`, creates/loads the `User` row in PostgreSQL, and returns a signed HS256 JWT (`iss=dlink-srmap-api`, `aud=dlink-srmap-web`, `JWT_SECRET`).
5. Frontend stores the JWT in `sessionStorage` (`authStorage`) and sends `Authorization: Bearer <token>` on all API calls.
6. New students (`onboardingCompleted=false`) are gated by `rbac.py` (`403`) until `POST /api/auth/onboarding` succeeds.

### B. Socket.IO Realtime Chat
1. After login, `realtime.ts` connects to `VITE_API_URL` via WebSocket/polling with `auth: { token }`.
2. `socketio_server.py` validates the JWT, checks `User.isSuspended` and community membership in PostgreSQL, and joins `community:<id>` rooms.
3. Messages pass through `moderation_pipeline` before DB persistence and broadcast.
4. *Scaling rule:* Keep `--workers 1` until Redis (`AsyncRedisManager`) is added.

### C. Direct Media Upload & Retrieval
1. Authenticated client calls `POST /api/media/presign` (rate-limited, quota-checked, MIME/extension-checked).
2. Backend uses `boto3` (`S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_ENDPOINT_URL`) to issue a 5-minute presigned PUT URL.
3. Browser uploads the file **directly to Cloudflare R2** (`credentials: 'omit'`).
4. Browser calls `POST /api/media/{id}/complete`; backend downloads from R2, validates magic bytes, enforces `Image.MAX_IMAGE_PIXELS = 40_000_000`, strips EXIF/GPS, generates `_thumb.webp` & `_feed.webp` variants via Pillow, and marks `MediaStatus.READY` (or deletes from R2 and marks `DELETED` on failure).
5. Frontend renders images from `S3_PUBLIC_URL` (listed in `VITE_MEDIA_HOSTS`) with `referrerPolicy="no-referrer"`.

### D. Admin & Moderation Authorization
- Staff sign in at `/admin/login` via `POST /api/auth/admin/login` (bcrypt timing-safe verification + rate limit).
- Initial Super Admin (`SUPER_ADMIN_REG_NO`, `SUPER_ADMIN_INITIAL_PASSWORD`) is forced to rotate password on first login (`currentPassword` + `newPassword`).
- `rbac.py` re-loads `User.role` and `User.isSuspended` from PostgreSQL on every request.

---

## 3. Environment Variable Checklist (Names Only — Never Commit Values)

### Frontend (`DLink/frontend` — Public, Compiled into JS Bundle)
| Variable | Required | Purpose |
|---|---|---|
| `VITE_API_URL` | **Yes (`https://...`)** | FastAPI & Socket.IO base URL (enforced by `vite.config.ts` & `mockAuth.ts`) |
| `VITE_GOOGLE_CLIENT_ID` | **Yes** | Public Google OAuth Web Client ID for GIS button |
| `VITE_MEDIA_HOSTS` | Recommended | Comma-separated allowed public media hostnames (e.g. R2 public/custom domain) |
| `VITE_ENABLE_DEMO_MODE` | `false` (omit in prod) | Dev-only preview flag; ignored when `import.meta.env.DEV` is `false` |

### Backend (`DLink/backend` — Server-Only Secrets)
| Variable | Required | Purpose |
|---|---|---|
| `ENVIRONMENT` | **Yes (`production`)** | Enables production security headers, disables `/docs`, enforces HTTPS/secret guards |
| `PORT` | Yes (default `4000` / host `$PORT`) | Uvicorn listening port |
| `FRONTEND_URL` | **Yes (`https://...`)** | Exact CORS origin (no `*`, must be `https://` in production) |
| `DATABASE_URL` | **Yes** | Pooled PostgreSQL runtime connection string (`sslmode=require`) |
| `DIRECT_URL` | Recommended | Direct PostgreSQL URL for `alembic upgrade head` |
| `DB_POOL_SIZE` / `DB_MAX_OVERFLOW` | Optional (`5` / `10`) | SQLAlchemy connection pool bounds |
| `JWT_SECRET` | **Yes (32+ chars)** | HS256 signing key (use 64+ random hex/base64 chars) |
| `JWT_EXPIRES_MINUTES` | Optional (`1440`) | Session token lifetime (default 24h) |
| `GOOGLE_CLIENT_ID` | **Yes** | Matches `VITE_GOOGLE_CLIENT_ID` for ID token `aud` verification |
| `ALLOWED_EMAIL_DOMAIN` | Optional (`srmapu.edu.in`) | Institutional domain check for `collegeEmail` during onboarding |
| `SUPER_ADMIN_REG_NO` | Yes (`DLINK-SUPER-001`) | Bootstrap Super Admin registration ID |
| `SUPER_ADMIN_INITIAL_PASSWORD` | **Yes (12+ chars)** | One-time bootstrap password (rotate immediately after first login, then unset) |
| `SUPER_ADMIN_EMAIL` | Optional | Super Admin institutional contact email |
| `MEDIA_STORAGE_PROVIDER` | **Yes (`s3_compatible`)** | Enables R2/S3 storage adapter |
| `S3_ENDPOINT_URL` | **Yes** | Cloudflare R2 S3 API endpoint (`https://<account_id>.r2.cloudflarestorage.com`) |
| `S3_REGION` | Yes (`auto`) | R2 region |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | **Yes** | R2 scoped API token credentials |
| `S3_BUCKET_NAME` | **Yes** | Target R2 bucket name |
| `S3_PUBLIC_URL` | **Yes (`https://...`)** | Public R2 custom domain or `r2.dev` base URL |
| `MEDIA_MAX_DAILY_UPLOADS` / `MEDIA_MAX_USER_BYTES` | Optional (`50` / `262144000`) | Per-user daily upload count and byte quota |
| `VIDEO_STREAM_PROVIDER` / `VIDEO_STREAM_ENABLED` | `none` / `false` | Video streaming disabled in V1 |
