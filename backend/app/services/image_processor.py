import io
from dataclasses import dataclass

from PIL import Image, ImageOps

try:
    from pillow_heif import register_heif_opener

    register_heif_opener()
    HEIF_ENABLED = True
except Exception:
    HEIF_ENABLED = False

from app.integrations.storage.base import MediaVisibility
from app.integrations.storage.registry import get_media_storage

MAX_IMAGE_PIXELS = 25_000_000  # 25 MP single authoritative ceiling
MAX_DIMENSION = 6000
Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS


@dataclass
class ProcessedImageVariants:
    thumbnail_url: str
    feed_url: str
    thumbnail_key: str
    feed_key: str
    width: int
    height: int


def variant_object_keys(base_object_key: str) -> tuple[str, str]:
    clean_base = base_object_key.rsplit(".", 1)[0]
    return (f"{clean_base}_thumb.webp", f"{clean_base}_feed.webp")


def process_image_variants(
    source_bytes: bytes,
    base_object_key: str,
    *,
    visibility: MediaVisibility = "public",
) -> ProcessedImageVariants:
    """
    Auto-orients image, strips EXIF/GPS metadata, and produces WebP thumbnail (320w)
    and feed-sized (1080w) variants using Pillow.
    """
    oriented: Image.Image | None = None
    feed_img: Image.Image | None = None
    thumb_img: Image.Image | None = None
    try:
        with Image.open(io.BytesIO(source_bytes)) as img:
            raw_w, raw_h = img.size
            if raw_w <= 0 or raw_h <= 0:
                raise ValueError("Invalid image dimensions.")
            if raw_w * raw_h > MAX_IMAGE_PIXELS:
                raise ValueError(f"Image pixel count exceeds {MAX_IMAGE_PIXELS} limit.")
            if raw_w > MAX_DIMENSION or raw_h > MAX_DIMENSION:
                raise ValueError(f"Image dimensions exceed {MAX_DIMENSION}px limit.")

            oriented = ImageOps.exif_transpose(img)
            width, height = oriented.size
            if width * height > MAX_IMAGE_PIXELS:
                raise ValueError(f"Image pixel count exceeds {MAX_IMAGE_PIXELS} limit.")
            if width > MAX_DIMENSION or height > MAX_DIMENSION:
                raise ValueError(f"Image dimensions exceed {MAX_DIMENSION}px limit.")

            if oriented.mode not in ("RGB", "RGBA"):
                converted = oriented.convert("RGB")
                if oriented is not img:
                    oriented.close()
                oriented = converted

            # Resize to feed dimensions first, then derive the smaller thumbnail from it
            # to avoid holding two full-resolution pixel buffers on 512 MB instances.
            feed_img = oriented.copy()
            if oriented is not img:
                oriented.close()
            oriented = None

        feed_img.thumbnail((1080, 1080))
        feed_buf = io.BytesIO()
        feed_img.save(feed_buf, format="WEBP", quality=84, method=4)

        thumb_img = feed_img.copy()
        feed_img.close()
        feed_img = None

        thumb_img.thumbnail((320, 320))
        thumb_buf = io.BytesIO()
        thumb_img.save(thumb_buf, format="WEBP", quality=80, method=4)
        thumb_img.close()
        thumb_img = None
    finally:
        for handle in (thumb_img, feed_img, oriented):
            if handle is not None:
                try:
                    handle.close()
                except Exception:
                    pass

    storage = get_media_storage(visibility)
    thumb_key, feed_key = variant_object_keys(base_object_key)
    variant_cache_control = (
        "public, max-age=31536000, immutable"
        if visibility == "public"
        else "private, no-store"
    )
    uploaded_thumb = storage.upload_with_cache(
        thumb_key,
        thumb_buf.getvalue(),
        "image/webp",
        cache_control=variant_cache_control,
    )
    uploaded_feed = storage.upload_with_cache(
        feed_key,
        feed_buf.getvalue(),
        "image/webp",
        cache_control=variant_cache_control,
    )

    return ProcessedImageVariants(
        thumbnail_url=uploaded_thumb if visibility == "public" else "",
        feed_url=uploaded_feed if visibility == "public" else "",
        thumbnail_key=thumb_key,
        feed_key=feed_key,
        width=width,
        height=height,
    )
