# DLink — Phase 5 Test Report

## 1. Backend Test Suite (`pytest -v`)

Executed in `DLink/backend`: **25 passed, 0 failed** in `22.90s` (1 Starlette `TestClient` deprecation warning).

| Test File | Tests | Classification | Coverage |
|---|---|---|---|
| `tests/test_phase5_persistence.py` | 2 passed | **SQLite + real FastAPI** | Poll voting, invalid option `400`, concurrent/duplicate `409`, percentages, comment like/unlike, doubt solved RBAC (`403` vs author/mod), QOTD duplicate `409` + anon privacy, memes + reactions, battles + duplicate `409`, creative corner + anon privacy + like toggle + suspended `403` |
| `tests/test_phase4_5_regression.py` | 2 passed | **SQLite + mocked Google OAuth** | Any verified Google account, mandatory onboarding (no OTP), duplicate `409`, privacy, `COMMUNITY_MODERATOR` restrictions |
| `tests/test_phase4_realtime_live.py` | 2 passed | **Real `uvicorn` + `socketio.AsyncClient` on SQLite** | Live 2-user Socket.IO room guard, anonymous privacy, suspended user rejection, Pillow EXIF stripping |
| `tests/test_phase3_e2e.py` | 3 passed | **SQLite + mocks** | Mid-session suspension, Pillow media processing, full Student/Anon/Admin E2E |
| `tests/test_phase2_audit.py` | 5 passed | **SQLite + mocks** | 5 RBAC levels, post edit/delete/filters, rate limiter `429`, Socket.IO unit guard, S3 config |
| `tests/test_api_and_db.py` | 7 passed | **SQLite + mocks** | Core API CRUD, RBAC, media presign/complete/delete |
| `tests/test_moderation.py` | 4 passed | **Real Python unit tests** | Normalizer, 10 bypasses, 8 false positives, 6,008-keyword scale |

## 2. Frontend Build & Alembic Verification

- **Frontend `npm run build` (`tsc -b && vite build`)**: **Passed (exit code 0)** in `8.05s` (`2094` modules transformed).
- **Alembic `0001 -> 0002 -> 0003 -> 0004`**: Passed online on SQLite and generated `583` lines of offline PostgreSQL DDL.
- **Not Tested**: Live PostgreSQL, live Google OAuth, and live R2/S3 uploads require provisioned external credentials.
