import re
import uuid
from datetime import datetime, timezone

from app.integrations.storage.base import (
    MediaStorageProvider,
    MediaVisibility,
    PresignedUploadResult,
    StorageNotConfiguredError,
    StorageObjectMetadata,
)
from app.integrations.storage.s3_compatible import S3CompatibleStorageProvider

PUBLIC_PURPOSES = {"post_image", "reply_image", "fun_zone", "campus_shot"}
PRIVATE_PURPOSES = {"chat_attachment", "study_note"}
MAX_VIDEO_DURATION_SECONDS = 30.0


def visibility_for_purpose(purpose: str) -> MediaVisibility:
    if purpose in PUBLIC_PURPOSES:
        return "public"
    if purpose in PRIVATE_PURPOSES:
        return "private"
    raise ValueError(f"Unsupported media purpose: {purpose}")


class UnconfiguredStorageProvider(MediaStorageProvider):
    @property
    def provider_name(self) -> str:
        return "none"

    def is_configured(self) -> bool:
        return False

    def upload(self, object_key: str, data: bytes, mime_type: str) -> str:
        raise StorageNotConfiguredError("No media storage provider is configured.")

    def create_presigned_upload_url(
        self,
        object_key: str,
        mime_type: str,
        size_bytes: int,
        expires_in_seconds: int = 300,
    ) -> PresignedUploadResult:
        raise StorageNotConfiguredError("No media storage provider is configured.")

    def get_metadata(self, object_key: str) -> StorageObjectMetadata | None:
        raise StorageNotConfiguredError("No media storage provider is configured.")

    def download_bytes(self, object_key: str, max_bytes: int) -> bytes:
        raise StorageNotConfiguredError("No media storage provider is configured.")

    def delete(self, object_key: str) -> None:
        raise StorageNotConfiguredError("No media storage provider is configured.")

    def generate_access_url(self, object_key: str, expires_in_seconds: int = 3600) -> str:
        raise StorageNotConfiguredError("No media storage provider is configured.")


_s3_public_provider = S3CompatibleStorageProvider("public")
_s3_private_provider = S3CompatibleStorageProvider("private")
_none_provider = UnconfiguredStorageProvider()
_override_public_provider: MediaStorageProvider | None = None
_override_private_provider: MediaStorageProvider | None = None


def get_media_storage(visibility: MediaVisibility = "public") -> MediaStorageProvider:
    if visibility == "private":
        if _override_private_provider is not None:
            return _override_private_provider
        if _s3_private_provider.is_configured():
            return _s3_private_provider
        return _none_provider
    if _override_public_provider is not None:
        return _override_public_provider
    if _s3_public_provider.is_configured():
        return _s3_public_provider
    return _none_provider


def set_media_storage_for_tests(
    provider: MediaStorageProvider | None,
    *,
    private_provider: MediaStorageProvider | None = None,
) -> None:
    global _override_public_provider, _override_private_provider
    _override_public_provider = provider
    _override_private_provider = private_provider if private_provider is not None else provider


ALLOWED_MEDIA_RULES: dict[str, dict[str, object]] = {
    "image/jpeg": {"extensions": ["jpg", "jpeg"], "max_bytes": 8 * 1024 * 1024, "category": "image"},
    "image/png": {"extensions": ["png"], "max_bytes": 8 * 1024 * 1024, "category": "image"},
    "image/webp": {"extensions": ["webp"], "max_bytes": 8 * 1024 * 1024, "category": "image"},
    "image/heic": {"extensions": ["heic", "heif"], "max_bytes": 8 * 1024 * 1024, "category": "image"},
    "image/heif": {"extensions": ["heif", "heic"], "max_bytes": 8 * 1024 * 1024, "category": "image"},
    "application/pdf": {"extensions": ["pdf"], "max_bytes": 15 * 1024 * 1024, "category": "document"},
    "text/markdown": {"extensions": ["md"], "max_bytes": 2 * 1024 * 1024, "category": "document"},
    "text/plain": {"extensions": ["txt"], "max_bytes": 2 * 1024 * 1024, "category": "document"},
}


def generate_object_key(purpose: str, user_id: str, extension: str) -> str:
    """Generate an opaque storage key without embedding any user-identifying data."""
    del user_id  # Retained in signature for caller compatibility; ownership lives in MediaAsset.ownerId.
    safe_purpose = re.sub(r"[^a-z0-9_-]", "", purpose, flags=re.I)
    safe_ext = re.sub(r"[^a-z0-9]", "", extension, flags=re.I).lower()
    return f"uploads/{safe_purpose}/{uuid.uuid4()}.{safe_ext}"


def validate_magic_bytes(data: bytes | None, mime_type: str) -> bool:
    if not data or len(data) < 4:
        return False
    if mime_type == "image/jpeg":
        return data[:3] == b"\xff\xd8\xff"
    if mime_type == "image/png":
        return data[:4] == b"\x89PNG"
    if mime_type == "image/webp":
        return len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    if mime_type in ("image/heic", "image/heif"):
        # ISO BMFF ftyp box with HEIC/HEIF compatible major brand.
        if len(data) < 12 or data[4:8] != b"ftyp":
            return False
        brand = data[8:12].lower()
        return brand in {b"heic", b"heix", b"hevc", b"hevx", b"heim", b"heis", b"hevm", b"hevs", b"mif1", b"msf1"}
    if mime_type == "video/mp4":
        # ISO Base Media File Format: 4-byte box size + 'ftyp' + 4-byte ASCII major brand.
        return len(data) >= 12 and data[4:8] == b"ftyp" and all(32 <= b < 127 for b in data[8:12])
    if mime_type == "video/webm":
        # EBML header magic bytes.
        return len(data) >= 4 and data[:4] == b"\x1a\x45\xdf\xa3"
    if mime_type == "application/pdf":
        return data[:4] == b"%PDF"
    if mime_type in ("text/plain", "text/markdown"):
        return b"\x00" not in data
    return False


def media_kind_for_mime(mime_type: str) -> str:
    rule = ALLOWED_MEDIA_RULES.get(mime_type)
    if rule and isinstance(rule.get("category"), str):
        return str(rule["category"])
    return "image"
