# DLink — Phase 9.2.0 Free Staging Deployment Preflight

## 1. Preflight Decision for Phase 9.2.1 (External Provider Setup)
**Decision: GO for Phase 9.2.1 (External Provider Setup) — with External Credential Blockers Listed**

The codebase itself is **deploy-ready** for free staging (`Cloudflare Pages Free` + `Render Free` + `Neon Free`, with `Cloudflare R2` optional until billing/keys are added). Phase 9.2.1 cannot execute live external provisioning/migrations yet solely because no external accounts or credentials exist in this environment.

## 2. Exact Provider Setup Sequence (Phase 9.2.1)
1. **Neon PostgreSQL Free (Database):**
   - Create project (`Singapore` region) -> obtain **Pooled `DATABASE_URL`** (PgBouncer) and **Direct `DIRECT_URL`** (both with `?sslmode=require`).
2. **Cloudflare Pages Free (Frontend):**
   - Connect GitHub repo, root directory: `DLink/frontend`, build command: `npm run build`, output directory: `dist`.
   - Set build env vars: `VITE_API_URL=https://<render-staging-service>.onrender.com`, `VITE_ENABLE_DEMO_MODE=false`, `VITE_GOOGLE_CLIENT_ID=<client-id>` (optional until OAuth is configured).
   - Cloudflare Pages serves `index.html` automatically for SPA fallback when no conflicting `_redirects` exists.
3. **Render Free Web Service (Backend + Socket.IO):**
   - Root directory: `DLink/backend`
   - Build command: `pip install -r requirements.txt`
   - Start command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 1 --proxy-headers --forwarded-allow-ips="*"`
   - Set `ENVIRONMENT=staging`, `FRONTEND_URL=https://<cf-pages-domain>.pages.dev`, `DATABASE_URL`, `DIRECT_URL`, `DB_POOL_SIZE=3`, `DB_MAX_OVERFLOW=5`, `JWT_SECRET` (random ≥ 32 chars), `IMAGE_PROCESSING_CONCURRENCY=1`, `IMAGE_PROCESSING_MAX_QUEUE=2`, `MEDIA_STORAGE_PROVIDER=none` (until R2 is enabled), and initial `SUPER_ADMIN_*` bootstrap vars.
4. **Cloudflare R2 (Media — Optional in Initial Staging, Pending Billing/Keys):**
   - Create `dlink-media-staging` bucket + S3 API token -> configure bucket CORS allowing `PUT` from `FRONTEND_URL` -> set `MEDIA_STORAGE_PROVIDER=s3_compatible`, `S3_ENDPOINT_URL`, `S3_REGION=auto`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET_NAME`, `S3_PUBLIC_URL`.

## 3. Environment Variable Classification
See updated templates: `DLink/frontend/.env.example` and `DLink/backend/.env.example`.
- **Required (Backend Staging):** `ENVIRONMENT`, `FRONTEND_URL`, `DATABASE_URL`, `JWT_SECRET` (secret), `IMAGE_PROCESSING_CONCURRENCY=1`, `IMAGE_PROCESSING_MAX_QUEUE=2`.
- **Required (Frontend Staging):** `VITE_API_URL` (`https://...`), `VITE_ENABLE_DEMO_MODE=false`.
- **Optional / Feature-Gated:** `DIRECT_URL` (recommended for Neon Alembic), `GOOGLE_CLIENT_ID` / `VITE_GOOGLE_CLIENT_ID`, `MEDIA_STORAGE_PROVIDER` + `S3_*`, `SUPER_ADMIN_*` (required only on first empty-DB boot).

## 4. Database Migration, Verification & Rollback Procedures
- **Migration Command (Run via `DIRECT_URL` before traffic cutover):**
  `cd DLink/backend && alembic upgrade head`
- **Health Verification:** `GET https://<render-staging>/api/health` -> expects `200 {"ok": true, "service": "dlink-fastapi-backend"}`.
- **CORS & Socket.IO Verification:** Verify `OPTIONS` preflight and Socket.IO handshake from `FRONTEND_URL` succeed without CORS errors (`socketio_server.py` enforces `cors_allowed_origins=[settings.frontend_url]`).
- **Media Verification (once R2 keys are set):** Test presign -> R2 PUT -> `/complete` -> verify WebP variants and `503` queue-full handling.
- **Rollback Procedure:**
  1. Re-deploy previous Render commit / Cloudflare Pages deployment from provider dashboard.
  2. Never run destructive `alembic downgrade` against populated staging/prod tables without a `pg_dump` backup; use forward-fix migrations or Neon branch/PITR restore.

## 5. Verification Evidence (Phase 9.2.0)
- **Backend (`pytest -v`):** **44 passed, 0 failed** (`18.59s`).
- **Staging-like Frontend Build (`VITE_API_URL=https://dlink-staging-api.onrender.com`, `VITE_ENABLE_DEMO_MODE=false`):** `tsc -b && vite build` passed, **`LOCALHOST_LEAKS=0`** in `dist/assets/*.js`.
- **Playwright Chrome E2E & Responsive (Previously verified in Phase 9.1.8):** **19/19 journeys passed**, **25/25 viewport checks passed** (no application source code changed in Phase 9.2.0).

## 6. Free-Tier Limitations & Remaining Blockers
- **Blockers for Live External Staging:** Neon `DATABASE_URL`/`DIRECT_URL`, Render account, Cloudflare Pages project, `GOOGLE_CLIENT_ID` (for real student OAuth), and Cloudflare R2 billing/keys (for live media).
- **Free-Tier Limitations:** Render Free sleeps after 15 min idle (~60s cold start) and caps RAM at 512 MB (`--workers 1` required); Neon Free scales to zero after 5 min idle and limits compute to 100 CU-hrs/mo and 6-hr PITR.
