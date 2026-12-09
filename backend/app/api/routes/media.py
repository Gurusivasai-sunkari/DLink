from datetime import datetime, timedelta, timezone
from typing import Literal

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
from app.middleware.rate_limit import upload_rate_limiter
from app.models import MediaAsset, MediaStatus, UserRole
from app.security.jwt import AuthPayload
from app.security.rbac import get_current_user, require_roles
from app.services.image_processor import process_image_variants

router = APIRouter(prefix="/api/media", tags=["Media"])


class PresignUploadRequest(BaseModel):
    fileName: str = Field(min_length=1, max_length=200)
    mimeType: str = Field(min_length=3, max_length=100)
    sizeBytes: int = Field(gt=0)
    purpose: Literal["post_image", "chat_attachment", "study_note"]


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
    except StorageNotConfiguredError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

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


@router.post("/{media_id}/complete")
def complete_media_upload(
    media_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    asset = db.query(MediaAsset).filter(MediaAsset.id == media_id).first()
    if asset is None or asset.status == MediaStatus.DELETED:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Media upload record not found.",
        )

    if asset.ownerId != auth.user_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the upload owner can complete verification.",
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
    except StorageNotConfiguredError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    if meta is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Uploaded object not found in storage.",
        )

    rule = ALLOWED_MEDIA_RULES.get(asset.mimeType)
    max_bytes = int(rule["max_bytes"]) if rule else 0  # type: ignore[arg-type]
    if rule is None or meta.content_length <= 0 or meta.content_length > max_bytes:
        try:
            storage.delete(asset.objectKey)
        except Exception:
            pass
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file size is invalid.",
        )

    if not validate_magic_bytes(meta.header_bytes, asset.mimeType):
        try:
            storage.delete(asset.objectKey)
        except Exception:
            pass
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file content does not match the declared MIME type.",
        )

    variants_json = None
    if asset.mimeType.startswith("image/"):
        try:
            raw_bytes = storage.download_bytes(asset.objectKey, max_bytes)
            variants = process_image_variants(raw_bytes, asset.objectKey)
            variants_json = {
                "thumbnailUrl": variants.thumbnail_url,
                "feedUrl": variants.feed_url,
                "width": variants.width,
                "height": variants.height,
            }
        except Exception as exc:
            try:
                storage.delete(asset.objectKey)
            except Exception:
                pass
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Image processing failed: {exc}",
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

    if asset.ownerId != auth.user_id and auth.role == UserRole.STUDENT:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Insufficient permissions to delete this media asset.",
        )

    storage = get_media_storage()
    if storage.is_configured():
        try:
            storage.delete(asset.objectKey)
        except Exception:
            pass

    asset.status = MediaStatus.DELETED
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
                pass
        item.status = MediaStatus.DELETED
        cleaned += 1

    db.commit()
    return {"cleaned": cleaned}
