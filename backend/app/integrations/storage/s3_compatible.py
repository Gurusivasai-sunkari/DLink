import hashlib
import threading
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

_MAX_CACHED_S3_CLIENTS = 8
_CLIENT_CACHE_LOCK = threading.Lock()
_S3_CLIENT_CACHE: dict[tuple[str, str, str, str, str], object] = {}
_S3_CLIENT_INIT_COUNT = 0


def close_s3_clients() -> None:
    """Close and clear all process-local cached S3 clients (e.g. on app shutdown or test reset)."""
    with _CLIENT_CACHE_LOCK:
        clients = list(_S3_CLIENT_CACHE.values())
        _S3_CLIENT_CACHE.clear()
    for client in clients:
        close_fn = getattr(client, "close", None)
        if callable(close_fn):
            try:
                close_fn()
            except Exception:
                pass


def get_s3_client_init_count() -> int:
    """Return total S3 client constructions in this process (for diagnostics/tests)."""
    with _CLIENT_CACHE_LOCK:
        return _S3_CLIENT_INIT_COUNT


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
        global _S3_CLIENT_INIT_COUNT
        s = get_settings()
        bucket = self._resolve_bucket_name()
        if not self.is_configured() or not bucket:
            raise StorageNotConfiguredError(
                f"Media storage provider ({self.visibility}) is not configured "
                "(set MEDIA_STORAGE_PROVIDER=s3_compatible and S3_* env vars)."
            )
        endpoint_url = s.s3_endpoint_url.strip() or ""
        region_name = s.s3_region.strip() or "auto"
        access_key = s.s3_access_key_id.strip()
        secret_key = s.s3_secret_access_key.strip()
        cred_digest = hashlib.sha256(f"{access_key}:{secret_key}".encode("utf-8")).hexdigest()
        cache_key = (self.visibility, endpoint_url, region_name, bucket, cred_digest)

        with _CLIENT_CACHE_LOCK:
            client = _S3_CLIENT_CACHE.get(cache_key)
            if client is None:
                if len(_S3_CLIENT_CACHE) >= _MAX_CACHED_S3_CLIENTS:
                    oldest_key = next(iter(_S3_CLIENT_CACHE))
                    old_client = _S3_CLIENT_CACHE.pop(oldest_key)
                    close_fn = getattr(old_client, "close", None)
                    if callable(close_fn):
                        try:
                            close_fn()
                        except Exception:
                            pass
                session = boto3.session.Session()
                client = session.client(
                    "s3",
                    endpoint_url=endpoint_url or None,
                    region_name=region_name,
                    aws_access_key_id=access_key,
                    aws_secret_access_key=secret_key,
                    config=Config(
                        signature_version="s3v4",
                        max_pool_connections=32,
                        connect_timeout=5,
                        read_timeout=15,
                    ),
                )
                _S3_CLIENT_CACHE[cache_key] = client
                _S3_CLIENT_INIT_COUNT += 1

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
        except ClientError as exc:
            response = exc.response
            code = str(response.get("Error", {}).get("Code", ""))
            http_status = response.get("ResponseMetadata", {}).get("HTTPStatusCode")
            if code in {"NoSuchKey", "NotFound", "404"} or (not code and http_status == 404):
                return None
            # Outage/access/configuration failures are not evidence that an object is absent.
            # Preserve the typed error for the fixed, retryable application 503 handler.
            raise

    def download_bytes(self, object_key: str, max_bytes: int) -> bytes:
        client, bucket, _ = self._client_and_bucket()
        obj = client.get_object(Bucket=bucket, Key=object_key, Range=f"bytes=0-{max(0, max_bytes - 1)}")
        return obj["Body"].read(max_bytes)

    def delete(self, object_key: str) -> None:
        client, bucket, _ = self._client_and_bucket()
        client.delete_object(Bucket=bucket, Key=object_key)

    def delete_many(self, object_keys: list[str]) -> list[str]:
        unique_keys = [k for k in dict.fromkeys(object_keys) if k]
        if not unique_keys:
            return []
        client, bucket, _ = self._client_and_bucket()
        failed: list[str] = []
        for i in range(0, len(unique_keys), 1000):
            chunk = unique_keys[i : i + 1000]
            try:
                resp = client.delete_objects(
                    Bucket=bucket,
                    Delete={"Objects": [{"Key": k} for k in chunk], "Quiet": False},
                )
                for err in resp.get("Errors", []) or []:
                    k = err.get("Key")
                    if isinstance(k, str) and k:
                        failed.append(k)
            except Exception:
                failed.extend(chunk)
        return failed

    def generate_access_url(self, object_key: str, expires_in_seconds: int = 3600) -> str:
        client, bucket, public_url = self._client_and_bucket()
        if public_url:
            return f"{public_url}/{object_key}"
        return client.generate_presigned_url(
            ClientMethod="get_object",
            Params={"Bucket": bucket, "Key": object_key},
            ExpiresIn=expires_in_seconds,
        )
