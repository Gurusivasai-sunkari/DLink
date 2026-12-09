# DLink — Database Migration & Existing Users Guide (Phase 4.5)

## 1. Alembic Migrations `0002` & `0003`

- **`0002_phase4_5_onboarding_and_terms`** ([0002_phase4_5_onboarding_and_terms.py](file:///d:/Programming/Dlink/DLink/backend/alembic/versions/0002_phase4_5_onboarding_and_terms.py), `down_revision = "0001_initial_schema"`):
  - Added `collegeEmail` (`String(255)`, nullable, unique `User_collegeEmail_key`, indexed `User_collegeEmail_idx`), `officialName`, `dateOfBirth`, `onboardingCompleted` (`server_default=false`), `termsAcceptedVersion`, `termsAcceptedAt` to `"User"`.
- **`0003_remove_college_email_otp`** ([0003_remove_college_email_otp.py](file:///d:/Programming/Dlink/DLink/backend/alembic/versions/0003_remove_college_email_otp.py), `down_revision = "0002_phase4_5_onboarding_and_terms"`):
  - Safely drops the obsolete `CollegeEmailVerification` table and `User.collegeEmailVerified` column **without** modifying `0002` or touching existing users, `User.collegeEmail` values, posts, comments, or memberships.
- Verified offline PostgreSQL DDL generation via `alembic upgrade head --sql` (`0001 -> 0002 -> 0003`, 443 lines). Live PostgreSQL execution remains pending until a PostgreSQL instance is connected.

## 2. Handling Existing Users & Deprecated Event Models

- **Existing Student Accounts**: All existing posts, comments, reactions, bookmarks, and community memberships are preserved. Existing student rows default to `onboardingCompleted = False` and will complete the onboarding form once (including mandatory `collegeEmail`, `registrationNumber`, `officialName`, `displayName`, `dateOfBirth`, and Terms `v1.0`) without OTP verification.
- **Existing Staff/Admin Accounts**: `get_current_user` only gates `UserRole.STUDENT` on `onboardingCompleted`; existing `ADMIN`/`SUPER_ADMIN`/`MODERATOR` accounts continue logging in via `/admin/login` without disruption.
- **CampusEvent Models**: `CampusEvent`, `EventInterest`, and `EventReminder` tables and `/api/events` routes are retained non-destructively in this phase so no existing data is lost.
