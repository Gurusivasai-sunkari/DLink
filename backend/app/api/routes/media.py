import logging
import time
from datetime import datetime, timedelta, timezone
from typing import Literal

import anyio
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.database.session import get_db, run_short_db_tx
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
from app.security.rbac import authenticate_user_in_session, bearer_scheme, get_current_user, require_roles
from app.services.image_concurrency import image_processing_gate
from app.services.image_processor import process_image_variants
from app.services.post_media_privacy import asset_access_path
from app.services.media_cleanup import (
    queue_cleanup, delete_cleanup_keys, reconcile_cleanup, pending_cleanup_plans, perform_cleanup,
    is_asset_still_referenced,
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


@router.post("/presign", status_code=status.HTTP_201_CREATED, dependencies=[Depends(upload_rate_limiter)])
def request_presigned_upload(
    body: PresignUploadRequest,
    request: Request,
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
    t_start = time.perf_counter()
    now = datetime.now(timezone.utc)
    since_yesterday = now - timedelta(days=1)

    t_quota0 = time.perf_counter()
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
        .filter(
            MediaAsset.ownerId == auth.user_id,
            MediaAsset.status != MediaStatus.DELETED,
            or_(MediaAsset.status != MediaStatus.PENDING_UPLOAD, MediaAsset.expiresAt >= now),
        )
        .scalar()
        or 0
    )
    quota_ms = round((time.perf_counter() - t_quota0) * 1000.0, 1)
    if int(total_bytes) + body.sizeBytes > settings.media_max_user_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Total user storage quota exceeded.",
        )

    object_key = generate_object_key(body.purpose, auth.user_id, ext)
    t_sign0 = time.perf_counter()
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
    sign_ms = round((time.perf_counter() - t_sign0) * 1000.0, 1)

    t_db0 = time.perf_counter()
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
    commit_ms = round((time.perf_counter() - t_db0) * 1000.0, 1)
    route_ms = round((time.perf_counter() - t_start) * 1000.0, 1)
    req_started = getattr(request.state, "req_started_monotonic", None)
    dep_ms = (
        round(max(0.0, (time.monotonic() - req_started) * 1000.0 - route_ms), 1)
        if isinstance(req_started, (int, float))
        else 0.0
    )
    total_ms = round(dep_ms + route_ms, 1)
    if total_ms >= 2000.0:
        logger.warning(
            "Slow media presign purpose=%s total_ms=%.1f dep_ms=%.1f quota_ms=%.1f sign_ms=%.1f commit_ms=%.1f",
            body.purpose,
            total_ms,
            dep_ms,
            quota_ms,
            sign_ms,
            commit_ms,
        )

    return {
        "mediaId": asset.id,
        "uploadUrl": presigned.upload_url,
        "objectKey": presigned.object_key,
        "expiresAt": presigned.expires_at.isoformat(),
        "requiredHeaders": presigned.required_headers,
    }


def _serialize_verified_media(asset: MediaAsset, visibility: str) -> dict:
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
                {"width": asset.variantsJson.get("width"), "height": asset.variantsJson.get("height")}
                if visibility == "private" and isinstance(asset.variantsJson, dict)
                else asset.variantsJson
            ),
        }
    }


@router.post("/{media_id}/complete", dependencies=[Depends(complete_rate_limiter)])
async def complete_media_upload(
    media_id: str,
    request: Request,
    creds=Depends(bearer_scheme),
):
    # PHASE 1: Short authorization transaction (releases DB connection + admission immediately)
    def _phase1_load(db: Session):
        auth = authenticate_user_in_session(request, creds, db)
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
            return (_serialize_verified_media(asset, visibility), None)

        expires_at = asset.expiresAt
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
        return (
            None,
            {
                "id": asset.id,
                "objectKey": asset.objectKey,
                "mimeType": asset.mimeType,
                "purpose": asset.purpose,
                "expired": expires_at < datetime.now(timezone.utc),
                "visibility": visibility,
            },
        )

    early_response, meta_info = await run_short_db_tx(_phase1_load, app=request.app)
    if early_response is not None:
        return early_response
    assert meta_info is not None

    object_key: str = meta_info["objectKey"]
    mime_type: str = meta_info["mimeType"]
    visibility: str = meta_info["visibility"]

    # PHASE 2: External storage & image processing WITHOUT a checked-out DB connection or semaphore
    storage = get_media_storage(visibility)

    async def cleanup_committed(plan):
        if plan is not None:
            failed = await anyio.to_thread.run_sync(delete_cleanup_keys, storage, plan)
            await run_short_db_tx(lambda db: reconcile_cleanup(db, plan, failed), app=request.app)

    async def _reject_outside_tx(
        detail: str, *, status_code: int = status.HTTP_400_BAD_REQUEST, variants_started: bool = False,
    ):
        def mark_rejected(db: Session):
            auth = authenticate_user_in_session(request, creds, db)
            row = (db.query(MediaAsset).filter(MediaAsset.id == media_id)
                   .populate_existing().with_for_update().first())
            if row is None or row.ownerId != auth.user_id:
                raise HTTPException(status_code=404, detail="Media upload record not found.")
            if row.status == MediaStatus.DELETED:
                # A failed processor may have uploaded a variant after a concurrent
                # deletion completed. Requeue under the terminal row lock.
                plan = queue_cleanup(row) if variants_started else None
                db.commit()
                return "deleted", plan
            if row.status == MediaStatus.VERIFIED:
                return "verified", _serialize_verified_media(row, visibility)
            if is_asset_still_referenced(db, row):
                return "rejected", None
            plan = queue_cleanup(row)
            db.commit()
            return "rejected", plan

        state, payload = await run_short_db_tx(mark_rejected, app=request.app)
        if state == "verified":
            return payload
        await cleanup_committed(payload)
        if state == "deleted":
            raise HTTPException(status_code=404, detail="Media upload record not found.")
        raise HTTPException(status_code=status_code, detail=detail)

    if meta_info["expired"]:
        return await _reject_outside_tx("Upload URL has expired. Request a new upload URL.", status_code=410)

    try:
        obj_meta = await anyio.to_thread.run_sync(storage.get_metadata, object_key)
    except StorageNotConfiguredError:
        logger.exception("Storage not configured while reading object metadata")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Media storage is temporarily unavailable.",
        )

    if obj_meta is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Uploaded object not found in storage.",
        )

    rule = ALLOWED_MEDIA_RULES.get(mime_type)
    max_bytes = int(rule["max_bytes"]) if rule else 0  # type: ignore[arg-type]
    if rule is None or obj_meta.content_length <= 0 or obj_meta.content_length > max_bytes:
        return await _reject_outside_tx("Uploaded file size is invalid.")

    if not validate_magic_bytes(obj_meta.header_bytes, mime_type):
        return await _reject_outside_tx("Uploaded file content does not match the declared MIME type.")

    variants_json = None
    if mime_type.startswith("image/"):
        async with image_processing_gate.acquire():
            try:
                def _process_sync():
                    raw_bytes = storage.download_bytes(object_key, max_bytes)
                    try:
                        return process_image_variants(
                            raw_bytes, object_key, visibility=visibility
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
                logger.exception("Image processing failed for %s", object_key)
                return await _reject_outside_tx(
                    "Image could not be processed. It may be corrupted or too large.", variants_started=True,
                )

    public_url = (
        await anyio.to_thread.run_sync(storage.generate_access_url, object_key, 3600)
        if visibility == "public"
        else None
    )

    # PHASE 3: Short finalization transaction with row lock & race validation
    def _phase3_finalize(db: Session):
        auth = authenticate_user_in_session(request, creds, db)
        asset = (
            db.query(MediaAsset)
            .filter(MediaAsset.id == media_id)
            .with_for_update()
            .first()
        )
        if asset is None or asset.ownerId != auth.user_id:
            return ("deleted", None)
        if asset.status == MediaStatus.DELETED:
            plan = queue_cleanup(asset) if variants_json else None
            db.commit()
            return ("deleted", plan)

        if asset.status == MediaStatus.VERIFIED:
            # Competing completion already won; return idempotently without overwriting.
            return ("ok", _serialize_verified_media(asset, visibility))

        expires_at = asset.expiresAt
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
        if expires_at < datetime.now(timezone.utc):
            plan = None if is_asset_still_referenced(db, asset) else queue_cleanup(asset)
            db.commit()
            return ("expired", plan)

        asset.status = MediaStatus.VERIFIED
        asset.sizeBytes = obj_meta.content_length
        asset.publicUrl = public_url
        asset.variantsJson = variants_json
        db.commit()
        db.refresh(asset)
        return ("ok", _serialize_verified_media(asset, visibility))

    outcome, payload = await run_short_db_tx(_phase3_finalize, app=request.app)
    if outcome == "deleted":
        await cleanup_committed(payload)
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Media upload record not found.",
        )
    if outcome == "expired":
        await cleanup_committed(payload)
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail="Upload URL has expired. Request a new upload URL.",
        )
    return payload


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
        opaque_path = asset_access_path(db, asset, auth)
        if opaque_path:
            if variant != 'original': opaque_path += '?variant=' + variant
            return {"url": opaque_path, "expiresInSeconds": None, "expiresAt": None}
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
    asset = db.query(MediaAsset).filter(MediaAsset.id == media_id).populate_existing().with_for_update().first()
    if asset is None or asset.status == MediaStatus.DELETED:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media asset not found.")

    is_owner = asset.ownerId == auth.user_id
    if not is_owner and auth.role not in MEDIA_MODERATOR_ROLES:
        # Students and community moderators must not learn that someone else's asset exists.
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media asset not found.")

    plan = queue_cleanup(asset)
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
    perform_cleanup(db, [plan], get_media_storage)
    return {"ok": True}


@router.post(
    "/cleanup",
    dependencies=[Depends(require_roles(UserRole.ADMIN, UserRole.SUPER_ADMIN))],
)
def cleanup_expired_media(db: Session = Depends(get_db)):
    retries = pending_cleanup_plans(db)
    expired = (
        db.query(MediaAsset)
        .filter(
            MediaAsset.status == MediaStatus.PENDING_UPLOAD,
            MediaAsset.expiresAt < datetime.now(timezone.utc),
        )
        .order_by(MediaAsset.id.asc())
        .with_for_update(skip_locked=True)
        .limit(200)
        .all()
    )

    plans = [queue_cleanup(item) for item in expired if not is_asset_still_referenced(db, item)]
    cleaned = len(plans)

    orphan_cutoff = datetime.now(timezone.utc) - timedelta(hours=24)
    unattached_verified = (
        db.query(MediaAsset)
        .filter(
            MediaAsset.status == MediaStatus.VERIFIED,
            MediaAsset.createdAt < orphan_cutoff,
        )
        .order_by(MediaAsset.id.asc())
        .with_for_update(skip_locked=True)
        .limit(200)
        .all()
    )
    for item in unattached_verified:
        if not is_asset_still_referenced(db, item):
            plans.append(queue_cleanup(item))
    db.commit()
    perform_cleanup(db, plans, get_media_storage)
    succeeded = perform_cleanup(db, retries, get_media_storage)
    return {
        "cleaned": cleaned, "orphansCleaned": len(plans) - cleaned,
        "retried": len(retries), "retriedSucceeded": succeeded,
    }
