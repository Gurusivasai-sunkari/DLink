# DLink — Phase 7.1: 8,000-Member Capacity Planning & Bottleneck Analysis

**Date:** 2026-12-10  
**Target Scale:** 6,000–8,000 Registered Members at Launch (with growth path beyond 8,000)

---

## 1. Reassessment of Phase 7 Entry-Level Recommendations

Phase 7 originally suggested **Vercel Hobby + Render Free/Starter (\$7) + Neon Free + Cloudflare R2 Free** for a small beta. For an **8,000-registered-member launch**, free/hobby tiers are **not appropriate**:
- **Render Free** sleeps after 15 minutes and caps monthly hours; **Render Starter (512 MB RAM, 0.5 CPU)** risks OOM under `list_posts` + synchronous Pillow image processing during campus peak hours.
- **Neon Free (0.5 GB storage, 190 compute hours/mo, auto-suspend)** will exhaust compute hours and storage quickly at 8,000 accounts + posts/comments/chat.
- **Vercel Hobby** prohibits commercial/monetized use and caps bandwidth at 100 GB/mo.

---

## 2. Capacity Planning Scenarios (8,000 Registered Members)

*Note: These are planning estimates based on campus social usage patterns, not load-tested guarantees.*

| Metric | Conservative Usage | Expected Campus Usage | High-Traffic Peak (Fests / Exams / Results) |
|---|---|---|---|
| **Registered Members** | 8,000 | 8,000 | 8,000 |
| **Daily Active Users (DAU)** | 25% (2,000 DAU) | 45% (3,600 DAU) | 70% (5,600 DAU) |
| **Peak Concurrent Users** | ~100–150 | ~250–400 | ~600–900 |
| **Concurrent Socket.IO Connections** | ~60–100 | ~180–300 | ~450–700 |
| **API Request Load (req/sec)** | ~5–12 RPS | ~15–35 RPS | ~45–85 RPS |
| **DB Connections Needed (Runtime)** | 5–10 | 10–20 | 20–35 (via PgBouncer) |
| **Media Storage Growth / Month** | ~5–10 GB | ~15–25 GB | ~35–60 GB |
| **Media Egress Bandwidth / Month** | ~40–80 GB | ~120–250 GB | ~350–600 GB |
| **Backend CPU & RAM** | 1 vCPU / 1 GB RAM | 1–2 vCPU / 2 GB RAM | 2+ vCPU / 4 GB RAM (or 2 instances + Redis) |

---

## 3. Code-Verified Architecture Bottlenecks

Inspecting the actual codebase (`fc6acf0`) reveals 5 concrete bottlenecks that matter at 8,000 members:

1. **`list_posts` 200-Row Eager-Load Fan-Out (`backend/app/api/routes/posts.py:248-291`):**
   - Every `GET /api/posts` loads up to `200` `Post` rows with 9 `selectinload` collections (`reactions`, `bookmarks`, `pollVotes`, `comments`, `comments.author`, `comments.likes`, `comments.replies`, `comments.replies.author`, `comments.replies.likes`), ranks in Python, and slices `20` items.
   - *Impact at 8,000 users:* High DB row transfer and Python memory/CPU spikes under 250–900 concurrent users.
   - *Fix path:* Move SQL filtering/ordering closer to DB or cache ranked feed pages in Redis (15–30s TTL) and paginate/lazy-load full comment trees.
2. **Synchronous Pillow Processing in Request Path (`backend/app/api/routes/media.py:233-251`):**
   - `POST /api/media/{id}/complete` downloads the object from R2 and runs `process_image_variants()` synchronously.
   - *Impact:* Concurrent photo uploads (up to 40 MP) can stall the Uvicorn worker.
   - *Fix path:* Offload heavy image processing to a background worker (Redis + RQ/ARQ/Celery) or run Pillow inside a bounded `ThreadPoolExecutor` / separate worker service.
3. **In-Memory Rate Limiter (`backend/app/middleware/rate_limit.py:16-43`):**
   - Stores sliding-window hits in a local Python `dict` (`MAX_TRACKED_KEYS = 10_000`). Safe for 1 worker; breaks consistency if scaled to 2+ backend instances.
4. **In-Memory Socket.IO Manager (`backend/app/integrations/realtime/socketio_server.py:42-47`):**
   - Uses default single-process `socketio.AsyncServer`. Scaling beyond 1 worker/instance requires `socketio.AsyncRedisManager` backed by Redis.
5. **SQLAlchemy Pool Bounds (`backend/app/database/session.py:43-49`):**
   - `db_pool_size=5`, `db_max_overflow=10` (15 connections max per worker). Sufficient for 1–2 workers with Neon PgBouncer, but multi-instance scaling needs pooled `DATABASE_URL`.

---

## 4. Recommended Initial Architecture (8,000 Members)

- **Frontend:** **Cloudflare Pages** (unlimited bandwidth, commercial-friendly, global edge) or **Vercel Pro** (if Vercel-native previews/analytics are preferred).
- **Backend (API + Socket.IO):** **Render Standard (2 GB RAM, 1 vCPU)** — 1 worker initially (or **Railway** 2–4 GB container), with an upgrade path to **2+ instances + Managed Redis** for high-traffic peaks.
- **Database:** **Neon Launch** (or **Scale**) with built-in PgBouncer pooling (`DATABASE_URL`), `DIRECT_URL` for Alembic, and automated PITR backups.
- **Media:** **Cloudflare R2** with custom CDN domain (`cdn.<domain>`) for zero-egress edge caching of `_thumb.webp` and `_feed.webp` variants.
