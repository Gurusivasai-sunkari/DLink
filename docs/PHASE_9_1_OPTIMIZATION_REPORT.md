# DLink — Phase 9.1 Optimization Report

Classification Legend: **FIXED**, **VERIFIED**, **LIMITATION**, **BLOCKED**, **DEFERRED**.

## 1. Frontend Optimization
| Item | Status | Before | After | Evidence |
|---|---|---|---|---|
| **Unused `firebase` dependency** | **FIXED** | `firebase@^13.4.0` in `package.json` (`0` imports in `src/`). | Uninstalled (`removed 111 packages`, `0` vulnerabilities). | `DLink/frontend/package.json` |
| **Route-level `React.lazy` + `Suspense`** | **FIXED** | All 13 pages eagerly imported in `App.tsx`. | All 13 pages lazy-loaded via `React.lazy()` + `<Suspense>`. | `DLink/frontend/src/App.tsx` |
| **Vite `manualChunks` splitting** | **FIXED** | Single `720.67 kB` (`213.03 kB` gzip) JS bundle; Vite 500 kB warning. | Entry chunk **`317.13 kB`** (`95.00 kB` gzip, **56% reduction**); `motion-vendor` `165.36 kB`, `realtime-vendor` `41.72 kB`, `icons-vendor` `27.29 kB`, `react-vendor` `4.22 kB`, plus 13 page chunks (`1.90`–`40.80 kB`). **Zero chunk-size warnings.** | `vite.config.ts`, `tsc -b && vite build` |

## 2. Backend Memory & Database Optimization
| Item | Status | Details & Evidence |
|---|---|---|
| **Pillow Image Memory Reduction** | **FIXED** | `backend/app/services/image_processor.py` (`Image.MAX_IMAGE_PIXELS = 25_000_000`, `MAX_DIMENSION = 6000`) previously created two full-resolution copies (`oriented.copy()` for `thumb_img` and `feed_img`). Now resizes `feed_img` (`1080×1080`) first, closes `oriented`, and derives `thumb_img` (`320×320`) from `feed_img`, closing intermediate buffers. *(Live 512 MB container RAM peak not measured locally — **LIMITATION**.)* |
| **Neon / Managed PostgreSQL Pooling** | **FIXED** | `backend/app/database/session.py` now sets `pool_recycle=300` and `pool_timeout=15` alongside `pool_size=5`, `max_overflow=10`, and `pool_pre_ping=True` to handle Neon 5-min scale-to-zero cleanly. |
| **Alembic `NullPool` & `DIRECT_URL`** | **VERIFIED** | `backend/alembic/env.py` uses `direct_url or database_url` and `pool.NullPool`. |

## 3. Post-Optimization Verification
- **Backend `pytest -v`:** **38 passed, 0 failed** (`16.13s`).
- **Frontend `tsc -b && vite build`:** **Passed** (`3.37s`, 0 errors, 0 chunk warnings).
- **Playwright Chrome E2E & Responsive:** **19/19 journeys passed**, **25/25 responsive checks passed** (`0` overflow, `0` page errors, `0` failed API requests).
