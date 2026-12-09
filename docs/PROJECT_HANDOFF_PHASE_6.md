# DLink — Project Handoff Document (Phase 6 Ready)

> **Milestone**: `PHASE 5.5 COMPLETE — READY FOR PHASE 6`  
> **Note**: `docs/PROJECT_HANDOFF_PHASE_6.md` was not present prior to final Phase 5.5 handoff and was created from verified Phase 1–5.5 implementation and audit records.

---

## 1. DLink Product Overview
DLink is a digital campus community platform built for SRM AP students, featuring four primary navigation sections:
- **Home**: Campus feed (`For You`, `Latest`, `Trending`, `Popular`, `Opinions`), text/image/poll posts, threaded comments & replies, reactions, bookmarks, and reporting.
- **Communities**: Discoverable campus communities, join/leave membership, posts, announcements, and real-time community group chat (`Socket.IO`).
- **Study**: Study Hub with **Doubt Hub** (subject/department/semester filters, answers, upvotes, accepted answers, solved toggle) and **Notes Library** (browse, upload, download count, reporting).
- **Fun Zone**: Direct-access campus engagement hub with **Question of the Day**, **Campus Memes**, **Campus Battles**, **Guess Campus Spot**, and **Creative Corner**.

*(Calendar & Campus Events UI and visible Admin/Users Portal links were removed in Phase 4.5. Private 1:1 DMs and audio spaces are excluded from V1.)*

## 2. Complete Technology Stack
- **Frontend**: React 19, TypeScript 5.7, Vite 6.2, Tailwind CSS v4, Framer Motion, Lucide React, `socket.io-client` (`4.8.4`).
- **Backend**: Python 3.14, FastAPI, Pydantic v2, SQLAlchemy 2.0, Alembic, `psycopg` v3, PyJWT (`HS256`), `bcrypt`, `google-auth`, `python-socketio` (ASGI), Pillow, `boto3`.
- **Database**: PostgreSQL-compatible SQLAlchemy 2.0 schema + Alembic (`0001 -> 0004`); tested locally against SQLite.
- **Media Storage**: Provider-independent `MediaStorageProvider` ABC (`S3CompatibleStorageProvider` for R2/S3/MinIO) + Pillow WebP thumbnail/feed generation & EXIF/GPS stripping.

## 3. Authentication & Onboarding Rules (Phase 4.5 Corrected)
- **Student Login**: Google Sign-In ONLY (`POST /api/auth/google`). Accepts **any valid Google account** with `email_verified=True` (signature, issuer, audience, expiry verified server-side). No `@srmapu.edu.in` domain lock on Google login.
- **Mandatory First-Time Onboarding** (`POST /api/auth/onboarding`):
  - Collects mandatory `collegeEmail` (**NO OTP or email verification** — stored for security contact, institutional contact retention, and authorized manual cross-checking only), unique `registrationNumber`, `officialName`, public `displayName`, non-future `dateOfBirth` (age calculated dynamically), and Terms `v1.0` acceptance (`termsAcceptedVersion`, `termsAcceptedAt`).
  - Un-onboarded `STUDENT` accounts are blocked (`403`) from main app APIs (`get_current_user` in `rbac.py`) and gated in `OnboardingPage.tsx`.
- **Admin Login**: Separate `/admin/login` (`POST /api/auth/admin/login`) using Registration Number + `bcrypt` password, with `DLINK-SUPER-001` one-time bootstrap and mandatory initial password change.
- **RBAC Hierarchy**: `STUDENT`, `COMMUNITY_MODERATOR`, `MODERATOR`, `ADMIN`, `SUPER_ADMIN`. Role promotion/demotion is restricted to `SUPER_ADMIN`; student directory, appeals, and audit logs are restricted to `ADMIN` / `SUPER_ADMIN`.

## 4. Privacy & Anonymous Content Rules
- `email`, `collegeEmail`, `registrationNumber`, `officialName`, and `dateOfBirth` are private and never returned in public feed, comment, study, notification, Fun Zone, or Socket.IO payloads.
- `PATCH /api/users/me` cannot modify verified identity fields (`collegeEmail`, `registrationNumber`, `officialName`, `dateOfBirth`, `email`).
- Anonymous posts, comments, replies, chat messages, QOTD answers, and Creative Corner entries omit `author` (`None` / `"Anonymous Student"`) for ordinary students; authorized moderators/admins retain traceability in `GET /api/admin/moderation/queue`.

## 5. Backend Architecture (`DLink/backend/app/`)
- `main.py`: FastAPI app + `socketio.ASGIApp` wrapper, CORS, security headers, `/api/health`, `/docs`.
- `api/routes/`: `auth.py`, `users.py`, `posts.py`, `communities.py`, `study.py`, `fun_zone.py`, `media.py`, `admin.py`, `events.py` (retained non-destructively).
- `moderation/`: Aho–Corasick trie + Unicode/leetspeak/obfuscation normalizer (`PENDING_REVIEW` without auto-punishment).
- `integrations/`: `authentication/google_oauth.py`, `realtime/socketio_server.py`, `storage/{base,s3_compatible,registry}.py`.
- `recommendations/ranker.py`: Modular `FeedRanker` interface (`DefaultFeedRanker`).

## 6. Completed Phases (1 through 5.5)
- **Phase 1**: Node.js/Express/Prisma -> Python/FastAPI/SQLAlchemy/Alembic migration & obsolete Node backend removal.
- **Phase 2**: Deep migration audit; fixed Socket.IO auth/room guard, Alembic `qualname` & explicit DDL, `Opinions` filter, and AWS S3 optional endpoint.
- **Phase 3**: Connected React frontend to FastAPI + `socket.io-client`; wired mid-session suspension checks in `rbac.py` and Pillow image processing in `POST /api/media/{id}/complete`.
- **Phase 4**: Independent audit; fixed `GET /api/posts` reaction mapping, direct R2/S3 uploads in `CreatePostModal`/`CommunitiesPage`, added GIS `GoogleSignInButton.tsx`, and verified live 2-user Socket.IO chat.
- **Phase 4.5 + Correction**: Opened Google auth to any verified account, added mandatory onboarding + Terms `v1.0`, removed College Email OTP verification, replaced Discover with Fun Zone, removed Calendar/Events UI & visible Admin Portal links.
- **Phase 4.6**: Security & migration audit; locked `/api/admin/{students,appeals,audit-logs}` to `ADMIN`/`SUPER_ADMIN` and added suspension/onboarding checks to Socket.IO `connect`.
- **Phase 5 & 5.5**: Added backend persistence for Poll Voting, Comment Likes, Doubt Solved, and Fun Zone (QOTD, Memes, Battles, Creative Corner), fixed concurrent race handling & sign-out cache cleanup.

## 7. Alembic Migrations (`0001 -> 0004`)
1. `0001_initial_schema`: 20 base tables with explicit DDL.
2. `0002_phase4_5_onboarding_and_terms`: Added `User` onboarding/terms fields & `CollegeEmailVerification`.
3. `0003_remove_college_email_otp`: Safely dropped `CollegeEmailVerification` & `User.collegeEmailVerified` while preserving `User.collegeEmail`.
4. `0004_phase5_persistence`: Added 10 tables (`PollVote`, `CommentLike`, `DailyQuestion`, `DailyQuestionResponse`, `CampusMeme`, `CampusMemeReaction`, `CampusBattle`, `CampusBattleVote`, `CreativeEntry`, `CreativeEntryLike`).

## 8. Test Results & Limitations
- **Backend `pytest -v`**: **25 passed, 0 failed** (`25.50s`) across 7 test files (SQLite + mocked Google OAuth / `FakeStorageProvider` + live `uvicorn` 2-user Socket.IO test).
- **Frontend `npm run build`**: **Passed (exit code 0)** (`2094` modules).
- **Alembic `0001 -> 0004`**: Verified online on SQLite and offline PostgreSQL DDL (`583` lines).
- **Not Yet Tested**: Live PostgreSQL, live Google OAuth token verification, and live S3/R2 bucket uploads.

## 9. Existing Documentation (`DLink/docs/`)
All Phase 1–5.5 reports are retained in `docs/`, including `PHASE_4_6_{SECURITY,MIGRATION,TEST}_AUDIT/REPORT.md`, `PHASE_5_{IMPLEMENTATION_REPORT,API_REFERENCE,DATABASE_CHANGES,TEST_REPORT}.md`, and `PHASE_5_5_{PERSISTENCE_AUDIT,INTEGRATION_TEST_REPORT}.md`.

## 10. Phase 6 Plan & Contributor / Agent Instructions
1. Provision managed **PostgreSQL** (`DATABASE_URL` & `DIRECT_URL`) and run `alembic upgrade head` + `python -m app.database.seed`.
2. Configure **Google OAuth** (`GOOGLE_CLIENT_ID` & `VITE_GOOGLE_CLIENT_ID`) and verify live GIS sign-in + onboarding.
3. Configure **S3-compatible Object Storage** (`S3_*` + CORS) and test live presigned PUT + Pillow WebP variant retrieval.
4. Keep `MediaStorageProvider` and `DATABASE_URL` provider-independent, never commit `.env` or secrets, and preserve all 4 primary navigation items (`Home`, `Communities`, `Study`, `Fun Zone`).
