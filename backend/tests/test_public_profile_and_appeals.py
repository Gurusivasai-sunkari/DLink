from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base, get_db
from app.main import fastapi_app
from app.models import (
    AuditLog,
    Comment,
    Community,
    CommunityCategory,
    ModerationStatus,
    Notification,
    PinkSlip,
    Post,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token


def _setup_db():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    fastapi_app.dependency_overrides[get_db] = override_get_db
    return TestingSessionLocal


def test_public_profile_discoverability_and_post_filtering():
    SessionLocal = _setup_db()
    db = SessionLocal()
    try:
        viewer = User(
            email="viewer@srmap.edu.in",
            displayName="Viewer Student",
            handle="@viewer",
            role=UserRole.STUDENT,
            onboardingCompleted=True,
            discoverable=True,
        )
        public_stu = User(
            email="pub@srmap.edu.in",
            collegeEmail="pub.college@srmap.edu.in",
            displayName="Public Student",
            handle="@pubstu",
            department="CSE",
            year="3rd Year",
            avatarId="avatar_02",
            bio="Private bio should not leak",
            interests=["Tech & Coding"],
            role=UserRole.STUDENT,
            onboardingCompleted=True,
            discoverable=True,
        )
        hidden_stu = User(
            email="hidden@srmap.edu.in",
            displayName="Hidden Student",
            handle="@hiddenstu",
            role=UserRole.STUDENT,
            onboardingCompleted=True,
            discoverable=False,
        )
        db.add_all([viewer, public_stu, hidden_stu])
        db.flush()

        priv_comm = Community(
            name="Secret Club",
            description="Private",
            category=CommunityCategory.CLUB,
            visibility="PRIVATE",
        )
        db.add(priv_comm)
        db.flush()

        p_ok = Post(authorId=public_stu.id, category="opinion", isAnonymous=False, isArchived=False, content="Visible public post", moderationStatus=ModerationStatus.PUBLISHED)
        p_anon = Post(authorId=public_stu.id, category="confession", isAnonymous=True, isArchived=False, content="Anonymous post", moderationStatus=ModerationStatus.PUBLISHED)
        p_arch = Post(authorId=public_stu.id, category="opinion", isAnonymous=False, isArchived=True, content="Archived post", moderationStatus=ModerationStatus.PUBLISHED)
        p_rem = Post(authorId=public_stu.id, category="opinion", isAnonymous=False, isArchived=False, content="Removed post", moderationStatus=ModerationStatus.REMOVED)
        p_priv = Post(authorId=public_stu.id, communityId=priv_comm.id, category="opinion", isAnonymous=False, isArchived=False, content="Private comm post", moderationStatus=ModerationStatus.PUBLISHED)
        db.add_all([p_ok, p_anon, p_arch, p_rem, p_priv])
        db.commit()

        client = TestClient(fastapi_app)
        h_viewer = {"Authorization": f"Bearer {sign_auth_token(viewer.id, viewer.role)}"}
        h_hidden = {"Authorization": f"Bearer {sign_auth_token(hidden_stu.id, hidden_stu.role)}"}

        # Search excludes non-discoverable users
        s_res = client.get("/api/users/search?q=Student", headers=h_viewer)
        assert s_res.status_code == 200
        found_ids = {s["id"] for s in s_res.json()["students"]}
        assert public_stu.id in found_ids
        assert hidden_stu.id not in found_ids

        # Hidden profile blocked for other users (403), allowed for owner (200)
        assert client.get(f"/api/users/{hidden_stu.id}/public", headers=h_viewer).status_code == 403
        assert client.get(f"/api/users/{hidden_stu.id}/public", headers=h_hidden).status_code == 200

        # Public profile returns only safe fields & eligible public posts
        pub_res = client.get(f"/api/users/{public_stu.id}/public", headers=h_viewer)
        assert pub_res.status_code == 200
        data = pub_res.json()
        prof = data["profile"]
        assert prof["id"] == public_stu.id
        assert prof["avatarId"] == "avatar_02"
        for forbidden in ("email", "collegeEmail", "bio", "skills", "interests", "myPostsCount", "archivedCount", "savedCount"):
            assert forbidden not in prof
        post_ids = {p["id"] for p in data["posts"]}
        assert post_ids == {p_ok.id}
    finally:
        db.close()
        fastapi_app.dependency_overrides.clear()


def test_action_linked_moderation_appeals_lifecycle():
    SessionLocal = _setup_db()
    db = SessionLocal()
    try:
        stu = User(
            email="stu_ap@srmap.edu.in",
            displayName="Appealing Student",
            handle="@stuap",
            role=UserRole.STUDENT,
            onboardingCompleted=True,
            isSuspended=True,
        )
        other = User(
            email="other_ap@srmap.edu.in",
            displayName="Other Student",
            handle="@otherap",
            role=UserRole.STUDENT,
            onboardingCompleted=True,
        )
        admin = User(
            email="adm_ap@srmap.edu.in",
            displayName="Admin Reviewer",
            handle="@admap",
            role=UserRole.ADMIN,
            onboardingCompleted=True,
        )
        super_admin = User(
            email="sup_ap@srmap.edu.in",
            displayName="Super Admin Reviewer",
            handle="@supap",
            role=UserRole.SUPER_ADMIN,
            onboardingCompleted=True,
        )
        db.add_all([stu, other, admin, super_admin])
        db.flush()

        p_removed = Post(authorId=stu.id, category="opinion", content="Removed post", moderationStatus=ModerationStatus.REMOVED)
        p_published = Post(authorId=stu.id, category="opinion", content="Published post", moderationStatus=ModerationStatus.PUBLISHED)
        db.add_all([p_removed, p_published])
        db.flush()
        c_removed = Comment(postId=p_published.id, authorId=stu.id, content="Removed comment", moderationStatus=ModerationStatus.REMOVED)
        slip = PinkSlip(userId=stu.id, issuedById=admin.id, slipNumber=1, reason="Warning reason", status="ACTIVE")
        db.add_all([c_removed, slip])
        db.commit()

        client = TestClient(fastapi_app)
        h_stu = {"Authorization": f"Bearer {sign_auth_token(stu.id, stu.role)}"}
        h_other = {"Authorization": f"Bearer {sign_auth_token(other.id, other.role)}"}
        h_admin = {"Authorization": f"Bearer {sign_auth_token(admin.id, admin.role)}"}
        h_super = {"Authorization": f"Bearer {sign_auth_token(super_admin.id, super_admin.role)}"}

        # Suspended user can fetch eligible appeals
        elig = client.get("/api/users/appeals/eligible", headers=h_stu)
        assert elig.status_code == 200
        elig_types = {(a["targetType"], a["targetId"]) for a in elig.json()["eligibleActions"]}
        assert ("ACCOUNT_SUSPENSION", stu.id) in elig_types
        assert ("POST_REMOVAL", p_removed.id) in elig_types
        assert ("COMMENT_REMOVAL", c_removed.id) in elig_types
        assert ("PINK_SLIP", slip.id) in elig_types
        assert ("POST_REMOVAL", p_published.id) not in elig_types

        # Ineligible action (published post) rejected (400)
        assert (
            client.post(
                "/api/users/appeals",
                json={"targetType": "POST_REMOVAL", "targetId": p_published.id, "reason": "Cannot appeal published post"},
                headers=h_stu,
            ).status_code
            == 400
        )

        # Cannot appeal another user's action (403)
        assert (
            client.post(
                "/api/users/appeals",
                json={"targetType": "POST_REMOVAL", "targetId": p_removed.id, "reason": "Trying to appeal someone else"},
                headers=h_other,
            ).status_code
            == 403
        )

        # Valid appeal on suspension -> 201; duplicate pending -> 409
        ap_res = client.post(
            "/api/users/appeals",
            json={"targetType": "ACCOUNT_SUSPENSION", "targetId": stu.id, "reason": "Suspension was a misunderstanding."},
            headers=h_stu,
        )
        assert ap_res.status_code == 201
        appeal_id = ap_res.json()["appeal"]["id"]

        dup_res = client.post(
            "/api/users/appeals",
            json={"targetType": "ACCOUNT_SUSPENSION", "targetId": stu.id, "reason": "Duplicate pending appeal test."},
            headers=h_stu,
        )
        assert dup_res.status_code == 409

        # Admin cannot approve suspension appeal (403); Super Admin approves -> unsuspends user, notifies user, logs audit
        assert (
            client.patch(
                f"/api/admin/appeals/{appeal_id}",
                json={"status": "Approved", "decisionReason": "Admin try"},
                headers=h_admin,
            ).status_code
            == 403
        )
        res_ok = client.patch(
            f"/api/admin/appeals/{appeal_id}",
            json={"status": "Approved", "decisionReason": "Verified context"},
            headers=h_super,
        )
        assert res_ok.status_code == 200
        assert res_ok.json()["appeal"]["decisionReason"] == "Verified context"

        db.refresh(stu)
        assert stu.isSuspended is False
        notif = db.query(Notification).filter(Notification.userId == stu.id, Notification.category == "appeal_decision").first()
        assert notif is not None
        audit = db.query(AuditLog).filter(AuditLog.targetId == appeal_id, AuditLog.action == "APPEAL_APPROVED").first()
        assert audit is not None
    finally:
        db.close()
        fastapi_app.dependency_overrides.clear()
