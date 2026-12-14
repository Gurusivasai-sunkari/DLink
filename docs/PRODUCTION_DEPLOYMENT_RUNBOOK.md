# DLink — Production Deployment Runbook

**Date:** 2026-12-10  
**Scope:** Safe Step-by-Step Deployment Sequence, Verification Checklist, and Rollback Plan

---

## 1. Pre-Deployment Checklist

- [ ] Latest `main` (`fc6acf0` or newer) passes `pytest -v` and `npm run build` locally.
- [ ] No `.env` files, credentials, or local SQLite files are tracked in Git.
- [ ] SPA rewrite file (`frontend/vercel.json` or host rewrite rule `/* -> /index.html`) is prepared before deploying frontend routes.

---

## 2. Safe Deployment Sequence (Ordered Dependencies)

1. **Provision PostgreSQL (Neon):**
   - Create production database project.
   - Copy **pooled** connection string (`DATABASE_URL`) and **direct** connection string (`DIRECT_URL`), both with `sslmode=require`.
   - Enable automated backups / PITR retention.
2. **Configure Google OAuth:**
   - In Google Cloud Console, create a Web OAuth 2.0 Client ID.
   - Add authorized JavaScript origins: `https://<your-frontend-domain>`.
   - Record the public Client ID (`GOOGLE_CLIENT_ID` / `VITE_GOOGLE_CLIENT_ID`). No client secret is needed for ID-token verification.
3. **Configure Media Storage (Cloudflare R2):**
   - Create bucket (e.g. `dlink-media-prod`), enable public domain (`S3_PUBLIC_URL`), and generate scoped Read/Write API token (`S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`).
   - Configure bucket **CORS** to allow `PUT` and `GET` from `https://<your-frontend-domain>` with `Content-Type` header.
4. **Configure Backend Hosting (Render):**
   - Create Web Service pointing to `DLink/backend`.
   - Build command: `pip install -r requirements.txt`
   - Start command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 1`
   - Set all backend environment variables (`ENVIRONMENT=production`, `FRONTEND_URL=https://...`, `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET`, `GOOGLE_CLIENT_ID`, `SUPER_ADMIN_*`, `MEDIA_STORAGE_PROVIDER=s3_compatible`, `S3_*`).
5. **Run Database Migrations Safely:**
   - Run `alembic upgrade head` (via Render pre-deploy command or one-off shell using `DIRECT_URL`).
   - *Failure point:* If `DIRECT_URL` is omitted on a pooled Neon endpoint, Alembic advisory locks may fail—always prefer `DIRECT_URL` for migrations.
6. **Deploy Backend & Verify Health:**
   - Deploy backend and verify `GET https://<api-domain>/api/health` returns `{"ok": true, "service": "dlink-fastapi-backend"}`.
   - Verify `GET https://<api-domain>/docs` returns `404` (disabled in production).
7. **Deploy Frontend (Vercel):**
   - Root directory: `DLink/frontend`.
   - Build command: `npm run build`, Output directory: `dist`.
   - Set `VITE_API_URL=https://<api-domain>`, `VITE_GOOGLE_CLIENT_ID`, `VITE_MEDIA_HOSTS`, and ensure `VITE_ENABLE_DEMO_MODE` is unset/`false`.
   - Deploy and verify HTTPS is active.
8. **Bootstrap & Rotate Super Admin:**
   - Visit `https://<frontend-domain>/admin/login`, sign in with `SUPER_ADMIN_REG_NO` and `SUPER_ADMIN_INITIAL_PASSWORD`, and immediately rotate the password via the forced prompt.
9. **Super Admin CLI Recovery (Emergency Only):**
   - If the only `SUPER_ADMIN` loses account access, do **not** weaken API auth or promote accounts via SQL. Run the CLI recovery tool from `DLink/backend` (requires `DATABASE_URL` in `backend/.env` or shell env; prompts securely via `getpass` and writes `SUPER_ADMIN_RECOVERED` to `AuditLog`):
     ```powershell
     cd DLink\backend
     .\.venv\Scripts\python.exe -m app.services.recover_super_admin --reg-no DLINK-SUPER-001 --reason "Operator credential recovery"
     ```
   - Type `CONFIRM`, enter the new password interactively (min 10 characters), then sign in at `/admin/login` and complete the forced password change.

---

## 3. Production Smoke Test Checklist

- [ ] **Landing Page:** Loads over HTTPS with zero console errors; no `"Development Preview"` banner or bypass appears.
- [ ] **Google Sign-In & Onboarding:** Any verified Google account signs in, new user is gated to `/onboarding`, completes registration without OTP, and reaches `/home`.
- [ ] **Session & Refresh:** Browser refresh on `/communities` or `/study-hub` preserves session and does not 404.
- [ ] **Media Upload:** Uploading a JPEG/PNG creates `_thumb.webp` and `_feed.webp` in R2 and renders on `HomePage`; corrupt file upload returns `400` and is deleted from R2.
- [ ] **Realtime Chat:** Two authenticated users in the same community exchange live messages via Socket.IO.
- [ ] **RBAC:** Student visiting `/admin` is blocked (`403` on API, redirected to Home); Admin cannot promote users; Super Admin can promote/demote.

---

## 4. Rollback Strategy

- **Frontend:** Instant rollback to previous deployment in Vercel dashboard (< 30s).
- **Backend Code:** Re-deploy previous known-good commit/image in Render dashboard.
- **Database:** Do **not** run blind `alembic downgrade` on live user data. Take a Neon snapshot before every migration; if a migration fails or breaks compatibility, restore from the pre-migration Neon snapshot or roll forward with a targeted hotfix migration.
