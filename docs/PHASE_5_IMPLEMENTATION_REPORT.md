# DLink — Phase 5 Implementation Report

## 1. Completed Phase 5 Backend & Frontend Persistence

1. **Poll Voting** ([posts.py](file:///d:/Programming/Dlink/DLink/backend/app/api/routes/posts.py), [App.tsx](file:///d:/Programming/Dlink/DLink/frontend/src/App.tsx)):
   - Added `PollVote` model with `UniqueConstraint("postId", "userId")` to enforce one vote per user per poll and handle concurrent submissions safely (`409 Conflict`).
   - `POST /api/posts/{post_id}/poll/vote` validates poll existence and option IDs and returns live vote counts, percentages, and `votedOptionId`.
   - `GET /api/posts` dynamically aggregates `PollVote` counts and percentages.
2. **Comment Likes** ([posts.py](file:///d:/Programming/Dlink/DLink/backend/app/api/routes/posts.py), [mappers.ts](file:///d:/Programming/Dlink/DLink/frontend/src/services/mappers.ts), [App.tsx](file:///d:/Programming/Dlink/DLink/frontend/src/App.tsx)):
   - Added `CommentLike` model with `UniqueConstraint("commentId", "userId")`.
   - `POST /api/posts/{post_id}/comments/{comment_id}/like` toggles like/unlike and returns `{liked, likes}` with optimistic UI rollback on error.
3. **Study Hub — Doubt Solved Status** ([study.py](file:///d:/Programming/Dlink/DLink/backend/app/api/routes/study.py), [App.tsx](file:///d:/Programming/Dlink/DLink/frontend/src/App.tsx)):
   - `PATCH /api/study/doubts/{doubt_id}/solved` enforces doubt author or `MODERATOR`/`ADMIN`/`SUPER_ADMIN` permissions (`403` for other students).
4. **Fun Zone Persistence** ([fun_zone.py](file:///d:/Programming/Dlink/DLink/backend/app/api/routes/fun_zone.py), [FunZonePage.tsx](file:///d:/Programming/Dlink/DLink/frontend/src/features/fun-zone/FunZonePage.tsx), [App.tsx](file:///d:/Programming/Dlink/DLink/frontend/src/App.tsx)):
   - **Question of the Day**: `GET /api/fun-zone/qotd`, `POST /api/fun-zone/qotd/responses` (moderated, unique per user per question -> `409`, anonymous privacy preserved).
   - **Campus Memes**: `GET /api/fun-zone/memes`, `POST /api/fun-zone/memes`, `POST /api/fun-zone/memes/{id}/react`.
   - **Campus Battles**: `GET /api/fun-zone/battles`, `POST /api/fun-zone/battles/{id}/vote` (unique per user per battle -> `409`, returns counts & percentages).
   - **Creative Corner**: `GET /api/fun-zone/creative`, `POST /api/fun-zone/creative`, `POST /api/fun-zone/creative/{id}/like` (moderated, anonymous privacy preserved).

## 2. Known Limitations

- Live PostgreSQL execution, live Google OAuth token verification, and live R2/S3 presigned uploads remain pending external credentials.
- Fun Zone's *Guess Campus Spot* clue remains static client-side UI in V1.
