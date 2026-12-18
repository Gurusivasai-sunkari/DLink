from functools import lru_cache

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    port: int = 4000
    environment: str = "development"
    frontend_url: str = "http://localhost:5173"
    trust_proxy_headers: bool = False
    trusted_proxy_hops: int = 1

    # Database (provider-independent PostgreSQL)
    database_url: str = ""
    direct_url: str = ""
    db_pool_size: int = 5
    db_max_overflow: int = 10

    # JWT
    jwt_secret: str = ""
    jwt_expires_minutes: int = 1440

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

    @property
    def is_production(self) -> bool:
        # Fail-safe: anything other than development/test is treated as production.
        return self.environment.strip().lower() not in ("development", "test")

    @model_validator(mode="after")
    def _validate_security(self):
        origin = self.frontend_url.strip().rstrip("/")
        if origin == "*" or not origin.startswith(("http://", "https://")):
            raise ValueError("FRONTEND_URL must be an explicit http(s) origin, not '*'.")
        self.frontend_url = origin

        if self.super_admin_initial_password and len(self.super_admin_initial_password) < 10:
            raise ValueError("SUPER_ADMIN_INITIAL_PASSWORD must be at least 10 characters.")

        if self.is_production:
            if len(self.jwt_secret.strip()) < 32:
                raise ValueError("JWT_SECRET must be at least 32 characters in production.")
            if not origin.startswith("https://"):
                raise ValueError("FRONTEND_URL must use https in production.")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()