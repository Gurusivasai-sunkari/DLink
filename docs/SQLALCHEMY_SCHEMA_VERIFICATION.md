# DLink — Prisma-to-SQLAlchemy 2.0 Schema Verification

This document verifies how the original 20 Prisma models, enums, relationships, unique constraints, indexes, and cascade behaviors in `backend/prisma/schema.prisma` map to the new **SQLAlchemy 2.0** models in `backend/app/models/` and **Alembic** migration `backend/alembic/versions/0001_initial_schema.py`.

## 1. Migration Execution Status

- **Alembic Configuration**: `backend/alembic.ini` and `backend/alembic/env.py`
- **Initial Revision**: `0001_initial_schema` (`backend/alembic/versions/0001_initial_schema.py`)
- **Live PostgreSQL Execution**: **NOT EXECUTED** — PostgreSQL and Docker are unavailable in the current environment and no live `DATABASE_URL` has been supplied.
- **Test Verification**: All 20 tables, constraints, and relationships are verified at runtime in `pytest` using SQLAlchemy `Base.metadata.create_all` against an isolated SQLite test database.

## 2. Enums Mapping (`backend/app/models/enums.py`)

| Enum Name | Values | Used By |
|---|---|---|
| `UserRole` | `STUDENT`, `COMMUNITY_MODERATOR`, `MODERATOR`, `ADMIN`, `SUPER_ADMIN` | `User.role` |
| `ModerationStatus` | `PUBLISHED`, `PENDING_REVIEW`, `REMOVED` | `Post.moderationStatus`, `Comment.moderationStatus`, `CommunityMessage.moderationStatus` |
| `CommunityCategory` | `DEPARTMENT`, `HOSTEL`, `CLUB`, `INTEREST` | `Community.category` |
| `KeywordSeverity` | `LOW`, `MEDIUM`, `HIGH` | `ModerationKeyword.severity` |
| `ReportStatus` | `PENDING`, `REVIEWED`, `RESOLVED`, `DISMISSED` | `Report.status` |
| `MediaStatus` | `PENDING_UPLOAD`, `VERIFIED`, `DELETED` | `MediaAsset.status` |
| `VideoStatus` *(reserved for future video adapter)* | `PENDING_UPLOAD`, `PROCESSING`, `READY`, `FAILED`, `DELETED` | `app/integrations/storage/base.py` |

## 3. Complete 20-Model Mapping

All table names and camelCase column names match the original Prisma schema (`"User"`, `"Community"`, etc.) so queries, JSON responses, and future PostgreSQL migrations remain consistent.

| # | Model / Table | Primary Key | Unique Constraints | Foreign Keys & Cascade | Indexes |
|---|---|---|---|---|---|
| 1 | `User` | `id` (`String(36)`) | `email`, `googleId`, `registrationNumber`, `handle` | Root entity (cascades delete to child entities) | `User_email_idx`, `User_registrationNumber_idx`, `User_role_idx`, `User_isSuspended_idx` |
| 2 | `Community` | `id` (`String(36)`) | `name` | Root entity (cascades members/messages; `Post.communityId` uses `SET NULL`) | `Community_category_idx` |
| 3 | `CommunityMember` | `id` (`String(36)`) | `CommunityMember_userId_communityId_key` (`userId`, `communityId`) | `userId -> User.id` (`CASCADE`), `communityId -> Community.id` (`CASCADE`) | `CommunityMember_communityId_idx` |
| 4 | `Post` | `id` (`String(36)`) | — | `authorId -> User.id` (`CASCADE`), `communityId -> Community.id` (`SET NULL`) | `Post_moderationStatus_createdAt_idx`, `Post_communityId_moderationStatus_createdAt_idx`, `Post_category_moderationStatus_idx`, `Post_authorId_idx` |
| 5 | `Bookmark` | `id` (`String(36)`) | `Bookmark_userId_postId_key` (`userId`, `postId`) | `userId -> User.id` (`CASCADE`), `postId -> Post.id` (`CASCADE`) | `Bookmark_userId_createdAt_idx` |
| 6 | `PostReaction` | `id` (`String(36)`) | `PostReaction_postId_userId_key` (`postId`, `userId`) | `postId -> Post.id` (`CASCADE`), `userId -> User.id` (`CASCADE`) | `PostReaction_postId_idx` |
| 7 | `Comment` | `id` (`String(36)`) | — | `postId -> Post.id` (`CASCADE`), `authorId -> User.id` (`CASCADE`), `parentId -> Comment.id` (`CASCADE`) | `Comment_postId_moderationStatus_createdAt_idx`, `Comment_parentId_idx` |
| 8 | `CommunityMessage` | `id` (`String(36)`) | — | `communityId -> Community.id` (`CASCADE`), `authorId -> User.id` (`CASCADE`), `replyToId -> CommunityMessage.id` (`SET NULL`) | `CommunityMessage_communityId_moderationStatus_createdAt_idx` |
| 9 | `ModerationKeyword` | `id` (`String(36)`) | `word` | — | `ModerationKeyword_isEnabled_idx`, `ModerationKeyword_category_idx` |
| 10 | `Report` | `id` (`String(36)`) | `Report_reporterId_targetType_targetId_key` (`reporterId`, `targetType`, `targetId`) | `reporterId -> User.id` (`CASCADE`) | `Report_status_createdAt_idx`, `Report_targetType_targetId_idx` |
| 11 | `Appeal` | `id` (`String(36)`) | — | `userId -> User.id` (`CASCADE`) | `Appeal_status_createdAt_idx` |
| 12 | `AuditLog` | `id` (`String(36)`) | — | `adminId -> User.id` (`CASCADE`) | `AuditLog_createdAt_idx`, `AuditLog_adminId_idx` |
| 13 | `StudyDoubt` | `id` (`String(36)`) | — | `authorId -> User.id` (`CASCADE`) | `StudyDoubt_department_semester_idx`, `StudyDoubt_subject_idx` |
| 14 | `DoubtAnswer` | `id` (`String(36)`) | — | `doubtId -> StudyDoubt.id` (`CASCADE`), `authorId -> User.id` (`CASCADE`) | `DoubtAnswer_doubtId_upvotes_idx` |
| 15 | `StudyNote` | `id` (`String(36)`) | — | `uploaderId -> User.id` (`CASCADE`) | `StudyNote_department_semester_fileType_idx`, `StudyNote_subject_idx` |
| 16 | `CampusEvent` | `id` (`String(36)`) | — | Root entity | `CampusEvent_date_idx`, `CampusEvent_category_idx` |
| 17 | `EventInterest` | `id` (`String(36)`) | `EventInterest_userId_eventId_key` (`userId`, `eventId`) | `userId -> User.id` (`CASCADE`), `eventId -> CampusEvent.id` (`CASCADE`) | `EventInterest_eventId_idx` |
| 18 | `EventReminder` | `id` (`String(36)`) | `EventReminder_userId_eventId_key` (`userId`, `eventId`) | `userId -> User.id` (`CASCADE`), `eventId -> CampusEvent.id` (`CASCADE`) | `EventReminder_userId_idx` |
| 19 | `Notification` | `id` (`String(36)`) | — | `userId -> User.id` (`CASCADE`) | `Notification_userId_read_createdAt_idx` |
| 20 | `MediaAsset` | `id` (`String(36)`) | `objectKey` | `ownerId -> User.id` (`CASCADE`) | `MediaAsset_ownerId_status_createdAt_idx`, `MediaAsset_status_expiresAt_idx` |

## 4. Provider-Independent PostgreSQL Notes

- `app/database/session.py` uses `normalize_postgres_url()` to convert `postgresql://` or `postgres://` URLs to `postgresql+psycopg://` automatically, while supporting `sqlite://` for local automated tests.
- `app/core/config.py` accepts `DATABASE_URL` (pooled runtime) and `DIRECT_URL` (direct Alembic migrations) via environment variables without locking the project to Neon, Supabase, RDS, or Cloud SQL.
- Standard `JSON` columns are used in `entities.py` (`interests`, `skills`, `rules`, `imageUrls`, `tags`, `pollJson`, `moderationEvidence`, `reactionsJson`, `variantsJson`) for cross-compatibility between PostgreSQL and test SQLite.
