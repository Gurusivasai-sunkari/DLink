from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import datetime
from typing import Literal

MediaVisibility = Literal["public", "private"]


@dataclass
class StorageObjectMetadata:
    object_key: str
    content_length: int
    content_type: str | None = None
    etag: str | None = None
    header_bytes: bytes | None = None


@dataclass
class PresignedUploadResult:
    upload_url: str
    object_key: str
    expires_at: datetime
    required_headers: dict[str, str]


class StorageNotConfiguredError(RuntimeError):
    pass


class MediaStorageProvider(ABC):
    """Provider-independent media storage interface (R2, S3, GCS, Cloudinary, Supabase)."""

    @property
    @abstractmethod
    def provider_name(self) -> str: ...

    @abstractmethod
    def is_configured(self) -> bool: ...

    @abstractmethod
    def upload(self, object_key: str, data: bytes, mime_type: str) -> str: ...

    def upload_with_cache(
        self,
        object_key: str,
        data: bytes,
        mime_type: str,
        *,
        cache_control: str | None = None,
    ) -> str:
        """Upload an object with optional Cache-Control metadata (falls back to upload)."""
        return self.upload(object_key, data, mime_type)

    @abstractmethod
    def create_presigned_upload_url(
        self,
        object_key: str,
        mime_type: str,
        size_bytes: int,
        expires_in_seconds: int = 300,
    ) -> PresignedUploadResult: ...

    @abstractmethod
    def get_metadata(self, object_key: str) -> StorageObjectMetadata | None: ...

    @abstractmethod
    def download_bytes(self, object_key: str, max_bytes: int) -> bytes: ...

    @abstractmethod
    def delete(self, object_key: str) -> None: ...

    def delete_many(self, object_keys: list[str]) -> list[str]:
        """Delete multiple keys and return the list of keys that failed to delete."""
        failed: list[str] = []
        for key in dict.fromkeys(object_keys):
            try:
                self.delete(key)
            except Exception:
                failed.append(key)
        return failed

    @abstractmethod
    def generate_access_url(self, object_key: str, expires_in_seconds: int = 3600) -> str: ...


class VideoStreamingProvider(ABC):
    """Future provider-independent video streaming interface (Stream, MediaConvert, Cloudinary)."""

    @property
    @abstractmethod
    def provider_name(self) -> str: ...

    @abstractmethod
    def is_configured(self) -> bool: ...

    @abstractmethod
    def create_direct_upload(self, max_duration_seconds: int = 180) -> dict[str, str]: ...

    @abstractmethod
    def get_playback_info(self, video_uid: str) -> dict[str, str]: ...

    @abstractmethod
    def delete_video(self, video_uid: str) -> None: ...
