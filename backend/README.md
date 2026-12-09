# DLink Backend (Python + FastAPI + SQLAlchemy 2.0 + Alembic)

Backend API and real-time Socket.IO server for **DLink** (SRM AP digital campus community platform).

## Stack

- **Framework**: FastAPI (`uvicorn` ASGI)
- **Validation**: Pydantic v2 & `pydantic-settings`
- **ORM & Migrations**: SQLAlchemy 2.0 + Alembic (`psycopg` PostgreSQL driver)
- **Authentication**: Google OAuth (`@srmapu.edu.in` domain + verified email enforced on backend), Admin RegNo + bcrypt password login, PyJWT (`HS256`)
- **Real-time Chat**: `python-socketio` ASGI wrapper (`app.main:app`)
- **Moderation**: Aho–Corasick multi-pattern trie + Unicode/diacritic/zero-width/leetspeak/obfuscation normalizer (`app/moderation/`)
- **Media Storage**: Provider-independent `MediaStorageProvider` ABC with S3-compatible presigned PUT adapter (`boto3`) and Pillow WebP optimization
- **Feed Ranking**: Modular `FeedRanker` interface (`app/recommendations/ranker.py`) ready for future ML ranking models

## Local Setup (Windows PowerShell)

```powershell
cd DLink\backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
```

Edit `.env` and configure:
- `DATABASE_URL` and `DIRECT_URL` (any PostgreSQL provider: local PostgreSQL, Neon, Supabase, AWS RDS, Google Cloud SQL)
- `JWT_SECRET` (at least 16 characters; use 32+ random characters in production)
- `GOOGLE_CLIENT_ID` (from Google Cloud Console OAuth 2.0 Client ID)
- Optional Super Admin bootstrap: `SUPER_ADMIN_REG_NUMBER`, `SUPER_ADMIN_INITIAL_PASSWORD`
- Optional S3-compatible media storage: `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_PUBLIC_BASE_URL`

## Database Migrations & Seed

```powershell
cd DLink\backend
.\.venv\Scripts\alembic.exe upgrade head
.\.venv\Scripts\python.exe -m app.database.seed
```

## Run Backend Server

```powershell
cd DLink\backend
.\.venv\Scripts\uvicorn.exe app.main:app --host 0.0.0.0 --port 4000 --reload
```

- Health check: `http://localhost:4000/api/health`
- Swagger UI: `http://localhost:4000/docs`

## Run Tests

```powershell
cd DLink\backend
.\.venv\Scripts\python.exe -m pytest -v
```
