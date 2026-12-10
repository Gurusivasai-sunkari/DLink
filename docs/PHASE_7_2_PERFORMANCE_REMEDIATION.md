# DLink — Phase 7.2: Performance Remediation Report

**Date:** 2026-12-10  
**Status:** **`OPTIMIZATION COMPLETE`** *(for Home Feed DB pagination & query bounding; async image-processing worker design documented for approval before modifying upload contract)*

---

## 1. Original Bottlenecks

1. **`list_posts` 200-Row Eager-Load Fan-Out (`backend/app/api/routes/posts.py`):**
   - Previously queried up to `200` `Post` rows with 9 `selectinload` collections (`author`, `community`, `reactions`, `bookmarks`, `pollVotes`, `comments`, `comments.author`, `comments.likes`, `comments.replies`, `comments.replies.author`, `comments.replies.likes`), ranked in Python, and sliced `limit` (`<= 50`) afterward.
   - Also executed `User` and `CommunityMember` queries on every request, even for `latest`, `popular`, and `trending` filters that do not use them.
2. **Synchronous Image Processing (`backend/app/api/routes/media.py`, `image_processor.py`):**
   - `POST /api/media/{id}/complete` downloads the uploaded object and runs Pillow WebP variant generation (`320w` thumb + `1080w` feed, max `6000px` / `25 MP` in `image_processor.py`) synchronously before returning `MediaStatus.VERIFIED`.
3. **Single-Worker In-Memory State (`rate_limit.py`, `socketio_server.py`):**
   - Sliding-window rate limits (`dict`) and Socket.IO room state use process-local memory, requiring `--workers 1` until Redis is introduced.

---

## 2. Changes Implemented

### Modified Files
- **`backend/app/api/routes/posts.py` (`list_posts`):**
  - **`latest`:** Direct SQL pagination (`Post.createdAt.desc(), Post.id.desc()`) with `OFFSET` and `LIMIT`, selecting only `Post.id`.
  - **`popular`:** SQL subquery counting `PostReaction.id` per post, ordered by `(reaction_count.desc(), Post.createdAt.desc(), Post.id.desc())` with SQL `OFFSET`/`LIMIT`.
  - **`trending`:** SQL subqueries counting `PostReaction.id` and published `Comment.id` (`moderationStatus == PUBLISHED`), ordered by `(reaction_count + comment_count * 4).desc(), Post.createdAt.desc(), Post.id.desc()` with SQL `OFFSET`/`LIMIT`.
  - **`for_you` / `opinions`:** Lightweight scalar projection `(Post.id, Post.communityId, Post.tags, Post.createdAt)` for up to 200 recent candidates (no eager-loaded collections), ranked with deterministic `(boost, timestamp, id)` tie-breaking, then sliced to `page_ids`.
  - **Selective Hydration:** Skips `selectinload` queries completely when `page_ids` is empty; otherwise hydrates the 9 `selectinload` collections **only** for `Post.id.in_(page_ids)` (`<= limit` posts) and preserves ranked order.
  - Skips `User` / `CommunityMember` queries for `latest`, `popular`, and `trending`.
  - Preserves the exact JSON response schema (`{"posts": [...], "page": page, "limit": limit}`).

### Added Tests
- **`backend/tests/test_phase7_2_performance.py`:**
  - Verifies deterministic pagination across pages (`page=1..3`, `limit=5`) including identical `createdAt` timestamps (12/12 posts returned, 0 duplicates, 0 missing).
  - Verifies `popular`, `trending`, `opinions`, and `for_you` ordering and hydrated `reactions`/`comments`.
  - Measures SQL statement counts via SQLAlchemy `before_cursor_execute`: empty page executes `<= 3` queries (no `selectinload` fan-out); populated page executes `<= 13` queries hydrating only the `5` requested posts.

---

## 3. Verification Results

- **Backend (`pytest`):** Ran `.\.venv\Scripts\python.exe -m pytest -v` in `DLink/backend` — **29 passed, 0 failed** (`15.59s`, SQLite in-memory + mocked Google ID token).
- **Frontend (`npm run build`):** Ran `tsc -b && vite build` in `DLink/frontend` with `VITE_API_URL=http://localhost:4000` — **Passed** (`2103 modules transformed`, `4.64s`).

---

## 4. Image Processing Architecture & Future Background Worker Plan

### Why Synchronous Processing Was Kept in Phase 7.2
- The frontend (`api.ts`) expects `POST /api/media/{id}/complete` to return `{ media: { id, publicUrl, objectKey, variants } }` immediately when attaching images to a post.
- Changing `/complete` to return `202 Accepted` (async queue) without updating the frontend to poll `GET /api/media/{id}` would break post image attachment.

### Recommended Future Architecture (Requires Approval Before Implementing)
1. **Launch (8,000 members, 1 backend instance):** Keep synchronous validation + Pillow processing (already bounded by `25 MP` / `6000px` limits in `image_processor.py` and `30/15min` rate limit in `media.py`), or offload CPU work to a bounded `ThreadPoolExecutor` / FastAPI `run_in_threadpool`.
2. **Scale Beyond 1 Instance:** Introduce **Redis** + **ARQ/Celery** worker:
   - `POST /api/media/{id}/complete` validates size/magic bytes quickly, marks `PROCESSING`, enqueues job, and returns `202`.
   - Worker downloads from R2, runs `process_image_variants()`, updates `variantsJson` + `VERIFIED` (or deletes + `DELETED` on corrupt image).
   - Frontend polls `GET /api/media/{id}` until `VERIFIED` before enabling post submission.

---

## 5. Rate Limiting & Socket.IO Scaling Notes

- **`rate_limit.py`:** Process-local `dict` (`MAX_TRACKED_KEYS = 10_000`) is safe for 1 Uvicorn worker; multi-worker deployment requires Redis-backed sliding-window counters (e.g., sorted sets / Lua script) so limits cannot be bypassed across workers.
- **`socketio_server.py`:** Default in-memory `AsyncServer` requires `--workers 1`; multi-worker deployment requires `socketio.AsyncRedisManager(redis_url)` so room broadcasts (`community:<id>`) reach users connected to other workers.
