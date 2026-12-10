# DLink — Phase 9.0 Production Infrastructure Architecture Blueprint

## 1. Codebase-Grounded System Inspection
- **Frontend (`DLink/frontend`):** React 19 + TypeScript + Vite 6 + Tailwind CSS v4. `vite.config.ts` requires `VITE_API_URL` (`https://...` in production) at build time. SPA routing uses `window.history.pushState` / `parseSectionFromLocation`, so the static host must rewrite `/* -> /index.html`.
- **Backend (`DLink/backend`):** FastAPI + Uvicorn + `python-socketio` ASGI wrapper (`app = socketio.ASGIApp(sio, other_asgi_app=fastapi_app)` in `app/main.py`).
- **Database (`app/database/session.py`):** SQLAlchemy 2.0 + `psycopg` v3 (`postgresql+psycopg://`), `pool_pre_ping=True`, `DB_POOL_SIZE=5`, `DB_MAX_OVERFLOW=10`, plus `DIRECT_URL` support for Alembic migrations (`0001`–`0004`).
- **Authentication:** Google ID token verification (`google-auth`) + backend HS256 JWT (`JWT_SECRET` ≥ 32 chars, `iss`, `aud`, `exp`). Note: `backend/.env.example` still lists `ALLOWED_EMAIL_DOMAIN="srmapu.edu.in"`, which is obsolete after Phase 4.5 (any verified Google account is accepted).
- **Media (`app/api/routes/media.py` & `integrations/storage/s3_compatible.py`):** Presigned S3/R2 upload (`/presign`), Pillow EXIF/GPS stripping + WebP variant generation (`/complete`), `Image.MAX_IMAGE_PIXELS = 40_000_000`.
- **Realtime & Rate Limiting (`socketio_server.py`, `middleware/rate_limit.py`):** Currently single-instance in-memory (`sio` without Redis manager, `SlidingWindowRateLimiter._hits` dict in process memory, keyed by `request.client.host` — requires `--proxy-headers` behind a reverse proxy).

## 2. Recommended Free-First Architecture
- **Frontend:** **Cloudflare Pages Free** (₹0, unlimited static bandwidth + India/global edge + automatic `/* -> /index.html` SPA fallback).
- **Backend:** **Render Free** (`₹0`, 512 MB RAM, sleeps after 15 min idle) for **Staging**; **Render Starter (`$7/mo` ≈ ₹595/mo)** always-on (0.5 CPU / 512 MB) for **Lowest-Cost Public Launch**, upgrading to **Render Standard (`$25/mo`)** only if 512 MB RAM saturates under Pillow/Socket.IO load.
- **Database:** **Neon PostgreSQL Free** (`₹0`, 100 CU-hrs/mo, 1 GB storage, 5-min scale-to-zero) for **Staging & Early Launch**, switching to **Neon Launch PAYG** only when compute exceeds 100 CU-hrs/mo or >1 GB / 7-day PITR is needed.
- **Media Storage:** **Cloudflare R2 Free** (`₹0`, 10 GB storage, 1M Class A writes, 10M Class B reads, **zero egress fees**).
- **Realtime & Distributed Rate Limiting:** **Single-instance in-memory** (`₹0`, already built into `app/middleware/rate_limit.py` and `sio`) for Dev, Staging, and 1-worker Launch; add **Upstash Redis Free** (`₹0`, 500K cmds/mo) or PAYG only when scaling to 2+ backend instances.

## 3. Request, Data & Scaling Flows
- **HTTP & Auth Flow:** Browser (`Cloudflare Pages`) -> HTTPS REST (`api.dlink...` on Render) -> Google Sign-In (`/api/auth/google`) verifies ID token -> issues HS256 JWT stored in `sessionStorage` -> every protected request validates JWT + live DB `user.role`, `isSuspended`, `onboardingCompleted`.
- **PostgreSQL Flow:** Render backend (`DB_POOL_SIZE=5`, `DB_MAX_OVERFLOW=10`) -> Neon Pooler (`DATABASE_URL`) -> PostgreSQL; Alembic migrations run via `DIRECT_URL` before traffic cutover.
- **Media Flow:** Frontend requests `/api/media/presign` -> uploads directly to Cloudflare R2 -> calls `/api/media/{id}/complete` -> Render downloads, strips EXIF/GPS via Pillow, writes WebP variants back to R2 -> served via R2 public CDN URL (`zero egress`).
- **Multi-Instance Scaling Flow:** When scaling from 1 to N Render instances, `python-socketio` uses `AsyncRedisManager(REDIS_URL)` so `community:message` broadcasts reach users connected to any worker, and `SlidingWindowRateLimiter` uses Upstash Redis so rate limits are global across instances.

## 4. Security, Reliability & Operations
- **Environments:** Separate `development` (local), `staging` (Render Starter + Neon `staging` branch + R2 `dlink-media-staging`), and `production` (Render Standard + Neon `main` + R2 `dlink-media-prod`).
- **HTTPS & CORS:** Strict `FRONTEND_URL` origin in `CORSMiddleware`; `ENVIRONMENT=production` enables `Strict-Transport-Security`, `Content-Security-Policy`, and disables `/docs`, `/redoc`, `/openapi.json`.
- **Health & Shutdown:** `/api/health` (returns minimal `{"ok": True}` in production); Uvicorn graceful SIGTERM handling + `pool_pre_ping=True`.
- **Backups & Migrations:** Neon 7-day PITR history + pre-release `pg_dump` snapshot; run `alembic upgrade head` against `DIRECT_URL` before deploying new backend containers.

## 5. Bundle-Size Investigation (No Code Changes in Phase 9.0)
- **Observation:** `vite build` emits `dist/assets/index-*.js` at **`720.67 kB`** (`213.03 kB` gzip) vs Vite's 500 kB advisory threshold.
- **Root Causes in Repo:**
  1. `DLink/frontend/src/App.tsx` eagerly imports all 13 pages (`LandingPage`, `AdminPage`, `StudyHubPage`, `FunZonePage`, `CommunitiesPage`, etc.) plus `framer-motion` and `socket.io-client` in the initial entry graph.
  2. `DLink/frontend/vite.config.ts` defines no `build.rollupOptions.output.manualChunks`.
  3. `firebase` (`^13.4.0`) is present in `frontend/package.json` `dependencies` with zero imports in `src/` (unused dependency).
- **Recommended Safe Optimizations (for Phase 9.1+):**
  - Route/section-level `React.lazy()` + `<Suspense>` for `AdminPage`, `AdminLoginPage`, `FunZonePage`, `StudyHubPage`, and `LandingPage` (isolating `framer-motion` and WebGL2 `DustCarousel` from the authenticated app shell).
  - Add `manualChunks` in `vite.config.ts` (`react-vendor`, `motion-vendor`, `realtime-vendor`).
  - Remove unused `firebase` from `frontend/package.json`.
