# Backend A → Backend B

**REQUIRES LOCAL REHEARSAL / REQUIRES AZURE VERIFICATION.** Manual future actions only.
This redeploys application hosting into an authorized destination subscription. Neon, R2 and
Cloudflare Pages remain external; no user-record/object copy is required for a host replacement.

1. **Inventory.** Record current reviewed commit, immutable image digest, current Alembic revision
   and compatibility, nonsecret configuration, secret *names/owners*, public API/frontend hosts,
   liveness/readiness paths, R2 buckets/host, Google client configuration and rollback digest. Do not
   export plaintext app settings into a report. Run the source fingerprint comparison after parallel work.
2. **Backup readiness.** Confirm authorized Neon recovery points, retention and restore procedure
   separately; a restore should be rehearsed on a disposable copy with approved data handling.
   Verify team control of both R2 buckets and recovery/versioning policy, registry digest availability,
   and independent account recovery. Do not copy production user data merely to move hosting.
3. **Prepare B.** Create the authorized RG separately. Use a new parameter file with destination
   subscription/tenant, unique app/plan names and same verified image. Approve B2 quota/costs and
   inject the existing external-service configuration securely. No automatic migrations or table
   initialization. Confirm existing super admin and schema before production startup. Prefer isolated
   dependencies for early validation; do not let A and B independently serve production users.
4. **Validate B.** During the approved window, fence/drain A before B gets production ownership.
   Restrict B ingress to authorized validation clients until acceptance; default deployment creates a
   public generated hostname, so the operator must arrange access restrictions/traffic controls in
   a separately reviewed action. Check `/api/health/live`, `/api/health/ready`, token compatibility,
   CORS, read-only signed-media retrieval and Socket.IO. Readiness probes reachability and schema
   compatibility separately from administrator availability. Startup does not provision or migrate.
   Socket/application handlers can write: there is no application-wide read-only switch.
   Do not claim a production-connected replacement was validated with zero writes without evidence.
5. **Controlled cutover.** Announce maintenance and stop submissions through approved controls.
   Wait for in-flight HTTP writes, pending media completion, chat acknowledgements and cleanup
   transactions. Record uncertain message/upload IDs; reconcile DB-backed history before retrying.
   Disconnect old sockets, quiesce A and fence all routes to it, including its generated hostname,
   old frontend builds, persistent connections and stale DNS resolvers. DNS TTL alone is insufficient.
   Validate B hostname ownership/TLS, then manually change DNS for a stable API hostname or release
   frontend with new VITE_API_URL for generated hostnames. Only B may serve user realtime traffic.
   Reconnect clients; rooms/caches/rate limits restart empty. Review durable pending cleanup instead
   of deleting/reuploading existing media. Avoid automatic retry of uncertain non-idempotent writes.
6. **Post-cutover acceptance.** With explicit authorization, verify existing student accounts/tokens,
   posts/comments, chat history/acknowledgements, private media, bookmarks, Study content, moderation,
   notifications, upload completion and community membership. Online toolkit checks are GET-only
   health/CORS tests; write flows need a separately agreed synthetic-account test plan. Compare
   release digest and production error trends. Verify A is still fenced after caches expire.
7. **Retire A only after approval.** Retain rollback image and secure config access during the
   acceptance period. Revoke old host registry access once rollback no longer needs it. R2/JWT
   credentials shared intentionally for continuity require a deliberate later rotation decision.
   Deleting/stopping a web app does not necessarily end plan charges: inventory the old plan and
   any unrelated dependents before separately approved retirement. No toolkit script deletes resources.

Generate a plan (synthetic example; **NOT EXECUTED**):

```powershell
.\deploy\azure\switch-backend.ps1 -ExistingBackend 'backend-a' -ReplacementBackend 'backend-b' -ExistingApiHostname $currentApiHostname -ReplacementHostname $replacementHostname -StableHostname $stableApiHostname -Image $verifiedImageDigest -SchemaCompatibility confirmed -AuthorizedSubscriptionId $authorizedSubscriptionId -MaintenanceWindow '2099-01-01T00:00Z/01:00Z'
```

Deploy B through the README commands with its own parameter path. Do not use `-AllowExisting` to
adopt A or unrelated resources. Reverting to A also requires fencing B before restoring routing.

Redeployment creates/configures application hosting. An Azure resource move changes resource
placement/IDs and has service/tenant/subscription constraints; it is a different operation.
A subscription ownership transfer changes billing/control and is different again. Neither is
performed by this toolkit. Follow applicable offer and eligibility rules; education credits and
account credentials are not portable assets to share between students.
