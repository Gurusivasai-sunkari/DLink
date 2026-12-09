# DLink — Phase 4 Realtime & Media Test Report

## 1. Live Two-User Socket.IO Verification (`test_live_two_user_socketio_and_rest_chat`)

Executed against a real `uvicorn` ASGI process (`app.main:app`) using two real `socketio.AsyncClient` instances and `httpx.AsyncClient` (**Passed with real FastAPI + Socket.IO ASGI server on SQLite**):
- **Unauthenticated handshake**: Rejected (`ConnectionError`).
- **Authorized `community:join`**: Verified community member joins `community:{id}` (`ok: True`).
- **Unauthorized `community:join`**: Non-member outsider is rejected (`ok: False`, `"Community membership required"`).
- **Live message delivery & privacy**: Member receives both normal and anonymous (`author: None`) `community:message` broadcasts in real time; outsider receives `0` messages.
- **Suspended user restriction**: Suspended user JWT is blocked (`403`) from sending chat messages.

## 2. Media Lifecycle & Pillow EXIF Verification

- **EXIF/GPS Stripping & WebP Variants** (`test_pillow_strips_exif_from_generated_webp_variants`, `test_media_complete_runs_image_processing_and_rejects_corrupt_images`):
  - **Passed with mocked storage (`FakeStorageProvider`)**: Verified `_thumb.webp` (<=320px) and `_feed.webp` (<=1080px) are valid `WEBP` files with `exif` metadata stripped (`t_img.info.get("exif") is None`), `MediaAsset.variantsJson` is populated, and corrupt images fail with `400` without being marked `VERIFIED`.
- **Validation & Security** (`test_media_upload_lifecycle_and_security`):
  - **Passed with mocked storage**: Rejects unsupported MIME (`400`), oversized files (`400`), expired presigns (`410`), mismatched magic bytes (`400`), and unauthorized deletions (`403`).
- **Frontend Media Upload Wiring**:
  - Fixed `CreatePostModal.tsx` and `CommunitiesPage.tsx` so authenticated sessions upload via `apiClient.uploadFileDirectToR2` instead of Base64 `FileReader` (offline demo fallback retained only when unauthenticated).
- **Live S3 / Cloudflare R2 Upload**: **Not tested** (requires bucket credentials).
