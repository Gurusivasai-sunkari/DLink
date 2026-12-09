import io
from dataclasses import dataclass

from PIL import Image, ImageOps

from app.integrations.storage.registry import get_media_storage

Image.MAX_IMAGE_PIXELS = 25_000_000  # 25 MP decompression bomb protection
MAX_DIMENSION = 6000


@dataclass
class ProcessedImageVariants:
    thumbnail_url: str
    feed_url: str
    width: int
    height: int


def process_image_variants(source_bytes: bytes, base_object_key: str) -> ProcessedImageVariants:
    """
    Auto-orients image, strips EXIF/GPS metadata, and produces WebP thumbnail (320w)
    and feed-sized (1080w) variants using Pillow.
    """
    with Image.open(io.BytesIO(source_bytes)) as img:
        oriented = ImageOps.exif_transpose(img)
        width, height = oriented.size
        if width > MAX_DIMENSION or height > MAX_DIMENSION:
            raise ValueError(f"Image dimensions exceed {MAX_DIMENSION}px limit.")

        if oriented.mode not in ("RGB", "RGBA"):
            oriented = oriented.convert("RGB")

        thumb_img = oriented.copy()
        thumb_img.thumbnail((320, 320))
        thumb_buf = io.BytesIO()
        thumb_img.save(thumb_buf, format="WEBP", quality=78)

        feed_img = oriented.copy()
        feed_img.thumbnail((1080, 1080))
        feed_buf = io.BytesIO()
        feed_img.save(feed_buf, format="WEBP", quality=82)

    storage = get_media_storage()
    clean_base = base_object_key.rsplit(".", 1)[0]
    thumb_url = storage.upload(f"{clean_base}_thumb.webp", thumb_buf.getvalue(), "image/webp")
    feed_url = storage.upload(f"{clean_base}_feed.webp", feed_buf.getvalue(), "image/webp")

    return ProcessedImageVariants(
        thumbnail_url=thumb_url,
        feed_url=feed_url,
        width=width,
        height=height,
    )
