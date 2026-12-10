# DLink — Phase 9.1 Deployment Readiness Checklist

| Check | Classification | Notes |
|---|---|---|
| **Environment Variables & `JWT_SECRET`** | **VERIFIED** | Enforces ≥ 32-char `JWT_SECRET` (`app/security/jwt.py`) and explicit `FRONTEND_URL` CORS origin (`app/core/config.py`). Note: `backend/.env.example` still contains legacy `ALLOWED_EMAIL_DOMAIN="srmapu.edu.in"` comment/var (unused by `auth.py`, **LIMITATION**). |
| **HTTPS & Proxy Headers** | **VERIFIED WITH LIMITATIONS** | `ENVIRONMENT=production` sets `Strict-Transport-Security`, `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and disables `/docs`/`/redoc`. **LIMITATION:** Behind Render's reverse proxy, start Uvicorn with `--proxy-headers --forwarded-allow-ips="*"` so `request.client.host` rate limiting sees client IPs. |
| **Google OAuth & Media Authorization** | **BLOCKED** | Requires `GOOGLE_CLIENT_ID`, `VITE_GOOGLE_CLIENT_ID`, and Cloudflare R2 credentials during staging provisioning (Phase 9.2). |
| **Health Checks & Graceful Shutdown** | **VERIFIED** | `GET /api/health` returns minimal `{"ok": True}` in production; SQLAlchemy engine disposes cleanly and `pool_pre_ping=True` handles reconnects. |
| **Multi-Worker / Horizontal Scaling** | **DEFERRED** | Intentionally single-worker (`--workers 1`) in Phase 9.1; Redis coordination deferred until usage demands 2+ instances. |
