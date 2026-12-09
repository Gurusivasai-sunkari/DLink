# DLink Infrastructure & Media Storage Guide

## 1. Neon PostgreSQL Setup

1. Create a Neon project (PostgreSQL 16+) for **DLink**.
2. Copy **two** connection strings from the Neon dashboard:
   - **Pooled connection string (`DATABASE_URL`)**: uses the `-pooler` hostname for Express runtime queries:
     ```text
     postgresql://<user>:<password>@<endpoint>-pooler.<region>.aws.neon.tech/<db>?sslmode=require&pgbouncer=true&connection_limit=10
     ```
   - **Direct connection string (`DIRECT_URL`)**: uses the non-pooler hostname for Prisma CLI migrations:
     ```text
     postgresql://<user>:<password>@<endpoint>.<region>.aws.neon.tech/<db>?sslmode=require
     ```
3. `backend/src/db.ts` exports a **singleton `PrismaClient`** reused across all requests (never instantiated per request).
4. Readiness check: `GET /api/health` runs `SELECT 1` and reports `database: "connected" | "not_configured" | "unreachable"`.

### Local Development vs. Production
- **Development:** Use a dedicated Neon development branch (`dev`), `NODE_ENV=development`, `FRONTEND_URL=http://localhost:5173`.
- **Production:** Use the Neon `main` branch, `NODE_ENV=production`, `connection_limit=10`–`20` per backend instance, strict `FRONTEND_URL` origin, and a 64+ character `JWT_SECRET`.

### Migrations & Rollback / Recovery
- Apply migrations safely (never use `migrate reset` in production):
  ```powershell
  cd DLink\backend
  npx prisma migrate deploy
  npx prisma db seed
  ```
- **Rollback / Recovery:** Neon provides instant **Point-in-Time Recovery (PITR)** branches. Before any risky migration in production, create a Neon branch snapshot; if a migration fails, switch `DATABASE_URL` or restore from the pre-migration branch.

---

## 2. Cloudflare R2 Setup & CORS

1. In Cloudflare Dashboard → **R2 Object Storage**, create a bucket (e.g. `dlink-media-prod` and `dlink-media-dev`).
2. Create an **R2 API Token** with **Object Read & Write** permissions scoped to that bucket and set in `backend/.env`:
   - `R2_ACCOUNT_ID`
   - `R2_ACCESS_KEY_ID`
   - `R2_SECRET_ACCESS_KEY`
   - `R2_BUCKET_NAME`
   - `R2_PUBLIC_URL` (custom domain or R2 public bucket URL)
3. Configure **R2 Bucket CORS Policy** for approved frontend origins:
   ```json
   [
     {
       "AllowedOrigins": [
         "http://localhost:5173",
         "https://your-production-domain.edu"
       ],
       "AllowedMethods": ["PUT", "GET", "HEAD"],
       "AllowedHeaders": ["Content-Type", "Content-Length"],
       "ExposeHeaders": ["ETag"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

---

## 3. Direct Media Upload Workflow

1. Client calls `POST /api/media/presign` (`fileName`, `mimeType`, `sizeBytes`, `purpose`).
2. Backend checks auth, suspension status, MIME allowlist (`image/jpeg`, `image/png`, `image/webp`, `application/pdf`, `text/markdown`, `text/plain`), extension match, size cap, daily upload quota (`MEDIA_MAX_DAILY_UPLOADS=50`), and total byte quota (`MEDIA_MAX_USER_BYTES=262144000`).
3. Backend generates an unpredictable UUID key (`uploads/{purpose}/{userId}/{timestamp}-{uuid}.{ext}`), creates a `MediaAsset` row (`PENDING_UPLOAD`, 5-min `expiresAt`), and returns a presigned R2 `PUT` URL.
4. Browser uploads directly to R2 (`PUT uploadUrl`).
5. Client calls `POST /api/media/:id/complete`. Backend verifies ownership, expiry (`410` if expired), object existence, size, and **actual file magic bytes** (`HeadObject` + `Range: bytes=0-31`). Spoofed files are deleted from R2 and rejected (`400`).
6. Verified metadata is saved in PostgreSQL (`VERIFIED`) and the `publicUrl` is returned.
7. Expired/orphan `PENDING_UPLOAD` items can be cleaned via `POST /api/media/cleanup` (Admin/Super Admin).

---

## 4. Sharp Image Optimization

`backend/src/services/imageProcessor.ts` uses `sharp` with safety limits (`limitInputPixels: 25_000_000`, `MAX_DIMENSION: 6000`):
- Normalizes orientation (`.rotate()`) and strips EXIF/GPS metadata.
- Generates `thumbnail` (`320px` width WebP) and `feed` (`1080px` width WebP) variants while preserving the original when needed.
- Large image processing should be dispatched to a background worker rather than blocking synchronous API responses.

---

## 5. Future Video Strategy (Cloudflare Stream — Disabled in V1)

Video streaming is **disabled in V1** (`CLOUDFLARE_STREAM_ENABLED=false`). When enabled in a future phase:
1. **Direct Upload:** Backend requests a Cloudflare Stream one-time direct creator upload URL (`maxDurationSeconds: 180`, size cap `100 MB`).
2. **Metadata in PostgreSQL:** Store `streamUid`, `durationSeconds`, `playbackHlsUrl`, `thumbnailUrl`, and `moderationStatus` in a `VideoAsset` table.
3. **Encoding & Playback:** Cloudflare Stream handles transcoding to adaptive HLS/DASH; frontend renders playback only after moderation approval.
4. **Moderation & Deletion:** Deleting or removing a post/video calls Cloudflare Stream's `DELETE /stream/{uid}` API and marks the PostgreSQL record deleted.

---

## 6. Cost & Usage Monitoring

- **R2:** Zero egress fees; monitor Class A (`PUT`/`POST`/`LIST`) and Class B (`GET`/`HEAD`) operations in Cloudflare Analytics and enforce `MEDIA_MAX_DAILY_UPLOADS` + `MEDIA_MAX_USER_BYTES` per student.
- **Neon:** Monitor active compute hours, storage size, and pooled connection count in the Neon console.
