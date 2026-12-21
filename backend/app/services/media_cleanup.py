import logging
import re
import uuid
from dataclasses import dataclass
from typing import Iterable

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.integrations.storage.registry import get_media_storage, visibility_for_purpose
from app.models import (
    CampusMeme,
    CommunityMessage,
    CreativeEntry,
    MediaAsset,
    MediaAttachment,
    MediaStatus,
    ModerationStatus,
    Post,
    StudyNote,
)
from app.services.image_processor import variant_object_keys

logger = logging.getLogger("dlink.media.cleanup")

_ACCESS_PATH_RE = re.compile(r"/api/media/([^/?#]+)/access")


def collect_asset_keys(asset: MediaAsset) -> list[str]:
    """Return all R2 object keys (original + variants) belonging to a MediaAsset."""
    keys: list[str] = [asset.objectKey]
    if isinstance(asset.variantsJson, dict):
        for field in ("thumbnailKey", "feedKey"):
            val = asset.variantsJson.get(field)
            if isinstance(val, str) and val and val not in keys:
                keys.append(val)
        pending = asset.variantsJson.get("pendingKeys")
        if isinstance(pending, list):
            for val in pending:
                if isinstance(val, str) and val and val not in keys:
                    keys.append(val)
    if asset.mimeType.startswith("image/"):
        for val in variant_object_keys(asset.objectKey):
            if val not in keys:
                keys.append(val)
    return keys


@dataclass(frozen=True)
class CleanupPlan:
    asset_id: str
    purpose: str
    generation: str | None
    keys: tuple[str, ...]


def queue_cleanup(asset: MediaAsset) -> CleanupPlan:
    """Create a durable obligation, including variants a concurrent processor may have written."""
    keys = collect_asset_keys(asset)
    generation = uuid.uuid4().hex
    meta = asset.variantsJson if isinstance(asset.variantsJson, dict) else {}
    asset.status = MediaStatus.DELETED
    asset.variantsJson = {
        **meta, "cleanupPending": True,
        "pendingKeys": keys, "cleanupGeneration": generation,
    }
    return CleanupPlan(asset.id, asset.purpose, generation, tuple(keys))


def delete_cleanup_keys(storage, plan: CleanupPlan) -> set[str]:
    """No database objects are passed to external storage."""
    if not storage.is_configured():
        return set(plan.keys)
    delete_many = getattr(storage, "delete_many", None)
    if callable(delete_many):
        try:
            return set(delete_many(list(plan.keys)))
        except Exception:
            logger.warning("Storage batch cleanup failed for asset %s", plan.asset_id)
            return set(plan.keys)
    failed = set()
    for key in plan.keys:
        try:
            storage.delete(key)
        except Exception:
            failed.add(key)
    return failed


def reconcile_cleanup(db: Session, plan: CleanupPlan, failed: set[str]) -> bool:
    asset = (db.query(MediaAsset).filter(MediaAsset.id == plan.asset_id)
             .populate_existing().with_for_update().first())
    meta = dict(asset.variantsJson) if asset and isinstance(asset.variantsJson, dict) else {}
    if (not asset or asset.status != MediaStatus.DELETED or not meta.get("cleanupPending")
            or meta.get("cleanupGeneration") != plan.generation):
        db.rollback()
        return False
    succeeded = set(plan.keys) - failed
    remaining = [k for k in meta.get("pendingKeys", []) if k not in succeeded]
    if remaining:
        meta["pendingKeys"] = remaining
        meta["cleanupAttempts"] = int(meta.get("cleanupAttempts") or 0) + 1
    else:
        for field in ("cleanupPending", "pendingKeys", "cleanupGeneration"):
            meta.pop(field, None)
    asset.variantsJson = meta or None
    try:
        db.commit()
    except Exception:
        db.rollback()
        logger.warning("Retry state could not be updated for asset %s", plan.asset_id)
        return False
    return not remaining


def _extract_media_ids(urls: Iterable[str]) -> set[str]:
    ids: set[str] = set()
    for raw in urls:
        if not isinstance(raw, str):
            continue
        m = _ACCESS_PATH_RE.search(raw)
        if m:
            ids.add(m.group(1))
    return ids


def find_assets_for_urls(db: Session, urls: Iterable[str]) -> list[MediaAsset]:
    """Find non-deleted MediaAsset rows matching any URL or /api/media/{id}/access path."""
    url_set = {u for u in urls if isinstance(u, str) and u}
    if not url_set:
        return []

    media_ids = _extract_media_ids(url_set)
    conditions = [
        MediaAsset.publicUrl.in_(url_set),
        MediaAsset.variantsJson["feedUrl"].as_string().in_(url_set),
        MediaAsset.variantsJson["thumbnailUrl"].as_string().in_(url_set),
    ]
    if media_ids:
        conditions.append(MediaAsset.id.in_(media_ids))

    candidates = (
        db.query(MediaAsset)
        .filter(
            MediaAsset.status != MediaStatus.DELETED,
            or_(*conditions),
        )
        .all()
    )
    matched: list[MediaAsset] = []
    for asset in candidates:
        if asset.id in media_ids:
            matched.append(asset)
            continue
        if asset.publicUrl and asset.publicUrl in url_set:
            matched.append(asset)
            continue
        if isinstance(asset.variantsJson, dict):
            if (
                asset.variantsJson.get("feedUrl") in url_set
                or asset.variantsJson.get("thumbnailUrl") in url_set
            ):
                matched.append(asset)
    return matched


def _asset_reference_urls(asset: MediaAsset) -> set[str]:
    refs = {f"/api/media/{asset.id}/access"}
    if asset.publicUrl:
        refs.add(asset.publicUrl)
    if isinstance(asset.variantsJson, dict):
        for field in ("feedUrl", "thumbnailUrl"):
            val = asset.variantsJson.get(field)
            if isinstance(val, str) and val:
                refs.add(val)
    return refs


def is_asset_still_referenced(
    db: Session,
    asset: MediaAsset,
    *,
    exclude_post_id: str | None = None,
    exclude_message_id: str | None = None,
) -> bool:
    """Return True if any active Post, CommunityMessage, or StudyNote still references asset."""
    refs = _asset_reference_urls(asset)
    access_path = f"/api/media/{asset.id}/access"

    posts_q = db.query(Post.imageUrls).filter(Post.moderationStatus != ModerationStatus.REMOVED)
    if exclude_post_id:
        posts_q = posts_q.filter(Post.id != exclude_post_id)
    for (image_urls,) in posts_q.all():
        for url in image_urls or []:
            if url in refs or (isinstance(url, str) and url.startswith(access_path)):
                return True

    msgs_q = db.query(CommunityMessage.imageUrl).filter(
        CommunityMessage.moderationStatus != ModerationStatus.REMOVED,
        CommunityMessage.imageUrl.is_not(None),
    )
    if exclude_message_id:
        msgs_q = msgs_q.filter(CommunityMessage.id != exclude_message_id)
    for (image_url,) in msgs_q.all():
        if image_url and (image_url in refs or image_url.startswith(access_path)):
            return True

    for (file_url,) in db.query(StudyNote.fileUrl).filter(StudyNote.fileUrl.is_not(None)).all():
        if file_url and (file_url in refs or file_url.startswith(access_path)):
            return True

    for (image_url,) in db.query(CampusMeme.imageUrl).filter(CampusMeme.imageUrl.is_not(None)).all():
        if image_url and (image_url in refs or image_url.startswith(access_path)):
            return True

    for (image_url,) in db.query(CreativeEntry.imageUrl).filter(CreativeEntry.imageUrl.is_not(None)).all():
        if image_url and (image_url in refs or image_url.startswith(access_path)):
            return True

    if db.query(MediaAttachment).filter(MediaAttachment.mediaId == asset.id).first() is not None:
        return True

    return False


def _mark_assets_for_cleanup(
    db: Session,
    assets: Iterable[MediaAsset],
    *,
    exclude_post_id: str | None = None,
    exclude_message_id: str | None = None,
) -> list[str]:
    """
    Mark unreferenced MediaAsset rows as DELETED and persist durable cleanupPending/pendingKeys
    metadata inside the caller's transaction before db.commit().
    """
    asset_ids: list[str] = []
    for asset in assets:
        if asset.status == MediaStatus.DELETED:
            continue
        if is_asset_still_referenced(
            db,
            asset,
            exclude_post_id=exclude_post_id,
            exclude_message_id=exclude_message_id,
        ):
            continue
        queue_cleanup(asset)
        asset_ids.append(asset.id)
    return asset_ids


def prepare_media_cleanup_by_ids(
    db: Session,
    media_ids: Iterable[str],
    *,
    exclude_post_id: str | None = None,
    exclude_message_id: str | None = None,
) -> list[str]:
    """
    Phase 1 (before db.commit()): lock and mark unreferenced MediaAsset rows (by ID) as DELETED
    with durable cleanupPending metadata, returning their IDs for post-commit R2 cleanup.
    """
    ids = sorted({mid for mid in media_ids if mid})
    if not ids:
        return []
    assets = (
        db.query(MediaAsset)
        .filter(MediaAsset.id.in_(ids), MediaAsset.status != MediaStatus.DELETED)
        .order_by(MediaAsset.id.asc())
        .with_for_update()
        .all()
    )
    return _mark_assets_for_cleanup(
        db,
        assets,
        exclude_post_id=exclude_post_id,
        exclude_message_id=exclude_message_id,
    )


def prepare_media_cleanup(
    db: Session,
    urls: Iterable[str],
    *,
    exclude_post_id: str | None = None,
    exclude_message_id: str | None = None,
) -> list[str]:
    """
    Phase 1 (before db.commit()): revoke access by locking and marking unreferenced MediaAsset rows
    DELETED inside the caller's transaction and return their IDs for post-commit R2 cleanup.
    """
    assets = find_assets_for_urls(db, urls)
    if not assets:
        return []
    ids = sorted({a.id for a in assets})
    locked_assets = (
        db.query(MediaAsset)
        .filter(MediaAsset.id.in_(ids), MediaAsset.status != MediaStatus.DELETED)
        .order_by(MediaAsset.id.asc())
        .with_for_update()
        .all()
    )
    return _mark_assets_for_cleanup(
        db,
        locked_assets,
        exclude_post_id=exclude_post_id,
        exclude_message_id=exclude_message_id,
    )


def _pending_plans(query, limit=None) -> list[CleanupPlan]:
    plans = []
    query = query.filter(
        MediaAsset.status == MediaStatus.DELETED,
        MediaAsset.variantsJson["cleanupPending"].as_boolean().is_(True),
    ).order_by(MediaAsset.id)
    if limit is not None:
        query = query.limit(limit)
    for asset in query.all():
        meta = asset.variantsJson
        plans.append(CleanupPlan(asset.id, asset.purpose, meta.get("cleanupGeneration"),
                                 tuple(meta.get("pendingKeys") or collect_asset_keys(asset))))
    return plans


def perform_cleanup(db, plans, storage_for):
    succeeded = 0
    for plan in plans:
        try:
            visibility = visibility_for_purpose(plan.purpose)
        except ValueError:
            visibility = "public"  # Legacy single-bucket uploads.
        storage = storage_for(visibility)
        failed = delete_cleanup_keys(storage, plan)
        succeeded += reconcile_cleanup(db, plan, failed)
    return succeeded


def execute_media_cleanup(db: Session, asset_ids: list[str]) -> int:
    """Caller has committed the tombstones. End the snapshot before external I/O."""
    if not asset_ids:
        return 0
    plans = _pending_plans(db.query(MediaAsset).filter(MediaAsset.id.in_(asset_ids)))
    db.commit()
    perform_cleanup(db, plans, get_media_storage)
    return len(plans)


def pending_cleanup_plans(db, limit=200):
    return _pending_plans(db.query(MediaAsset), limit)


def retry_pending_deleted_media_cleanup(db: Session, limit: int = 200) -> dict[str, int]:
    plans = pending_cleanup_plans(db, limit)
    db.commit()
    return {"retried": len(plans), "succeeded": perform_cleanup(db, plans, get_media_storage)}
