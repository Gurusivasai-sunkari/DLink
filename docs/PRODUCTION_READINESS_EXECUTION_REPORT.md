# DLink engineering readiness, 19 December 2026

## Decision
Local code preparation is in progress. Production readiness remains unverified. The Neon schema needs the prepared migration, Docker is unavailable on this machine, and authenticated browser, cloud, and representative load verification remain pending.

The consolidated backend suite passed with 126 tests and five warnings in an isolated test environment before the later session-query change. After that change, 23 focused authentication tests, one User-query test, and seven focused media tests passed. The frontend TypeScript and Vite build passed after the composer split. Offline PostgreSQL migration DDL tests passed. Browser and Docker verification were not executed in this work.

## Baseline and preserved work
Branch `main`, HEAD `a7707da`. Three authentication diagnostic files were modified before this execution and remain intact. Python 3.14.5 and Node 24.16.0 are available. Local ports 4000 and 5173 were listening. Docker and local PostgreSQL binaries were not found.

## Database
Read-only checks showed pooled application and direct migration connections to the same Neon Singapore database. The environment label is development, while the provider branch's production or staging status is unverified. Before this execution both database connections reported Alembic revision `0014_unified_media_attachments`, matching the old repository head. The only Report foreign key present is reporterId to User.id with ON DELETE CASCADE. The three nullable user attribution columns reportedUserId, assignedAdminId, and resolvedById have no physical constraints. One Report row was present and each missing reference had zero orphans. Migration 0006 introduced plain columns while the ORM specified ON DELETE SET NULL.

Local migration `0015_report_user_fks.py` creates those three SET NULL foreign keys with a three-second lock timeout and matching downgrade. Offline PostgreSQL DDL tests passed. It has not been applied to Neon. Disposable PostgreSQL replay was unavailable. Applying the migration to any shared database needs explicit approval, a fresh orphan check, an appropriate maintenance window, and a backup/rollback plan. The migration may briefly lock Report and User. The DB version will remain at 0014 until deployment approval.

## Frontend
The existing build already lazily loads major pages. The create-post composer was eagerly loaded, including PostCard. Moving it behind its existing open state reduced the main application chunk from 438,077 bytes / 129,942 gzip to 362,962 bytes / 110,537 gzip. Initial JavaScript referenced by the HTML manifest fell from 720,230 bytes / 222,636 gzip to 645,115 bytes / 203,232 gzip. The composer is a 13,209-byte deferred chunk. CSS is 134,050 bytes / 20,840 gzip. These are production build sizes, not browser timing measurements. Manual route and composer verification remains necessary.

## Backend and realtime
Study Hub doubt listing now uses joined loading for single-row author relationships while retaining select-in loading for answers. This removes separate author fetches in the local fixture. Existing Home query and latency improvement figures are historical, about 24 to 11 SQL queries and 2,720.6 to 1,279.4 ms. No new authenticated Home benchmark was run.

Current development pool defaults are 5 plus 10 overflow connections per backend process, with a 15-second timeout, 300-second recycle, and pool_pre_ping enabled. Deployment templates specify 3 plus 5, up to eight connections per instance. A second instance would double that maximum. Runtime uses the pooled Neon endpoint, while Alembic uses the direct endpoint.

The Study Hub query adjustment has not been separately benchmarked for query count or latency. Its expected query reduction follows from replacing two select-in author loads with joined loads. Profiling with representative data is still required.

Community messages commit before Socket.IO broadcast. Frontend optimistic messages reconcile with HTTP and realtime events. A retry after an ambiguous HTTP failure can still duplicate a persisted message because the write API has no idempotency key. A safe change needs a backward-compatible client key, a server uniqueness constraint, concurrent-request handling, and an isolated PostgreSQL integration test. Multi-instance realtime needs shared Socket.IO state and an appropriate shared rate-limit design. The existing in-memory limiter is per process. Both changes remain design work and block horizontal scaling. The single-instance architecture remains the deployment basis.

## Security and runtime
Google token verification retains signature, audience, issuer, expiry, issued-at, and verified email checks. College email is a separate onboarding field. Rate limiting and proxy trust are configured. Private R2 media uses authorization and no-store caching. Container configuration runs as non-root with one Uvicorn worker, injected PORT, liveness and readiness routes, and a graceful-shutdown timeout. The Dockerfile installs ranged dependencies without a hash lock, so byte-for-byte reproducibility is unverified. A Docker build and runtime smoke test have not been executed.

## Isolated load smoke test
`backend/scripts/load_test_local.py` forces a temporary SQLite database and synthetic credentials before importing the app. It accepts `--max-users` and `--duration`. The 25-user, four-second scenario connected 25 WebSocket clients and completed 25 HTTP requests at 1.6 requests per second with zero reported errors, p50 623 ms, p95 724.3 ms, and p99 729.5 ms. No chat send was sampled. This small laptop/SQLite sample cannot establish 500-user capacity or cloud latency. Higher steps remain unexecuted until a representative isolated environment is available. A provisional stop rule is more than 2% errors or p95 above 2 seconds.

## Hosting
Recommend one backend worker and one instance near Neon Singapore, initially 1 vCPU and 1-2 GiB RAM, with staged CPU, memory, and connection measurements before sizing is final. Render Singapore, Cloud Run asia-southeast1, Azure Southeast Asia, and Railway Singapore require provider-specific verification of WebSocket duration, polling affinity, cold starts, egress, health probes, and current prices. Cloud Run, Azure, and Render templates exist locally. No provider has been selected. Current pricing was not verified, so no cost estimate is asserted. Scale beyond one instance only after distributed realtime and limiter behavior are tested.

## Local verification and release sequence
Backend isolated tests use environment overrides for DATABASE_URL, DIRECT_URL, ENVIRONMENT, JWT_SECRET, and MEDIA_STORAGE_PROVIDER. Run `python -m pytest -q -p no:cacheprovider` from backend in that isolated environment. Frontend uses `npm run build` from frontend. Docker commands, once Docker is available, are `docker build -t dlink-api:local .` from backend and an isolated `docker run` with test settings. Run the load smoke test with `python scripts/load_test_local.py --max-users 25 --duration 4` from backend.

1. Review code diff and test results.
2. Manually test Google login, Home and refresh, section navigation, posts and replies, chat/history/unread/reconnect, logout/account isolation, media upload/private access, and admin moderation.
3. Replay the migration against a disposable PostgreSQL database and verify SET NULL behavior.
4. Select a hosting provider and create an isolated staging environment.
5. Recheck Neon target and orphan counts, back up, approve and apply migration in a controlled window.
6. Deploy staging and measure realistic workload increments, then review CPU, memory, p95, DB connections, and Socket.IO stability.
7. Approve production deployment only after staging and manual checks pass.

## Approval and status
Production migrations, data cleanup, cloud provider selection, paid resources, staging and production deployments, and OS time-sync changes require user approval. Local migration and code are prepared but not deployed. Browser checks are assigned to the user. Cloud capacity and pricing remain unverified. No staging, commit, push, or deployment was performed.

## Expanded latency investigation, 19 December 2026
The user kept browser checks manual. The table below records an isolated local HTTP run against a temporary SQLite database with 25 synthetic active users and 25 Socket.IO connections. Its 30-second request phase completed 88 requests at 2.2 requests per second, with zero HTTP errors, overall p50 36.3 ms and p95 594.8 ms. Small per-route counts, local contention, synthetic data, and SQLite limit comparisons with Neon or production.

| Application path | Requests | Local HTTP median |
| --- | ---: | ---: |
| Home feed | 10 | 59.4 ms |
| Post detail | 7 | 594.8 ms |
| Communities list | 8 | 32.7 ms |
| Chat history | 9 | 24.2 ms |
| Chat send | 7 | 57.5 ms |
| Study doubts | 5 | 22.2 ms |
| Study notes | 11 | 16.0 ms |
| Fun Zone battles | 9 | 345.7 ms |
| Fun Zone memes | 3 | 15.8 ms |
| Notifications | 6 | 15.3 ms |
| Profile stats | 6 | 27.4 ms |
| Session validation | 7 | 323.5 ms |

The session route had a duplicate User SELECT. `get_current_user_allow_suspended` loads the User and sets request state, then `/api/auth/me` queried the same row again. The route now serializes the already authorized User. A focused isolated test confirms exactly one User SELECT, while the existing authentication tests pass. The post detail and Fun Zone battle medians need repeated profiling before algorithm changes because each route has fewer than ten samples and the run included concurrent requests.

The media upload network path depends on Cloudflare R2 and the user's real connection. Those timings were not measured. A synthetic local JPEG processing check with mocked storage measured a 71.6 ms median for 640×480 and 191.0 ms for 1920×1080, five samples each. Solid-color synthetic images compress unusually well, so these figures are not representative upload timings. Media authorization and upload tests passed, 7 tests. Image download time through signed URLs remains unmeasured.

The earlier manual Google login returned HTTP 200 in 287.7 ms. An earlier automated landing-page measurement recorded a 2.409-second load event and 2.444-second first contentful paint, before the current browser restriction was reaffirmed. These historical measurements do not establish current login-page or authenticated navigation latency.

For manual browser measurements, use one authenticated test account, Chrome or Edge DevTools Network with Preserve log and Disable cache selected, and record two cold and five warm samples per route. Capture navigation-to-usable time for login, Home, Communities, chat, Study Hub, Fun Zone, Saved, profile, notifications, and admin pages. Record request count, slowest API request, response size, and failures for each. For chat, capture time from Send to server response and recipient display using authorized test conversations. For images, separately record presign, R2 PUT, complete, signed access URL, and image GET timings with a small and a typical large test image. Redact tokens, emails, signed URLs, and private content before sharing results.

## Additional isolated browser verification (latest request)
The user subsequently authorized browser verification. Headless Edge used disposable SQLite data, synthetic users and JWTs, and isolated backend/frontend ports 4001/5174. No Neon or R2 writes occurred. Four sessions (two students, admin, super admin) loaded with no JavaScript page errors in the sampled runs. Socket.IO WebSocket connections opened. These are local development measurements, not production timings.

| Flow | Observed result |
| --- | --- |
| Student post creation | HTTP 201 in 52 ms; appeared in second user's Home in 126 ms without refresh after the feed handler correction |
| Admin post removal | HTTP 200 in 53–84 ms; removed from student Home in 101–137 ms without refresh |
| Student report | HTTP 201 in 80 ms; reason appeared in open Super Admin Reports view without refresh (exact display latency not recorded) |
| Admin community creation | HTTP 201 in 72 ms; appeared in the second user's Discover > Interests view in 814 ms without refresh |
| Open community chat | Synthetic send HTTP 201; message appeared in recipient's open chat in 88–132 ms after request start |
| Admin route restore | Previously opened Access Denied because route access was checked before server role restoration; after ordering fix the admin workspace opened |

The initial post event was previously held in a pending banner on the For You feed. The frontend now inserts new posts into the visible feed immediately. Both changes require manual verification with real authorized accounts. The browser runs do not establish Google login, media upload/download, Fun Zone moderation propagation, cross-account isolation, or 1,000-user capacity. Some development requests duplicated under React StrictMode; no failed API requests were recorded in the sampled initial page run.

The final frontend production build passed. The consolidated backend suite passed 127 tests with five warnings. `git diff --check` passed. The isolated frontend and backend remained available on ports 5174 and 4001 at the end of verification.

## Fun Zone follow-up verification
The next isolated headless Edge run reproduced and corrected a QOTD duplicate: Socket.IO could add a response before the HTTP submit handler added the same response again. The submit handler now checks response ID before inserting. A fresh response appeared exactly once. The backend also sent some Fun Zone events to both `campus:global` and `role:admin`; staff sockets in both rooms received duplicates. Realtime delivery now excludes sockets that received the event through an earlier room, while retaining room broadcasts.

The Fun Zone page now processes QOTD deletion and activation events and refreshes the response list for the active question. Deleting the built-in default chooses a different fallback prompt so the deleted text does not reappear. Super Admin now updates QOTD response counts and battle vote counts from realtime events.

Responses held for moderation send a staff-only count event. Their text is not broadcast to students by that event. Room delivery is kept as a room broadcast with duplicate sockets excluded, avoiding one server emit per campus member.

Isolated browser measurements: suggested QOTD reached the open Super Admin queue in 23 ms; activation reached the student view in 144 ms; one student reply displayed once in 498 ms and increased the Super Admin count to one; deleting the custom QOTD removed it from the student view in 61 ms; deleting the default removed its old prompt in 93 ms; a battle vote updated the open Super Admin queue in 67 ms. These are single local samples with synthetic data. The sampled console and API response logs had no errors. A route sweep of Home, Communities, Study Hub, Fun Zone, Saved, Profile, Notifications, Search, Settings, Admin, and Super Admin loaded without sampled console errors or failed APIs. The route sweep included a fixed wait and does not measure usable-page latency.

The observed results establish neither complete functional coverage nor 1,000 concurrent-user capacity. Media transfers, Google login, external cloud infrastructure, and realistic staging load remain unverified.

After the final room-delivery and moderation-count changes, the frontend production build passed, focused realtime tests passed (6), and the consolidated backend suite passed 128 tests with five warnings. The first consolidated run had one intermittent Socket.IO security test failure; that test passed alone and the full rerun passed. The isolated backend was restarted on the final code, then synthetic authentication and health checks returned successfully. No production services or database data were changed.

## Official hashtag composer follow-up
The post composer previously fetched active official hashtags only when opened. While it stayed open, a Super Admin create, rename, or deactivate event did not update its suggestions. The composer now subscribes to `hashtag:updated`, updates visible tags immediately, and refreshes from the API with request ordering protection. It still fetches on opening so changes made while closed are shown.

In isolated two-session headless Edge verification, a Super Admin-created hashtag appeared in the open student composer in 150 ms; a rename appeared in 102 ms; deactivation removed it in 68 ms. No console errors or failed API responses were recorded. The frontend production build and `git diff --check` passed. These are single local samples, not production latency guarantees.
