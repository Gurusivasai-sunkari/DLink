# Owned local handover rehearsal

The complete FINAL-05C.3 request authorizes isolated implementation and rehearsal. The reusable runner
is `deploy/local-integration/verify_backend_handover.py`; run it with backend's existing Python and a
fresh external temporary `--report-directory`. It accepts no production target or secret file. Review
source ownership guards and resource availability before rerunning. Reports may contain machine paths
and synthetic fixtures; review them before sharing.

The runner builds the actual production Dockerfile from an environment-free snapshot and uses one
immutable image for A and B. It creates nonce-labeled PostgreSQL 18, an HTTP/1.1 S3-compatible mock,
a loopback reverse proxy and real Socket.IO clients. Containers have unique names; published ports
are random loopback bindings and 4000/5173 are refused. Database identity and ownership are checked
before migrations, seeding and cleanup. Only resources bearing this run's exact label are removed.
No production credentials, Neon, R2, Azure, browser, existing volumes or developer services are used.

Runtime candidates remain pool 3 plus overflow 5, one worker, 8080, 2 vCPU/3584 MiB, Redis disabled,
memory realtime/rate limiting and MULTI_INSTANCE_MODE=false. Independent historical distributed tests
use a separate owned Redis/PostgreSQL stack; Redis is never enabled for the handover architecture.

The proxy fences new requests, drains in-flight HTTP, disconnects sockets and stops the source before
selecting the destination. Direct generated hostnames need independent fencing in a real deployment.
Full public-table counts/primary-key/content hashes and stored-object content hashes are compared
across handover and rollback, including writes made through B. No DB restore or downgrade is used.
Records contain synthetic opinion/confession/private media, ordered image sets, comments/replies,
bookmarks, Study, Fun Zone, memberships, moderation, notifications and ambiguous/pending operations.
Workload seed identities and data are explicitly fixture-generated; actual Google login is not claimed.

Realtime measures community:message, uses server-generated IDs and buffers deliveries arriving before
HTTP acknowledgement. Broadcasts need no clientMessageId. Room/recipient and anonymous-author checks
are mandatory. Zero samples are NOT MEASURED, never a zero-latency success. Every failed request,
including controlled 503, belongs in the reported error total. Local events are transient; clients
reconcile durable history and retry uncertain messages using the existing idempotency contract.

The runner attempts short 50/150/250-student comparisons, one socket per user, fresh counters/backends,
within the candidate resource envelope. It blocks measurements if unrelated Docker workloads are
active. These windows are diagnostic; they are not FINAL-05D or Azure capacity certification. Preserve
other actors' containers, even if they appear after the initial inventory.
Use `--defer-performance` when shared-host availability cannot be guaranteed. The runner checks before
each window and monitors during it; contention ends further submissions and discards the window.
An aborted/unfinalized window has no accepted capacity metrics or zero-failure claim.

Actual results, unsuccessful attempts, interruption timing, limitations and cleanup are in
[FINAL-05C.3 report](FINAL-05C.3-REPORT.md). Mock object HTTP behavior is tested; real R2 signature
validation, CORS, consistency and Azure proxy/WebSocket/drain/DNS/TLS behavior require cloud evidence.
Do not infer previous-version compatibility from same-image rollback.
