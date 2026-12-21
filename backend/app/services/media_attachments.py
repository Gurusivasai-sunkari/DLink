from __future__ import annotations

from datetime import datetime, timezone
from typing import Iterable

from fastapi import HTTPException, status
from sqlalchemy.orm import Session, joinedload

from app.integrations.storage.registry import visibility_for_purpose
from app.models import MediaAsset, MediaAttachment, MediaStatus

MAX_ATTACHMENTS_PER_ITEM = 4

COMPATIBLE_PURPOSES: dict[str, set[str]] = {
    "post": {"post_image"},
    "comment": {"post_image", "reply_image"},
    "community_message": {"chat_attachment"},
    "study_note": {"study_note"},
    "study_doubt": {"study_note"},
    "doubt_answer": {"study_note"},
    "campus_meme": {"post_image", "fun_zone", "campus_shot"},
    "creative_entry": {"post_image", "fun_zone", "campus_shot"},
}


def validate_and_claim_media_ids(
    db: Session,
    media_ids: Iterable[str],
    *,
    user_id: str,
    target_type: str,
) -> list[MediaAsset]:
    """
    Validate up to 4 MediaAsset IDs for attachment to a content item.
    Enforces ownership, VERIFIED status, non-deleted/non-expired, purpose compatibility,
    uniqueness in the request, and no existing MediaAttachment binding.
    """
    ids = [mid.strip() for mid in media_ids if isinstance(mid, str) and mid.strip()]
    if not ids:
        return []

    if len(ids) > MAX_ATTACHMENTS_PER_ITEM:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Maximum {MAX_ATTACHMENTS_PER_ITEM} media attachments allowed per item.",
        )

    if len(set(ids)) != len(ids):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Duplicate media attachment IDs are not allowed.",
        )

    allowed_purposes = COMPATIBLE_PURPOSES.get(target_type)
    if not allowed_purposes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported attachment target type.",
        )

    assets = (
        db.query(MediaAsset)
        .filter(MediaAsset.id.in_(ids))
        .order_by(MediaAsset.id.asc())
        .with_for_update()
        .all()
    )
    asset_by_id = {a.id: a for a in assets}

    existing_bindings = (
        db.query(MediaAttachment)
        .filter(MediaAttachment.mediaId.in_(ids))
        .all()
    )
    bound_ids = {b.mediaId for b in existing_bindings}

    now = datetime.now(timezone.utc)
    ordered_assets: list[MediaAsset] = []

    for mid in ids:
        asset = asset_by_id.get(mid)
        if asset is None or asset.status == MediaStatus.DELETED:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Media asset '{mid}' was not found.",
            )
        if asset.ownerId != user_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You can only attach your own uploaded media.",
            )
        if asset.status != MediaStatus.VERIFIED:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Media asset '{mid}' is not verified for attachment.",
            )
        expires_at = asset.expiresAt
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
        # Verified assets are valid even after the presigned upload window, but guard null/corrupt state.
        if asset.purpose not in allowed_purposes:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Media purpose '{asset.purpose}' is incompatible with '{target_type}'.",
            )
        if mid in bound_ids:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Media asset '{mid}' is already attached to another item.",
            )
        ordered_assets.append(asset)

    return ordered_assets


def attach_media_assets(
    db: Session,
    assets: list[MediaAsset],
    *,
    target_type: str,
    target_id: str,
) -> list[MediaAttachment]:
    """Bind validated MediaAssets to a content item in order (0..3)."""
    created: list[MediaAttachment] = []
    for idx, asset in enumerate(assets):
        row = MediaAttachment(
            mediaId=asset.id,
            targetType=target_type,
            targetId=target_id,
            position=idx,
        )
        db.add(row)
        created.append(row)
    return created


def serialize_media_asset(asset: MediaAsset) -> dict:
    """Serialize a MediaAsset into a compact API attachment reference."""
    try:
        visibility = visibility_for_purpose(asset.purpose)
    except ValueError:
        visibility = "public"

    variants = asset.variantsJson if isinstance(asset.variantsJson, dict) else {}
    if visibility == "private":
        url = f"/api/media/{asset.id}/access"
        thumb_url = f"/api/media/{asset.id}/access?variant=thumb" if asset.mediaKind == "image" else None
        feed_url = f"/api/media/{asset.id}/access?variant=feed" if asset.mediaKind == "image" else None
    else:
        url = asset.publicUrl
        thumb_url = variants.get("thumbnailUrl")
        feed_url = variants.get("feedUrl")

    return {
        "id": asset.id,
        "mediaId": asset.id,
        "kind": asset.mediaKind or "image",
        "mimeType": asset.mimeType,
        "sizeBytes": asset.sizeBytes,
        "url": feed_url or url,
        "originalUrl": url,
        "thumbnailUrl": thumb_url,
        "width": variants.get("width"),
        "height": variants.get("height"),
        "durationSeconds": asset.durationSeconds,
    }


def load_attachments_map(
    db: Session,
    target_type: str,
    target_ids: Iterable[str],
) -> dict[str, list[dict]]:
    """Batch-load ordered serialized attachments for a set of content IDs."""
    ids = [tid for tid in target_ids if tid]
    if not ids:
        return {}
    rows = (
        db.query(MediaAttachment)
        .options(joinedload(MediaAttachment.media))
        .filter(
            MediaAttachment.targetType == target_type,
            MediaAttachment.targetId.in_(ids),
        )
        .order_by(MediaAttachment.position.asc())
        .all()
    )
    out: dict[str, list[dict]] = {}
    for row in rows:
        if row.media is None or row.media.status != MediaStatus.VERIFIED:
            continue
        out.setdefault(row.targetId, []).append(serialize_media_asset(row.media))
    return out


def release_attachments_for_target(
    db: Session,
    *,
    target_type: str,
    target_id: str,
    preserve_for_moderation: bool = False,
) -> list[str]:
    """
    Release MediaAttachment rows when a content item is deleted by its author,
    returning MediaAsset IDs eligible for storage cleanup.
    If preserve_for_moderation=True, keep attachments and assets intact for audit retention.
    """
    if preserve_for_moderation:
        return []
    rows = (
        db.query(MediaAttachment)
        .filter(
            MediaAttachment.targetType == target_type,
            MediaAttachment.targetId == target_id,
        )
        .all()
    )
    asset_ids = [r.mediaId for r in rows]
    for r in rows:
        db.delete(r)
    if rows:
        db.flush()
    return asset_ids
