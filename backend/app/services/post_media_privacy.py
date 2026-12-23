"""Opaque media references for anonymous posts/comments; no storage I/O during serialization."""
import io
from urllib.parse import unquote, urlsplit

import anyio
from botocore.exceptions import ClientError
from fastapi import HTTPException
from PIL import Image, ImageOps
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import load_only

from app.core.config import get_settings
from app.integrations.storage.registry import get_media_storage, visibility_for_purpose
from app.models import (
    CampusMeme,
    Comment,
    CreativeEntry,
    MediaAsset,
    MediaAttachment,
    MediaStatus,
    ModerationStatus,
    Post,
    UserRole,
)
from app.services.image_concurrency import image_processing_gate
from app.services.image_processor import MAX_DIMENSION, MAX_IMAGE_PIXELS
from app.services.saved_posts import post_visibility_condition

MAX_BYTES = 25 * 1024 * 1024


def _identifying(url, owner):
    return isinstance(url, str) and bool(owner) and owner in unquote(url)


def protect_attachments(items, post_id, author_id, anonymous):
    if not anonymous:
        return items
    result = []
    for item in items:
        if any(_identifying(item.get(key), author_id) for key in ('url','originalUrl','thumbnailUrl')):
            ident = item.get('mediaId') or item.get('id')
            path = f'/api/posts/{post_id}/media/{ident}/access'
            result.append({**item, 'url': path+'?variant=feed', 'originalUrl': path,
                'thumbnailUrl': path+'?variant=thumb' if item.get('thumbnailUrl') else None})
        else:
            result.append(item)
    return result


def protect_legacy_images(items, post_id, author_id, anonymous):
    return [f'/api/posts/{post_id}/legacy-media/{index}/access' if anonymous and _identifying(url, author_id)
            else url for index, url in enumerate(items)]


def protect_fun_zone_attachments(items, kind, item_id, author_id, anonymous):
    """Mask owner-ID-bearing legacy media URLs for anonymous Fun Zone memes/creative entries."""
    if not anonymous:
        return items
    result = []
    for item in items:
        if any(_identifying(item.get(key), author_id) for key in ('url', 'originalUrl', 'thumbnailUrl')):
            ident = item.get('mediaId') or item.get('id')
            path = f'/api/fun-zone/{kind}/{item_id}/media/{ident}/access'
            result.append({
                **item,
                'url': path + '?variant=feed',
                'originalUrl': path,
                'thumbnailUrl': path + '?variant=thumb' if item.get('thumbnailUrl') else None,
            })
        else:
            result.append(item)
    return result


def protect_fun_zone_image_url(image_url, protected_attachments, author_id, anonymous):
    """Replace an anonymous Fun Zone imageUrl that embeds author_id with its protected proxy path."""
    if not anonymous or not _identifying(image_url, author_id):
        return image_url
    if protected_attachments:
        return protected_attachments[0].get('url') or protected_attachments[0].get('originalUrl')
    return None


def authorize_media_post(db, auth, post_id):
    post = (db.query(Post).filter(Post.id == post_id, Post.moderationStatus != ModerationStatus.REMOVED,
        post_visibility_condition(auth)).options(load_only(Post.id, Post.authorId, Post.category,
        Post.isAnonymous, Post.moderationStatus, Post.imageUrls)).first())
    staff = auth.role in {UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MODERATOR, UserRole.COMMUNITY_MODERATOR}
    if post is None or (post.moderationStatus == ModerationStatus.PENDING_REVIEW and post.authorId != auth.user_id and not staff):
        raise HTTPException(404, 'Media not found.')
    return post


def asset_access_path(db, asset, auth):
    """Public-object access still must respect an attached item's canonical authorization."""
    binding = db.query(MediaAttachment.targetType, MediaAttachment.targetId).filter(
        MediaAttachment.mediaId == asset.id,
        MediaAttachment.targetType.in_(('post', 'comment', 'campus_meme', 'creative_entry')),
    ).first()
    if binding is None:
        return None
    if binding.targetType == 'comment':
        comment = db.query(Comment).filter(Comment.id == binding.targetId).first()
        if comment is None:
            raise HTTPException(404, 'Media not found.')
        post = authorize_media_post(db, auth, comment.postId)
        if comment.moderationStatus != ModerationStatus.PUBLISHED and comment.authorId != auth.user_id:
            raise HTTPException(404, 'Media not found.')
        anonymous = comment.isAnonymous
        proxy_path = f'/api/posts/{post.id}/media/{asset.id}/access'
    elif binding.targetType == 'post':
        post = authorize_media_post(db, auth, binding.targetId)
        anonymous = post.isAnonymous or post.category.lower() in {'confession','confessions'}
        proxy_path = f'/api/posts/{post.id}/media/{asset.id}/access'
    elif binding.targetType == 'campus_meme':
        meme = db.query(CampusMeme).filter(CampusMeme.id == binding.targetId).first()
        staff = auth.role in {UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MODERATOR, UserRole.COMMUNITY_MODERATOR}
        if meme is None or (meme.moderationStatus != ModerationStatus.PUBLISHED and meme.authorId != auth.user_id and not staff):
            raise HTTPException(404, 'Media not found.')
        anonymous = bool(meme.isAnonymous)
        proxy_path = f'/api/fun-zone/memes/{meme.id}/media/{asset.id}/access'
    else:
        entry = db.query(CreativeEntry).filter(CreativeEntry.id == binding.targetId).first()
        staff = auth.role in {UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MODERATOR, UserRole.COMMUNITY_MODERATOR}
        if entry is None or (entry.moderationStatus != ModerationStatus.PUBLISHED and entry.authorId != auth.user_id and not staff):
            raise HTTPException(404, 'Media not found.')
        anonymous = bool(entry.isAnonymous)
        proxy_path = f'/api/fun-zone/creative/{entry.id}/media/{asset.id}/access'
    variants = asset.variantsJson if isinstance(asset.variantsJson, dict) else {}
    if anonymous and any(_identifying(value, asset.ownerId) for value in [asset.publicUrl, *list(variants.values())]):
        return proxy_path
    return None


def fun_zone_asset_read_plan(db, auth, kind, item_id, media_id, variant):
    """Authorize and build a read plan for a Fun Zone meme or creative entry media asset."""
    staff = auth.role in {UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MODERATOR, UserRole.COMMUNITY_MODERATOR}
    if kind == 'memes':
        target_type = 'campus_meme'
        item = db.query(CampusMeme).filter(CampusMeme.id == item_id).first()
    elif kind == 'creative':
        target_type = 'creative_entry'
        item = db.query(CreativeEntry).filter(CreativeEntry.id == item_id).first()
    else:
        raise HTTPException(404, 'Media not found.')
    if item is None or item.moderationStatus == ModerationStatus.REMOVED:
        raise HTTPException(404, 'Media not found.')
    if item.moderationStatus != ModerationStatus.PUBLISHED and item.authorId != auth.user_id and not staff:
        raise HTTPException(404, 'Media not found.')
    asset = (
        db.query(MediaAsset)
        .join(MediaAttachment, MediaAttachment.mediaId == MediaAsset.id)
        .filter(
            MediaAttachment.targetType == target_type,
            MediaAttachment.targetId == item_id,
            MediaAsset.id == media_id,
            MediaAsset.status == MediaStatus.VERIFIED,
        )
        .first()
    )
    if asset is None or (asset.mediaKind or 'image') != 'image':
        raise HTTPException(404, 'Media not found.')
    key = asset.objectKey
    variants = asset.variantsJson if isinstance(asset.variantsJson, dict) else {}
    variant_key = variants.get('thumbnailKey' if variant == 'thumb' else 'feedKey') if variant != 'original' else None
    if isinstance(variant_key, str) and variant_key:
        key = variant_key
    return {
        'key': key,
        'visibility': visibility_for_purpose(asset.purpose),
        'mime': 'image/webp' if key.endswith('.webp') else asset.mimeType,
        'resize': variant if not variant_key else None,
    }


def asset_read_plan(db, auth, post_id, media_id, variant):
    authorize_media_post(db, auth, post_id)
    comments = select(Comment.id).where(Comment.postId == post_id, or_(
        Comment.moderationStatus == ModerationStatus.PUBLISHED,
        and_(Comment.moderationStatus == ModerationStatus.PENDING_REVIEW, Comment.authorId == auth.user_id)))
    binding = or_(and_(MediaAttachment.targetType == 'post', MediaAttachment.targetId == post_id),
                  and_(MediaAttachment.targetType == 'comment', MediaAttachment.targetId.in_(comments)))
    asset = (db.query(MediaAsset).join(MediaAttachment, MediaAttachment.mediaId == MediaAsset.id)
        .filter(MediaAsset.id == media_id, MediaAsset.status == MediaStatus.VERIFIED, binding).first())
    if asset is None or (asset.mediaKind or 'image') != 'image':
        raise HTTPException(404, 'Media not found.')
    key = asset.objectKey
    variants = asset.variantsJson if isinstance(asset.variantsJson, dict) else {}
    variant_key = variants.get('thumbnailKey' if variant == 'thumb' else 'feedKey') if variant != 'original' else None
    if isinstance(variant_key, str) and variant_key:
        key = variant_key
    return {'key':key, 'visibility':visibility_for_purpose(asset.purpose),
            'mime':'image/webp' if key.endswith('.webp') else asset.mimeType,
            'resize':variant if not variant_key else None}


def legacy_read_plan(db, auth, post_id, slot, variant):
    post = authorize_media_post(db, auth, post_id)
    if slot < 0 or slot >= min(len(post.imageUrls),4):
        raise HTTPException(404, 'Media not found.')
    raw = urlsplit(post.imageUrls[slot]); base = urlsplit(get_settings().s3_public_url.rstrip('/')+'/')
    if not base.netloc or (raw.scheme,raw.netloc) != (base.scheme,base.netloc) or not raw.path.startswith(base.path):
        raise HTTPException(404, 'Media not found.')
    key = unquote(raw.path[len(base.path):])
    if not key or '\x00' in key or '..' in key.split('/'):
        raise HTTPException(404, 'Media not found.')
    return {'key':key,'visibility':'public','mime':'application/octet-stream','resize':variant}


def _sanitize_image(raw, variant):
    try:
        with Image.open(io.BytesIO(raw)) as image:
            if image.width*image.height > MAX_IMAGE_PIXELS or max(image.size)>MAX_DIMENSION:
                raise ValueError()
            oriented = ImageOps.exif_transpose(image)
            try:
                clean = oriented.convert('RGBA' if oriented.mode == 'RGBA' else 'RGB')
                try:
                    if variant != 'original':
                        edge = 320 if variant == 'thumb' else 1080
                        clean.thumbnail((edge,edge))
                    output=io.BytesIO();clean.save(output,format='WEBP',quality=84)
                    return output.getvalue()
                finally:
                    clean.close()
            finally:
                if oriented is not image: oriented.close()
    except (OSError, ValueError, Image.DecompressionBombError):
        raise HTTPException(404, 'Media not found.') from None


async def read_media_bytes(plan):
    # The caller has already closed its short authorization transaction.
    async with image_processing_gate.acquire():
        storage = get_media_storage(plan['visibility'])
        try:
            raw = await anyio.to_thread.run_sync(storage.download_bytes, plan['key'], MAX_BYTES+1)
        except ClientError as error:
            if str(error.response.get('Error',{}).get('Code')) in {'404','NoSuchKey','NotFound'}:
                raise HTTPException(404,'Media not found.') from None
            raise
        if len(raw)>MAX_BYTES:
            raise HTTPException(404, 'Media not found.')
        if plan['resize'] is not None:
            return await anyio.to_thread.run_sync(_sanitize_image, raw, plan['resize']), 'image/webp'
        return raw, plan['mime']
