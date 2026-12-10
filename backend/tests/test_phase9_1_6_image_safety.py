import io

from PIL import Image
import pytest

import app.main  # noqa: F401 - ensure route imports cannot weaken MAX_IMAGE_PIXELS
from app.integrations.storage.base import MediaStorageProvider, PresignedUploadResult, StorageObjectMetadata
from app.integrations.storage.registry import set_media_storage_for_tests
from app.services.image_processor import MAX_DIMENSION, MAX_IMAGE_PIXELS, process_image_variants


class _CaptureStorage(MediaStorageProvider):
    def __init__(self):
        self.objects: dict[str, bytes] = {}

    @property
    def provider_name(self) -> str:
        return "mock"

    def is_configured(self) -> bool:
        return True

    def upload(self, object_key: str, data: bytes, mime_type: str) -> str:
        self.objects[object_key] = data
        return f"https://cdn.example.com/{object_key}"

    def create_presigned_upload_url(self, object_key: str, mime_type: str, size_bytes: int, expires_in_seconds: int = 300) -> PresignedUploadResult:
        raise NotImplementedError

    def get_metadata(self, object_key: str) -> StorageObjectMetadata | None:
        return None

    def download_bytes(self, object_key: str, max_bytes: int) -> bytes:
        return self.objects[object_key]

    def delete(self, object_key: str) -> None:
        self.objects.pop(object_key, None)

    def generate_access_url(self, object_key: str, expires_in_seconds: int = 3600) -> str:
        return f"https://cdn.example.com/{object_key}"


@pytest.fixture()
def capture_storage():
    store = _CaptureStorage()
    set_media_storage_for_tests(store)
    try:
        yield store
    finally:
        set_media_storage_for_tests(None)


def test_single_authoritative_max_image_pixels():
    assert MAX_IMAGE_PIXELS == 25_000_000
    assert Image.MAX_IMAGE_PIXELS == 25_000_000


def test_jpeg_png_4000x3000_exif_orientation_and_gps_stripping(capture_storage):
    # Normal PNG
    png_buf = io.BytesIO()
    Image.new("RGBA", (800, 600), (10, 20, 30, 255)).save(png_buf, format="PNG")
    res_png = process_image_variants(png_buf.getvalue(), "uploads/post_image/u1/sample.png")
    assert res_png.width == 800 and res_png.height == 600

    # 4000x3000 JPEG with EXIF Orientation=6 (90-degree rotation) and GPS IFD
    jpg_buf = io.BytesIO()
    exif = Image.Exif()
    exif[274] = 6  # Orientation: Rotate 90 CW -> 4000x3000 becomes 3000x4000
    exif[34853] = {1: "N", 2: (16.5, 30.0, 0.0)}  # GPSInfo
    Image.new("RGB", (4000, 3000), (120, 180, 200)).save(jpg_buf, format="JPEG", exif=exif.tobytes())

    res_jpg = process_image_variants(jpg_buf.getvalue(), "uploads/post_image/u1/photo.jpg")
    assert res_jpg.width == 3000 and res_jpg.height == 4000

    feed_bytes = capture_storage.objects["uploads/post_image/u1/photo_feed.webp"]
    thumb_bytes = capture_storage.objects["uploads/post_image/u1/photo_thumb.webp"]
    with Image.open(io.BytesIO(feed_bytes)) as f_img, Image.open(io.BytesIO(thumb_bytes)) as t_img:
        assert max(f_img.size) <= 1080
        assert max(t_img.size) <= 320
        assert len(f_img.getexif()) == 0
        assert len(t_img.getexif()) == 0


def test_max_dimension_pixel_limit_and_malformed_rejection(capture_storage):
    # Max permitted dimension within 25 MP (6000 x 4000 = 24 MP)
    ok_buf = io.BytesIO()
    Image.new("RGB", (MAX_DIMENSION, 4000), (1, 2, 3)).save(ok_buf, format="PNG")
    res_ok = process_image_variants(ok_buf.getvalue(), "uploads/post_image/u1/maxok.png")
    assert res_ok.width == MAX_DIMENSION

    # Exceeding MAX_DIMENSION (6001 x 100)
    wide_buf = io.BytesIO()
    Image.new("RGB", (MAX_DIMENSION + 1, 100), (1, 2, 3)).save(wide_buf, format="PNG")
    with pytest.raises(ValueError, match="dimensions exceed"):
        process_image_variants(wide_buf.getvalue(), "uploads/post_image/u1/wide.png")

    # Exceeding MAX_IMAGE_PIXELS (5100 x 5100 = 26.01 MP > 25 MP)
    bomb_buf = io.BytesIO()
    Image.new("RGB", (5100, 5100), (1, 2, 3)).save(bomb_buf, format="PNG")
    with pytest.raises(ValueError, match="pixel count exceeds"):
        process_image_variants(bomb_buf.getvalue(), "uploads/post_image/u1/bomb.png")

    # Malformed / truncated bytes
    with pytest.raises(Exception):
        process_image_variants(b"\xff\xd8\xff\xe0truncated-jpeg", "uploads/post_image/u1/bad.jpg")
