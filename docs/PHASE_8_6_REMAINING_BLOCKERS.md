# DLink — Phase 8.6 Remaining Blockers & Pre-Production Notes

## 1. External Credential & Infrastructure Blockers (Required Before Live Deployment)
1. **Managed PostgreSQL (`DATABASE_URL`):** Supply production PostgreSQL connection string and execute `alembic upgrade head` against the live database.
2. **Google OAuth Credentials (`GOOGLE_CLIENT_ID`, `VITE_GOOGLE_CLIENT_ID`):** Required for real student Google Sign-In in production.
3. **Object Storage (`Cloudflare R2` / S3-compatible credentials):** Required for live presigned media uploads (`/api/media/presign` and `/{media_id}/complete`).
4. **SPA Hosting Rewrite Rule:** `DLink/frontend` does not yet include a platform-specific `vercel.json` or `_redirects` file; configure a catch-all rewrite to `/index.html` on the chosen static host so direct navigation to `/home` or `/admin` works in production.

## 2. Scaling & Operational Notes
- **Multi-Instance Rate Limiting & Socket.IO:** Current rate limiting (`SlidingWindowRateLimiter`) and Socket.IO room state are in-memory for a single backend instance; add a Redis adapter and Redis rate-limit store before scaling horizontally.
- **Cosmetic Asset:** Add a `favicon.ico` (or `<link rel="icon">`) in `DLink/frontend/index.html` to eliminate the single `/favicon.ico` 404 console message.
