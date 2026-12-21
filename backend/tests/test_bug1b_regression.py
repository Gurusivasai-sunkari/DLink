"""BUG-1B: Backend regression tests for post deletion, media cleanup projection, presign errors, and Fun Zone R2 mediaIds."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.integrations.storage.base import PresignedUploadResult
from app.main import fastapi_app
from app.models import (
    Comment,
    Community,
    CommunityCategory,
    CommunityMember,
    MediaAsset,
    MediaAttachment,
    MediaStatus,
    ModerationStatus,
    Post,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token


def _make_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("ENVIRONMENT", "test")
    monkeypatch.setenv("JWT_SECRET", "bug1b-backend-test-secret-at-least-32-chars")
    monkeypatch.setenv("FRONTEND_URL", "http://localhost:5173")
    monkeypatch.setenv("REDIS_ENABLED", "false")
    monkeypatch.setenv("REALTIME_MANAGER", "memory")
    monkeypatch.setenv("RATE_LIMIT_BACKEND", "memory")
    monkeypatch.setenv("MEDIA_STORAGE_PROVIDER", "none")
    get_settings.cache_clear()

    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False)

    def _override_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    fastapi_app.dependency_overrides[get_db] = _override_db
    return engine, TestingSession


def test_post_deletion_with_shared_media_and_post_commit_resilience(monkeypatch: pytest.MonkeyPatch):
    _engine, SessionLocal = _make_env(monkeypatch)
    try:
        with SessionLocal() as db:
            u1 = User(
                email="b1b_owner@srmap.edu.in",
                displayName="Owner",
                handle="@b1b_owner",
                role=UserRole.STUDENT,
                onboardingCompleted=True,
            )
            u2 = User(
                email="b1b_other@srmap.edu.in",
                displayName="Other",
                handle="@b1b_other",
                role=UserRole.STUDENT,
                onboardingCompleted=True,
            )
            db.add_all([u1, u2])
            db.flush()

            a_priv = MediaAsset(
                ownerId=u1.id,
                objectKey="posts/u1/priv.webp",
                publicUrl="https://cdn.example/priv.webp",
                mimeType="image/webp",
                extension="webp",
                sizeBytes=1000,
                purpose="post_image",
                mediaKind="image",
                status=MediaStatus.VERIFIED,
                expiresAt=datetime.now(timezone.utc) + timedelta(days=1),
            )
            a_shared = MediaAsset(
                ownerId=u1.id,
                objectKey="posts/u1/shared.webp",
                publicUrl="https://cdn.example/shared.webp",
                mimeType="image/webp",
                extension="webp",
                sizeBytes=1000,
                purpose="post_image",
                mediaKind="image",
                status=MediaStatus.VERIFIED,
                expiresAt=datetime.now(timezone.utc) + timedelta(days=1),
            )
            db.add_all([a_priv, a_shared])
            db.flush()

            p1 = Post(
                authorId=u1.id,
                category="opinion",
                content="Post 1",
                imageUrls=[a_priv.publicUrl, a_shared.publicUrl],
                isSharedToCampus=True,
                moderationStatus=ModerationStatus.PUBLISHED,
            )
            p2 = Post(
                authorId=u1.id,
                category="opinion",
                content="Post 2 sharing media",
                imageUrls=[a_shared.publicUrl],
                isSharedToCampus=True,
                moderationStatus=ModerationStatus.PUBLISHED,
            )
            db.add_all([p1, p2])
            db.flush()
            db.add(Comment(postId=p1.id, authorId=u2.id, content="Nice"))
            db.commit()
            u1_id, u2_id, p1_id, priv_id, shared_id = u1.id, u2.id, p1.id, a_priv.id, a_shared.id

        tok1 = sign_auth_token(u1_id, UserRole.STUDENT)
        tok2 = sign_auth_token(u2_id, UserRole.STUDENT)

        # Simulate post-commit storage/realtime errors: deletion must still return 200
        monkeypatch.setattr("app.api.routes.posts.execute_media_cleanup", MagicMock(side_effect=RuntimeError("r2 down")))
        monkeypatch.setattr("app.api.routes.posts.emit_realtime_sync", MagicMock(side_effect=RuntimeError("rt down")))

        with TestClient(fastapi_app) as client:
            assert client.delete(f"/api/posts/{p1_id}", headers={"Authorization": f"Bearer {tok2}"}).status_code == 404
            assert client.delete("/api/posts/nonexistent", headers={"Authorization": f"Bearer {tok1}"}).status_code == 404
            res = client.delete(f"/api/posts/{p1_id}", headers={"Authorization": f"Bearer {tok1}"})
            assert res.status_code == 200

        with SessionLocal() as db:
            assert db.get(Post, p1_id).moderationStatus == ModerationStatus.REMOVED
            assert db.get(MediaAsset, priv_id).status == MediaStatus.DELETED
            # Shared media referenced by p2 must remain VERIFIED
            assert db.get(MediaAsset, shared_id).status == MediaStatus.VERIFIED
    finally:
        fastapi_app.dependency_overrides.clear()
        get_settings.cache_clear()


def test_presign_mocked_storage_and_operational_error_mapping(monkeypatch: pytest.MonkeyPatch):
    _engine, SessionLocal = _make_env(monkeypatch)
    try:
        with SessionLocal() as db:
            u = User(
                email="b1b_presign@srmap.edu.in",
                displayName="Presign User",
                handle="@b1b_presign",
                role=UserRole.STUDENT,
                onboardingCompleted=True,
            )
            db.add(u)
            db.commit()
            uid = u.id

        tok = sign_auth_token(uid, UserRole.STUDENT)
        fake_storage = MagicMock()
        fake_storage.is_configured.return_value = True
        fake_storage.create_presigned_upload_url.return_value = PresignedUploadResult(
            upload_url="https://r2.example.invalid/put",
            object_key="campus_shot/u/test.webp",
            expires_at=datetime.now(timezone.utc) + timedelta(minutes=5),
            required_headers={"Content-Type": "image/webp"},
        )
        monkeypatch.setattr("app.api.routes.media.get_media_storage", lambda _vis: fake_storage)

        with TestClient(fastapi_app) as client:
            ok_res = client.post(
                "/api/media/presign",
                headers={"Authorization": f"Bearer {tok}"},
                json={"fileName": "shot.webp", "mimeType": "image/webp", "sizeBytes": 2048, "purpose": "campus_shot"},
            )
            assert ok_res.status_code == 201
            assert ok_res.json()["mediaId"]

            # Simulate OperationalError on presign -> 503 Database is currently unreachable.
            fake_storage.create_presigned_upload_url.side_effect = OperationalError("stmt", {}, Exception("conn lost"))
            err_res = client.post(
                "/api/media/presign",
                headers={"Authorization": f"Bearer {tok}"},
                json={"fileName": "shot2.webp", "mimeType": "image/webp", "sizeBytes": 2048, "purpose": "campus_shot"},
            )
            assert err_res.status_code == 503
            assert err_res.json()["error"] == "Database is currently unreachable."
    finally:
        fastapi_app.dependency_overrides.clear()
        get_settings.cache_clear()


def test_fun_zone_campus_shot_and_meme_media_ids_association(monkeypatch: pytest.MonkeyPatch):
    _engine, SessionLocal = _make_env(monkeypatch)
    try:
        with SessionLocal() as db:
            u1 = User(
                email="b1b_fz1@srmap.edu.in",
                displayName="FZ One",
                handle="@b1b_fz1",
                role=UserRole.STUDENT,
                onboardingCompleted=True,
            )
            u2 = User(
                email="b1b_fz2@srmap.edu.in",
                displayName="FZ Two",
                handle="@b1b_fz2",
                role=UserRole.STUDENT,
                onboardingCompleted=True,
            )
            db.add_all([u1, u2])
            db.flush()

            shot_asset = MediaAsset(
                ownerId=u1.id,
                objectKey="campus_shot/u1/shot.webp",
                publicUrl="https://cdn.example/shot.webp",
                mimeType="image/webp",
                extension="webp",
                sizeBytes=1000,
                purpose="campus_shot",
                mediaKind="image",
                status=MediaStatus.VERIFIED,
                expiresAt=datetime.now(timezone.utc) + timedelta(days=1),
            )
            meme_asset = MediaAsset(
                ownerId=u1.id,
                objectKey="fun_zone/u1/meme.webp",
                publicUrl="https://cdn.example/meme.webp",
                mimeType="image/webp",
                extension="webp",
                sizeBytes=1000,
                purpose="fun_zone",
                mediaKind="image",
                status=MediaStatus.VERIFIED,
                expiresAt=datetime.now(timezone.utc) + timedelta(days=1),
            )
            pending_asset = MediaAsset(
                ownerId=u1.id,
                objectKey="fun_zone/u1/pending.webp",
                publicUrl="https://cdn.example/pending.webp",
                mimeType="image/webp",
                extension="webp",
                sizeBytes=1000,
                purpose="fun_zone",
                mediaKind="image",
                status=MediaStatus.PENDING_UPLOAD,
                expiresAt=datetime.now(timezone.utc) + timedelta(days=1),
            )
            db.add_all([shot_asset, meme_asset, pending_asset])
            db.commit()
            u1_id, u2_id = u1.id, u2.id
            shot_id, meme_id, pending_id = shot_asset.id, meme_asset.id, pending_asset.id

        tok1 = sign_auth_token(u1_id, UserRole.STUDENT)
        tok2 = sign_auth_token(u2_id, UserRole.STUDENT)

        with TestClient(fastapi_app) as client:
            # Valid Campus Shot with mediaIds
            r_shot = client.post(
                "/api/fun-zone/creative",
                headers={"Authorization": f"Bearer {tok1}"},
                json={"kind": "Photography", "title": "Main Gate", "content": "Sunset", "mediaIds": [shot_id], "isAnonymous": False},
            )
            assert r_shot.status_code == 201, r_shot.text
            assert r_shot.json()["entry"]["imageUrl"] == "https://cdn.example/shot.webp"
            assert len(r_shot.json()["entry"]["attachments"]) == 1

            # Valid Meme with mediaIds
            r_meme = client.post(
                "/api/fun-zone/memes",
                headers={"Authorization": f"Bearer {tok1}"},
                json={"tag": "MEME", "caption": "Finals week", "mediaIds": [meme_id], "isAnonymous": True},
            )
            assert r_meme.status_code == 201, r_meme.text
            assert r_meme.json()["meme"]["imageUrl"] == "https://cdn.example/meme.webp"
            assert r_meme.json()["meme"]["authorLabel"] == "Anonymous Student"

            # Cross-user media rejection
            r_cross = client.post(
                "/api/fun-zone/memes",
                headers={"Authorization": f"Bearer {tok2}"},
                json={"tag": "MEME", "caption": "Steal", "mediaIds": [meme_id], "isAnonymous": False},
            )
            assert r_cross.status_code in (400, 403, 404, 409)

            # Incomplete (PENDING_UPLOAD) asset rejection
            r_pend = client.post(
                "/api/fun-zone/memes",
                headers={"Authorization": f"Bearer {tok1}"},
                json={"tag": "MEME", "caption": "Pending", "mediaIds": [pending_id], "isAnonymous": False},
            )
            assert r_pend.status_code == 400
    finally:
        fastapi_app.dependency_overrides.clear()
        get_settings.cache_clear()
