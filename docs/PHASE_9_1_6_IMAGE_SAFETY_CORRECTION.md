# DLink — Phase 9.1.6 Image Safety Configuration Correction

## 1. Centralized Image Safety Configuration
- **Conflict Removed:** `backend/app/api/routes/media.py` previously imported `image_processor` and overwrote `Image.MAX_IMAGE_PIXELS = 40_000_000`. Removed that conflicting assignment and unused `from PIL import Image` import from `media.py`.
- **Single Authoritative Configuration (`backend/app/services/image_processor.py`):**
  - `MAX_IMAGE_PIXELS = 25_000_000` (25 MP) and `MAX_DIMENSION = 6000`.
  - Enforced `width * height > MAX_IMAGE_PIXELS` and `width > MAX_DIMENSION or height > MAX_DIMENSION` immediately on `img.size` header inspection **before** `ImageOps.exif_transpose` / full pixel decoding, so 26–49 MP images fail with `ValueError` instead of only logging Pillow warnings.
  - Wrapped `oriented`, `feed_img`, and `thumb_img` in `try ... finally` cleanup blocks so intermediate image buffers are deterministically closed on both success and failure.
  - Retained the **8 MiB** image upload limit in `backend/app/integrations/storage/registry.py`.
- **Why 25 MP (and not 40 MP):** A 25 MP RGBA pixel buffer uses ~100 MB native C memory vs ~160 MB at 40 MP, reducing OOM risk on 512 MB containers while still supporting standard smartphone photos (12–24 MP).

## 2. Actual Process RSS Measurements (Windows `psapi.GetProcessMemoryInfo`)
Measured in an isolated Python process importing `app.main` with mocked object storage:

| Scenario | Current RSS (WorkingSet) | Peak RSS (PeakWorkingSet) | Notes |
|---|---|---|---|
| **Baseline (`app.main` + test fixtures)** | `115.2 MB` | `210.5 MB` | Includes Python + FastAPI + Pillow + test JPEG setup. |
| **Single `4000×3000` (12 MP) JPEG** | `118.2 MB` | `252.7 MB` | Fits safely within 512 MB RAM. |
| **Single `5000×5000` (25 MP) JPEG** | `118.4 MB` | `404.3 MB` | Leaves ~107 MB headroom on a 512 MB instance. |
| **After `gc.collect()`** | `118.4 MB` | `404.3 MB` | Confirms no retained pixel-buffer leak across runs. |
| **4 Concurrent `4000×3000` (12 MP) JPEGs** | `119.2 MB` | **`635.5 MB`** | **Exceeds 512 MB RAM** during simultaneous C buffer allocations. |

**Important Limitation:** A single 12 MP or 25 MP upload fits under 512 MB, **but 4 concurrent 12 MP uploads spiked peak RSS to `635.5 MB`**. On a 512 MB Render Starter instance, concurrent `/complete` image processing should either be serialized (e.g., `Semaphore(1)`/`asyncio.Lock` in a future hardening step) or scaled to Render Standard (2 GB RAM) if concurrent uploads increase.

## 3. Database Pool Configuration Review (`backend/app/database/session.py`)
- **Current Defaults:** `DB_POOL_SIZE=5`, `DB_MAX_OVERFLOW=10` (**15 max connections** per backend process), `pool_recycle=300`, `pool_timeout=15`, `pool_pre_ping=True`.
- **Recommended Small-DB Overrides:** `DB_POOL_SIZE=3`, `DB_MAX_OVERFLOW=5` (**8 max**).
- **Pooled vs. Direct URLs:** Runtime uses Neon's PgBouncer pooled `DATABASE_URL`; Alembic (`alembic/env.py`) uses `DIRECT_URL` (fallback `DATABASE_URL`) with `NullPool`. PgBouncer multiplexes client connections to Postgres, but capping SQLAlchemy pool size still prevents per-process connection-slot starvation and backend memory bloat.

## 4. Test Results & Files Changed
- **Changed Files:**
  - `DLink/backend/app/api/routes/media.py` (removed conflicting `Image.MAX_IMAGE_PIXELS = 40_000_000` and unused `Image` import).
  - `DLink/backend/app/services/image_processor.py` (authoritative `MAX_IMAGE_PIXELS = 25_000_000`, pre-decode `img.size` guard, deterministic `try ... finally` cleanup).
  - `DLink/backend/tests/test_phase9_1_6_image_safety.py` (new focused image-safety tests).
- **Frontend (`tsc -b && vite build`):** **Passed** (`3.33s`, 0 errors, 0 chunk warnings).
- **Backend (`pytest -v`):** **41 passed, 0 failed** (`16.54s`, including 3 new tests in `tests/test_phase9_1_6_image_safety.py`).
