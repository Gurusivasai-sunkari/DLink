# DLink — Phase 5.5 Persistence & Integration Audit

## 1. Confirmed Defects Found & Fixed

| Severity | File & Location | Issue | Risk | Status |
|---|---|---|---|---|
| **Medium** | `backend/app/api/routes/posts.py` (`vote_poll`) | `vote_poll` did not check `post.moderationStatus == ModerationStatus.PUBLISHED`. | Users could vote on polls belonging to `REMOVED` or `PENDING_REVIEW` posts. | **FIXED & RETESTED** |
| **Medium** | `backend/app/api/routes/posts.py` (`toggle_comment_like`), `backend/app/api/routes/fun_zone.py` (`react_meme`, `toggle_creative_like`) | Concurrent insert races before `existing` check could raise unhandled `IntegrityError`. | Duplicate concurrent click/tap could return `409`/`500` instead of idempotently handling the race. | **FIXED & RETESTED** |
| **Medium** | `frontend/src/App.tsx` (`onSignOut`) | `dlink_v1_qotd`, `dlink_v1_memes`, `dlink_v1_battles`, and in-memory `posts`/`openMic` were not reset on sign-out. | Signing out and switching accounts on the same browser could briefly display stale Fun Zone or feed items. | **FIXED & BUILD-VERIFIED** |
| **Low** | `backend/app/api/routes/fun_zone.py` (`vote_battle`) | Did not verify `battle.isActive`. | Users could vote on deactivated battles if ID was known. | **FIXED** |
| **Informational** | `backend/app/api/routes/fun_zone.py` (`_ensure_default_qotd`, `_ensure_default_battles`) | `DailyQuestion` uses `isActive=True` ordered by `createdAt DESC` (UTC) rather than a unique `activeDate` (`YYYY-MM-DD`) column. | Concurrent first-ever `GET` on an empty DB could seed duplicate default prompts; works reliably once seeded. | Documented |

## 2. Verification by Feature Area

- **Poll Voting**: DB `UniqueConstraint("postId", "userId")` enforces one vote per user per poll; concurrent submissions return `[200, 409]`; option IDs validated (`400` on invalid); `GET /api/posts` aggregates live counts & percentages; deleted/unpublished polls rejected (`400`).
- **Comment Likes**: DB `UniqueConstraint("commentId", "userId")` + toggle endpoint; concurrent likes handled safely; counts & `likedByMe` persist across reload.
- **Doubt Solved**: `PATCH /api/study/doubts/{id}/solved` enforces author or `MODERATOR`/`ADMIN`/`SUPER_ADMIN` (`403` for other students).
- **Fun Zone & Anonymous Privacy**: All 4 persisted modules (`qotd`, `memes`, `battles`, `creative`) hide `author`/`authorLabel` when `isAnonymous=True`, never expose `authorId`, `email`, `collegeEmail`, `registrationNumber`, `officialName`, or `dateOfBirth`, and enforce suspended-user `403` blocks.
- **Frontend Integration**: All Phase 5 UI actions (`handleVotePoll`, `handleToggleCommentLike`, `onToggleDoubtSolved`, `FunZonePage` QOTD/Memes/Battles, `onAddOpenMic`, `onToggleOpenMicLike`) call the corresponding FastAPI endpoints with optimistic rollback on failure and clear local caches on sign-out.
