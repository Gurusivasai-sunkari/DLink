from functools import lru_cache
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

    # Database (provider-independent PostgreSQL)
    database_url: str = ""
    direct_url: str = ""
    db_pool_size: int = 5
    db_max_overflow: int = 10

    # JWT
    jwt_secret: str = ""
    jwt_expires_minutes: int = 10080

    # Google OAuth (@srmapu.edu.in only)
    google_client_id: str = ""
    allowed_email_domain: str = "srmapu.edu.in"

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
    s3_bucket_name: str = "dlink-media"
    s3_public_url: str = ""
    media_max_daily_uploads: int = 50
    media_max_user_bytes: int = 262_144_000

    # Future Video Streaming (disabled in V1)
    video_stream_provider: str = "none"
    video_stream_enabled: bool = False


@lru_cache
def get_settings() -> Settings:
    return Settings()
