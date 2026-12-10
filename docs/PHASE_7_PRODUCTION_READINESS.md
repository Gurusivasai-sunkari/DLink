# DLink — Phase 7: Production Readiness & Infrastructure Planning

**Date:** 2026-12-10  
**Baseline Commit:** `fc6acf0` (`origin/main` — includes Phase 6A/6A.1 UI & Security Hardening PR #1)  
**Final Status:** **`READY FOR INFRASTRUCTURE SETUP`** *(with 2 minor deployment-config items to include during hosting setup: SPA rewrite rule for client routes & single-worker Uvicorn/Socket.IO start command)*

---

## 1. Baseline Architecture Verified

- **Frontend (`DLink/frontend`):** React 19, TypeScript ~5.7, Vite 6.4, Tailwind CSS v4, Framer Motion, `socket.io-client`.
- **Backend (`DLink/backend`):** Python, FastAPI, Pydantic v2, SQLAlchemy 2.0 (`psycopg[binary]` v3), Alembic, `python-socketio` (ASGI mounted at `app.main:app`), Pillow, `boto3`.
- **Database Migrations (`backend/alembic/versions/`):** Linear 4-step chain `0001_initial_schema -> 0002_phase4_5_onboarding_and_terms -> 0003_remove_college_email_otp -> 0004_phase5_persistence (head)`.
- **Security Hardening (`fc6acf0`):**
  - Role tiers (`STUDENT`, `COMMUNITY_MODERATOR`, `MODERATOR`, `ADMIN`, `SUPER_ADMIN`) with DB-authoritative `rbac.py` checks.
  - Strict JWT (`HS256`, 32+ char `JWT_SECRET`, `iss`, `aud`, `leeway=10`, `exp`/`iat` required).
  - Production startup guards in `config.py` (`is_production`, `https://` `FRONTEND_URL`, 32+ char `JWT_SECRET`, 12+ char `SUPER_ADMIN_INITIAL_PASSWORD`).
  - Security headers (`nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `COOP`, `HSTS`, `CSP`) and disabled `/docs` in production (`main.py`).
  - `sessionStorage` token handling + `vite.config.ts` build-time `VITE_API_URL` HTTPS check.

---

## 2. Production Readiness Audit Matrix

| Area | Status | Details & Evidence |
|---|---|---|
| Database connection & pooling | **Implemented (Not Production-Tested)** | `app/database/session.py` normalizes `postgres://`/`postgresql://` to `postgresql+psycopg://` with `pool_pre_ping=True`, `db_pool_size=5`, `db_max_overflow=10`. |
| Alembic production migration safety | **Implemented (Not Production-Tested)** | `alembic/env.py` uses `DIRECT_URL` (falling back to `DATABASE_URL`) with `NullPool`. Needs live PostgreSQL dry-run (`alembic upgrade head`). |
| Google OAuth verification | **Requires External Credentials** | `google_oauth.py` + `auth.py` accept any verified Google account (`email_verified=true`). Needs `GOOGLE_CLIENT_ID` & `VITE_GOOGLE_CLIENT_ID`. |
| Media storage & Pillow processing | **Requires External Credentials** | `storage/registry.py` (`s3_compatible`), `media.py` (`Image.MAX_IMAGE_PIXELS = 40_000_000`, `_reject_upload()`), `image_processor.py` (EXIF strip + WebP variants). Needs R2/S3 bucket + CORS. |
| Backend production startup config | **Not Implemented (Hosting Config Needed)** | No `Dockerfile`, `render.yaml`, or `Procfile` exists yet. Must start `uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 1`. |
| Frontend SPA rewrite config | **Not Implemented (Hosting Config Needed)** | App uses `window.history.pushState` (`/home`, `/communities`, `/admin/login`), so static hosting needs an SPA fallback rewrite (`/* -> /index.html`). |
| Frontend production env guard | **Already Implemented** | `vite.config.ts` & `mockAuth.ts` fail closed if `VITE_API_URL` is missing or non-HTTPS; `isDemoModeEnabled()` is disabled when `import.meta.env.DEV === false`. |
| CORS & trusted origins | **Already Implemented** | `main.py` restricts CORS to `[settings.frontend_url]` (no `*`). |
| JWT secret & Super Admin security | **Already Implemented** | `config.py` + `jwt.py` require 32+ char secret; `auth.py` requires `currentPassword` on rotation and prevents student password creation. |
| Rate limiting & Socket.IO scaling | **Implemented (Single-Instance Only)** | `rate_limit.py` and `socketio_server.py` use in-memory state. Safe for 1 Uvicorn worker at launch; requires Redis (`AsyncRedisManager` + Redis rate-limit store) before multi-worker scaling. |
| Database backup & recovery | **Requires External Provider** | Managed PostgreSQL provider (Neon/Supabase) must provide automated daily snapshots / PITR. |
| Monitoring & error tracking | **Minimal (Structured JSON Logs Only)** | `main.py` logs JSON request summaries to stdout; external error tracking (e.g., Sentry) and uptime pings (`/api/health`) should be configured at launch. |

---

## 3. Infrastructure Comparison & Recommendation

### Frontend Hosting
- **Vercel (Recommended):** Zero-config Vite React builds, automatic HTTPS, global CDN, preview deployments per PR, and simple `vercel.json` SPA rewrites. Free Hobby tier: 100 GB bandwidth/month, non-commercial restriction (Pro is \$20/mo if commercial).
- **Cloudflare Pages (Strong Alternative):** Unlimited bandwidth on Free tier (500 builds/month), fast global edge, commercial-friendly. Requires `_redirects` (`/* /index.html 200`).

### Backend Hosting (FastAPI + Socket.IO WebSockets)
- **Render (Recommended for Launch):** Native Python/ASGI support with persistent WebSockets (required for `python-socketio`), free TLS, simple env var management, and zero-downtime deploys on paid plans.
  - *Free-tier caveat:* Render Free web services spin down after 15 minutes of inactivity (30–60s cold start) and have 750 hrs/mo. For reliable campus use + persistent Socket.IO, use **Starter (\$7/mo, 512 MB RAM, always-on, 1 worker)**.
- **Railway (Alternative):** Easy GitHub deploy, always-on usage-based billing (Hobby \$5/mo includes \$5 usage credit). Good if preferring usage-based pricing.
- **Fly.io (Alternative):** Container-based (`Dockerfile`), great WebSocket support and low latency, but steeper initial ops setup.

### Managed PostgreSQL
- **Neon (Recommended):** Serverless PostgreSQL with built-in PgBouncer pooling (`DATABASE_URL`) and direct connection (`DIRECT_URL`) matching `alembic/env.py` natively, plus database branching and PITR.
  - *Free-tier caveat:* 0.5 GB storage, 190 compute hours/mo, auto-suspend after 5 min idle (brief wake latency). Launch tier (~**\$19/mo**) removes compute-hour caps for active campus traffic.
- **Supabase (Alternative):** Managed Postgres + pooler (Free tier: 500 MB DB, pauses after 7 days inactivity; Pro \$25/mo).

### Media Storage
- **Cloudflare R2 (Recommended):** 100% S3-compatible (`boto3` works out of the box), **zero egress fees** (critical for student image/PDF feeds), 10 GB free storage + 1M Class A / 10M Class B ops/month; \$0.015/GB-month beyond free tier.

### Recommended Launch Architecture & Estimated Cost
- **Stack:** **Vercel** (Frontend) + **Render Starter** (FastAPI + Socket.IO, 1 worker) + **Neon** (PostgreSQL) + **Cloudflare R2** (Media) + **UptimeRobot / BetterStack** (`/api/health` ping).
- **Initial Cost:** **\$0/mo** for closed campus beta (Render Free + Neon Free + Vercel Hobby + R2 Free), scaling to **~\$7–\$26/mo** for always-on production (Render Starter \$7/mo + Neon Free/Launch).

---

## 4. Remaining Blockers Before Live Launch

1. Provision external accounts & credentials (Neon PostgreSQL, Cloudflare R2, Google Cloud OAuth Client ID, Render, Vercel).
2. Add SPA rewrite (`vercel.json`) for client-side routes (`/home`, `/communities`, `/admin/login`) so page refreshes do not 404.
3. Run `alembic upgrade head` against live PostgreSQL and verify all 4 migrations + Super Admin bootstrap.
4. Configure R2 bucket CORS for the exact `https://` frontend origin and run live smoke tests (Google Sign-In, onboarding, media upload, Socket.IO chat).
