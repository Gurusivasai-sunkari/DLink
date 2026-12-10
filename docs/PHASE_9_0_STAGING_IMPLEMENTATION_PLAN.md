# DLink — Phase 9.0 Staging & Production Implementation Plan

## 1. Required External Accounts & Credentials
1. **GitHub Repository** (already active).
2. **Neon Account** -> Production project (`DATABASE_URL` pooled + `DIRECT_URL` direct) + `staging` branch.
3. **Cloudflare Account** -> Cloudflare Pages project + R2 buckets (`dlink-media-staging`, `dlink-media-prod`) + R2 S3 API keys + public custom/r2.dev URL.
4. **Render Account** -> Staging Web Service (Starter) + Production Web Service (Standard).
5. **Google Cloud Console** -> OAuth 2.0 Web Client ID (`GOOGLE_CLIENT_ID` / `VITE_GOOGLE_CLIENT_ID`) with authorized JS origins for staging and production URLs.
6. **Upstash Account** -> Redis instance (`REDIS_URL`) for multi-instance Socket.IO and distributed rate limiting.

## 2. Exact Order of Implementation (Phase 9.1 Onward)

1. **Phase 9.1 — Code & Build Prep (Minimal Repo Hardening):**
   - Add `redis` client + `socketio.AsyncRedisManager` (activated when `REDIS_URL` is set) and Redis-backed `SlidingWindowRateLimiter` fallback.
   - Enable Uvicorn `--proxy-headers --forwarded-allow-ips="*"` in the production start command so rate limiting sees real client IPs behind Render's proxy.
   - Clean up obsolete `ALLOWED_EMAIL_DOMAIN` from `backend/.env.example`.
   - Optimize frontend bundle (`React.lazy` routes, `manualChunks` in `vite.config.ts`, remove unused `firebase` dependency, add `favicon.ico`).
2. **Phase 9.2 — Provision ₹0 Staging Infrastructure:**
   - Create **Neon Free** project (`staging` branch) and run `alembic upgrade head` via `DIRECT_URL`.
   - Create **Cloudflare R2 Free** `dlink-media-staging` bucket + CORS policy for staging frontend origin.
   - Deploy **Render Free** Staging backend (`ENVIRONMENT=staging`, `FRONTEND_URL=https://...pages.dev`, single worker, in-memory rate limit/Socket.IO) and **Cloudflare Pages Free** staging frontend (`VITE_API_URL=https://...onrender.com`, `VITE_ENABLE_DEMO_MODE=false`).
3. **Phase 9.3 — Staging Verification & Load Testing:**
   - Verify real Google Sign-In + mandatory onboarding, real R2 presigned upload + Pillow EXIF stripping, Socket.IO chat across reconnects, and measure RAM/CPU + Neon CU-hour burn.
4. **Phase 9.4 — Lowest-Cost Production Cutover (~₹595/mo):**
   - Upgrade only the public backend to **Render Starter ($7/mo)** to eliminate 15-min sleep cold starts, keep **Cloudflare Pages (₹0)**, **R2 Free (₹0)**, and **Neon Free (₹0)** until actual CU-hour/storage thresholds require **Neon Launch PAYG** or **Render Standard ($25/mo)**.
