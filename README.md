# DLink — SRM AP Campus Community Platform

DLink is a campus community web application built with **React 19 + TypeScript + Vite + Tailwind CSS v4** and **Python FastAPI + Pydantic v2 + SQLAlchemy 2.0 + Alembic + Socket.IO** backed by **Neon PostgreSQL**.

---

## Collaborator & Local Setup Guide

> **Important:** `git pull` / `git push` synchronizes source code only—never private `.env` files. All `.env` and `.env.*` files are ignored by `.gitignore`, while `.env.example` templates are committed with safe placeholders.

### 1. Clone & Install Dependencies

```powershell
git clone <your-repo-url>
cd DLink
```

**Backend (Python `.venv`):**
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

**Frontend (Node.js >= 20):**
```powershell
cd ..\frontend
npm install
```

### 2. Configure Local `.env` Files

Copy the templates locally (never commit `.env` files):
- `backend/.env.example` → `backend/.env`
- `frontend/.env.example` → `frontend/.env`

#### `backend/.env` Variables
- `PORT=4000`, `ENVIRONMENT=development`, `FRONTEND_URL=http://localhost:5173`
- `DATABASE_URL` — Neon **pooled** PostgreSQL URL (`-pooler` host, `?sslmode=require`)
- `DIRECT_URL` — Neon **direct** (non-pooled) PostgreSQL URL (`?sslmode=require`) for Alembic
- `DB_POOL_SIZE=3`, `DB_MAX_OVERFLOW=5`
- `JWT_SECRET` — Random secret of at least 32 characters (e.g. `openssl rand -hex 32`)
- `JWT_EXPIRES_MINUTES=1440`
- `GOOGLE_CLIENT_ID` — Google OAuth 2.0 Web Client ID
- `ALLOWED_EMAIL_DOMAIN=srmap.edu.in`
- `SUPER_ADMIN_REG_NO`, `SUPER_ADMIN_INITIAL_PASSWORD`, `SUPER_ADMIN_EMAIL` — Used for one-time initial Super Admin bootstrap on an empty database
- `MEDIA_STORAGE_PROVIDER` (`none` or `s3_compatible`), `S3_ENDPOINT_URL`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET_NAME`, `S3_PUBLIC_URL`
- `IMAGE_PROCESSING_CONCURRENCY=1`, `IMAGE_PROCESSING_MAX_QUEUE=2`, `IMAGE_PROCESSING_ACQUIRE_TIMEOUT_SECONDS=5.0`
- `VIDEO_STREAM_PROVIDER=none`, `VIDEO_STREAM_ENABLED=false`

#### `frontend/.env` Variables
- `VITE_API_URL=http://localhost:4000`
- `VITE_GOOGLE_CLIENT_ID=` (same public Google Web Client ID; never place secrets or DB URLs here)
- `VITE_ENABLE_DEMO_MODE=false` (`true` only for isolated local UI preview)
- `VITE_MEDIA_HOSTS=`

> **Neon Security for Teams:** Use a separate Neon development branch/database for local collaboration—never distribute production database owner credentials to all developers. For CI/CD or hosting, store secrets in GitHub Actions Secrets or your hosting provider's secret manager.

---

## 3. Super Admin Bootstrap & Portal Access

When the database has no `SUPER_ADMIN` user yet, run the one-time bootstrap CLI (or start the FastAPI backend once, which runs the same idempotent check):

```powershell
cd DLink\backend
$env:PYTHONPATH='.'
.\.venv\Scripts\python.exe -m app.services.bootstrap
```

- If `SUPER_ADMIN_INITIAL_PASSWORD` is unset, a one-time random password is generated and printed **once** in the local terminal.
- If a `SUPER_ADMIN` already exists, bootstrap preserves it without overwriting.
- Sign in at **`http://localhost:5173/admin/login`** using the `SUPER_ADMIN_REG_NO` and initial password; the portal will require changing the temporary password on first login.

---

## 4. Running Locally (Windows PowerShell)

**Terminal 1 — Backend (`http://localhost:4000`):**
```powershell
cd DLink\backend
$env:PYTHONPATH='.'
.\.venv\Scripts\python.exe -m alembic upgrade head
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 4000
```
Verify readiness: `http://localhost:4000/api/health`

**Terminal 2 — Frontend (`http://localhost:5173`):**
```powershell
cd DLink\frontend
npm run dev
```

---

## 5. Automated Tests

```powershell
# Backend (isolated SQLite)
cd DLink\backend
$env:PYTHONPATH='.'
.\.venv\Scripts\python.exe -m pytest -q

# Frontend TypeScript & Vite build
cd ..\frontend
npx tsc --noEmit
npm run build
```
