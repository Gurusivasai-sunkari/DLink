# Hosting architecture

Cloudflare Pages → HTTPS Azure App Service Linux → external Neon PostgreSQL Singapore.
Browser and backend use existing public/private Cloudflare R2 buckets. Socket.IO shares the
single Uvicorn process. No Redis or Azure database/storage/registry/monitoring service is provisioned.

The template creates exactly one Linux Basic B2 plan (2 cores, 3.5 GB RAM) and one container app.
Capacity is fixed at one; per-site and elastic scaling are disabled. This is a deployment constraint,
not an Azure Policy: an authorized portal operator can still change capacity. Restrict RBAC,
review inventory regularly and never add autoscale resources. Infrastructure replacement can briefly
allocate two plans and incur two sets of charges, even while only one app serves users.

Classic custom containers are deliberately selected: `linuxFxVersion=DOCKER|<digest>`, registry
app settings and `WEBSITES_PORT=8080`. `PORT=8080` independently reaches the existing Docker CMD.
The newer sidecar model uses `linuxFxVersion=sitecontainers` with `targetPort`, and ignores classic
registry/port app settings. No sidecar resources or conversion commands are mixed into this toolkit.
Sidecars are Microsoft's newer extensibility model; classic remains documented and supports this
unchanged single-container Dockerfile. [Microsoft configuration comparison](https://learn.microsoft.com/en-us/azure/app-service/configure-sidecar)
and [classic container configuration](https://learn.microsoft.com/en-us/azure/app-service/configure-custom-container).

Resource API version `2025-03-01` is documented for
[sites](https://learn.microsoft.com/en-us/azure/templates/microsoft.web/2025-03-01/sites) and
[plans](https://learn.microsoft.com/en-us/azure/templates/microsoft.web/2025-03-01/serverfarms).
The selection is a supported stable version, not a claim that it is the latest. ARM deployment
submission uses `Microsoft.Resources/deployments` API `2022-09-01`.
Documentation was consulted 2026-12-23. Bicep 0.50.24 compiled and linted the template without
diagnostics in FINAL-05C.2B. Service-side acceptance, B2 capacity, tenant offers and Linux container
behavior still require Azure verification; compiler success cannot establish cloud availability.

Always On, HTTPS-only, minimum TLS 1.2 (main and SCM), disabled FTP and readiness checking are
declarative. Startup gets a bounded 600-second allowance and requires readiness 200 for warmup.
The Docker command is preserved, including one worker and ten-second graceful shutdown.
Linux WebSockets are always enabled; a Windows-only `webSocketsEnabled` setting adds no protection.
[Linux FAQ](https://learn.microsoft.com/en-us/azure/app-service/faq-app-service-linux).
Socket path is `/socket.io/`; browser derives its base from `VITE_API_URL`, uses websocket/polling
and bearer-token auth. CORS is enforced by the app, not a second Azure CORS configuration.

Container filesystem/home are not used for durable application records. Platform HTTP, detailed
error and request tracing logs are disabled. Application stdout still exists: production source
logs slow/error request metadata; corrected exception paths log fixed categories without SQL or
credential strings. Startup never provisions or prints passwords. No paid log destination is created.
Review retention and access before
enabling optional short-lived filesystem container diagnostics; never enable body/header tracing.

The pool, Uvicorn admission/backlog, image processing and socket capacity values remain explicit
configuration requiring reviewed approval. Health readiness checks database reachability and required
table/column compatibility (and Redis when configured). It does not prove admin availability, OAuth,
R2 or realtime delivery. See FINAL-05C.3 for local evidence and cloud verification still required.
