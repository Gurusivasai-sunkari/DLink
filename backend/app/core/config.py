from functools import lru_cache
from ipaddress import ip_network

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        hide_input_in_errors=True,
    )

    port: int = 4000
    environment: str = "development"
    frontend_url: str = "http://localhost:5173"
    trust_proxy_headers: bool = False
    trusted_proxy_hops: int = 1
    trusted_proxy_cidrs: str = ""  # Explicit direct peers; empty trusts no forwarded addresses.

    # Database (provider-independent PostgreSQL)
    database_url: str = ""
    direct_url: str = ""
    db_pool_size: int = 5
    db_max_overflow: int = 10

    # JWT
    jwt_secret: str = ""
    jwt_expires_minutes: int = 1440
    # Legacy transition flag: keep False while pre-FINAL-SEC-01 tokens without tv/sid may exist.
    # Set REQUIRE_SESSION_CLAIMS=true after a clean launch to reject tokens missing tv or sid.
    require_session_claims: bool = False

    # Google OAuth (any verified Google account)
    google_client_id: str = ""
    allowed_email_domain: str = "srmap.edu.in"

    # Super Admin Bootstrap
    super_admin_reg_no: str = "DLINK-SUPER-001"
    super_admin_initial_password: str = ""
    super_admin_email: str = ""

    # Provider-independent Media Storage
    media_storage_provider: str = "none"
    s3_endpoint_url: str = ""
    s3_region: str = "auto"
    s3_access_key_id: str = ""
    s3_secret_access_key: str = ""
    s3_public_bucket_name: str = ""
    s3_private_bucket_name: str = ""
    # Legacy single-bucket fallback (only for public bucket if S3_PUBLIC_BUCKET_NAME is unset)
    s3_bucket_name: str = ""
    s3_public_url: str = ""
    media_max_daily_uploads: int = 50
    media_max_user_bytes: int = 262_144_000
    image_processing_concurrency: int = 1
    image_processing_max_queue: int = 2
    image_processing_acquire_timeout_seconds: float = 5.0

    # Future Video Streaming (disabled in V1)
    video_stream_provider: str = "none"
    video_stream_enabled: bool = False

    # Redis & Distributed Coordination (optional for single-instance dev; required for multi-instance)
    redis_enabled: bool = False
    redis_url: str = ""
    redis_key_prefix: str = ""
    redis_connect_timeout_seconds: float = 2.0
    redis_operation_timeout_seconds: float = 1.5
    realtime_manager: str = "memory"  # "memory" | "redis"
    rate_limit_backend: str = "memory"  # "memory" | "redis"
    rate_limit_auth_max: int = 20
    rate_limit_auth_window_seconds: int = 900
    rate_limit_auth_backoff_base_seconds: int = 15
    rate_limit_auth_backoff_max_seconds: int = 900
    rate_limit_public_max: int = 120
    rate_limit_public_window_seconds: int = 60
    rate_limit_write_max: int = 20
    rate_limit_write_window_seconds: int = 60
    rate_limit_report_max: int = 15
    rate_limit_report_window_seconds: int = 900
    rate_limit_upload_max: int = 30
    rate_limit_upload_window_seconds: int = 900
    multi_instance_mode: bool = False
    socketio_max_connections: int = 0  # 0 = unlimited; set e.g. 600 per instance in prod
    # Empty = auto: production/multi-instance defaults to "websocket" (two-worker polling fails
    # without worker-level sticky routing); single-worker dev/test allows "websocket,polling".
    socketio_transports: str = ""

    @property
    def effective_socketio_transports(self) -> list[str]:
        raw = self.socketio_transports.strip()
        if not raw:
            raw = "websocket" if (self.is_production or self.multi_instance_mode) else "websocket,polling"
        parsed = [t.strip().lower() for t in raw.split(",") if t.strip().lower() in ("websocket", "polling")]
        return parsed or ["websocket"]
    auth_revalidate_interval_seconds: int = 120
    # 0 = disabled (default); set e.g. 240 in production so dormant idle sockets
    # disconnect before Neon's 5-minute scale-to-zero inactivity window.
    auth_idle_disconnect_seconds: int = 0

    @property
    def is_production(self) -> bool:
        # Fail-safe: anything other than development/test is treated as production.
        return self.environment.strip().lower() not in ("development", "test")

    @property
    def effective_redis_prefix(self) -> str:
        prefix = self.redis_key_prefix.strip()
        if prefix:
            return prefix
        env = self.environment.strip().lower() or "development"
        return f"dlink:{env}"

    @model_validator(mode="after")
    def _validate_security(self):
        for cidr in self.trusted_proxy_cidrs.split(","):
            if cidr.strip() and ip_network(cidr.strip(), strict=False).prefixlen == 0:
                raise ValueError("Unrestricted trusted proxy networks are prohibited.")
        if self.trusted_proxy_hops < 1:
            raise ValueError("TRUSTED_PROXY_HOPS must be positive.")
        origin = self.frontend_url.strip().rstrip("/")
        if origin == "*" or not origin.startswith(("http://", "https://")):
            raise ValueError("FRONTEND_URL must be an explicit http(s) origin, not '*'.")
        self.frontend_url = origin

        rt_mgr = self.realtime_manager.strip().lower()
        if rt_mgr not in ("memory", "redis"):
            raise ValueError("REALTIME_MANAGER must be 'memory' or 'redis'.")
        self.realtime_manager = rt_mgr

        rl_backend = self.rate_limit_backend.strip().lower()
        if rl_backend not in ("memory", "redis"):
            raise ValueError("RATE_LIMIT_BACKEND must be 'memory' or 'redis'.")
        self.rate_limit_backend = rl_backend

        if self.multi_instance_mode:
            if not self.redis_enabled or not self.redis_url.strip():
                raise ValueError(
                    "MULTI_INSTANCE_MODE=true requires REDIS_ENABLED=true and REDIS_URL."
                )
            if self.realtime_manager != "redis" or self.rate_limit_backend != "redis":
                raise ValueError(
                    "MULTI_INSTANCE_MODE=true requires REALTIME_MANAGER=redis and RATE_LIMIT_BACKEND=redis."
                )

        if (self.realtime_manager == "redis" or self.rate_limit_backend == "redis") and (
            not self.redis_enabled or not self.redis_url.strip()
        ):
            raise ValueError(
                "REALTIME_MANAGER=redis or RATE_LIMIT_BACKEND=redis requires REDIS_ENABLED=true and REDIS_URL."
            )

        if self.is_production:
            if len(self.jwt_secret.strip()) < 32:
                raise ValueError("JWT_SECRET must be at least 32 characters in production.")
            if not origin.startswith("https://"):
                raise ValueError("FRONTEND_URL must use https in production.")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
