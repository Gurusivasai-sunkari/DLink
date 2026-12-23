# Configuration inventory

Generated from Settings declarations without importing the application or reading environment files.
A permanent; B secret; C hosting environment; D performance; E optional; F migration only; G local only.
Source defaults describe code, not approved production values. Names are case-sensitive in toolkit input.

| Name | Category | Type | Source default |
|---|---|---|---|
| PORT | C | int | `4000` |
| ENVIRONMENT | C | str | `development` |
| FRONTEND_URL | C | str | `http://localhost:5173` |
| TRUST_PROXY_HEADERS | C | bool | `False` |
| TRUSTED_PROXY_HOPS | C | int | `1` |
| TRUSTED_PROXY_CIDRS | C | str | `` |
| DATABASE_URL | B | str | `[REDACTED/NOT READ]` |
| DIRECT_URL | F | str | `[REDACTED/NOT READ]` |
| DB_POOL_SIZE | D | int | `5` |
| DB_MAX_OVERFLOW | D | int | `10` |
| JWT_SECRET | B | str | `[REDACTED/NOT READ]` |
| JWT_EXPIRES_MINUTES | A | int | `1440` |
| REQUIRE_SESSION_CLAIMS | A | bool | `False` |
| GOOGLE_CLIENT_ID | A | str | `` |
| ALLOWED_EMAIL_DOMAIN | E | str | `srmap.edu.in` |
| SUPER_ADMIN_REG_NO | E | str | `DLINK-SUPER-001` |
| SUPER_ADMIN_INITIAL_PASSWORD | B | str | `[REDACTED/NOT READ]` |
| SUPER_ADMIN_EMAIL | E | str | `` |
| MEDIA_STORAGE_PROVIDER | A | str | `none` |
| S3_ENDPOINT_URL | C | str | `` |
| S3_REGION | C | str | `auto` |
| S3_ACCESS_KEY_ID | B | str | `[REDACTED/NOT READ]` |
| S3_SECRET_ACCESS_KEY | B | str | `[REDACTED/NOT READ]` |
| S3_PUBLIC_BUCKET_NAME | C | str | `` |
| S3_PRIVATE_BUCKET_NAME | C | str | `` |
| S3_BUCKET_NAME | E | str | `` |
| S3_PUBLIC_URL | C | str | `` |
| MEDIA_MAX_DAILY_UPLOADS | D | int | `50` |
| MEDIA_MAX_USER_BYTES | D | int | `262144000` |
| IMAGE_PROCESSING_CONCURRENCY | D | int | `1` |
| IMAGE_PROCESSING_MAX_QUEUE | D | int | `2` |
| IMAGE_PROCESSING_ACQUIRE_TIMEOUT_SECONDS | D | float | `5.0` |
| VIDEO_STREAM_PROVIDER | E | str | `none` |
| VIDEO_STREAM_ENABLED | E | bool | `False` |
| REDIS_ENABLED | E | bool | `False` |
| REDIS_URL | B | str | `[REDACTED/NOT READ]` |
| REDIS_KEY_PREFIX | E | str | `` |
| REDIS_CONNECT_TIMEOUT_SECONDS | D | float | `2.0` |
| REDIS_OPERATION_TIMEOUT_SECONDS | D | float | `1.5` |
| REALTIME_MANAGER | E | str | `memory` |
| RATE_LIMIT_BACKEND | E | str | `memory` |
| MULTI_INSTANCE_MODE | E | bool | `False` |
| SOCKETIO_MAX_CONNECTIONS | D | int | `0` |
| AUTH_REVALIDATE_INTERVAL_SECONDS | D | int | `120` |

Additional Docker-only D settings: `UVICORN_LIMIT_CONCURRENCY`, `UVICORN_BACKLOG`.
Azure-only C settings: `WEBSITES_PORT`, `WEBSITES_CONTAINER_START_TIME_LIMIT`,
`WEBSITES_ENABLE_APP_SERVICE_STORAGE`, `WEBSITE_WARMUP_PATH`, `WEBSITE_WARMUP_STATUSES`,
`DOCKER_REGISTRY_SERVER_URL`, `DOCKER_REGISTRY_SERVER_USERNAME`, `DOCKER_REGISTRY_SERVER_PASSWORD` (last two are B).
Frontend G/local: Vite development server and `VITE_ENABLE_DEMO_MODE`; never enable demo mode in production.
Frontend C/build: `VITE_API_URL`, `VITE_GOOGLE_CLIENT_ID`, `VITE_MEDIA_HOSTS`; D/build: `VITE_API_TIMEOUT_MS`.
No runtime DIRECT_URL or bootstrap credentials are accepted. S3_BUCKET_NAME legacy fallback is excluded.
Redis-only settings are inventory items, not requirements for this Redis-disabled deployment.
