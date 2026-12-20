import logging
from datetime import datetime, timedelta, timezone
from typing import Literal

import anyio
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.database.session import get_db
from app.integrations.storage.base import StorageNotConfiguredError
from app.integrations.storage.registry import (
    ALLOWED_MEDIA_RULES,
    MAX_VIDEO_DURATION_SECONDS,
    generate_object_key,
    get_media_storage,
    media_kind_for_mime,
    validate_magic_bytes,
    visibility_for_purpose,
)
from app.middleware.rate_limit import SlidingWindowRateLimiter, upload_rate_limiter
from app.models import (
    AuditLog,
    Community,
    CommunityMember,
    CommunityMessage,
    DoubtAnswer,
    MediaAsset,
    MediaAttachment,
    MediaStatus,
    ModerationStatus,
    StudyDoubt,
    StudyNote,
    UserRole,
)
from app.security.jwt import AuthPayload
from app.security.rbac import get_current_user, require_roles
from app.services.image_concurrency import image_processing_gate
from app.services.image_processor import process_image_variants
from app.services.media_cleanup import (
    delete_storage_objects_with_retry_state,
    is_asset_still_referenced,
    retry_pending_deleted_media_cleanup,
)

logger = logging.getLogger("dlink.media")

router = APIRouter(prefix="/api/media", tags=["Media"])

# /complete downloads and decodes the image (CPU + memory heavy), so it is rate limited too.
# Separate instance so presign + complete do not halve each other's budget.
complete_rate_limiter = SlidingWindowRateLimiter(
    30,
    900,
    "Upload verification rate limit exceeded. Please wait before trying again.",
    prefer_user=True,
    scope="media_complete",
)

# Roles that may remove other people's media (previously: every non-student role).
MEDIA_MODERATOR_ROLES = (UserRole.MODERATOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)


class PresignUploadRequest(BaseModel):
    fileName: str = Field(min_length=1, max_length=200)
    mimeType: str = Field(min_length=3, max_length=100)
    sizeBytes: int = Field(gt=0)
    purpose: Literal[
        "post_image",
        "reply_image",
        "chat_attachment",
        "study_note",
        "fun_zone",
        "campus_shot",
    ]
    durationSeconds: float | None = Field(default=None, gt=0)


def _delete_asset_objects(storage, asset: MediaAsset) -> None:
    """Idempotently delete the original object and any generated image variants."""
    delete_storage_objects_with_retry_state(storage, asset)


def _reject_upload(
    db: Session, storage, asset: MediaAsset, detail: str, *, status_code: int = status.HTTP_400_BAD_REQUEST
):
    """Delete the stored object(s), mark the record DELETED (so it no longer counts against the
    user's quota or lingers as PENDING), and return a client error."""
    _delete_asset_objects(storage, asset)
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

    if body.purpose in ("post_image", "reply_image", "fun_zone", "campus_shot") and not (
        body.mimeType.startswith("image/") or body.mimeType.startswith("video/")
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Public feed, reply, and Fun Zone uploads must be image or video files.",
        )

    if body.mimeType.startswith("video/") and body.durationSeconds is not None:
        if body.durationSeconds > MAX_VIDEO_DURATION_SECONDS:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Video duration exceeds maximum allowed ({int(MAX_VIDEO_DURATION_SECONDS)} seconds).",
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

    visibility = visibility_for_purpose(body.purpose)
    storage = get_media_storage(visibility)
    if not storage.is_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Media storage provider ({visibility}) is not configured on the server.",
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
        mediaKind=media_kind_for_mime(body.mimeType),
        durationSeconds=body.durationSeconds if body.mimeType.startswith("video/") else None,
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
    def _prepare_completion():
        asset = db.query(MediaAsset).filter(MediaAsset.id == media_id).first()
        # Someone else's upload looks exactly like a missing one (404, not 403), so media ids
        # cannot be probed.
        if asset is None or asset.status == MediaStatus.DELETED or asset.ownerId != auth.user_id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Media upload record not found.",
            )

        visibility = visibility_for_purpose(asset.purpose)
        if asset.status == MediaStatus.VERIFIED:
            return (
                {
                    "media": {
                        "id": asset.id,
                        "status": asset.status.value,
                        "publicUrl": asset.publicUrl if visibility == "public" else None,
                        "accessUrl": f"/api/media/{asset.id}/access" if visibility == "private" else None,
                        "objectKey": asset.objectKey,
                        "variants": (
                            {"width": asset.variantsJson.get("width"), "height": asset.variantsJson.get("height")}
                            if visibility == "private" and isinstance(asset.variantsJson, dict)
                            else asset.variantsJson
                        ),
                    }
                },
                None,
            )

        expires_at = asset.expiresAt
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
        if expires_at < datetime.now(timezone.utc):
            raise HTTPException(
                status_code=status.HTTP_410_GONE,
                detail="Upload URL has expired. Request a new upload URL.",
            )

        storage = get_media_storage(visibility)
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

        return (None, (asset, visibility, storage, max_bytes, meta.content_length))

    early_response, prepared = await anyio.to_thread.run_sync(_prepare_completion)
    if early_response is not None:
        return early_response
    assert prepared is not None
    asset, visibility, storage, max_bytes, content_length = prepared

    variants_json = None
    if asset.mimeType.startswith("image/"):
        async with image_processing_gate.acquire():
            try:
                def _process_sync():
                    raw_bytes = storage.download_bytes(asset.objectKey, max_bytes)
                    try:
                        return process_image_variants(
                            raw_bytes, asset.objectKey, visibility=visibility
                        )
                    finally:
                        del raw_bytes

                variants = await anyio.to_thread.run_sync(_process_sync)
                if visibility == "public":
                    variants_json = {
                        "thumbnailUrl": variants.thumbnail_url,
                        "feedUrl": variants.feed_url,
                        "thumbnailKey": variants.thumbnail_key,
                        "feedKey": variants.feed_key,
                        "width": variants.width,
                        "height": variants.height,
                    }
                else:
                    variants_json = {
                        "thumbnailKey": variants.thumbnail_key,
                        "feedKey": variants.feed_key,
                        "width": variants.width,
                        "height": variants.height,
                    }
            except Exception:
                # Never echo library/exception text to the client (paths, library versions, etc.).
                logger.exception("Image processing failed for %s", asset.objectKey)
                await anyio.to_thread.run_sync(
                    _reject_upload,
                    db,
                    storage,
                    asset,
                    "Image could not be processed. It may be corrupted or too large.",
                )

    def _finalize_completion():
        public_url = storage.generate_access_url(asset.objectKey, 3600) if visibility == "public" else None
        asset.status = MediaStatus.VERIFIED
        asset.sizeBytes = content_length
        asset.publicUrl = public_url
        asset.variantsJson = variants_json
        db.commit()
        db.refresh(asset)
        return {
            "media": {
                "id": asset.id,
                "status": asset.status.value,
                "mediaKind": asset.mediaKind,
                "durationSeconds": asset.durationSeconds,
                "publicUrl": asset.publicUrl if visibility == "public" else None,
                "accessUrl": f"/api/media/{asset.id}/access" if visibility == "private" else None,
                "objectKey": asset.objectKey,
                "variants": (
                    {"width": variants_json.get("width"), "height": variants_json.get("height")}
                    if visibility == "private" and isinstance(variants_json, dict)
                    else asset.variantsJson
                ),
            }
        }

    return await anyio.to_thread.run_sync(_finalize_completion)


@router.get("/{media_id}/access")
def get_media_access_url(
    media_id: str,
    variant: Literal["original", "feed", "thumb"] = Query(default="original"),
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    asset = db.query(MediaAsset).filter(MediaAsset.id == media_id).first()
    if asset is None or asset.status != MediaStatus.VERIFIED:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media asset not found.")

    try:
        visibility = visibility_for_purpose(asset.purpose)
    except ValueError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media asset not found.")

    if visibility == "public":
        if not asset.publicUrl:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media URL unavailable.")
        return {"url": asset.publicUrl, "expiresInSeconds": None, "expiresAt": None}

    is_admin = auth.role in (UserRole.ADMIN, UserRole.SUPER_ADMIN)
    is_owner = asset.ownerId == auth.user_id

    if asset.purpose == "chat_attachment":
        if not is_admin:
            binding = (
                db.query(MediaAttachment)
                .filter(
                    MediaAttachment.mediaId == asset.id,
                    MediaAttachment.targetType == "community_message",
                )
                .first()
            )
            if binding is not None:
                msg = db.query(CommunityMessage).filter(CommunityMessage.id == binding.targetId).first()
            else:
                access_path = f"/api/media/{asset.id}/access"
                msg = (
                    db.query(CommunityMessage)
                    .filter(
                        CommunityMessage.imageUrl.is_not(None),
                        CommunityMessage.imageUrl.startswith(access_path),
                    )
                    .first()
                )
            if msg is None:
                # Allow only the uploader to preview before a message is posted.
                if not is_owner:
                    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media asset not found.")
            else:
                if msg.moderationStatus != ModerationStatus.PUBLISHED:
                    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media asset not found.")
                comm = db.query(Community).filter(Community.id == msg.communityId).first()
                if comm is None or not comm.isActive or comm.isArchived:
                    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Community is inactive.")
                membership = (
                    db.query(CommunityMember)
                    .filter(
                        CommunityMember.communityId == msg.communityId,
                        CommunityMember.userId == auth.user_id,
                        CommunityMember.status == "JOINED",
                    )
                    .first()
                )
                if membership is None:
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="Community membership required.",
                    )
    elif asset.purpose == "study_note":
        if not is_owner and not is_admin:
            binding = (
                db.query(MediaAttachment)
                .filter(
                    MediaAttachment.mediaId == asset.id,
                    MediaAttachment.targetType.in_(("study_note", "study_doubt", "doubt_answer")),
                )
                .first()
            )
            found = False
            if binding is not None:
                if binding.targetType == "study_note":
                    found = db.query(StudyNote).filter(StudyNote.id == binding.targetId).first() is not None
                elif binding.targetType == "study_doubt":
                    found = db.query(StudyDoubt).filter(StudyDoubt.id == binding.targetId).first() is not None
                elif binding.targetType == "doubt_answer":
                    found = db.query(DoubtAnswer).filter(DoubtAnswer.id == binding.targetId).first() is not None
            else:
                access_path = f"/api/media/{asset.id}/access"
                found = (
                    db.query(StudyNote)
                    .filter(
                        StudyNote.fileUrl.is_not(None),
                        StudyNote.fileUrl.startswith(access_path),
                    )
                    .first()
                    is not None
                )
            if not found:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media asset not found.")

    target_key = asset.objectKey
    if isinstance(asset.variantsJson, dict):
        if variant == "feed" and isinstance(asset.variantsJson.get("feedKey"), str):
            target_key = asset.variantsJson["feedKey"]
        elif variant == "thumb" and isinstance(asset.variantsJson.get("thumbnailKey"), str):
            target_key = asset.variantsJson["thumbnailKey"]

    storage = get_media_storage("private")
    if not storage.is_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Private media storage provider is not configured on the server.",
        )

    expires_in = 300
    signed_url = storage.generate_access_url(target_key, expires_in_seconds=expires_in)
    expires_at = datetime.now(timezone.utc) + timedelta(seconds=expires_in)
    return {
        "url": signed_url,
        "expiresInSeconds": expires_in,
        "expiresAt": expires_at.isoformat(),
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

    try:
        visibility = visibility_for_purpose(asset.purpose)
    except ValueError:
        visibility = "public"
    storage = get_media_storage(visibility)
    if storage.is_configured():
        _delete_asset_objects(storage, asset)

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

    cleaned = 0
    for item in expired:
        try:
            visibility = visibility_for_purpose(item.purpose)
        except ValueError:
            visibility = "public"
        storage = get_media_storage(visibility)
        if storage.is_configured():
            _delete_asset_objects(storage, item)
        item.status = MediaStatus.DELETED
        cleaned += 1

    orphan_cutoff = datetime.now(timezone.utc) - timedelta(hours=24)
    unattached_verified = (
        db.query(MediaAsset)
        .filter(
            MediaAsset.status == MediaStatus.VERIFIED,
            MediaAsset.createdAt < orphan_cutoff,
        )
        .limit(200)
        .all()
    )
    orphans_cleaned = 0
    for item in unattached_verified:
        if is_asset_still_referenced(db, item):
            continue
        try:
            visibility = visibility_for_purpose(item.purpose)
        except ValueError:
            visibility = "public"
        storage = get_media_storage(visibility)
        if storage.is_configured():
            _delete_asset_objects(storage, item)
        item.status = MediaStatus.DELETED
        orphans_cleaned += 1

    retry_stats = retry_pending_deleted_media_cleanup(db)
    db.commit()
    return {
        "cleaned": cleaned,
        "orphansCleaned": orphans_cleaned,
        "retried": retry_stats["retried"],
        "retriedSucceeded": retry_stats["succeeded"],
    }