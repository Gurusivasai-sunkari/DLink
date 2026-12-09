# DLink — Phase 4.6 Database Migration Audit

## 1. Revision Chain Verified

1. `0001_initial_schema` (`down_revision = None`): Explicit `op.create_table` / `op.create_index` / `op.drop_table` for all 20 base tables.
2. `0002_phase4_5_onboarding_and_terms` (`down_revision = "0001_initial_schema"`): Non-destructively adds `collegeEmail` (unique + indexed), `collegeEmailVerified`, `officialName`, `dateOfBirth`, `onboardingCompleted` (indexed, `server_default=false`), `termsAcceptedVersion`, `termsAcceptedAt` to `"User"`, plus `"CollegeEmailVerification"`.
3. `0003_remove_college_email_otp` (`down_revision = "0002_phase4_5_onboarding_and_terms"`): Safely drops `"CollegeEmailVerification"` and `User.collegeEmailVerified` without editing `0002` or touching existing users, `User.collegeEmail` values, posts, comments, or memberships.

## 2. Schema & DOB Type Assessment

| Severity | Location | Finding & Recommendation |
|---|---|---|
| **Low / Informational** | `entities.py` & `0002` (`User.dateOfBirth`) | Stored as ISO-8601 `String(10)` (`YYYY-MM-DD`) and validated via `date.fromisoformat()` in `auth.py`. Works identically in SQLite tests and PostgreSQL. If native PostgreSQL date indexing/range queries are needed later, add a non-destructive `0004` migration with `ALTER COLUMN "dateOfBirth" TYPE DATE USING "dateOfBirth"::date`. |
| **Informational** | `User.collegeEmail`, `User.registrationNumber` | Uniqueness enforced by DB `UNIQUE` constraints + canonical normalization (`lower()` / `upper()`) in `POST /api/auth/onboarding`. |

## 3. Execution Verification

- **Online Fresh Migration (`0001 -> 0002 -> 0003`) on SQLite**: **Passed**.
- **Offline PostgreSQL DDL (`alembic upgrade head --sql`)**: **Passed** (`443` lines).
- **Live PostgreSQL Execution**: **Not tested** (PostgreSQL/Docker not installed locally).
