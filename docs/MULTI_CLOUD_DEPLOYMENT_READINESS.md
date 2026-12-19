# DLink — Multi-Cloud Deployment Readiness (Cloud Run, Azure Container Apps, Render)

This document defines the shared container, environment-variable, security, and isolation contract for deploying the DLink FastAPI + Socket.IO backend across **Google Cloud Run**, **Microsoft Azure Container Apps**, and **Render Web Service** without provider lock-in.

> **Architecture preserved:** React + Vite (Cloudflare Pages) → FastAPI + Socket.IO (`backend/Dockerfile`, 1 Uvicorn worker) → Neon PostgreSQL (Singapore) + Cloudflare R2 (public/private buckets).

---

## 1. Shared Environment-Variable Contract

All three platforms run the same `backend/Dockerfile` image (`--workers 1 --no-proxy-headers --timeout-graceful-shutdown 10`, binding `0.0.0.0:${PORT:-8080}`).

### Public / Non-Secret Runtime Variables

| Variable | Staging Value | Production Value | Notes |
| --- | --- | --- | --- |
| `ENVIRONMENT` | `staging` | `production` | Both enable prod security headers & disable `/docs` |
| `FRONTEND_URL` | `https://<staging-pages-url>` | `https://<prod-pages-url>` | Exact HTTPS origin for HTTP CORS & Socket.IO |
| `TRUST_PROXY_HEADERS` | `true` | `true` | Defaults to `false` in `config.py`; set `true` only behind trusted edge proxy |
| `TRUSTED_PROXY_HOPS` | `1` | `1` (or `2` if Cloudflare proxy added) | Number of trusted rightmost `X-Forwarded-For` hops |
| `DB_POOL_SIZE` | `3` | `3` (tune up only if DB tier allows) | Conservative Neon pooler setting |
| `DB_MAX_OVERFLOW` | `5` | `5` | Max burst connections = `pool_size + max_overflow` |
| `JWT_EXPIRES_MINUTES` | `1440` | `1440` | 24h token lifetime |
| `GOOGLE_CLIENT_ID` | `<staging-google-client-id>` | `<prod-google-client-id>` | Separate OAuth Web Client IDs recommended |
| `SUPER_ADMIN_REG_NO` | `DLINK-SUPER-001` | `DLINK-SUPER-001` | Bootstrap identifier |
| `SUPER_ADMIN_EMAIL` | `<staging-admin-email>` | `<prod-admin-email>` | Non-secret admin contact |
| `MEDIA_STORAGE_PROVIDER` | `s3_compatible` | `s3_compatible` | Use `none` only for smoke tests without uploads |
| `S3_ENDPOINT_URL` | `https://<account>.r2.cloudflarestorage.com` | `https://<account>.r2.cloudflarestorage.com` | Cloudflare R2 S3 endpoint |
| `S3_REGION` | `auto` | `auto` | R2 region |
| `S3_PUBLIC_BUCKET_NAME` | `dlink-staging-media-public` | `dlink-prod-media-public` | Isolated per environment |
| `S3_PRIVATE_BUCKET_NAME` | `dlink-staging-media-private` | `dlink-prod-media-private` | Isolated per environment |
| `S3_PUBLIC_URL` | `https://<staging-r2-public-domain>` | `https://<prod-r2-public-domain>` | Public CDN/bucket URL |
| `IMAGE_PROCESSING_CONCURRENCY` | `1` | `1` | Bounded Pillow memory usage |
| `IMAGE_PROCESSING_MAX_QUEUE` | `2` | `2` | Rejects overload cleanly |
| `IMAGE_PROCESSING_ACQUIRE_TIMEOUT_SECONDS` | `5.0` | `5.0` | Queue wait timeout |
| `VIDEO_STREAM_PROVIDER` | `none` | `none` | Disabled in V1 |
| `VIDEO_STREAM_ENABLED` | `false` | `false` | Disabled in V1 |

> **Auth Note:** `backend/app/core/config.py` defines `allowed_email_domain: str = "srmap.edu.in"`, which is **not enforced** by any route or Google auth verifier. Do **not** set `ALLOWED_EMAIL_DOMAIN` as a mandatory restriction; Google sign-in accepts any verified Google account.

### Secret Variables (Never Commit, Never Bake Into Image)

| Secret | Staging | Production | Storage Mechanism |
| --- | --- | --- | --- |
| `DATABASE_URL` | Neon `staging` branch `-pooler` URL | Neon `main` `-pooler` URL | GCP Secret Manager / Azure Key Vault / Render Secret |
| `DIRECT_URL` | Neon `staging` branch direct URL | Neon `main` direct URL | Used offline/CI for `alembic upgrade head` |
| `JWT_SECRET` | Random `>=32` chars (staging-only) | Random `>=32` chars (prod-only) | Separate per environment |
| `SUPER_ADMIN_INITIAL_PASSWORD` | Staging-only `>=10` chars | Prod-only `>=10` chars | Bootstrap on empty DB only |
| `S3_ACCESS_KEY_ID` | Staging R2 scoped key | Prod R2 scoped key | Scoped to respective buckets |
| `S3_SECRET_ACCESS_KEY` | Staging R2 scoped secret | Prod R2 scoped secret | Scoped to respective buckets |

---

## 2. Trusted Proxy Configuration by Provider

`backend/app/core/config.py` keeps `TRUST_PROXY_HEADERS=false` by default, and `backend/Dockerfile` runs Uvicorn with `--no-proxy-headers` so Uvicorn never blindly trusts arbitrary `X-Forwarded-*` headers. Client IP extraction for rate limiting in `backend/app/middleware/rate_limit.py` reads `X-Forwarded-For` **from the right** by `TRUSTED_PROXY_HOPS`.

| Provider | Ingress Proxy | `TRUST_PROXY_HEADERS` | `TRUSTED_PROXY_HOPS` | If Cloudflare Proxy (Orange Cloud) Added |
| --- | --- | --- | --- | --- |
| **Google Cloud Run** | Google Front End (GFE) | `true` | `1` | `2` |
| **Azure Container Apps** | ACA Envoy Ingress | `true` | `1` | `2` (or `2` with Azure Front Door) |
| **Render** | Render Edge Proxy | `true` | `1` | `2` |

---

## 3. Provider Secret Integration

- **Google Cloud Run (`deploy/cloud-run/cloudrun-staging.yaml`)**:
  - Store secrets in **GCP Secret Manager** (`gcloud secrets create ...`).
  - Grant the Cloud Run runtime service account `roles/secretmanager.secretAccessor`.
  - Reference via `--set-secrets` or `secretKeyRef` in the YAML manifest.
- **Azure Container Apps (`deploy/azure-container-apps/containerapp-staging.yaml`)**:
  - Create a **User-Assigned Managed Identity** and grant it `Key Vault Secrets User` on **Azure Key Vault** + `AcrPull` on Azure Container Registry.
  - Reference secrets via `keyVaultUrl` + `identity` in `configuration.secrets`, then bind via `secretRef` in container `env`.
- **Render (`render.yaml`)**:
  - Variables marked `sync: false` are entered in the **Render Dashboard** (or an Environment Group) as encrypted secrets and never committed to `render.yaml`.

---

## 4. Provider Comparison (Singapore Region)

> **Workload distinction:** **8,000 registered users** does **not** equal **1,000 concurrent connections**. In a campus app, 8,000 registered users typically produce ~50–250 concurrent connections during normal hours and potentially ~500–1,000 concurrent connections during peak campus events (e.g., exam results or live announcements). Note also that scaling beyond **1 instance** for Socket.IO requires adding Redis (excluded in Stage 2) and session affinity; a single `1 vCPU / 1–2 GiB` FastAPI + Socket.IO instance can hold ~1,000 mostly-idle WebSocket connections in memory/event-loop, provided DB queries stay fast and CPU-heavy image uploads are bounded.

| Dimension | Google Cloud Run (`asia-southeast1`) | Azure Container Apps (`southeastasia`) | Render Web Service (`singapore`) |
| --- | --- | --- | --- |
| **Singapore Region & Neon Latency** | `asia-southeast1` (Tier 2). Sub-5 ms to Neon Singapore (`aws-ap-southeast-1`) | `southeastasia` (3 AZs). Sub-5 ms to Neon Singapore | `singapore` (must be set at creation). Sub-5 ms to Neon Singapore |
| **Deployment Complexity** | Low–Medium (`gcloud run deploy --source .` or YAML) | Medium (ACA Environment + ACR + Key Vault + Managed Identity) | Lowest (`render.yaml` Git auto-deploy) |
| **Docker Support** | Native (Cloud Build / Artifact Registry) | Native (ACR / GHCR / Docker Hub) | Native (`runtime: docker` in `render.yaml`) |
| **WebSocket Reliability** | Native, **3600s max request timeout** (clients must auto-reconnect hourly) | Native via Envoy HTTP ingress; no 60m hard cap, drops on revision/scale | Native; no hard duration cap, drops on deploy/restart |
| **Autoscaling** | Fast horizontal scale-out; best-effort session affinity | KEDA-based HTTP/CPU/memory scaling | Manual or CPU/memory autoscaling (Standard+ plans) |
| **Min Always-On Cost** | **~$15–$55/mo** depending on CPU allocation mode (always-on `minScale=1` 1 vCPU / 1 GiB in Tier 2 `asia-southeast1`; active-only billing reduces idle CPU if no WS pinned). Verify with GCP Pricing Calculator | **~$25–$45/mo** estimate for `minReplicas=1` (`1.0 vCPU / 2.0 GiB` Consumption plan; active vs idle vCPU/memory rates apply). Verify with Azure Pricing Calculator | **$7/mo** Starter (0.5 vCPU / 512 MB, staging only) or **$25/mo** Standard (1 vCPU / 2 GB, production minimum). Free tier ($0) sleeps and is unsuitable for prod |
| **Est. Cost @ 1,000 Concurrent Connections** | **~$50–$90/mo** (1–2 instances active continuously while WS connections are open + request/egress charges; Tier 2 `asia-southeast1` rates) | **~$45–$90/mo** (1–2 replicas in active billing state while WS connections are open; first 2M HTTP handshakes free) | **$25/mo** (1× Standard 1 vCPU / 2 GB) to **$50/mo** (2× Standard, requires Redis if >1 instance) |
| **Logging & Monitoring** | Cloud Logging + Cloud Monitoring built-in | Log Analytics + Azure Monitor built-in | Built-in log stream (short retention on Starter; external drain for long-term) |
| **Secret Management** | GCP Secret Manager (native) | Azure Key Vault + Managed Identity (native) | Render Dashboard env vars / Env Groups |
| **Deployment Rollback** | Instant traffic-split / revision rollback | Instant revision rollback | One-click redeploy of previous commit/image |
| **Operational Complexity** | Low–Medium | Medium–High (most IAM/infra plumbing) | Lowest |

*Pricing notes: Exact cloud bills depend on active vs. idle WebSocket duty cycle, outbound network egress, and regional Tier 2/Azure consumption rates. Use the official GCP and Azure Pricing Calculators before final provider selection.*
