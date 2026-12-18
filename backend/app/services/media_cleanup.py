import logging
import re
from typing import Iterable

from sqlalchemy import or_
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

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


def delete_storage_objects_with_retry_state(storage, asset: MediaAsset) -> bool:
    """
    Attempt to delete original + variant objects from storage.
    Always leaves MediaAsset.status = DELETED; records cleanupPending in variantsJson
    if any storage delete fails so /api/media/cleanup can retry safely.
    """
    keys = (
        list(asset.variantsJson.get("pendingKeys", []))
        if isinstance(asset.variantsJson, dict)
        and asset.variantsJson.get("cleanupPending") is True
        and isinstance(asset.variantsJson.get("pendingKeys"), list)
        and asset.variantsJson.get("pendingKeys")
        else collect_asset_keys(asset)
    )

    failed_keys: list[str] = []
    for key in keys:
        try:
            storage.delete(key)
        except Exception as exc:
            logger.warning(
                "Media cleanup delete failed for key=%s (%s)",
                key,
                type(exc).__name__,
            )
            failed_keys.append(key)

    meta = dict(asset.variantsJson) if isinstance(asset.variantsJson, dict) else {}
    if failed_keys:
        meta["cleanupPending"] = True
        meta["pendingKeys"] = failed_keys
        meta["cleanupAttempts"] = int(meta.get("cleanupAttempts") or 0) + 1
        asset.variantsJson = meta
        flag_modified(asset, "variantsJson")
        return False

    if "cleanupPending" in meta or "pendingKeys" in meta:
        meta.pop("cleanupPending", None)
        meta.pop("pendingKeys", None)
        asset.variantsJson = meta or None
        flag_modified(asset, "variantsJson")
    return True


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

    posts_q = db.query(Post).filter(Post.moderationStatus != ModerationStatus.REMOVED)
    if exclude_post_id:
        posts_q = posts_q.filter(Post.id != exclude_post_id)
    for post in posts_q.all():
        for url in post.imageUrls or []:
            if url in refs or (isinstance(url, str) and url.startswith(access_path)):
                return True

    msgs_q = db.query(CommunityMessage).filter(
        CommunityMessage.moderationStatus != ModerationStatus.REMOVED,
        CommunityMessage.imageUrl.is_not(None),
    )
    if exclude_message_id:
        msgs_q = msgs_q.filter(CommunityMessage.id != exclude_message_id)
    for msg in msgs_q.all():
        if msg.imageUrl and (msg.imageUrl in refs or msg.imageUrl.startswith(access_path)):
            return True

    notes = db.query(StudyNote).filter(StudyNote.fileUrl.is_not(None)).all()
    for note in notes:
        if note.fileUrl and (note.fileUrl in refs or note.fileUrl.startswith(access_path)):
            return True

    for meme in db.query(CampusMeme).filter(CampusMeme.imageUrl.is_not(None)).all():
        if meme.imageUrl and (meme.imageUrl in refs or meme.imageUrl.startswith(access_path)):
            return True

    for entry in db.query(CreativeEntry).filter(CreativeEntry.imageUrl.is_not(None)).all():
        if entry.imageUrl and (entry.imageUrl in refs or entry.imageUrl.startswith(access_path)):
            return True

    if db.query(MediaAttachment).filter(MediaAttachment.mediaId == asset.id).first() is not None:
        return True

    return False


def prepare_media_cleanup_by_ids(
    db: Session,
    media_ids: Iterable[str],
    *,
    exclude_post_id: str | None = None,
    exclude_message_id: str | None = None,
) -> list[str]:
    """
    Phase 1 (before db.commit()): mark unreferenced MediaAsset rows (by ID) as DELETED
    and return their IDs for post-commit R2 cleanup.
    """
    ids = [mid for mid in media_ids if mid]
    if not ids:
        return []
    assets = (
        db.query(MediaAsset)
        .filter(MediaAsset.id.in_(ids), MediaAsset.status != MediaStatus.DELETED)
        .all()
    )
    cleanup_ids: list[str] = []
    for asset in assets:
        if is_asset_still_referenced(
            db,
            asset,
            exclude_post_id=exclude_post_id,
            exclude_message_id=exclude_message_id,
        ):
            continue
        asset.status = MediaStatus.DELETED
        cleanup_ids.append(asset.id)
    return cleanup_ids


def prepare_media_cleanup(
    db: Session,
    urls: Iterable[str],
    *,
    exclude_post_id: str | None = None,
    exclude_message_id: str | None = None,
) -> list[str]:
    """
    Phase 1 (before db.commit()): revoke access by marking unreferenced MediaAsset rows
    DELETED inside the caller's transaction and return their IDs for post-commit R2 cleanup.
    """
    assets = find_assets_for_urls(db, urls)
    asset_ids: list[str] = []
    for asset in assets:
        if is_asset_still_referenced(
            db,
            asset,
            exclude_post_id=exclude_post_id,
            exclude_message_id=exclude_message_id,
        ):
            continue
        asset.status = MediaStatus.DELETED
        meta = dict(asset.variantsJson) if isinstance(asset.variantsJson, dict) else {}
        meta["cleanupPending"] = True
        meta["pendingKeys"] = collect_asset_keys(asset)
        asset.variantsJson = meta
        flag_modified(asset, "variantsJson")
        asset_ids.append(asset.id)
    return asset_ids


def execute_media_cleanup(db: Session, asset_ids: list[str]) -> int:
    """
    Phase 2 (after db.commit()): delete R2 objects for already-committed DELETED assets.
    Persists cleanupPending/pendingKeys in a separate transaction if R2 deletion fails.
    """
    if not asset_ids:
        return 0

    assets = db.query(MediaAsset).filter(MediaAsset.id.in_(asset_ids)).all()
    cleaned = 0
    needs_commit = False
    for asset in assets:
        if asset.status != MediaStatus.DELETED:
            continue
        try:
            visibility = visibility_for_purpose(asset.purpose)
        except ValueError:
            visibility = "public"
        storage = get_media_storage(visibility)
        if storage.is_configured():
            delete_storage_objects_with_retry_state(storage, asset)
            needs_commit = True
        cleaned += 1

    if needs_commit:
        try:
            db.commit()
        except Exception as exc:
            logger.warning("Could not persist media cleanup retry state (%s)", type(exc).__name__)
            db.rollback()
    return cleaned


def retry_pending_deleted_media_cleanup(db: Session, limit: int = 200) -> dict[str, int]:
    """Retry R2 deletion for previously deleted MediaAssets marked cleanupPending in SQL."""
    pending_assets = (
        db.query(MediaAsset)
        .filter(
            MediaAsset.status == MediaStatus.DELETED,
            MediaAsset.variantsJson["cleanupPending"].as_boolean().is_(True),
        )
        .limit(limit)
        .all()
    )
    retried = 0
    succeeded = 0
    for asset in pending_assets:
        retried += 1
        try:
            visibility = visibility_for_purpose(asset.purpose)
        except ValueError:
            visibility = "public"
        storage = get_media_storage(visibility)
        if storage.is_configured() and delete_storage_objects_with_retry_state(storage, asset):
            succeeded += 1
    return {"retried": retried, "succeeded": succeeded}
