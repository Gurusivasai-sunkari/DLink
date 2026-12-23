# Read-only portability audit

Status: **SOURCE VERIFIED** against `evidence/source-fingerprints.json`. Hashes use SHA-256 bytes;
`python deploy/azure/refresh-contracts.py` detects drift without importing the app. Source may change
after this snapshot. FINAL-05C.1 projections and load controls are preserved; review drift before releasing an image.
No actual environment values were read. Defaults below came from Python source declarations.

| Dependency/state | Classification | Persistence and required action |
|---|---|---|
| Users, roles/suspension, posts/comments, memberships, chat history, notifications, Study, bookmarks, moderation | PORTABLE | PostgreSQL records; retain same authorized external database/schema. Hosting replacement needs no record migration. |
| Public/private media objects and image variants | PORTABLE | R2 objects; retain account, both buckets, object keys and credentials. Keep private bucket private. |
| Media upload status, cleanup generations/pending keys/tombstones | PORTABLE | MediaAsset/attachment metadata in DB; cleanup performs external I/O after transaction commit, can be retried through existing authorized maintenance paths. No new scheduler is added. |
| Database URL, pool | REQUIRES_CONFIGURATION | `DATABASE_URL`; driver normalizes PostgreSQL to psycopg, explicit TLS enforced by toolkit. Neon pooler disables client auto-prepare. Pool recycle 300s, timeout 5s and readiness probe deadlines are source constants. |
| Direct migration URL | REQUIRES_CONFIGURATION | Alembic prefers `DIRECT_URL`, falls back to `DATABASE_URL`. Toolkit never invokes Alembic; direct credential excluded from runtime. |
| Schema changes / older incompatible release | REQUIRES_MIGRATION | Separate approved migration workflow if needed; new host alone does not require a migration. No automatic downgrade. |
| SQLite branch | BLOCKER if selected | session.py supports local SQLite; prohibited here. No durable local DB is selected by template. |
| Local filesystem and container paths | EPHEMERAL | `/app` code and image bytes in memory; no production local upload provider discovered. Docker copies code/Alembic and locked requirements, not `.env`. Existing local-development configuration must not enter image. |
| JWT signing and expiry | REQUIRES_CONFIGURATION | `JWT_SECRET` >=32 chars required in production, no generated fallback; HS256, fixed issuer/audience; `JWT_EXPIRES_MINUTES` default 1440. Preserve key and DB for token continuity, subject to expiry and live DB authorization. JWT is stateless: password change/logout do not introduce a token blacklist. |
| Google login | REQUIRES_CONFIGURATION | `GOOGLE_CLIENT_ID`, frontend `VITE_GOOGLE_CLIENT_ID`; backend verifies Google ID token, no OAuth client secret or redirect URI in current flow. `ALLOWED_EMAIL_DOMAIN` is not a restriction on Google login; verified accounts accepted before onboarding rules. |
| Origin/CORS | REQUIRES_CONFIGURATION | `FRONTEND_URL` exact origin for API and sockets, credentials allowed; Retry-After and X-DLink-Error-Code exposed. Production requires HTTPS. |
| Media host and signing | REQUIRES_CONFIGURATION | `MEDIA_STORAGE_PROVIDER=s3_compatible`, S3 endpoint/region/access keys/public+private buckets/public URL. Upload signatures 300s; access route signs for 300s. SDK default access URL can be 3600s. Retain buckets/keys and refresh expired signed URLs. |
| Embedded public/variant URLs | REQUIRES_MIGRATION if old hostname retired | Absolute URLs stored in DB do not rewrite themselves when `S3_PUBLIC_URL` changes. Keep old hostname working or separately plan a validated data migration. Relative `/api/media/{id}/access` paths are host-independent. |
| Connections, rooms, local events, rate limits, pool/S3 clients, caches, admission queues, metrics | EPHEMERAL | Process memory resets on restart. Persisted messages/history remain. No cross-process realtime delivery with Redis off. Never serve active-active. |
| Image processing | REQUIRES_CONFIGURATION | Pillow BytesIO processing; three IMAGE_PROCESSING settings plus upload quotas. Pool/queue defaults are not approved Azure capacity. |
| Proxy/IP rate limit trust | REQUIRES_CONFIGURATION | Uvicorn `--no-proxy-headers`; middleware separately honors X-Forwarded-For when TRUST_PROXY_HEADERS=true, immediate peer is in explicit TRUSTED_PROXY_CIDRS, and selects TRUSTED_PROXY_HOPS. Empty CIDRs trust nobody; /0 is refused. Verify real Azure chain and spoof resistance in a later authorized session. |
| First administrator | REQUIRES EXPLICIT PROVISIONING | Startup never provisions. Operator CLI defaults read-only; execution requires target confirmation, hidden password and atomic audit under a PostgreSQL advisory lock. Existing/suspended admins remain untouched. Admin availability is separate from database/schema readiness; launch attestation remains. |
| Background ownership/shutdown | EPHEMERAL | Per-process realtime control/revalidation tasks start in lifespan; shutdown marks not ready, stops tasks, disconnects sockets and closes pools/clients under deadlines. Cleanup durable metadata remains in DB. In-flight work needs maintenance/drain. |
| Logs | EPHEMERAL / REQUIRES_CONFIGURATION | stdout/stderr and platform diagnostics; protect access. Fixed exception categories avoid SQL/secret strings in corrected request/startup/socket paths. Request paths and operational metadata still require controlled retention; no password is generated or printed. No required local log persistence. |
| Hardcoded Azure/subscription/machine identity | PORTABLE | None found in inspected application configuration/startup/storage paths. Recovery CLI uses local username only as an audit label; it is not runtime identity. No deployment depends on that command. |

Primary inspected contracts: `backend/app/core/config.py`, `backend/Dockerfile`, `backend/app/main.py`,
`backend/app/database/session.py`, `backend/alembic/env.py`, `backend/app/security/jwt.py`,
`backend/app/services/bootstrap.py`, `backend/app/services/media_cleanup.py`,
`backend/app/services/image_processor.py`, `backend/app/services/image_concurrency.py`,
`backend/app/integrations/storage/{registry,s3_compatible}.py`,
`backend/app/integrations/realtime/socketio_server.py`, `backend/app/middleware/rate_limit.py`,
`backend/app/integrations/authentication/google_oauth.py`, `backend/app/api/routes/media.py`,
frontend `services/{api,realtime}.ts`, `features/auth/mockAuth.ts`, `GoogleSignInButton.tsx`, `PostCard.tsx`.

## Configuration and secret ownership

All 43 Settings names, types, defaults and categories are listed in [CONFIGURATION.md](CONFIGURATION.md)
and its machine-readable JSON. The count is snapshot-specific and must change if source changes.

| Owner | Category | Configuration | Storage / move behavior |
|---|---|---|---|
| Application owner | A | JWT expiry, Google client ID, provider choice | Reviewed nonsecret runtime settings; preserve intended auth contract. |
| Database owner | B/F | pooled DATABASE_URL / separate DIRECT_URL | Secure process injection / migration operator only. Existing external Neon retained. |
| Security owner | B | JWT_SECRET | Approved secret manager/operator records; intentionally same key for continuity. |
| Storage owner | B/C | R2 scoped credentials, endpoint, buckets, public URL | Secure injection + nonsecret settings; same external buckets. |
| GitHub package owner | B | pull account and read:packages token | Secure injection; separate host credentials, revoke old host after acceptance. |
| Azure operator | C | subscription, tenant, RG, region, names, tags, port, origin, proxy | Private local parameter JSON; explicit target checks every execution. No Azure credentials stored. |
| Performance owner (FINAL-05C.1) | D | pool, image, socket, Uvicorn limits | Pool 3 / overflow 5 are measured local rehearsal candidates; other unresolved fields still need reviewed values. No cloud capacity claim. |
| Feature owner | E | Redis/video and legacy/bootstrap knobs | Redis/video disabled; bootstrap/legacy bucket values not accepted in toolkit runtime inputs. |
| Frontend owner | C/G | Vite API/Google/media values, development/demo flags | Build-time values; no demo in production. Local dev origins/SQLite are forbidden production values. |

For deliberate JWT rotation, schedule maintenance, securely supply the new strong key, redeploy the
single authoritative process and require clients to log in again. Current code supports one key,
so there is no overlapping old/new key validation. Never put the old/new values in release records.
Registry and R2 credential rotation are separate: validate replacements, revoke old host access only
after rollback needs are decided; revoke R2 keys carefully because outstanding signatures may fail.

## Remaining verification and future work

FINAL-05C.3 implements operator-only provisioning, async feed admission before DB/thread resources,
forced password-change restrictions and explicit trusted-peer CIDRs. See the implementation report.
The local proxy demonstrates fencing/draining; the Azure toolkit remains plan-only for routing and
cannot fence production automatically. Verify every Azure ingress path and real proxy chain. Keep
public media URLs on a stable hostname, or separately review a URL migration. Distributed realtime,
a durable event outbox and broader write idempotency remain separate work before multiple instances.
