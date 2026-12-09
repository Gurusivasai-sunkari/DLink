# DLink — Remaining Blockers Before Production Deployment

1. **Live PostgreSQL Server (`DATABASE_URL` / `DIRECT_URL`)**:
   - PostgreSQL and Docker are not installed locally. `alembic upgrade head`, `python -m app.database.seed`, and concurrency/transactional tests must be executed against a real PostgreSQL instance.
2. **Object Storage Credentials (`S3_*` for R2 / S3)**:
   - Direct browser `PUT` presigned uploads, bucket CORS, and server-side `boto3` range reads/deletes have not been tested against a live R2/S3 bucket.
3. **Google OAuth Credentials (`GOOGLE_CLIENT_ID` & `VITE_GOOGLE_CLIENT_ID`)**:
   - Student-facing Google Identity Services button (`frontend/src/components/GoogleSignInButton.tsx`) is wired in `AppLayout.tsx` profile menu and calls `POST /api/auth/google`, which enforces `@srmapu.edu.in` + `email_verified`. Live sign-in requires configuring real `GOOGLE_CLIENT_ID` and `VITE_GOOGLE_CLIENT_ID`.
4. **Fun Zone & Minor V1 Client-Local Features (Missing Backend Endpoints & Models)**:
   - **Fun Zone (`frontend/src/features/fun-zone/FunZonePage.tsx` & `DiscoverPage.tsx`)**:
     - *Question of the Day* (`dlink_v1_qotd`): Missing `DailyQuestion` & `DailyQuestionResponse` models + `GET/POST /api/discover/qotd`.
     - *Campus Memes* (`dlink_v1_memes`): Missing `CampusMeme` model + `GET/POST /api/discover/memes` + `POST /api/discover/memes/{id}/react`.
     - *Campus Battles / This or That* (`dlink_v1_battles`): Missing `CampusBattle` & `BattleVote` models + `GET /api/discover/battles` + `POST /api/discover/battles/{id}/vote`.
     - *Creative Corner / Open Mic* (`openMic`): Missing `CreativeEntry` model + `GET/POST /api/discover/creative` + `POST /api/discover/creative/{id}/like`.
   - **Other Client-Local Actions**: `handleVotePoll` (`POST /api/posts/{id}/poll/vote` missing), `handleToggleCommentLike` (`POST /api/posts/{id}/comments/{cid}/like` missing), `onToggleDoubtSolved` (`PATCH /api/study/doubts/{id}/solved` missing).
   - **Unused `apiClient` Helpers**: `apiClient.listMyBookmarks`, `apiClient.getAdminOverview`, `apiClient.requestPresignedUpload` (used internally by `uploadFileDirectToR2`), `apiClient.deleteMedia`, and `apiClient.submitAppeal` are implemented in `api.ts` and tested on the backend, but not yet wired to dedicated UI buttons.
5. **Distributed Rate Limiting & Background Image Worker**:
   - `SlidingWindowRateLimiter` is in-memory per process (needs Redis for multi-worker deployments).
