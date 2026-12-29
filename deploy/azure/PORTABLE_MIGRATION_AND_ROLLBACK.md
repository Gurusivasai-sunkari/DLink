# Portable Subscription Migration & Rollback Procedure

This procedure documents how to move the DLink backend between **authorized**
Azure subscriptions while keeping Neon PostgreSQL, Cloudflare R2, and
Cloudflare Pages completely independent.

> Do not assume student credits transfer or promotional offers combine.
> Follow applicable subscription terms. Never run two active backends with
> separate Redis instances against the same production traffic simultaneously.

## Topology Summary

- Compute: Single Azure App Service Linux **Basic B2** (`capacity: 1`, 2 vCPU, 3.5 GiB RAM)
- Region: `indiasouthcentral` (Hyderabad)
- Workers: `UVICORN_WORKERS=2` (or `1` fallback with `uvicornWorkers: "1"`)
- Sidecar: Localhost-only Redis (`127.0.0.1:6379`, `--maxmemory 128mb`, `--maxmemory-policy noeviction`, `--save "" --appendonly no`)
- Database: Neon PostgreSQL Singapore (pooled URL, `DB_POOL_SIZE=6`, `DB_MAX_OVERFLOW=2` per worker; max 16 physical connections across 2 workers)
- Media: Cloudflare R2 (public + private buckets)
- Frontend: Cloudflare Pages

## Forward Migration Steps

1. **Eligibility & Quota Verification**: Confirm Basic B2 Linux quota and region availability in the target subscription (`indiasouthcentral`).
2. **Deploy Target Infrastructure**: Deploy `appservice-sitecontainers.bicep` with the exact pinned container digest (`image`) and verified `redisImage` digest.
3. **Configure Secrets**: Populate all required runtime settings (`DATABASE_URL`, `JWT_SECRET`, Google OAuth credentials, R2 keys, `FRONTEND_URL`, etc.) in the target Web App configuration. Never print or commit secrets.
4. **Verify Startup & Readiness**:
   - Confirm `/api/health/live` returns `200` (database-free).
   - Confirm `/api/health/ready` returns `200` (DB + Redis ready).
   - Confirm `redis` sidecar is bound to `127.0.0.1` only.
5. **Pre-Cutover Verification**:
   - Verify OAuth redirect URIs include the target hostname (or custom API hostname).
   - Verify CORS allows `FRONTEND_URL` exactly.
   - Verify cookie/session token compatibility (`JWT_SECRET` matches so existing student sessions stay valid).
6. **Controlled Cutover & Write Fencing**:
   - Switch Cloudflare Pages / custom API hostname DNS to target backend.
   - Wait for TTL drain and confirm old backend receives no new writes (stop old Web App or set read-only maintenance).
   - Redis is ephemeral (rate limits, feed cache, pub/sub, feed session cursors); it regenerates cleanly on target without data loss.
   - Connected Socket.IO clients automatically reconnect with jittered backoff and resync.
7. **Post-Cutover Cost Check**: Confirm only 1 Basic B2 plan exists, no managed Azure Redis was created, and `elasticScaleEnabled: false`.

## Controlled Rollback Procedure

1. Switch DNS / API hostname back to the previous subscription's Web App.
2. Start the previous Web App (wait for `/api/health/ready` == `200`).
3. Stop the new Web App to prevent split-brain writes or duplicate pub/sub.
4. Database schema and R2 objects remain untouched and compatible.
5. Monitor error rate, WebSocket reconnects, and Neon connection counts for 15 minutes.
