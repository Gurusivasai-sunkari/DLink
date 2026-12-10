# DLink — Phase 8: External Credential Checklist

**Date:** 2026-12-10  
**Rule:** Variable names only. Never commit or expose actual secret values.

| Integration | Purpose | Frontend-Public Vars | Backend-Secret Vars | Where to Generate | Testable Without Credentials? |
|---|---|---|---|---|---|
| **Google OAuth (GIS)** | Student Sign-In (any verified Google account) | `VITE_GOOGLE_CLIENT_ID` | `GOOGLE_CLIENT_ID` | Google Cloud Console -> APIs & Services -> Credentials (OAuth 2.0 Web Client ID) | Yes (backend `pytest` mocks `verify_oauth2_token`; live browser sign-in requires real Client ID) |
| **PostgreSQL (Neon / Managed)** | Primary relational database & Alembic migrations | *(None)* | `DATABASE_URL`, `DIRECT_URL` | Neon / Supabase / RDS Dashboard | Yes for SQLite unit/API tests; live Postgres migration/pooling requires real URL |
| **Object Storage (Cloudflare R2 / S3)** | Direct media upload & Pillow WebP variant storage | `VITE_MEDIA_HOSTS` (public CDN domain) | `MEDIA_STORAGE_PROVIDER`, `S3_ENDPOINT_URL`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET_NAME`, `S3_PUBLIC_URL` | Cloudflare Dashboard -> R2 -> Manage R2 API Tokens & Bucket CORS | Yes via in-memory/mock storage in `pytest`; live browser PUT upload requires R2 bucket + CORS |
| **JWT & Super Admin Bootstrap** | Session signing & initial Super Admin account | *(None)* | `JWT_SECRET` (32+ chars), `SUPER_ADMIN_REG_NO`, `SUPER_ADMIN_INITIAL_PASSWORD` (12+ chars), `SUPER_ADMIN_EMAIL` | Generated locally (`openssl rand -hex 32` / password generator) | Yes in dev/test; production requires explicit strong secrets |
| **Frontend API & Hosting** | Production API origin & CORS lock | `VITE_API_URL` (`https://...`), `VITE_ENABLE_DEMO_MODE=false` | `ENVIRONMENT=production`, `FRONTEND_URL` (`https://...`) | Hosting provider (Cloudflare Pages / Vercel + Render) | Local `npm run build` verified with `VITE_API_URL=http://localhost:4000` |
