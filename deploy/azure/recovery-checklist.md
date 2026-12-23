# Recovery without losing durable writes

Default `rollback.ps1` only produces a plan. No database restoration, migration downgrade,
DNS write, resource removal or backend shutdown is automated.

1. Declare incident/maintenance; identify the single authoritative backend and fence competing
   routes. Preserve nonsecret release/configuration evidence and logs under restricted access.
2. Confirm latest durable writes and current schema. A failed release is not a reason to restore
   an old DB snapshot; doing so can destroy later user writes. Preserve DB/R2 and pending metadata.
3. Select the action in the table. Unknown compatibility blocks image rollback. For a compatible
   old image, prepare a parameters file using its exact digest and reviewed current settings/secrets.
4. Run offline preflight; after separate authorization use README deployment with `-Execute`,
   `-AllowExisting`, matching subscription/environment and secure-session confirmation. All six
   prerequisites still apply. Deployment failure does not automatically undo earlier ARM changes.
5. Run separately authorized health verification and acceptance checks from the migration checklist.
   Reconnect sockets and reconcile history/uploads before retrying uncertain writes. Record root cause.

| Failure | Recovery decision |
|---|---|
| Container fails to pull/start | Check private image visibility/read token, digest, Linux architecture, port 8080 and original Docker CMD. Inspect restricted platform diagnostics; consider known-good compatible digest. |
| Incorrect settings | Restore reviewed complete configuration from secure records; never paste secret-bearing app-settings exports into console/report. Validate target before applying. |
| DB connection failure | Check pooled URL, TLS, Neon availability/connection limits and network policy. Do not initialize tables, reset users or run migrations to fix connectivity. |
| OAuth failure | Align backend GOOGLE_CLIENT_ID and frontend VITE_GOOGLE_CLIENT_ID, authorized JS origin and production build; no client secret/redirect URI exists in current ID-token flow. |
| R2 failure | Check endpoint, scoped keys, both buckets, bucket CORS, public media host and signature expiry; refresh access URLs. Do not move/delete objects to fix a backend error. |
| API CORS failure | FRONTEND_URL must match browser origin exactly; inspect Retry-After/X-DLink-Error-Code exposure. Avoid wildcard credential CORS. |
| Socket.IO failure | Check `/socket.io/`, websocket/polling, origin/token, one worker/instance, proxy and reconnect; recover persisted history. Rooms and live events are not durable across restart. |
| TLS/domain/DNS failure | Validate binding, certificates, ownership and DNS records/caches. Source remains fenced while replacement owns traffic. Generated hostname can assist authorized diagnosis; changing frontend endpoint requires rebuild. |
| Release incompatible with schema | Stop rollback; choose forward compatible code or a separately reviewed migration strategy protecting all writes. No automatic Alembic downgrade. |
| Accidental Azure config changes | Compare desired template and secure configuration inventory; review unrelated resource settings before reapplying. Do not blindly adopt foreign resources or restore obsolete secret exports. |
| Subscription unavailable | Use independent authorized subscription and team-controlled registry/Neon/R2 access; deploy same compatible digest and follow cutover fencing. Availability/credits cannot be assumed transferable. |

Generate an offline rollback plan (**NOT EXECUTED**):

```powershell
.\deploy\azure\rollback.ps1 -PreviousImage $previousImageDigest -SchemaCompatibility confirmed -BackendIdentifier $backendIdentifier
```

If data corruption independently requires restore, use a separate incident plan: protect current
writes, identify recovery point and RPO/RTO, restore to an isolated destination, reconcile post-backup
records/objects and obtain approval. A hosting rollback never implicitly authorizes that operation.
