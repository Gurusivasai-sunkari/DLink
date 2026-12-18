from datetime import datetime, timedelta, timezone

import boto3
from botocore.client import Config
from botocore.exceptions import ClientError

from app.core.config import get_settings
from app.integrations.storage.base import (
    MediaStorageProvider,
    MediaVisibility,
    PresignedUploadResult,
    StorageNotConfiguredError,
    StorageObjectMetadata,
)


class S3CompatibleStorageProvider(MediaStorageProvider):
    """S3-compatible adapter supporting Cloudflare R2, AWS S3, or MinIO."""

    def __init__(self, visibility: MediaVisibility = "public") -> None:
        self.visibility: MediaVisibility = visibility

    @property
    def provider_name(self) -> str:
        return "s3_compatible"

    def _resolve_bucket_name(self) -> str:
        s = get_settings()
        if self.visibility == "private":
            # Never fall back to the public bucket for private media.
            return str(getattr(s, "s3_private_bucket_name", "") or "").strip()
        pub = str(getattr(s, "s3_public_bucket_name", "") or "").strip()
        legacy = str(getattr(s, "s3_bucket_name", "") or "").strip()
        return pub or legacy

    def is_configured(self) -> bool:
        s = get_settings()
        has_endpoint_or_aws_region = bool(s.s3_endpoint_url.strip()) or (
            bool(s.s3_region.strip()) and s.s3_region.strip().lower() != "auto"
        )
        return (
            s.media_storage_provider == "s3_compatible"
            and has_endpoint_or_aws_region
            and bool(s.s3_access_key_id.strip())
            and bool(s.s3_secret_access_key.strip())
            and bool(self._resolve_bucket_name())
        )

    def _client_and_bucket(self):
        s = get_settings()
        bucket = self._resolve_bucket_name()
        if not self.is_configured() or not bucket:
            raise StorageNotConfiguredError(
                f"Media storage provider ({self.visibility}) is not configured "
                "(set MEDIA_STORAGE_PROVIDER=s3_compatible and S3_* env vars)."
            )
        client = boto3.client(
            "s3",
            endpoint_url=s.s3_endpoint_url.strip() or None,
            region_name=s.s3_region.strip() or "auto",
            aws_access_key_id=s.s3_access_key_id.strip(),
            aws_secret_access_key=s.s3_secret_access_key.strip(),
            config=Config(signature_version="s3v4"),
        )
        public_url = s.s3_public_url.strip().rstrip("/") if self.visibility == "public" else ""
        return client, bucket, public_url

    def upload(
        self,
        object_key: str,
        data: bytes,
        mime_type: str,
    ) -> str:
        return self.upload_with_cache(object_key, data, mime_type)

    def upload_with_cache(
        self,
        object_key: str,
        data: bytes,
        mime_type: str,
        *,
        cache_control: str | None = None,
    ) -> str:
        client, bucket, public_url = self._client_and_bucket()
        put_kwargs: dict[str, object] = {
            "Bucket": bucket,
            "Key": object_key,
            "Body": data,
            "ContentType": mime_type,
        }
        if self.visibility == "private":
            put_kwargs["CacheControl"] = "private, no-store"
        elif cache_control:
            put_kwargs["CacheControl"] = cache_control
        client.put_object(**put_kwargs)
        if public_url:
            return f"{public_url}/{object_key}"
        return self.generate_access_url(object_key, 3600)

    def create_presigned_upload_url(
        self,
        object_key: str,
        mime_type: str,
        size_bytes: int,
        expires_in_seconds: int = 300,
    ) -> PresignedUploadResult:
        client, bucket, _ = self._client_and_bucket()
        url = client.generate_presigned_url(
            ClientMethod="put_object",
            Params={
                "Bucket": bucket,
                "Key": object_key,
                "ContentType": mime_type,
                "ContentLength": size_bytes,
            },
            ExpiresIn=expires_in_seconds,
        )
        return PresignedUploadResult(
            upload_url=url,
            object_key=object_key,
            expires_at=datetime.now(timezone.utc) + timedelta(seconds=expires_in_seconds),
            required_headers={"Content-Type": mime_type},
        )

    def get_metadata(self, object_key: str) -> StorageObjectMetadata | None:
        client, bucket, _ = self._client_and_bucket()
        try:
            head = client.head_object(Bucket=bucket, Key=object_key)
            range_obj = client.get_object(Bucket=bucket, Key=object_key, Range="bytes=0-31")
            header_bytes = range_obj["Body"].read(32)
            return StorageObjectMetadata(
                object_key=object_key,
                content_length=int(head.get("ContentLength", 0)),
                content_type=head.get("ContentType"),
                etag=head.get("ETag"),
                header_bytes=header_bytes,
            )
        except ClientError:
            return None

    def download_bytes(self, object_key: str, max_bytes: int) -> bytes:
        client, bucket, _ = self._client_and_bucket()
        obj = client.get_object(Bucket=bucket, Key=object_key, Range=f"bytes=0-{max(0, max_bytes - 1)}")
        return obj["Body"].read(max_bytes)

    def delete(self, object_key: str) -> None:
        client, bucket, _ = self._client_and_bucket()
        client.delete_object(Bucket=bucket, Key=object_key)

    def generate_access_url(self, object_key: str, expires_in_seconds: int = 3600) -> str:
        client, bucket, public_url = self._client_and_bucket()
        if public_url:
            return f"{public_url}/{object_key}"
        return client.generate_presigned_url(
            ClientMethod="get_object",
            Params={"Bucket": bucket, "Key": object_key},
            ExpiresIn=expires_in_seconds,
        )
