# FINAL-05C.3 — implementation and local verification

Execution date: 2026-12-23. This report supersedes the bootstrap/rehearsal conclusions of the
historical FINAL-05C.2B report. Raw logs, snapshots and generated artifacts stay in the external
execution directory returned to the operator. No production deployment readiness is asserted.

## A. Executive summary

**IMPLEMENTED AND VERIFIED:** operator-only administrator provisioning; removal of startup account
creation and password printing; forced-password-change checks across HTTP and sockets; asynchronous
heavy-feed admission before DB dependencies and worker threads; explicit trusted-proxy peer CIDRs;
sanitized failure categories; schema-aware readiness and lifecycle cleanup regressions.

**LOCALLY MEASURED:** the actual production Dockerfile builds and runs against owned PostgreSQL 18
and an HTTP/1.1 storage mock. Same-image A → B replacement and B → A rollback preserve durable state.
Real Socket.IO delivery, ambiguous-message retries, pending uploads and failure recovery are exercised.
The six reviewed FINAL-05C.1 feed definitions remain AST-identical to the initial source snapshot.

**BLOCKED:** valid limited 50/150/250-user capacity results encounter unrelated active FINAL-05D
containers. An initial 50-user window is aborted/discarded after another workload starts. Unrelated
containers are neither stopped nor reused. **REQUIRES CLOUD VERIFICATION:** all Azure execution,
real Neon/R2/Google flows, offer/quota, ingress, TLS/DNS, registry pulls and actual platform draining.

## B. Initial and final Git state

Initial branch `main`, HEAD `f25f313ea2dd85ccc3f53875f139b5e440211c94`, with an empty index and substantial
pre-existing backend/frontend/test/toolkit work. This execution performs no commit, stage, checkout,
reset, merge or push. Initial and final status inventories remain external; all changes stay unstaged.
The file inventory in section T separates this execution from pre-existing/concurrent work.

## C. Exact confirmed defects

**CONFIRMED DEFECT:** lifespan invoked administrator bootstrap on every start. An absent administrator
caused a privileged insert and generated plaintext-password output. No startup opt-out existed.
The bootstrap helper lacked a cross-process transaction lock and atomic provisioning audit.

**CONFIRMED DEFECT:** mustChangePassword was a client-facing flag without consistent server-side
privileged HTTP/socket enforcement. Socket authorization also accepted a missing DB factory, and
established socket sessions did not retain/revalidate token expiry.

**CONFIRMED DEFECT:** heavy-feed semaphore acquisition happened after request DB admission and live
authentication, inside a synchronous worker. Queued feeds could retain transaction/connection/DB
admission and occupy AnyIO threads while waiting for one of six feed permits.

**CONFIRMED DEFECT:** forwarded-header middleware trusted XFF solely by an enabled flag and hop count,
without checking whether the direct peer was trusted. Readiness only established DB reachability;
an empty incompatible schema could appear ready. Selected request/socket exception paths could log
SQL or credential-bearing exception strings. Partial lifecycle startup needed cleanup protection.

**CONFIRMED DEFECT:** the prior measurement contract used the wrong chat event and treated absent
delivery samples as zero latency. Client correlation could miss deliveries arriving before HTTP ack.

**CONFIRMED DEFECT:** storage metadata lookup swallowed every provider ClientError as a missing
object. The real local outage returned 404 despite a provider 503. It now preserves genuine object
absence while provider outage/access/bucket-configuration errors reach the sanitized retryable 503
handler. Permanent regressions check all three failure classes, CORS/retry headers and secret masking.

## D. Exact corrections

**IMPLEMENTED AND VERIFIED:** lifespan has no bootstrap call. The explicit CLI defaults read-only,
requires target confirmation/hidden password entry for execution, and never promotes conflicting
ordinary identities. User and INITIAL_SUPER_ADMIN_PROVISIONED audit commit under a PostgreSQL advisory
transaction lock. Repeats preserve existing/suspended administrators.

HTTP allows a forced-change portal account only self-identification, logout and password change.
Sockets reject forced-change accounts, absent authorization DB, suspension and incomplete onboarding.
JWT expiration is retained in socket sessions, checked on joins and periodic revalidation (existing
10-second leeway and at least 30-second background interval). Database role remains authoritative.
Password change records ADMIN_PASSWORD_CHANGED atomically; JWT signing/Google contracts are preserved.

Async ASGI admission waits on an event before FastAPI dependencies. Original semaphore capacity 6
and timeout 0.75 seconds remain. A lease transfers ownership to the actual synchronous worker, so
caller cancellation cannot prematurely release a running computation's permit. Timeout, failed
dependencies, cancellation and exceptions release permits correctly. Saturation remains 503 with
Retry-After: 1, now FEED_CAPACITY_BUSY. DB admission uses DATABASE_CAPACITY_BUSY; unavailable DB and
storage use distinct fixed 503 codes. CORS exposes retry/error headers, including admission responses.

Readiness compares required public table/column names without initialization or account writes.
It does not certify types, constraints, indexes or every release's schema compatibility. Probe DB
connections bypass the application pool and use bounded connection/statement timeouts. Startup
listener failure cleans resources; shutdown inspects the pool without creating an engine, then
disposes it. Exception handling uses fixed messages/types rather than raw SQL/configuration values.

TRUSTED_PROXY_CIDRS defaults empty (trust no peers); `/0` is rejected. TRUST_PROXY_HEADERS and verified
hops are additionally required. Uvicorn retains `--no-proxy-headers`. Synthetic peer/spoof tests pass;
Azure's actual direct peer ranges and chain must be established before enabling forwarded trust.

## E. Administrator startup behavior before and after

| Condition | Before | Current behavior |
|---|---|---|
| Empty compatible database | Automatic privileged creation, possible password output | Zero account creation; independently ready schema; operator status says not provisioned |
| Active administrator | Usually returned without mutation | Startup never acquires an account session; explicit provisioning preserves it |
| Suspended administrator | Counted as existing | Preserved; no implicit recovery or additional administrator |
| Multiple authorized administrators | Existing check returned | Preserved; no unique-role constraint introduced |
| Unavailable database | Bootstrap exception followed by continued startup | Liveness remains independent; readiness fails boundedly; no privileged startup attempt |
| Incompatible schema | Reachability could look ready | Liveness 200; readiness 503 SCHEMA_INCOMPATIBLE |

**IMPLEMENTED AND VERIFIED:** permanent startup tests repeat starts against empty/active/suspended/
multiple administrator fixtures and reject attempts to acquire the account session factory.
The PostgreSQL production-container run separately starts an empty migrated DB with zero users.

## F. Explicit provisioning procedure

See [operator procedure and FINAL-06B prerequisites](BOOTSTRAP-SAFETY-PLAN.md). In an independently
authorized private environment, initialize/verify schema separately, run
`python -m app.services.bootstrap` for read-only status, then explicitly use `--execute` with approved
registration/email/handle/actor/reason. Confirm environment:host/database and enter a password twice
through getpass. No password flag, runtime bootstrap password, generated output or HTTP signup exists.

The existing password policy is reused. Log in through the existing portal and complete password
change before privileged actions. Suspended-admin recovery is a distinct authorized workflow.
Toolkit `existingSuperAdminConfirmed` remains a launch attestation, separate from health readiness.

## G. Startup and shutdown verification

**IMPLEMENTED AND VERIFIED:** permanent tests cover partial listener startup failure, repeated clean
starts, unavailable/missing configuration, no startup password output, schema probes without account
creation, fail-closed socket DB errors and DB disposal even if storage cleanup raises. Corrected
configuration validation suppresses input values. Legacy bootstrap settings cannot cause startup writes.

**LOCALLY MEASURED:** production container startup on revisions 0016/head; missing JWT exits nonzero;
wrong DB and missing schema cannot become ready; normal Docker stops complete lifespan cleanup.
The forced-stop case interrupts a real `/complete` storage-download phase and verifies recovery;
CPU decode interruption is **NOT TESTED**. No claim is made that forced termination runs finally blocks.
Pool shutdown telemetry is nonsecret and remains outside public production metrics endpoints.

## H. Production container evidence

**LOCALLY MEASURED:** unmodified repository `backend/Dockerfile`, environment-free build context,
locked requirements, Linux Python 3.14.11, UID/GID 10001, port 8080 and one Uvicorn worker. All 61 locked
package versions match installed metadata and container `pip check` passes. No `.env` is in the image.
Actual image ID and Dockerfile hash are recorded in the execution measurements below. The default
production command, resource limits and image identity are checked; no alternate Dockerfile is used.
The startup/runtime import and HTTP/WebSocket flows succeed. Host virtualenv `pip check` also passes.

## I. PostgreSQL migrations

**LOCALLY MEASURED:** disposable PostgreSQL 18 is explicitly migrated to
`0016_chat_message_idempotency`; authenticated feeds/notifications operate there. Startup does not
upgrade it. An explicit operator step upgrades to single head `0017_feed_performance_indexes`.
The three C1 indexes are checked for validity and definitions. A real CREATE INDEX CONCURRENTLY is
blocked/canceled after an invalid catalog entry exists; rerunning the migration recovers the index
without changing application data. Historical migration source remains unedited.

The separate fresh historical PostgreSQL/Redis stack passes all four opt-in runtime cases plus its
offline migration case. Redis is restricted to that historical test stack and is never enabled in
the primary architecture. Production migrations, downgrade and production DB access are **NOT TESTED**.

## J. A → B replacement

**LOCALLY MEASURED:** the same immutable image uses shared owned DB/storage. The loopback proxy
pauses new requests, drains HTTP, closes sockets, stops A and then routes to B. The source is stopped
before destination application authority. Real clients reconnect/rejoin and durable state is read
through APIs. Uncertain committed chat is found by server ID and retried with its original idempotency
key; exactly the same record is returned. Both no-PUT and PUT-without-complete reservations finish on B.

Only health validation reaches B before authority. In real hosting every alternate/generated ingress
must be independently fenced. The local router is a reusable rehearsal helper, not an Azure traffic
controller. No uninterrupted realtime delivery during maintenance is claimed.

## K. B → A rollback

**LOCALLY MEASURED:** B writes additional post/comment/chat/media/profile state. Expanded verification
also exercises B reactions, notification-producing moderation and membership changes. Fence B, stop
it, activate a new A process from the same image and retain the shared DB/storage. No restore,
downgrade, record deletion or replay of old snapshots occurs. Before/after fingerprints must match.
Rollback to a different previous application version is **NOT TESTED**; no compatible older image
was independently selected or verified.

## L. Database integrity

**LOCALLY MEASURED:** every public table (39, including migration history) is read in deterministic
sorted form. Counts, ID-key fingerprints and complete row-content fingerprints are compared around
each fenced handover; content comparison includes timestamps, authorization, associations and hashes.
Expected writes between comparisons are deliberate, identified API/fixture operations. Full row
equality detects all changed fields; no account or password material is printed into this report.
There is zero observed acknowledged-row loss in the tested switches, not a general distributed RPO SLA.

The dataset includes 250 fixture students, portal roles, suspended/incomplete/revoked users, public/
private/anonymous posts, ordered four-image media, nested replies, reactions/bookmarks, community
history, notifications, Study doubts/accepted answers/notes, Fun Zone, reports/Pink Slips/appeals,
pending/expired uploads and cleanup obligations. Direct fixtures are limited to synthetic identities,
workload memberships/80 posts, one notice and explicitly controlled reservation expiration.

## M. Storage integrity

**LOCALLY MEASURED:** object keys and content SHA-256 values match across each handover; authorized
private access succeeds and outsiders are refused. Ordered four-image attachment IDs survive.
Pending reservations recover without duplicate media rows; committed cleanup obligations survive
replacement and retry twice safely. Expired reservation/signature recovery is exercised.

**NOT TESTED:** actual R2 signature validation, remote bucket policy/CORS/consistency or real endpoint
outage behavior. The HTTP/1.1 mock checks object operations and signature timestamps; it does not
implement the provider's signature validation. This limitation is explicit in the raw results too.

## N. Authentication and authorization continuity

**IMPLEMENTED AND VERIFIED:** forced-change restrictions for all four portal roles; existing student
Google and onboarding regressions retained; live role, suspension and private-room/media checks.
**LOCALLY MEASURED:** existing cached synthetic JWTs/admin-login token work across same-key switches;
rotated-key/expired tokens are denied; suspension and removed membership persist. Multiple devices
receive private notification synchronization without leaking it to an outsider. Anonymous broadcasts
mask the author. Synthetic student JWTs use the existing scheme; external Google login is **NOT TESTED**.

JWT remains stateless. Password change/logout do not add token invalidation or a per-token revocation
store. Keep the intended key for continuity. Socket expiry is rechecked at joins/background intervals,
not an instantaneous disconnect exactly at the expiration second. Lost transient events reconcile
through existing durable APIs; no outbox or exactly-once realtime guarantee is introduced.

## O. Realtime measurement correctness

**IMPLEMENTED AND VERIFIED:** backend emitter/frontend listener both use `community:message`.
DeliveryLedger buffers events before ack and correlates by actual server message/community IDs with
explicit authorized recipient sets. It never needs clientMessageId in other users' broadcasts.
Unexpected recipients, duplicates, missing delivery, anonymous leakage and zero samples have permanent
regressions. Empty latency samples return NOT MEASURED with null percentiles, not 0 ms.

**LOCALLY MEASURED:** two authorized room recipients receive the anonymous test message; an outsider
and a different-room client do not. Five-client checks exercise two devices for one user, public
profile/community/Fun Zone events, private ownership/notification events, admin-only moderation and
membership/suspension revocation. Actual ack/delivery/reconnect samples appear below. Sample sizes
are diagnostic and cannot establish capacity or delivery during downtime. Cross-switch reconciliation
is included in fence-to-verification duration; its standalone latency is **NOT TESTED**.

## P. Failure and recovery matrix

| Scenario | Result and scope |
|---|---|
| B fails readiness / wrong DB | LOCALLY MEASURED: 503, proxy target unchanged |
| Missing production JWT | LOCALLY MEASURED: nonzero startup exit, no credential output |
| Deliberately rotated key | LOCALLY MEASURED: previous-key JWT denied |
| Unexpected operation termination | LOCALLY MEASURED: bounded Docker stop during real completion download; retry produces one media row |
| DB unavailable/recovery | LOCALLY MEASURED: readiness/application 503, recovery preserves all row fingerprints |
| Storage unavailable/recovery | LOCALLY MEASURED: completion fails safely, retry succeeds |
| Presign without PUT / PUT without complete | LOCALLY MEASURED: both recover on replacement; repeated complete idempotent |
| Expired reservation | LOCALLY MEASURED: 410 with safe cleanup; clock controlled only on owned row |
| Complete interrupted in CPU decode | NOT TESTED; download-phase interruption tested instead |
| Deletion committed, cleanup failed | LOCALLY MEASURED: durable pending marker, backend replaced, two safe cleanup retries |
| Client reconnect / ambiguous chat ack | LOCALLY MEASURED: reconnect/rejoin and deduplicated server-ID reconciliation |
| Concurrent first provisioning | LOCALLY MEASURED: three processes, one created, two preserved |
| Empty migrated DB | LOCALLY MEASURED: zero automatic accounts/migrations |
| Existing/suspended/multiple super admins | IMPLEMENTED AND VERIFIED: isolated permanent tests preserve fields across starts/repeats |
| Expired JWT / suspended user / revoked membership | LOCALLY MEASURED: refused; HTTP/socket regression coverage retained |
| Wrong frontend origin | LOCALLY MEASURED: no allow-origin for intended old origin |
| Missing/incompatible schema | LOCALLY MEASURED: live 200, ready 503 SCHEMA_INCOMPATIBLE |
| Interrupted concurrent index build | LOCALLY MEASURED: real invalid index state repaired by explicit rerun |
| Cloud image pull, stale real DNS, Azure termination | REQUIRES CLOUD VERIFICATION |

All recovery loops are bounded. Deliberate failures are test scenarios, not successful requests.
Earlier unsuccessful rehearsal attempts remain in external evidence: Docker buildx discovery from
an over-restricted harness environment, privacy-masked 404 expectation, too-short test message ID,
probe/client deadlines, stale ephemeral PG port after restart, incorrect event-recipient assumption,
intermittent Docker CLI attachment timeouts and a notification fixture assumption. Docker inspection
confirmed an attached task had already exited 0. The helper now starts tasks detached, polls their
owned state and reads logs; three independent concurrent tasks and foreign-target refusal pass.
These issues were corrected in the harness;
they are not concealed as passing runs or reported as application defects. The final fresh run is
the acceptance evidence. Intermediate full suites also encounter the old live regression's startup
deadline under shared-host load; isolated live checks pass. The test now holds a child-owned random
socket, retains synthetic startup diagnostics and uses bounded database readiness. The final suite
is run separately from the Docker rehearsal. One intermediate container run fails its 30-second
startup probe before the wrong-origin check; the runner now keeps sanitized failure logs and a
60-second bounded startup budget. Final inventory reviews the earlier timeout cleanup exception.

## Q. Limited performance results

**BLOCKED:** unrelated FINAL-05D activity is sampled before starting load. An initial 50-user attempt
passes its first idle precheck, then another actor starts a benchmark. This execution stops only its
own harness processes and exact nonce-owned stack; that window's timings are discarded and unfinished
request totals are **NOT MEASURED**, rather than asserted zero or successful. No 150/250-user result
is accepted. The final correctness run explicitly defers load to protect the shared host.
No valid 50/150/250-user latency,
throughput, feed/chat/notification p95, event-loop delay or controlled-capacity result is fabricated.
The blocked sample and existing correctness timings appear below. Existing C1 pool 3+5 values remain
provisional local candidates. Production Docker defaults for other limits are exercised for correctness,
not approved Azure capacity.

The reusable runner has fresh per-window accounting, one socket/student, a fresh backend, a bounded
20-second mixed workload plus warmup/drain, and the prescribed CPU/RAM/pool envelope. It now checks
before each window and samples external activity during it, stopping further submissions and discarding
the window if contention begins. These additional contention branches are **SOURCE VERIFIED**;
the final deferred run does not claim to exercise sustained load. Every non-success,
including intentional feed/DB admission 503, is included in total failures and separately classified
from unavailable DB/storage, image saturation, unexpected 500, 429, auth denial, timeout, connection
failure and cancellation. Permanent tests verify failure totals. No full FINAL-05D benchmark is run.

## R. Azure toolkit compatibility

**IMPLEMENTED AND VERIFIED:** all original 84 cases remain and three new cases cover missing ingress
CIDRs, unrestricted trust and schema readiness: **87 passed, zero failed**. Existing subscription/
tenant/RG authorization, immutable image references, collision refusal, ARM contract validation,
secret cleanup, offline defaults and plan-only switch/rollback behavior remain. Examples keep unresolved
values/attestations blocked. No Azure CLI installation, login or cloud call occurs.

Actual Bicep 0.50.24 (5c5b830cbb) build/lint with `--no-restore` pass with zero diagnostics. The verified
temporary executable is reused, not installed globally. Its SHA-256 is
`866f25afc761a77099ca560ce185f07954b588056a6d71b1e7bc973f60275f4f`.
Generated ARM still has exactly Microsoft.Web/serverfarms and Microsoft.Web/sites. Compiler output
and diagnostics stay external. Template byte hash is
`4b4c0f2297bfdd5067832cc03aa65aa59b3a5753af6a1177d70b60668c85281d`.
Configuration now inventories 43 fields; 64 relevant source fingerprints are refreshed after contract
review. Fingerprints are drift evidence, not proof every hashed line was audited.

## S. Complete permanent regression totals

| Check | Observed result |
|---|---|
| Fresh complete backend snapshot | 265 passed, 4 opt-in skipped; 9 warnings; 250.58 s |
| Owned PostgreSQL/Redis historical stack | 5 passed, 1 warning; 281.44 s; all four skipped runtime cases executed |
| Fresh frontend non-browser snapshot | 244 passed, zero failed/skipped |
| TypeScript project build | Passed |
| Vite production build | Passed with synthetic HTTPS VITE_API_URL and demo disabled |
| Host/container pip check | Both passed |
| Actual production Dockerfile | Build/startup/runtime passed |
| Azure toolkit | 87 passed, zero failed |
| Actual Bicep build/lint | Both passed, zero diagnostics |

The fifth historical test is an offline case also present in the normal suite; do not add it as a
new unique runtime test. Warnings are existing Starlette/httpx and Alembic deprecations plus an intentional
Pillow oversized-image rejection. No browser is launched. Snapshots omit `.env` and use synthetic
settings; frontend has a private node_modules copy so builds do not write into the user's tree.
The initial environment-free Vite attempt correctly failed without VITE_API_URL, then passed with the
synthetic value. The earlier backend run's stale schema-response assertion was corrected to the new
contract; permission tests now perform the required password-change flow rather than bypassing it.

## T. Exact changed-file inventory

The execution inventory below lists owned edits/additions relative to the initial 395-file manifest.
Pre-existing working-tree changes remain separate. No frontend source edit is made by this execution.
Concurrent changes to CreatePostModal.tsx, funZoneMedia.ts and FunZonePage.tsx are preserved and covered
by the fresh frontend snapshot. No initial inventoried file is deleted. Exact final Git status and
byte fingerprints remain external. The generated inventory follows the measured-results appendix.

| Path | Action |
|---|---|
| `backend/app/api/routes/auth.py` | Updated |
| `backend/app/api/routes/posts.py` | Updated |
| `backend/app/core/config.py` | Updated |
| `backend/app/database/session.py` | Updated |
| `backend/app/integrations/realtime/socketio_server.py` | Updated |
| `backend/app/integrations/storage/s3_compatible.py` | Updated |
| `backend/app/main.py` | Updated |
| `backend/app/middleware/rate_limit.py` | Updated |
| `backend/app/security/jwt.py` | Updated |
| `backend/app/security/rbac.py` | Updated |
| `backend/app/services/bootstrap.py` | Updated |
| `backend/tests/test_api_and_db.py` | Updated |
| `backend/tests/test_final05c3_bootstrap_safety.py` | Added |
| `backend/tests/test_final05c3_feed_admission.py` | Added |
| `backend/tests/test_final05c3_measurements.py` | Added |
| `backend/tests/test_final05c3_proxy.py` | Added |
| `backend/tests/test_final05c3_startup_shutdown.py` | Added |
| `backend/tests/test_live_postgres_redis_integration.py` | Updated |
| `backend/tests/test_phase10_1_database_integration.py` | Updated |
| `backend/tests/test_phase2_audit.py` | Updated |
| `backend/tests/test_phase4_realtime_live.py` | Updated |
| `backend/tests/test_phase4c_4d_hardening.py` | Updated |
| `backend/tests/test_scalability_distributed.py` | Updated |
| `deploy/azure/ARCHITECTURE.md` | Updated |
| `deploy/azure/BOOTSTRAP-SAFETY-PLAN.md` | Updated |
| `deploy/azure/CONFIGURATION.md` | Updated |
| `deploy/azure/FINAL-05C.3-REPORT.md` | Added |
| `deploy/azure/FINAL-REPORT.md` | Updated |
| `deploy/azure/PORTABILITY-AUDIT.md` | Updated |
| `deploy/azure/README.md` | Updated |
| `deploy/azure/REPOSITORY-HYGIENE.md` | Updated |
| `deploy/azure/common.ps1` | Updated |
| `deploy/azure/configuration-inventory.json` | Updated |
| `deploy/azure/evidence/source-fingerprints.json` | Updated |
| `deploy/azure/local-rehearsal.md` | Updated |
| `deploy/azure/migration-checklist.md` | Updated |
| `deploy/azure/production-readiness.md` | Updated |
| `deploy/azure/refresh-contracts.py` | Updated |
| `deploy/azure/runtime-settings.example.json` | Updated |
| `deploy/azure/tests/hardening.tests.ps1` | Updated |
| `deploy/azure/tests/run-tests.ps1` | Updated |
| `deploy/azure/tests/safety.tests.ps1` | Updated |
| `deploy/azure/verify.ps1` | Updated |
| `deploy/local-integration/handover_proxy.py` | Added |
| `deploy/local-integration/isolated_validation.py` | Added |
| `deploy/local-integration/owned_stack.py` | Added |
| `deploy/local-integration/rehearsal_measurements.py` | Added |
| `deploy/local-integration/run_historical_integrations.py` | Added |
| `deploy/local-integration/verify_backend_handover.py` | Added |

## U. Remaining deployment blockers

**REQUIRES CLOUD VERIFICATION:** explicit authorized target/subscription/tenant/RG, offer/credits,
B2 quota/capacity/costs, private immutable-image pull/security review, real proxy CIDRs/hops/spoofing,
origin/OAuth, Neon pooled TLS behavior, R2 policy/CORS/private access, DNS/TLS, platform WebSockets,
all source-host ingress fencing and graceful termination. Production schema/recovery compatibility
and authorized usable admin must be confirmed. All corresponding example attestations stay false.

**BLOCKED:** uncontaminated limited capacity windows while another benchmark runs.
**NOT TESTED:** previous-version rollback, CPU-decode kill, production data cleanup, real production
dependencies and independent event-loop/reconciliation latency. These are not waived by local passes.

## V. Recommended FINAL-05D configuration

Use one authoritative instance and worker, 2 vCPU/3584 MiB, 8080, DB pool 3 plus overflow 5, Redis off,
memory realtime/rate limiting and MULTI_INSTANCE_MODE=false. Preserve feed semaphore 6 / 0.75 seconds
and 503 Retry-After: 1. Retain C1 tuple projections, batching, load_only/defer and serializers. Record
actual image/socket/Uvicorn settings rather than assuming unresolved cloud placeholders are approved.
Use one authenticated socket per active user; isolate windows, warmup/drain and all failure counters.
Record DB hold duration, resources and event-loop delay where measurable. Confirm host availability
before load. These results establish neither 450–500-user readiness nor an Azure capacity SLA.

## W. Production and existing-data safety

**SOURCE VERIFIED:** no production credential or `.env` is read; no Azure/Neon/R2/Google request,
production migration/seed/reset/cleanup, browser, application frontend edit or Git write occurs.
Only synthetic owned DB/storage is modified. Reserved developer ports 4000/5173 are never used.
Existing user processes/containers/volumes are neither stopped, reused nor altered by this execution.
Unrelated FINAL-05D resources appeared/changed during work and are preserved; final inventory cannot
attribute their lifecycle to this execution. Whole-source snapshots/fingerprints preserve the review
boundary. See section F for a plan-only future FINAL-06B clean launch; no wipe mechanism is added.

## X. Cleanup

Each owned stack validates nonce labels, removes only its own containers/anonymous volumes/network,
and records cleanup.json. Separate historical resources are cleaned independently. Final cross-run
container/network/volume inventory and exact own-image-tag cleanup are checked after all tests.
Raw evidence remains external for review; shared Docker build cache is not pruned. The pre-existing
verified temporary Bicep compiler is retained. No production or unrelated user file is deleted.

## Measured execution details and final inventory

**LOCALLY MEASURED ? final acceptance run.** The immutable image below passed the entire expanded
rehearsal after the last application correction. Measurements were taken while an unrelated
benchmark was active; they are correctness/recovery observations, not uncontended capacity results.

- Image ID: `sha256:6e8e7c2d4e652f3e2a95c8cc8afb9cf5c471d3ffc1d3059de1eb757698a3a0c9`.
- Dockerfile SHA-256: `19b535c35068b33a3ca4efde74917af34708ace0fab9df4adfa30da5da7c3f41`.
- Exact image audit: Linux, Python 3.14.11, UID/GID 10001, 61 locked versions matched, pip check passed, no .env.
- All three first-provisioning processes completed: one administrator created, two preserved.
- Storage outage returned HTTP 503 / MEDIA_STORAGE_UNAVAILABLE; retry completed the original pending media.
- Interrupted completion reached forced exit 137, then recovered with one media row and idempotent retry.

| Transition | Interruption (s) | Fence to full verification (s) | Reconnect/join (ms) | Failed / all health probes | Matched tables / objects |
|---|---:|---:|---:|---:|---:|
| A ? B | 11.409 | 16.589 | 68.85 | 108 / 143 | 39 / 35 |
| B ? A, same image | 2.020 | 3.890 | 32.50 | 30 / 47 | 39 / 43 |
| Cleanup-owner replacement | 4.040 | 10.264 | 128.43 | 49 / 85 | 39 / 46 |

Probes target a nominal 50 ms interval; response latency and host scheduling add delay. Planned
maintenance 503/connection failures above are included, not counted as successful probes. All
table counts/ID/content fingerprints and object content hashes matched within each transition.
Earlier faster runs are retained as historical diagnostics; the final values above are the reported result.

| Startup probe | Time to ready (s) |
|---|---:|
| A on 0016 | 8.329 |
| A on head | 13.532 |
| B on head | 28.691 |

Chat diagnostic: 1 message submitted/acknowledged/persisted; 2 of 2 expected deliveries;
missing 0, duplicate 0, unauthorized 0, unmatched buffered 0.
HTTP ack 174.68 ms (n=1). Delivery p50/p95/p99 167.37/167.93/167.93 ms (n=2).
A one-message sample is not a performance distribution or a guarantee of delivery during downtime.

Final deferred-load sample: unrelated backend CPU 116.22% and PostgreSQL CPU 42.65% (Docker convention,
100% is one core). No final 50/150/250-user capacity window was attempted. The previously aborted
50-user window remains explicitly discarded with unfinalized totals marked NOT MEASURED.

| Correctness process | Checkouts / checkins | Opened / closed sessions | Avg / max connection hold (ms) |
|---|---:|---:|---:|
| a_to_b-source.log | 149 / 149 | 91 / 91 | 54.52 / 1563.90 |
| b_to_a_same_image-source.log | 37 / 37 | 29 / 29 | 60.70 / 899.87 |
| cleanup_owner_replacement-source.log | 25 / 25 | 20 / 20 | 58.51 / 601.71 |
| final-backend.log | 15 / 15 | 14 / 14 | 143.31 / 1351.16 |

These pool summaries contain actual correctness-run samples, not workload-window measurements.
Processes with no checkout samples are excluded rather than represented as zero-latency observations.
A killed process cannot emit a normal shutdown summary.

| Table | Pre-cutover fixture rows | Final rows after expected API/recovery writes |
|---|---:|---:|
| Announcement | 0 | 0 |
| Appeal | 1 | 1 |
| AuditLog | 13 | 14 |
| Bookmark | 1 | 1 |
| CampusBattle | 0 | 0 |
| CampusBattleVote | 0 | 0 |
| CampusEvent | 0 | 0 |
| CampusMeme | 1 | 1 |
| CampusMemeReaction | 0 | 0 |
| Comment | 2 | 3 |
| CommentLike | 0 | 0 |
| Community | 5 | 5 |
| CommunityMember | 251 | 252 |
| CommunityMessage | 3 | 6 |
| CreativeEntry | 2 | 2 |
| CreativeEntryLike | 0 | 0 |
| DailyQuestion | 0 | 0 |
| DailyQuestionResponse | 0 | 0 |
| DisplayNameRequest | 0 | 0 |
| DoubtAnswer | 1 | 1 |
| EventInterest | 0 | 0 |
| EventReminder | 0 | 0 |
| GovernanceSetting | 0 | 0 |
| Hashtag | 1 | 1 |
| MediaAsset | 15 | 19 |
| MediaAttachment | 12 | 12 |
| ModerationKeyword | 0 | 0 |
| Notification | 5 | 6 |
| PinkSlip | 2 | 3 |
| PollVote | 0 | 0 |
| Post | 84 | 86 |
| PostHashtag | 1 | 1 |
| PostReaction | 1 | 2 |
| PostView | 0 | 0 |
| Report | 1 | 1 |
| StudyDoubt | 1 | 1 |
| StudyNote | 1 | 1 |
| User | 258 | 258 |
| alembic_version | 1 | 1 |

Totals: 663 ? 678 rows across 39 public tables. This entire-execution comparison includes intentional writes;
equality assertions apply at each fenced transition, not across deliberate data creation.

**IMPLEMENTED AND VERIFIED ? final review.** All 395 initially inventoried source files remain.
Backend regression and final container source snapshots have zero drift from the final working
tree. Frontend source also matches its tested snapshot. All six C1 AST comparisons pass.
Git remains main at the initial HEAD with an empty index; git diff --check passes. The exact
49-file owned change inventory is in section T; pre-existing/concurrent changes remain separate.

**IMPLEMENTED AND VERIFIED ? Docker cleanup.** Final rehearsal removed 20 owned containers with no cleanup errors.
All run-owned containers, audit containers and networks are absent. 14 exact owned image tags were removed;
no image/volume/network prune or forced shared-image deletion occurred. All 31 original volumes
and the original stopped welcome-to-docker container remain. One additional unattached volume
was preserved: Docker event metadata identifies its last user as the unrelated FINAL-05D PG
container observed earlier. No volume contents were read. Other actors stopped their resources
during final review; this execution did not stop or delete them. No owned helper process remains.

**BLOCKED ? optional temporary-copy removal.** Automatic approval review rejected recursive
removal of the two external frontend node_modules copies; its only stated reason was "blocked by policy". Both copies remain alongside the retained external source/test evidence. No alternate
deletion mechanism was used. This does not affect application verification or Docker cleanup.

| Switch | Failed health probes | Interruption ms | Fence to verified ms | Socket reconnect ms | Tables equal | Objects equal |
|---|---:|---:|---:|---:|---:|---:|
| a_to_b | 25/35 | 1715.86 | 2825.10 | 24.86 | 39 | 35 |
| b_to_a_same_image | 24/34 | 1582.55 | 2607.52 | 24.20 | 39 | 43 |
| cleanup_owner_replacement | 24/34 | 1547.31 | 2504.90 | 23.46 | 39 | 46 |

Actual production image: `sha256:3979c68aa514b9da9bc1c0517e51c2860744b668c1a3beee24bd64c2f52cabf5`.
Dockerfile SHA-256: `19b535c35068b33a3ca4efde74917af34708ace0fab9df4adfa30da5da7c3f41`.

Chat acknowledgement: 25.08 ms (one sample). Send-to-delivery p50/p95/p99: 22.55/22.62/22.62 ms (two samples).
Expected/actual deliveries: 2/2; missing, duplicate, unauthorized and unmatched buffered deliveries: 0.
Forced completion-stop exit code: 137. Storage outage response: 503 MEDIA_STORAGE_UNAVAILABLE.

Raw final evidence: handover-completed/, regression-final/, historical-release/, frontend-synthetic-build/,
compiled/, toolkit-completed-tests.txt, image-runtime-final.txt, c3-source-verification-final.json and image-cleanup.json.
The execution directory itself is provided to the operator outside the repository documentation.
