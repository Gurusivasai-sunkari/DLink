"""Permanent regression tests for anonymous media privacy & ownership integrity (DEPLOY-03D)."""
from __future__ import annotations

import io
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.integrations.storage.base import MediaStorageProvider, PresignedUploadResult, StorageObjectMetadata
from app.integrations.storage.registry import (
    generate_object_key,
    set_media_storage_for_tests,
    visibility_for_purpose,
)
from app.main import fastapi_app
from app.models import (
    CampusMeme,
    Comment,
    Community,
    CommunityCategory,
    CommunityMember,
    CommunityMessage,
    CreativeEntry,
    DoubtAnswer,
    MediaAsset,
    MediaAttachment,
    MediaStatus,
    ModerationStatus,
    Post,
    StudyDoubt,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token
from app.services.image_processor import variant_object_keys
from app.services.media_cleanup import collect_asset_keys, queue_cleanup
from app.services.post_media_privacy import (
    asset_access_path,
    protect_attachments,
    protect_fun_zone_attachments,
    protect_fun_zone_image_url,
    protect_legacy_images,
)
from app.security.jwt import AuthPayload


def _tiny_webp_bytes() -> bytes:
    buf = io.BytesIO()
    img = Image.new("RGB", (8, 8), color=(120, 140, 160))
    img.save(buf, format="WEBP")
    return buf.getvalue()


class _FakeStorage(MediaStorageProvider):
    def __init__(self, visibility: str):
        self.visibility = visibility
        self.objects: dict[str, bytes] = {}
        self.deleted: list[str] = []

    @property
    def provider_name(self) -> str:
        return "fake"

    def is_configured(self) -> bool:
        return True

    def upload(self, object_key: str, data: bytes, mime_type: str) -> str:
        self.objects[object_key] = data
        return f"https://cdn.synthetic.invalid/{object_key}"

    def create_presigned_upload_url(self, object_key: str, mime_type: str, size_bytes: int, expires_in_seconds: int = 300) -> PresignedUploadResult:
        return PresignedUploadResult(
            upload_url=f"https://upload.synthetic.invalid/{object_key}",
            object_key=object_key,
            expires_at=datetime.now(timezone.utc) + timedelta(seconds=expires_in_seconds),
            required_headers={"Content-Type": mime_type},
        )

    def get_metadata(self, object_key: str) -> StorageObjectMetadata | None:
        data = self.objects.get(object_key)
        if data is None:
            return None
        return StorageObjectMetadata(
            object_key=object_key,
            content_length=len(data),
            content_type="image/webp",
            etag="etag-fake",
            header_bytes=data[:32],
        )

    def download_bytes(self, object_key: str, max_bytes: int) -> bytes:
        return self.objects[object_key][:max_bytes]

    def delete(self, object_key: str) -> None:
        self.deleted.append(object_key)
        self.objects.pop(object_key, None)

    def generate_access_url(self, object_key: str, expires_in_seconds: int = 3600) -> str:
        if self.visibility == "public":
            return f"https://cdn.synthetic.invalid/{object_key}"
        return f"https://private.synthetic.invalid/{object_key}?sig=fake"


@pytest.fixture()
def privacy_env(monkeypatch):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)

    pub = _FakeStorage("public")
    priv = _FakeStorage("private")
    set_media_storage_for_tests(pub, private_provider=priv)

    with factory() as db:
        users = [
            ("student-a", "Alice Secret", "@alice_s", UserRole.STUDENT),
            ("student-b", "Bob Viewer", "@bob_v", UserRole.STUDENT),
            ("nonmember", "Carol Out", "@carol_o", UserRole.STUDENT),
            ("cmod", "Dan CMod", "@dan_cmod", UserRole.COMMUNITY_MODERATOR),
            ("mod", "Eve Mod", "@eve_mod", UserRole.MODERATOR),
            ("admin", "Frank Admin", "@frank_adm", UserRole.ADMIN),
        ]
        for uid, name, handle, role in users:
            db.add(
                User(
                    id=uid,
                    displayName=name,
                    email=f"{uid}@synthetic.invalid",
                    handle=handle,
                    role=role,
                    onboardingCompleted=True,
                    mustChangePassword=False,
                    discoverable=True,
                )
            )
        comm = Community(
            id="comm-1",
            name="Test Club",
            description="Test community description",
            category=CommunityCategory.CLUB,
            isActive=True,
            isArchived=False,
        )
        db.add(comm)
        db.add(CommunityMember(id="cm-a", communityId="comm-1", userId="student-a", status="JOINED"))
        db.add(CommunityMember(id="cm-b", communityId="comm-1", userId="student-b", status="JOINED"))
        db.add(CommunityMember(id="cm-cmod", communityId="comm-1", userId="cmod", status="JOINED", isModerator=True))
        db.commit()

    def _override_db():
        with factory() as db:
            yield db

    old_overrides = dict(fastapi_app.dependency_overrides)
    fastapi_app.dependency_overrides[get_db] = _override_db

    # Patch run_short_db_tx to use our isolated SQLite factory for async proxy endpoints.
    import app.database.session as db_session_mod

    monkeypatch.setattr(db_session_mod, "get_session_factory", lambda: factory)

    emitted: list[tuple[str, dict, dict]] = []
    monkeypatch.setattr(
        "app.api.routes.fun_zone.emit_realtime_sync",
        lambda name, payload, **kw: emitted.append((name, payload, kw)),
    )
    monkeypatch.setattr(
        "app.api.routes.communities.emit_realtime_sync",
        lambda name, payload, **kw: emitted.append((name, payload, kw)),
    )
    monkeypatch.setattr(
        "app.api.routes.study.emit_realtime_sync",
        lambda name, payload, **kw: emitted.append((name, payload, kw)),
    )
    monkeypatch.setattr(
        "app.api.routes.posts.emit_realtime_sync",
        lambda name, payload, **kw: emitted.append((name, payload, kw)),
    )

    roles = {
        "cmod": UserRole.COMMUNITY_MODERATOR,
        "mod": UserRole.MODERATOR,
        "admin": UserRole.ADMIN,
    }

    def headers(uid: str) -> dict[str, str]:
        return {"Authorization": f"Bearer {sign_auth_token(uid, roles.get(uid, UserRole.STUDENT))}"}

    client = TestClient(fastapi_app, raise_server_exceptions=False)
    try:
        yield factory, client, headers, pub, priv, emitted
    finally:
        client.close()
        set_media_storage_for_tests(None)
        fastapi_app.dependency_overrides.clear()
        fastapi_app.dependency_overrides.update(old_overrides)
        engine.dispose()
        get_settings.cache_clear()


# --- A, B, C, D, E: Opaque object keys & variants ---

def test_generate_object_key_is_opaque_and_distinct():
    k1 = generate_object_key("post_image", "student-secret-id-123", "webp")
    k2 = generate_object_key("post_image", "student-secret-id-123", "webp")
    k3 = generate_object_key("post_image", "other-user-id-456", "webp")

    for k in (k1, k2, k3):
        assert k.startswith("uploads/post_image/")
        assert k.endswith(".webp")
        assert "student-secret-id-123" not in k
        assert "other-user-id-456" not in k
        # Exactly 3 segments: uploads / purpose / uuid.ext
        assert len(k.split("/")) == 3

    assert k1 != k2
    assert k1 != k3

    for k in (k1, k2):
        thumb, feed = variant_object_keys(k)
        assert "student-secret-id-123" not in thumb
        assert "student-secret-id-123" not in feed
        assert thumb.endswith("_thumb.webp")
        assert feed.endswith("_feed.webp")


def test_bucket_visibility_routing_unchanged():
    assert visibility_for_purpose("post_image") == "public"
    assert visibility_for_purpose("reply_image") == "public"
    assert visibility_for_purpose("fun_zone") == "public"
    assert visibility_for_purpose("campus_shot") == "public"
    assert visibility_for_purpose("chat_attachment") == "private"
    assert visibility_for_purpose("study_note") == "private"


# --- F, G, H, R, S: Anonymous post My Posts vs public profile & deletion ---

def test_anonymous_post_my_posts_vs_public_profile_and_deletion(privacy_env):
    factory, client, headers, pub, _, _ = privacy_env
    key = generate_object_key("post_image", "student-a", "webp")
    assert "student-a" not in key
    url = f"https://cdn.synthetic.invalid/{key}"

    with factory() as db:
        asset = MediaAsset(
            id="asset-anon-post",
            ownerId="student-a",
            objectKey=key,
            mimeType="image/webp",
            extension="webp",
            sizeBytes=100,
            purpose="post_image",
            mediaKind="image",
            status=MediaStatus.VERIFIED,
            publicUrl=url,
            variantsJson={"feedUrl": url, "thumbnailUrl": url},
            expiresAt=datetime.now(timezone.utc) + timedelta(minutes=5),
        )
        post = Post(
            id="post-anon-1",
            authorId="student-a",
            category="confession",
            isAnonymous=True,
            content="Secret confession text",
            imageUrls=[url],
            moderationStatus=ModerationStatus.PUBLISHED,
        )
        db.add_all([asset, post])
        db.flush()
        db.add(MediaAttachment(mediaId=asset.id, targetType="post", targetId=post.id, position=0))
        db.commit()

    # Owner sees it in My Posts with ownership flag
    my_posts = client.get("/api/users/me/posts", headers=headers("student-a"))
    assert my_posts.status_code == 200
    assert any(p["id"] == "post-anon-1" and p.get("isOwnPost") is True for p in my_posts.json()["posts"])

    # Another student does NOT see it on Student A's public profile
    pub_profile = client.get("/api/users/student-a/public", headers=headers("student-b"))
    assert pub_profile.status_code == 200
    assert all(p["id"] != "post-anon-1" for p in pub_profile.json()["posts"])

    # Another student sees the post in detail without Student A's identity or ID in media URLs
    detail = client.get("/api/posts/post-anon-1", headers=headers("student-b"))
    assert detail.status_code == 200
    raw = detail.text
    assert "student-a" not in raw
    assert "Alice Secret" not in raw
    assert "@alice_s" not in raw

    # Non-owner cannot delete
    bad_del = client.delete("/api/posts/post-anon-1", headers=headers("student-b"))
    assert bad_del.status_code in (403, 404)

    # Owner can delete
    ok_del = client.delete("/api/posts/post-anon-1", headers=headers("student-a"))
    assert ok_del.status_code == 200


# --- I, J, V: Legacy owner-ID-bearing URLs masked for posts & comments ---

def test_legacy_owner_id_urls_masked_for_posts_and_comments():
    owner = "legacy-user-999"
    legacy_url = f"https://cdn.synthetic.invalid/uploads/post_image/{owner}/12345.webp"
    atts = [{"id": "m1", "mediaId": "m1", "url": legacy_url, "originalUrl": legacy_url, "thumbnailUrl": legacy_url}]

    protected = protect_attachments(atts, "p-1", owner, True)
    assert owner not in protected[0]["url"]
    assert owner not in protected[0]["originalUrl"]
    assert owner not in protected[0]["thumbnailUrl"]
    assert protected[0]["originalUrl"] == "/api/posts/p-1/media/m1/access"

    protected_imgs = protect_legacy_images([legacy_url], "p-1", owner, True)
    assert owner not in protected_imgs[0]
    assert protected_imgs[0] == "/api/posts/p-1/legacy-media/0/access"

    # Non-anonymous passes through unchanged for direct CDN delivery
    assert protect_attachments(atts, "p-1", owner, False)[0]["url"] == legacy_url


# --- M, N, O, V: Fun Zone anonymous meme & creative entry legacy URL masking + proxy ---

def test_fun_zone_anonymous_legacy_media_masked_and_proxied(privacy_env):
    factory, client, headers, pub, _, emitted = privacy_env
    owner = "student-a"
    legacy_key = f"uploads/fun_zone/{owner}/1234-old.webp"
    legacy_creative_key = f"uploads/fun_zone/{owner}/5678-old.webp"
    opaque_key = generate_object_key("fun_zone", owner, "webp")
    webp_bytes = _tiny_webp_bytes()
    pub.objects[legacy_key] = webp_bytes
    pub.objects[legacy_creative_key] = webp_bytes
    pub.objects[opaque_key] = webp_bytes
    legacy_url = f"https://cdn.synthetic.invalid/{legacy_key}"
    legacy_creative_url = f"https://cdn.synthetic.invalid/{legacy_creative_key}"
    opaque_url = f"https://cdn.synthetic.invalid/{opaque_key}"

    with factory() as db:
        m_asset = MediaAsset(
            id="m-legacy-meme",
            ownerId=owner,
            objectKey=legacy_key,
            mimeType="image/webp",
            extension="webp",
            sizeBytes=len(webp_bytes),
            purpose="fun_zone",
            mediaKind="image",
            status=MediaStatus.VERIFIED,
            publicUrl=legacy_url,
            variantsJson={"feedUrl": legacy_url, "thumbnailUrl": legacy_url},
            expiresAt=datetime.now(timezone.utc) + timedelta(minutes=5),
        )
        meme = CampusMeme(
            id="meme-anon-1",
            authorId=owner,
            isAnonymous=True,
            tag="SRM AP",
            caption="Funny meme",
            imageUrl=legacy_url,
            moderationStatus=ModerationStatus.PUBLISHED,
        )
        c_asset = MediaAsset(
            id="c-legacy-entry",
            ownerId=owner,
            objectKey=legacy_creative_key,
            mimeType="image/webp",
            extension="webp",
            sizeBytes=len(webp_bytes),
            purpose="fun_zone",
            mediaKind="image",
            status=MediaStatus.VERIFIED,
            publicUrl=legacy_creative_url,
            variantsJson={"feedUrl": legacy_creative_url, "thumbnailUrl": legacy_creative_url},
            expiresAt=datetime.now(timezone.utc) + timedelta(minutes=5),
        )
        entry = CreativeEntry(
            id="creative-anon-1",
            authorId=owner,
            isAnonymous=True,
            kind="Artwork",
            title="Night Sketch",
            content="Drawn at hostel",
            imageUrl=legacy_creative_url,
            moderationStatus=ModerationStatus.PUBLISHED,
        )
        db.add_all([m_asset, meme, c_asset, entry])
        db.flush()
        db.add(MediaAttachment(mediaId=m_asset.id, targetType="campus_meme", targetId=meme.id, position=0))
        db.add(MediaAttachment(mediaId=c_asset.id, targetType="creative_entry", targetId=entry.id, position=0))
        db.commit()

        # Verify asset_access_path masks legacy URL for anonymous Fun Zone assets
        b_auth = AuthPayload(user_id="student-b", role=UserRole.STUDENT)
        assert asset_access_path(db, m_asset, b_auth) == "/api/fun-zone/memes/meme-anon-1/media/m-legacy-meme/access"
        assert asset_access_path(db, c_asset, b_auth) == "/api/fun-zone/creative/creative-anon-1/media/c-legacy-entry/access"

    # Viewer sees ZERO owner identity or owner-bearing URL in memes list
    memes_res = client.get("/api/fun-zone/memes", headers=headers("student-b"))
    assert memes_res.status_code == 200
    assert owner not in memes_res.text
    assert "Alice Secret" not in memes_res.text
    meme_item = memes_res.json()["memes"][0]
    assert meme_item["imageUrl"] == "/api/fun-zone/memes/meme-anon-1/media/m-legacy-meme/access?variant=feed"

    # Viewer sees ZERO owner identity or owner-bearing URL in creative list
    creative_res = client.get("/api/fun-zone/creative", headers=headers("student-b"))
    assert creative_res.status_code == 200
    assert owner not in creative_res.text
    assert "Alice Secret" not in creative_res.text
    entry_item = creative_res.json()["entries"][0]
    assert entry_item["imageUrl"] == "/api/fun-zone/creative/creative-anon-1/media/c-legacy-entry/access?variant=feed"

    # Proxy endpoint returns image bytes (no redirect to legacy URL!)
    proxy_res = client.get(
        "/api/fun-zone/memes/meme-anon-1/media/m-legacy-meme/access?variant=original",
        headers=headers("student-b"),
        follow_redirects=False,
    )
    assert proxy_res.status_code == 200
    assert proxy_res.headers["content-type"] == "image/webp"
    assert proxy_res.headers["cache-control"] == "private, no-store"
    assert len(proxy_res.content) > 0

    # New opaque media passes through directly without backend proxying
    opaque_atts = [{"id": "m-op", "mediaId": "m-op", "url": opaque_url, "originalUrl": opaque_url, "thumbnailUrl": opaque_url}]
    assert protect_fun_zone_attachments(opaque_atts, "memes", "m2", owner, True)[0]["url"] == opaque_url
    assert protect_fun_zone_image_url(opaque_url, opaque_atts, owner, True) == opaque_url


# --- K, Y, Z: Community chat anonymity & private attachment isolation ---

def test_community_chat_anonymous_and_private_media_isolation(privacy_env):
    factory, client, headers, _, priv, emitted = privacy_env
    key = generate_object_key("chat_attachment", "student-a", "webp")
    assert "student-a" not in key
    priv.objects[key] = _tiny_webp_bytes()

    with factory() as db:
        asset = MediaAsset(
            id="chat-asset-1",
            ownerId="student-a",
            objectKey=key,
            mimeType="image/webp",
            extension="webp",
            sizeBytes=100,
            purpose="chat_attachment",
            mediaKind="image",
            status=MediaStatus.VERIFIED,
            publicUrl=None,
            expiresAt=datetime.now(timezone.utc) + timedelta(minutes=5),
        )
        db.add(asset)
        db.commit()

    send_res = client.post(
        "/api/communities/comm-1/messages",
        json={"text": "Anon chat message", "isAnonymous": True, "mediaIds": ["chat-asset-1"]},
        headers=headers("student-a"),
    )
    assert send_res.status_code == 201
    assert send_res.json()["isOwnMessage"] is True
    assert send_res.json()["attachments"][0]["originalUrl"] == "/api/media/chat-asset-1/access"

    # Public room broadcast conceals author identity
    chat_events = [e for e in emitted if e[0] == "community:message"]
    assert len(chat_events) == 1
    assert chat_events[0][1]["author"] is None
    assert "student-a" not in str(chat_events[0][1])

    # Other member sees anonymous message with opaque attachment path
    hist_res = client.get("/api/communities/comm-1/messages", headers=headers("student-b"))
    assert hist_res.status_code == 200
    msg = hist_res.json()["messages"][0]
    assert msg["author"] is None
    assert msg["isOwnMessage"] is False
    assert msg["imageUrl"] == "/api/media/chat-asset-1/access"

    # Non-member cannot access private chat attachment
    deny_res = client.get("/api/media/chat-asset-1/access", headers=headers("nonmember"))
    assert deny_res.status_code in (403, 404)

    # Member can obtain signed private URL
    ok_res = client.get("/api/media/chat-asset-1/access", headers=headers("student-b"))
    assert ok_res.status_code == 200
    assert "private.synthetic.invalid" in ok_res.json()["url"]


# --- L: Study Hub anonymous doubt & answer privacy ---

def test_study_hub_anonymous_doubt_and_answer_privacy(privacy_env):
    factory, client, headers, _, priv, _ = privacy_env
    key = generate_object_key("study_note", "student-a", "webp")
    assert "student-a" not in key
    priv.objects[key] = _tiny_webp_bytes()

    with factory() as db:
        doubt = StudyDoubt(
            id="doubt-anon-1",
            authorId="student-a",
            subject="Algorithms",
            department="CSE",
            semester="Sem 4",
            category="Concept",
            title="How does Dijkstra work?",
            details="Need intuition",
            isAnonymous=True,
        )
        ans = DoubtAnswer(
            id="ans-anon-1",
            doubtId="doubt-anon-1",
            authorId="student-a",
            content="Use a min-heap.",
            isAnonymous=True,
        )
        asset = MediaAsset(
            id="study-asset-1",
            ownerId="student-a",
            objectKey=key,
            mimeType="image/webp",
            extension="webp",
            sizeBytes=100,
            purpose="study_note",
            mediaKind="image",
            status=MediaStatus.VERIFIED,
            publicUrl=None,
            expiresAt=datetime.now(timezone.utc) + timedelta(minutes=5),
        )
        db.add_all([doubt, ans, asset])
        db.flush()
        db.add(MediaAttachment(mediaId=asset.id, targetType="study_doubt", targetId=doubt.id, position=0))
        db.commit()

    res = client.get("/api/study/doubts", headers=headers("student-b"))
    assert res.status_code == 200
    d = res.json()["doubts"][0]
    assert d["author"] is None
    assert d["isOwnDoubt"] is False
    assert d["answers"][0]["author"] is None
    assert d["answers"][0]["isOwnAnswer"] is False
    assert d["attachments"][0]["originalUrl"] == "/api/media/study-asset-1/access"
    assert "student-a" not in res.text
    assert "Alice Secret" not in res.text


# --- X: Cleanup works with both opaque and legacy keys ---

def test_cleanup_collects_opaque_and_legacy_keys():
    opaque_key = generate_object_key("post_image", "student-a", "webp")
    legacy_key = "uploads/post_image/student-a/1234-old.webp"

    for key in (opaque_key, legacy_key):
        asset = MediaAsset(
            id="clean-" + key[-8:],
            ownerId="student-a",
            objectKey=key,
            mimeType="image/webp",
            extension="webp",
            sizeBytes=100,
            purpose="post_image",
            mediaKind="image",
            status=MediaStatus.VERIFIED,
            expiresAt=datetime.now(timezone.utc) + timedelta(minutes=5),
        )
        keys = collect_asset_keys(asset)
        assert key in keys
        assert any(k.endswith("_thumb.webp") for k in keys)
        assert any(k.endswith("_feed.webp") for k in keys)
        plan = queue_cleanup(asset)
        assert asset.status == MediaStatus.DELETED
        assert asset.variantsJson["cleanupPending"] is True
        assert key in plan.keys
