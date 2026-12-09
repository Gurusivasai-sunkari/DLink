# DLink — Phase 4.5 Regression Test Report

## 1. Backend Regression Results (`pytest -v`)

Executed in `DLink/backend`: **23 passed, 0 failed** in `13.94s` (1 Starlette `TestClient` deprecation warning).

| Test Suite / Case | Classification | Verified Coverage |
|---|---|---|
| `tests/test_phase4_5_regression.py` (2 tests) | **Passed with mocks / SQLite** | Personal Gmail Google Sign-In (`200`), unverified Google rejection (`403`), un-onboarded `403` gate on `/posts` & `/communities`, `GET /api/auth/policies`, removed OTP endpoints return `404` (`/college-email/request-code` & `/verify`), missing `collegeEmail` rejected (`400`), onboarding succeeds **without OTP/email verification**, duplicate `collegeEmail` (`409`) & duplicate `registrationNumber` (`409`), future DOB `400`, missing terms `400`, immutable fields on `PATCH /users/me`, public API privacy (`registrationNumber`/`officialName`/`dateOfBirth`/`email`/`collegeEmail` absent), and preserved `DLINK-SUPER-001` admin login |
| `tests/test_api_and_db.py` (7 tests) | **Passed with mocks / SQLite** | Updated `test_google_auth_domain_and_verification` for any verified Google account + core CRUD/RBAC/media tests |
| `tests/test_moderation.py` (4 tests) | **Passed with real Python code** | Normalization, 10 obfuscation bypasses, 8 benign false-positives, 6,008-keyword scale |
| `tests/test_phase2_audit.py` (5 tests) | **Passed with SQLite / mocks** | 5 RBAC levels, post edit/delete/filters, rate limiter, Socket.IO room guard, Pillow EXIF/S3 config |
| `tests/test_phase3_e2e.py` (3 tests) | **Passed with SQLite / mocks** | Suspension/JWT, media Pillow processing & corrupt rejection, Student/Anon/Admin E2E (no OTP) |
| `tests/test_phase4_realtime_live.py` (2 tests) | **Passed with real `uvicorn` + `socketio.AsyncClient` on SQLite** | Live 2-user Socket.IO room authorization & message privacy, Pillow EXIF stripping |

## 2. Frontend Build & Alembic Verification

- `cd DLink/frontend && npm run build` (`tsc -b && vite build`): **Passed (exit code 0)** in `4.43s` (`2094 modules transformed`).
- `alembic upgrade head --sql`: **Passed** (`0001 -> 0002 -> 0003`, 443 lines of PostgreSQL DDL).

## 3. Not Tested / Requires External Infrastructure

- **Live Google OAuth Sign-In**: **Not tested** (requires real `GOOGLE_CLIENT_ID` / `VITE_GOOGLE_CLIENT_ID`).
- **Live PostgreSQL `0001 -> 0002 -> 0003` Execution**: **Not tested** (verified offline PostgreSQL SQL DDL; requires live `DATABASE_URL`).
