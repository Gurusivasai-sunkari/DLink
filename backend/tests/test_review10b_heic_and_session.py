"""REVIEW-10B tests for HEIC/HEIF support (magic bytes, real decode, EXIF strip, WebP output, SVG reject)."""
from __future__ import annotations

import io

import pillow_heif
from PIL import Image

from app.integrations.storage.base import MediaStorageProvider, PresignedUploadResult, StorageObjectMetadata
from app.integrations.storage.registry import (
    ALLOWED_MEDIA_RULES,
    set_media_storage_for_tests,
    validate_magic_bytes,
)
from app.services.image_processor import HEIF_ENABLED, process_image_variants


class _MemStore(MediaStorageProvider):
    def __init__(self) -> None:
        self.objs: dict[str, tuple[bytes, str]] = {}

    @property
    def provider_name(self) -> str:
        return "mem"

    def is_configured(self) -> bool:
        return True

    def upload(self, object_key: str, data: bytes, mime_type: str) -> str:
        self.objs[object_key] = (bytes(data), mime_type)
        return f"https://mem.test/{object_key}"

    def upload_with_cache(self, object_key: str, data: bytes, mime_type: str, cache_control: str | None = None) -> str:
        return self.upload(object_key, data, mime_type)

    def create_presigned_upload_url(self, object_key: str, mime_type: str, size_bytes: int, expires_in_seconds: int = 300) -> PresignedUploadResult:
        return PresignedUploadResult(object_key=object_key, upload_url="https://mem.test/u", public_url="https://mem.test/p", headers={}, expires_in_seconds=300)

    def get_metadata(self, object_key: str) -> StorageObjectMetadata | None:
        return None

    def download_bytes(self, object_key: str, max_bytes: int) -> bytes:
        return b""

    def delete(self, object_key: str) -> None:
        self.objs.pop(object_key, None)

    def generate_access_url(self, object_key: str, expires_in_seconds: int = 3600) -> str:
        return "https://mem.test/s"


def _make_heic_with_exif() -> bytes:
    pillow_heif.register_heif_opener()
    img = Image.new("RGB", (1200, 800), (40, 140, 220))
    exif = img.getexif()
    exif[0x010E] = "IPHONE_GPS_EXIF_MARKER"
    exif[0x0112] = 6  # Rotate 90 CW
    buf = io.BytesIO()
    img.save(buf, format="HEIF", quality=80, exif=exif.tobytes())
    return buf.getvalue()


def test_heic_rules_and_real_roundtrip():
    assert HEIF_ENABLED is True
    assert "image/heic" in ALLOWED_MEDIA_RULES
    assert "image/heif" in ALLOWED_MEDIA_RULES
    assert "image/svg+xml" not in ALLOWED_MEDIA_RULES

    raw = _make_heic_with_exif()
    assert validate_magic_bytes(raw, "image/heic") is True
    assert validate_magic_bytes(raw, "image/heif") is True
    assert validate_magic_bytes(b"not a heic file", "image/heic") is False
    assert validate_magic_bytes(b"\x00\x00\x00\x18ftypisom", "image/heic") is False

    store = _MemStore()
    set_media_storage_for_tests(store)
    try:
        out = process_image_variants(raw, "uploads/post_image/iphone.heic", visibility="public")
        feed_bytes, feed_mime = store.objs[out.feed_key]
        thumb_bytes, thumb_mime = store.objs[out.thumbnail_key]
        assert feed_mime == "image/webp"
        assert thumb_mime == "image/webp"
        with Image.open(io.BytesIO(feed_bytes)) as fi:
            assert fi.format == "WEBP"
            assert len(fi.getexif()) == 0
            # EXIF orientation 6 transposes 1200x800 -> portrait
            assert fi.size[1] > fi.size[0]
        assert len(thumb_bytes) > 0
    finally:
        set_media_storage_for_tests(None)


def test_feed_session_compact_encoding_roundtrip():
    import secrets
    from app.services.feed_session import _decode_session_payload, _encode_session_payload

    hex_ids = tuple(secrets.token_hex(12) for _ in range(200))
    enc = _encode_session_payload("u1", "scope1", hex_ids)
    u, s, dec = _decode_session_payload(enc)
    assert (u, s, dec) == ("u1", "scope1", hex_ids)
    assert len(enc) < 3400  # ~41% smaller than ~5453 byte JSON array

    mixed_ids = ("rb9_p_001", "study_doubt_1", secrets.token_hex(12))
    enc_m = _encode_session_payload("u2", "scope2", mixed_ids)
    assert _decode_session_payload(enc_m) == ("u2", "scope2", mixed_ids)
