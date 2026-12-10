# DLink — Phase 9.1.5 Resource Safety Audit (DB Pool, Memory & Single-Instance)

Classification Legend: **VERIFIED**, **FIX REQUIRED**, **LIMITATION**, **DEFERRED**.

## 1. Database Connection Pool (`backend/app/database/session.py`, `core/config.py`, `alembic/env.py`)

| Check | Status | Details & Evidence |
|---|---|---|
| **`pool_size` & `max_overflow`** | **VERIFIED** | Defaults in `core/config.py`: `db_pool_size = 5`, `db_max_overflow = 10`. Maximum possible SQLAlchemy connections per backend process = **`5 + 10 = 15`** connections. |
| **`pool_timeout`, `pool_recycle`, `pool_pre_ping`** | **VERIFIED** | `session.py` configures `pool_recycle=300`, `pool_timeout=15`, `pool_pre_ping=True`, cleanly recovering from Neon's 5-minute scale-to-zero idle suspends. |
| **Neon Pooled vs. Direct URL & Alembic** | **VERIFIED** | `alembic/env.py` uses `settings.direct_url.strip() or settings.database_url.strip()` with `poolclass=pool.NullPool` (1 temporary connection during migrations). |
| **Free-Tier Connection Exhaustion Risk** | **VERIFIED WITH LIMITATION** | Using Neon's PgBouncer pooled `DATABASE_URL` supports high connection counts, so 15 max connections on 1 worker will not exhaust Neon pooling. If connecting directly without PgBouncer on a tiny DB, set `DB_POOL_SIZE=3` and `DB_MAX_OVERFLOW=5` (**8 max**) via environment variables (no code change needed). |

## 2. Image Processing Memory (`backend/app/services/image_processor.py`, `routes/media.py`, `storage/registry.py`)

| Check | Status | Details & Evidence |
|---|---|---|
| **File Size & Dimension Limits** | **VERIFIED** | `registry.py` caps `image/jpeg`, `image/png`, `image/webp` at **8 MiB** (`8 * 1024 * 1024`), `application/pdf` at **15 MiB**, and `text/plain`/`text/markdown` at **2 MiB**. `image_processor.py` enforces `MAX_DIMENSION = 6000`. |
| **Conflicting `Image.MAX_IMAGE_PIXELS` Constants** | **LIMITATION** | `image_processor.py` sets `Image.MAX_IMAGE_PIXELS = 25_000_000`, whereas `routes/media.py` imports `image_processor` and then sets `Image.MAX_IMAGE_PIXELS = 40_000_000` (40 MP). Aligning `media.py` to `25_000_000` is recommended before high-concurrency uploads on 512 MB RAM. |
| **EXIF Handling & Buffer Cleanup** | **VERIFIED** | `ImageOps.exif_transpose(img)` auto-orients, WebP re-encoding strips EXIF/GPS, `oriented.close()` / `feed_img.close()` / `thumb_img.close()` release buffers sequentially (`feed -> thumb`), avoiding two simultaneous full-resolution copies. |
| **Measured Memory vs. 512 MB Limit** | **LIMITATION** | Python `tracemalloc` measured **`1.80 MiB`** peak Python heap on a `4000×3000` (`188,629`-byte) JPEG in `process_image_variants`; however, Pillow's decoded pixel buffer (`~36 MB` for `4000×3000` RGB, or `~100–160 MB` near `25–40 MP`) resides in C `malloc` memory outside `tracemalloc`. Full-process RSS under concurrent uploads on a 512 MB container is **not measured locally**; keep `upload_rate_limiter` (`30 / 900s`) and `complete_rate_limiter` (`30 / 900s`) active. |

## 3. Realtime & Rate Limiting (Single-Instance Safety)

| Check | Status | Details & Evidence |
|---|---|---|
| **Single-Worker Requirement** | **VERIFIED** | Must run with **1 Uvicorn worker** (`--workers 1`) in Phase 9.1/9.2. Running `--workers > 1` without Redis splits Socket.IO room state and `SlidingWindowRateLimiter._hits` across processes. |
| **Socket.IO & Rate-Limiter Limitations** | **LIMITATION** | `SlidingWindowRateLimiter` (`MAX_TRACKED_KEYS = 10_000` per limiter) and `sio` rooms are process-local. Behind Render's proxy, pass `--proxy-headers --forwarded-allow-ips="*"` so `request.client.host` reflects real client IPs. |
| **Redis Migration Path** | **DEFERRED** | Defer `socketio.AsyncRedisManager` and Redis-backed rate limiting until scaling to 2+ backend instances. |

## 4. Verification Summary
- **Backend `pytest -v`:** **38 passed, 0 failed** (including `test_pillow_strips_exif_from_generated_webp_variants`, `test_pillow_image_processor_exif_strip_and_s3_config`, `test_media_complete_runs_image_processing_and_rejects_corrupt_images`, `test_media_upload_lifecycle_and_security`).
- **Frontend `tsc -b && vite build`:** **Passed** (0 errors).
