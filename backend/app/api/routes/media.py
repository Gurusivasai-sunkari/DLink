import logging
from datetime import datetime, timedelta, timezone
from typing import Literal

import anyio
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.database.session import get_db
from app.integrations.storage.base import StorageNotConfiguredError
from app.integrations.storage.registry import (
    ALLOWED_MEDIA_RULES,
    generate_object_key,
    get_media_storage,
    validate_magic_bytes,
)
from app.middleware.rate_limit import SlidingWindowRateLimiter, upload_rate_limiter
from app.models import AuditLog, MediaAsset, MediaStatus, UserRole
from app.security.jwt import AuthPayload
from app.security.rbac import get_current_user, require_roles
from app.services.image_concurrency import image_processing_gate
from app.services.image_processor import process_image_variants

logger = logging.getLogger("dlink.media")

router = APIRouter(prefix="/api/media", tags=["Media"])

# /complete downloads and decodes the image (CPU + memory heavy), so it is rate limited too.
# Separate instance so presign + complete do not halve each other's budget.
complete_rate_limiter = SlidingWindowRateLimiter(
    30, 900, "Upload verification rate limit exceeded. Please wait before trying again."
)

# Roles that may remove other people's media (previously: every non-student role).
MEDIA_MODERATOR_ROLES = (UserRole.MODERATOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)


class PresignUploadRequest(BaseModel):
    fileName: str = Field(min_length=1, max_length=200)
    mimeType: str = Field(min_length=3, max_length=100)
    sizeBytes: int = Field(gt=0)
    purpose: Literal["post_image", "chat_attachment", "study_note"]


def _reject_upload(
    db: Session, storage, asset: MediaAsset, detail: str, *, status_code: int = status.HTTP_400_BAD_REQUEST
):
    """Delete the stored object, mark the record DELETED (so it no longer counts against the
    user's quota or lingers as PENDING), and return a client error."""
    try:
        storage.delete(asset.objectKey)
    except Exception:
        logger.warning("Could not delete rejected object %s", asset.objectKey, exc_info=True)
    asset.status = MediaStatus.DELETED
    db.commit()
    raise HTTPException(status_code=status_code, detail=detail)


@router.post("/presign", status_code=status.HTTP_201_CREATED, dependencies=[Depends(upload_rate_limiter)])
def request_presigned_upload(
    body: PresignUploadRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rule = ALLOWED_MEDIA_RULES.get(body.mimeType)
    if rule is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f'Unsupported MIME type "{body.mimeType}".',
        )

    if body.purpose == "post_image" and not body.mimeType.startswith("image/"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Post images must be image files.",
        )

    ext = body.fileName.rsplit(".", 1)[-1].lower() if "." in body.fileName else ""
    allowed_exts = rule["extensions"]
    if not isinstance(allowed_exts, list) or ext not in allowed_exts:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f'File extension ".{ext}" does not match MIME type "{body.mimeType}".',
        )

    max_bytes = int(rule["max_bytes"])  # type: ignore[arg-type]
    if body.sizeBytes > max_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"File size ({body.sizeBytes} bytes) exceeds maximum allowed ({max_bytes} bytes).",
        )

    storage = get_media_storage()
    if not storage.is_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Media storage provider is not configured on the server.",
        )

    settings = get_settings()
    since_yesterday = datetime.now(timezone.utc) - timedelta(days=1)

    daily_count = (
        db.query(func.count(MediaAsset.id))
        .filter(MediaAsset.ownerId == auth.user_id, MediaAsset.createdAt >= since_yesterday)
        .scalar()
        or 0
    )
    if daily_count >= settings.media_max_daily_uploads:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Daily upload quota reached.",
        )

    total_bytes = (
        db.query(func.coalesce(func.sum(MediaAsset.sizeBytes), 0))
        .filter(MediaAsset.ownerId == auth.user_id, MediaAsset.status != MediaStatus.DELETED)
        .scalar()
        or 0
    )
    if int(total_bytes) + body.sizeBytes > settings.media_max_user_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Total user storage quota exceeded.",
        )

    object_key = generate_object_key(body.purpose, auth.user_id, ext)
    try:
        presigned = storage.create_presigned_upload_url(
            object_key=object_key,
            mime_type=body.mimeType,
            size_bytes=body.sizeBytes,
            expires_in_seconds=300,
        )
    except StorageNotConfiguredError:
        logger.exception("Storage not configured while creating presigned URL")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Media storage is temporarily unavailable.",
        )

    asset = MediaAsset(
        ownerId=auth.user_id,
        objectKey=object_key,
        mimeType=body.mimeType,
        extension=ext,
        sizeBytes=body.sizeBytes,
        purpose=body.purpose,
        status=MediaStatus.PENDING_UPLOAD,
        expiresAt=presigned.expires_at,
    )
    db.add(asset)
    db.commit()
    db.refresh(asset)

    return {
        "mediaId": asset.id,
        "uploadUrl": presigned.upload_url,
        "objectKey": presigned.object_key,
        "expiresAt": presigned.expires_at.isoformat(),
        "requiredHeaders": presigned.required_headers,
    }


@router.post("/{media_id}/complete", dependencies=[Depends(complete_rate_limiter)])
async def complete_media_upload(
    media_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    asset = db.query(MediaAsset).filter(MediaAsset.id == media_id).first()
    # Someone else's upload looks exactly like a missing one (404, not 403), so media ids
    # cannot be probed.
    if asset is None or asset.status == MediaStatus.DELETED or asset.ownerId != auth.user_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Media upload record not found.",
        )

    if asset.status == MediaStatus.VERIFIED:
        return {
            "media": {
                "id": asset.id,
                "status": asset.status.value,
                "publicUrl": asset.publicUrl,
                "objectKey": asset.objectKey,
            }
        }

    expires_at = asset.expiresAt
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at < datetime.now(timezone.utc):
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail="Upload URL has expired. Request a new upload URL.",
        )

    storage = get_media_storage()
    try:
        meta = storage.get_metadata(asset.objectKey)
    except StorageNotConfiguredError:
        logger.exception("Storage not configured while reading object metadata")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Media storage is temporarily unavailable.",
        )

    if meta is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Uploaded object not found in storage.",
        )

    rule = ALLOWED_MEDIA_RULES.get(asset.mimeType)
    max_bytes = int(rule["max_bytes"]) if rule else 0  # type: ignore[arg-type]
    if rule is None or meta.content_length <= 0 or meta.content_length > max_bytes:
        _reject_upload(db, storage, asset, "Uploaded file size is invalid.")

    if not validate_magic_bytes(meta.header_bytes, asset.mimeType):
        _reject_upload(
            db, storage, asset, "Uploaded file content does not match the declared MIME type."
        )

    variants_json = None
    if asset.mimeType.startswith("image/"):
        async with image_processing_gate.acquire():
            try:
                def _process_sync():
                    raw_bytes = storage.download_bytes(asset.objectKey, max_bytes)
                    try:
                        return process_image_variants(raw_bytes, asset.objectKey)
                    finally:
                        del raw_bytes

                variants = await anyio.to_thread.run_sync(_process_sync)
                variants_json = {
                    "thumbnailUrl": variants.thumbnail_url,
                    "feedUrl": variants.feed_url,
                    "width": variants.width,
                    "height": variants.height,
                }
            except Exception:
                # Never echo library/exception text to the client (paths, library versions, etc.).
                logger.exception("Image processing failed for %s", asset.objectKey)
                _reject_upload(
                    db,
                    storage,
                    asset,
                    "Image could not be processed. It may be corrupted or too large.",
                )

    public_url = storage.generate_access_url(asset.objectKey, 3600)
    asset.status = MediaStatus.VERIFIED
    asset.sizeBytes = meta.content_length
    asset.publicUrl = public_url
    asset.variantsJson = variants_json
    db.commit()
    db.refresh(asset)

    return {
        "media": {
            "id": asset.id,
            "status": asset.status.value,
            "publicUrl": asset.publicUrl,
            "objectKey": asset.objectKey,
            "variants": asset.variantsJson,
        }
    }


@router.delete("/{media_id}")
def delete_media(
    media_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    asset = db.query(MediaAsset).filter(MediaAsset.id == media_id).first()
    if asset is None or asset.status == MediaStatus.DELETED:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media asset not found.")

    is_owner = asset.ownerId == auth.user_id
    if not is_owner and auth.role not in MEDIA_MODERATOR_ROLES:
        # Students and community moderators must not learn that someone else's asset exists.
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media asset not found.")

    storage = get_media_storage()
    if storage.is_configured():
        try:
            storage.delete(asset.objectKey)
        except Exception:
            logger.warning("Could not delete object %s from storage", asset.objectKey, exc_info=True)

    asset.status = MediaStatus.DELETED
    if not is_owner:
        db.add(
            AuditLog(
                adminId=auth.user_id,
                action="MEDIA_REMOVED",
                targetId=asset.id,
                details=f"Removed media asset owned by user {asset.ownerId}",
            )
        )
    db.commit()
    return {"ok": True}


@router.post(
    "/cleanup",
    dependencies=[Depends(require_roles(UserRole.ADMIN, UserRole.SUPER_ADMIN))],
)
def cleanup_expired_media(db: Session = Depends(get_db)):
    expired = (
        db.query(MediaAsset)
        .filter(
            MediaAsset.status == MediaStatus.PENDING_UPLOAD,
            MediaAsset.expiresAt < datetime.now(timezone.utc),
        )
        .limit(200)
        .all()
    )

    storage = get_media_storage()
    cleaned = 0
    for item in expired:
        if storage.is_configured():
            try:
                storage.delete(item.objectKey)
            except Exception:
                logger.warning("Could not delete expired object %s", item.objectKey, exc_info=True)
        item.status = MediaStatus.DELETED
        cleaned += 1

    db.commit()
    return {"cleaned": cleaned}