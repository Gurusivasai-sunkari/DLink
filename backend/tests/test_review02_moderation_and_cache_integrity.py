from __future__ import annotations

from typing import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.main import fastapi_app
from app.middleware.rate_limit import auth_rate_limiter, content_write_rate_limiter
from app.models import (
    AuditLog,
    Comment,
    ModerationStatus,
    Notification,
    PinkSlip,
    Post,
    Report,
    ReportStatus,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token
from app.services import feed_cache


@pytest.fixture(autouse=True)
def _test_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-key-at-least-32-chars")
    monkeypatch.setenv("ENVIRONMENT", "test")
    get_settings.cache_clear()
    auth_rate_limiter._hits.clear()
    content_write_rate_limiter._hits.clear()
    feed_cache.clear_fragment_caches()
    yield
    feed_cache.clear_fragment_caches()
    auth_rate_limiter._hits.clear()
    content_write_rate_limiter._hits.clear()
    get_settings.cache_clear()


@pytest.fixture()
def db_and_client() -> Generator[tuple[Session, TestClient], None, None]:
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    Base.metadata.create_all(bind=engine)
    db = TestingSessionLocal()

    def override_get_db() -> Generator[Session, None, None]:
        session = TestingSessionLocal()
        try:
            yield session
        finally:
            session.close()

    fastapi_app.dependency_overrides[get_db] = override_get_db
    with TestClient(fastapi_app) as client:
        yield db, client
    fastapi_app.dependency_overrides.clear()
    db.close()
    Base.metadata.drop_all(bind=engine)
    engine.dispose()


def _seed_user(db: Session, uid: str, role: UserRole = UserRole.STUDENT) -> tuple[User, dict[str, str]]:
    u = User(
        id=uid,
        email=f"{uid}@gmail.com",
        collegeEmail=f"{uid}@srmap.edu.in",
        registrationNumber=f"AP23_{uid.upper()}",
        officialName=f"Official {uid}",
        displayName=f"Student {uid}",
        handle=f"@{uid}",
        department="CSE",
        interests=["coding"],
        role=role,
        onboardingCompleted=True,
    )
    db.add(u)
    db.commit()
    token = sign_auth_token(u.id, u.role)
    return u, {"Authorization": f"Bearer {token}"}


class _FakePipeline:
    def __init__(self, store: dict):
        self._store = store
        self._ops: list[tuple] = []

    def get(self, key: str):
        self._ops.append(("get", key))
        return self

    def hmget(self, key: str, fields: list[str]):
        self._ops.append(("hmget", key, fields))
        return self

    def execute(self):
        out = []
        for op in self._ops:
            if op[0] == "get":
                out.append(self._store.get(op[1]))
            elif op[0] == "hmget":
                h = self._store.get(op[1], {})
                out.append([h.get(f) for f in op[2]])
        return out


class _FakeRedis:
    def __init__(self, store: dict | None = None):
        self.store: dict = store if store is not None else {}

    def pipeline(self, transaction: bool = False):
        return _FakePipeline(self.store)

    def hincrby(self, key: str, field: str, amount: int = 1):
        h = self.store.setdefault(key, {})
        h[field] = int(h.get(field, 0)) + amount
        return h[field]

    def expire(self, _key: str, _ttl: int):
        return True

    def incr(self, key: str):
        self.store[key] = int(self.store.get(key, 0)) + 1
        return self.store[key]


def test_p04_stale_fill_is_dropped_and_never_stamped_with_new_redis_rev(db_and_client, monkeypatch):
    db, _client = db_and_client
    fake_redis = _FakeRedis()
    monkeypatch.setattr(feed_cache, "_get_redis_safe", lambda: fake_redis)

    # Worker A misses and captures read-time epoch/revs BEFORE DB finishes.
    hits, ep_a, revs_a = feed_cache.get_cached_post_fragments_with_revs(db, ["p-stale"])
    assert hits == {}
    assert revs_a == {"p-stale": 0}

    # Worker B commits an edit/removal and bumps Redis hash revision directly (simulating remote worker).
    bkey = feed_cache.bind_cache_key(db)
    fake_redis.hincrby(feed_cache._redis_post_rev_key(bkey), "p-stale", 1)

    # Worker A finishes slow SQL and attempts to publish old data with read-time (ep_a, revs_a).
    feed_cache.set_cached_post_fragments(
        db,
        {"p-stale": {"id": "p-stale", "content": "OLD STALE CONTENT"}},
        epoch=ep_a,
        revs=revs_a,
    )

    # Reading again MUST miss (stale fill was dropped, NOT stamped with rev=1).
    hits_after, _ep2, revs_after = feed_cache.get_cached_post_fragments_with_revs(db, ["p-stale"])
    assert hits_after == {}
    assert revs_after == {"p-stale": 1}

    # Same contract for comment fragments.
    c_hits, c_ep, c_revs = feed_cache.get_cached_comment_fragments_with_revs(db, ["p-c-stale"])
    assert c_hits == {}
    fake_redis.hincrby(feed_cache._redis_comment_rev_key(bkey), "p-c-stale", 1)
    feed_cache.set_cached_comment_fragments(
        db,
        {"p-c-stale": ([], {}, {"commentCount": 99, "replyCount": 0})},
        epoch=c_ep,
        revs=c_revs,
    )
    c_hits_after, _c_ep2, c_revs_after = feed_cache.get_cached_comment_fragments_with_revs(db, ["p-c-stale"])
    assert c_hits_after == {}
    assert c_revs_after == {"p-c-stale": 1}


def test_p05_and_m02_admin_removals_approvals_and_restore_invalidate_and_emit(db_and_client, monkeypatch):
    db, client = db_and_client
    admin, admin_h = _seed_user(db, "adm_r2", UserRole.ADMIN)
    author, _ = _seed_user(db, "auth_r2", UserRole.STUDENT)

    post = Post(
        id="post-r2",
        authorId=author.id,
        title="R2 Anon Post",
        content="Anonymous content",
        category="Confessions",
        isAnonymous=True,
        moderationStatus=ModerationStatus.PENDING_REVIEW,
    )
    comment = Comment(
        id="cmt-r2",
        postId=post.id,
        authorId=author.id,
        content="Nice comment",
        moderationStatus=ModerationStatus.PUBLISHED,
    )
    db.add_all([post, comment])
    db.commit()

    emitted: list[tuple[str, dict, list[str] | None]] = []
    monkeypatch.setattr(
        "app.api.routes.admin.emit_realtime_sync",
        lambda event, payload, rooms=None: emitted.append((event, payload, rooms)),
    )

    # Warm post & comment fragments
    feed_cache.set_cached_post_fragments(db, {post.id: {"id": post.id}})
    feed_cache.set_cached_comment_fragments(db, {post.id: ([], {}, {"commentCount": 1, "replyCount": 0})})

    # 1. Direct approval via PATCH /moderation/posts/{id} -> invalidates + emits neutral post:created + private post:owned
    r_app = client.patch(f"/api/admin/moderation/posts/{post.id}", json={"status": "PUBLISHED", "reason": "ok"}, headers=admin_h)
    assert r_app.status_code == 200
    assert feed_cache.get_cached_post_fragments(db, [post.id])[0] == {}
    created_evs = [e for e in emitted if e[0] == "post:created"]
    owned_evs = [e for e in emitted if e[0] == "post:owned"]
    assert len(created_evs) == 1
    assert created_evs[0][1]["post"]["isOwnPost"] is False
    assert created_evs[0][1]["post"]["author"] is None
    assert owned_evs == [("post:owned", {"postId": post.id, "isOwnPost": True}, [f"user:{author.id}"])]

    # 2. Direct comment removal -> invalidates comment fragment + emits comment:deleted
    emitted.clear()
    feed_cache.set_cached_comment_fragments(db, {post.id: ([], {}, {"commentCount": 1, "replyCount": 0})})
    r_cmt = client.delete(f"/api/admin/comments/{comment.id}?reason=spam", headers=admin_h)
    assert r_cmt.status_code == 200
    assert feed_cache.get_cached_comment_fragments(db, [post.id])[0] == {}
    assert any(e[0] == "comment:deleted" and e[1]["commentId"] == comment.id for e in emitted)

    # 3. Report resolution via PATCH /reports/{id} -> invalidates post fragment + emits post:deleted + moderation:report_updated
    emitted.clear()
    rep = Report(
        id="rep-r2-patch",
        reporterId=author.id,
        targetType="Post",
        targetId=post.id,
        reportedUserId=author.id,
        snippet="Anonymous content snippet",
        reason="bad",
        status=ReportStatus.PENDING,
    )
    db.add(rep)
    db.commit()
    feed_cache.set_cached_post_fragments(db, {post.id: {"id": post.id}})

    r_patch = client.patch(f"/api/admin/reports/{rep.id}", json={"status": "RESOLVED", "reason": "confirmed"}, headers=admin_h)
    assert r_patch.status_code == 200
    assert feed_cache.get_cached_post_fragments(db, [post.id])[0] == {}
    assert any(e[0] == "post:deleted" and e[1]["id"] == post.id for e in emitted)
    assert any(e[0] == "moderation:report_updated" and e[1]["report"]["id"] == rep.id for e in emitted)

    # 4. Restore post -> invalidates + emits neutral post:created + private post:owned
    emitted.clear()
    feed_cache.set_cached_post_fragments(db, {post.id: {"id": post.id}})
    r_res = client.patch(f"/api/admin/posts/{post.id}/restore", json={"status": "PUBLISHED", "reason": "restored"}, headers=admin_h)
    assert r_res.status_code == 200
    assert feed_cache.get_cached_post_fragments(db, [post.id])[0] == {}
    assert any(e[0] == "post:created" for e in emitted)
    assert any(e[0] == "post:owned" and e[2] == [f"user:{author.id}"] for e in emitted)


def test_m01_duplicate_report_decision_conflicts_and_override_records_previous_status(db_and_client, monkeypatch):
    db, client = db_and_client
    admin, admin_h = _seed_user(db, "adm_m01", UserRole.ADMIN)
    sadmin, sadmin_h = _seed_user(db, "sa_m01", UserRole.SUPER_ADMIN)
    stu, _ = _seed_user(db, "stu_m01", UserRole.STUDENT)

    rep = Report(
        id="rep-m01",
        reporterId=stu.id,
        targetType="User",
        targetId=stu.id,
        reportedUserId=stu.id,
        snippet="Reported user snippet",
        reason="harassment",
        status=ReportStatus.PENDING,
    )
    db.add(rep)
    db.commit()

    emitted: list[tuple[str, dict, list[str] | None]] = []
    monkeypatch.setattr(
        "app.api.routes.admin.emit_realtime_sync",
        lambda event, payload, rooms=None: emitted.append((event, payload, rooms)),
    )

    first = client.post(f"/api/admin/reports/{rep.id}/moderate", json={"action": "DISMISS", "reason": "false alarm"}, headers=admin_h)
    assert first.status_code == 200
    assert first.json()["report"]["status"] == "DISMISSED"

    audits_after_first = db.query(AuditLog).filter(AuditLog.action == "REPORT_DISMISSED").count()
    notifs_after_first = db.query(Notification).filter(Notification.userId == stu.id).count()

    # Second decision (via moderate or PATCH) MUST return 409 with zero duplicate audits/notifications
    second_mod = client.post(f"/api/admin/reports/{rep.id}/moderate", json={"action": "ISSUE_PINK_SLIP", "reason": "duplicate attempt"}, headers=admin_h)
    assert second_mod.status_code == 409
    second_patch = client.patch(f"/api/admin/reports/{rep.id}", json={"status": "RESOLVED", "reason": "duplicate patch"}, headers=admin_h)
    assert second_patch.status_code == 409

    assert db.query(AuditLog).filter(AuditLog.action == "REPORT_DISMISSED").count() == audits_after_first
    assert db.query(Notification).filter(Notification.userId == stu.id).count() == notifs_after_first
    assert db.query(PinkSlip).filter(PinkSlip.userId == stu.id).count() == 0

    # Authorized Super Admin override records previousStatus and emits moderation:report_updated
    emitted.clear()
    ov = client.post(f"/api/admin/reports/{rep.id}/override", json={"status": "RESOLVED", "reason": "super review"}, headers=sadmin_h)
    assert ov.status_code == 200
    assert ov.json()["report"]["previousStatus"] == "DISMISSED"
    assert ov.json()["report"]["status"] == "RESOLVED"
    ov_audit = db.query(AuditLog).filter(AuditLog.action == "REPORT_OVERRIDDEN").first()
    assert ov_audit is not None
    assert ov_audit.metadataJson["previousStatus"] == "DISMISSED"
    assert any(
        e[0] == "moderation:report_updated" and e[1]["report"]["previousStatus"] == "DISMISSED"
        for e in emitted
    )
    assert admin.id != sadmin.id
