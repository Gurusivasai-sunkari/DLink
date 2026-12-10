# DLink — Phase 9.1.7 Bounded Image Processing & Memory Protection

## 1. Upload Lifecycle & Memory Protection Architecture
DLink uses a presigned direct-upload architecture (`POST /api/media/presign` -> client uploads directly to S3/R2 -> `POST /api/media/{media_id}/complete`). There is no backend multipart upload endpoint buffering user files in FastAPI; the memory-intensive step is `complete_media_upload` downloading up to 8 MiB from object storage and decoding up to 25 MP in Pillow.

To prevent concurrent `/complete` requests from exhausting a 512 MB container:
1. **`BoundedImageProcessingGate` (`backend/app/services/image_concurrency.py`):**
   - Configurable via `IMAGE_PROCESSING_CONCURRENCY=1`, `IMAGE_PROCESSING_MAX_QUEUE=2`, `IMAGE_PROCESSING_ACQUIRE_TIMEOUT_SECONDS=5.0` (`core/config.py`).
   - Enforces `capacity = concurrency + max_queue` (`3` total active + waiting) **before** calling `storage.download_bytes(...)` or `process_image_variants(...)`, so excess requests never buffer 8 MiB or decode pixels.
   - Excess or timed-out requests receive **HTTP 503** with `Retry-After: 3`.
   - Active processing runs in `await anyio.to_thread.run_sync(...)` inside `async def complete_media_upload(...)`, keeping FastAPI's event loop responsive for normal API and Socket.IO traffic.
   - `try ... finally` releases both the semaphore and `_in_flight` counter on success, exceptions, timeouts, and `asyncio.CancelledError` (client disconnects).

## 2. Actual Process RSS Measurements (Windows `psapi.GetProcessMemoryInfo`)

| Scenario | Current RSS | Peak RSS | Outcome / Notes |
|---|---|---|---|
| **Unbounded 4 concurrent `4000×3000` (Phase 9.1.6)** | `119.2 MB` | **`635.5 MB`** | Exceeds 512 MB RAM. |
| **Baseline (`app.main` + fixtures, Phase 9.1.7)** | `114.7 MB` | `160.5 MB` | Process baseline. |
| **Bounded 4 simultaneous `4000×3000` (`CONCURRENCY=1`, `MAX_QUEUE=2`)** | **`118.0 MB`** | **`255.4 MB`** | `statuses=[200, 200, 200, 503]` — **~60% peak RSS reduction** vs. unbounded, staying well below 512 MB. |
| **Single `5000×5000` (25 MP, Phase 9.1.6)** | `118.4 MB` | `404.3 MB` | Single worst-case 25 MP image fits under 512 MB because concurrency=1 prevents overlap. |

## 3. Verification Results
- **Files Changed / Added:**
  - `DLink/backend/app/core/config.py` (`IMAGE_PROCESSING_CONCURRENCY`, `IMAGE_PROCESSING_MAX_QUEUE`, `IMAGE_PROCESSING_ACQUIRE_TIMEOUT_SECONDS`)
  - `DLink/backend/app/services/image_concurrency.py` (`BoundedImageProcessingGate`)
  - `DLink/backend/app/api/routes/media.py` (converted `complete_media_upload` to `async def`, guarded by `image_processing_gate.acquire()`, offloaded via `anyio.to_thread.run_sync`)
  - `DLink/backend/.env.example` (documented `IMAGE_PROCESSING_CONCURRENCY=1`, `IMAGE_PROCESSING_MAX_QUEUE=2`)
  - `DLink/backend/tests/test_phase9_1_7_bounded_concurrency.py` (3 new tests)
- **Backend (`pytest -v`):** **44 passed, 0 failed** (`16.73s`, including 3 new tests in `tests/test_phase9_1_7_bounded_concurrency.py`).
- **Frontend (`tsc -b && vite build`):** **Passed** (`3.63s`, 0 errors, 0 chunk warnings).

## 4. Recommended Deployment Configuration & Limitations
- Run with `--workers 1`, `IMAGE_PROCESSING_CONCURRENCY=1`, `IMAGE_PROCESSING_MAX_QUEUE=2` on 512 MB Render Starter.
- **Limitation:** Gate is process-local (safe for single-worker deployment); multi-worker deployments would require per-worker sizing or a background worker queue.
