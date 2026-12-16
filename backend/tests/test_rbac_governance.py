from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base, get_db
from app.main import fastapi_app
from app.models import (
    Community,
    CommunityCategory,
    CommunityMember,
    CommunityMessage,
    Notification,
    Post,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token


def _setup_test_db():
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


def test_rbac_role_boundaries():
    SessionLocal = _setup_test_db()
    db = SessionLocal()
    try:
        student = User(
            email="student@srmap.edu.in",
            displayName="Student One",
            handle="@student1",
            role=UserRole.STUDENT,
            onboardingCompleted=True,
        )
        moderator = User(
            email="mod@srmap.edu.in",
            displayName="Mod One",
            handle="@mod1",
            role=UserRole.MODERATOR,
            onboardingCompleted=True,
        )
        admin = User(
            email="admin@srmap.edu.in",
            displayName="Admin One",
            handle="@admin1",
            role=UserRole.ADMIN,
            onboardingCompleted=True,
        )
        super_admin = User(
            email="super@srmap.edu.in",
            displayName="Super One",
            handle="@super1",
            role=UserRole.SUPER_ADMIN,
            onboardingCompleted=True,
        )
        db.add_all([student, moderator, admin, super_admin])
        db.flush()

        comm_assigned = Community(
            name="Assigned Club",
            description="Assigned community",
            category=CommunityCategory.CLUB,
            visibility="PUBLIC",
        )
        comm_other = Community(
            name="Other Club",
            description="Unassigned community",
            category=CommunityCategory.CLUB,
            visibility="PUBLIC",
        )
        db.add_all([comm_assigned, comm_other])
        db.flush()

        db.add(
            CommunityMember(
                userId=moderator.id,
                communityId=comm_assigned.id,
                role="COMMUNITY_MODERATOR",
                status="JOINED",
                isModerator=True,
            )
        )
        msg_assigned = CommunityMessage(
            communityId=comm_assigned.id,
            authorId=student.id,
            text="Bad chat message",
        )
        msg_other = CommunityMessage(
            communityId=comm_other.id,
            authorId=student.id,
            text="Other chat message",
        )
        post = Post(
            authorId=student.id,
            category="campus_voice",
            content="Test campus post",
        )
        db.add_all([msg_assigned, msg_other, post])
        db.commit()

        client = TestClient(fastapi_app)
        t_student = {"Authorization": f"Bearer {sign_auth_token(student.id, student.role)}"}
        t_mod = {"Authorization": f"Bearer {sign_auth_token(moderator.id, moderator.role)}"}
        t_admin = {"Authorization": f"Bearer {sign_auth_token(admin.id, admin.role)}"}
        t_super = {"Authorization": f"Bearer {sign_auth_token(super_admin.id, super_admin.role)}"}

        # 1. Student and Moderator cannot access global /api/admin
        assert client.get("/api/admin/overview", headers=t_student).status_code == 403
        assert client.get("/api/admin/overview", headers=t_mod).status_code == 403

        # 2. Moderator can delete chat message in assigned community, but NOT unassigned community
        assert (
            client.delete(
                f"/api/communities/{comm_assigned.id}/messages/{msg_assigned.id}?reason=spam",
                headers=t_mod,
            ).status_code
            == 200
        )
        assert (
            client.delete(
                f"/api/communities/{comm_other.id}/messages/{msg_other.id}",
                headers=t_mod,
            ).status_code
            == 403
        )

        # 3. Admin CANNOT change global roles (403), CAN manage dictionary & manually suspend with mandatory reason
        assert (
            client.patch(
                f"/api/admin/students/{student.id}/role",
                json={"role": "ADMIN", "reason": "Promote"},
                headers=t_admin,
            ).status_code
            == 403
        )
        assert (
            client.patch(
                f"/api/admin/students/{student.id}/suspend",
                json={"suspend": True, "reason": "Admin cannot suspend"},
                headers=t_admin,
            ).status_code
            == 403
        )
        assert (
            client.patch(
                f"/api/admin/students/{student.id}/suspend",
                json={"suspend": True, "reason": "  "},
                headers=t_super,
            ).status_code
            == 400
        )
        assert (
            client.patch(
                f"/api/admin/students/{student.id}/suspend",
                json={"suspend": True, "reason": "Manual super admin suspension"},
                headers=t_super,
            ).status_code
            == 200
        )
        assert (
            client.post(
                "/api/admin/dictionary",
                json={"word": "badword", "category": "spam", "severity": "LOW"},
                headers=t_admin,
            ).status_code
            == 201
        )

        # 4. Super Admin CAN suspend, change roles, and manage dictionary
        assert (
            client.patch(
                f"/api/admin/students/{student.id}/suspend",
                json={"suspend": True, "reason": "Policy violation"},
                headers=t_super,
            ).status_code
            == 200
        )
        assert (
            client.patch(
                f"/api/admin/students/{student.id}/role",
                json={"role": "ADMIN", "reason": "Appointed by Super Admin"},
                headers=t_super,
            ).status_code
            == 200
        )
        assert (
            client.post(
                "/api/admin/dictionary",
                json={"word": "badword", "category": "spam", "severity": "LOW"},
                headers=t_super,
            ).status_code
            == 201
        )

        # 5. Report creation notifies both ADMIN and SUPER_ADMIN (self-report blocked)
        # Note: student was suspended above, so unsuspend first
        client.patch(
            f"/api/admin/students/{student.id}/suspend",
            json={"suspend": False, "reason": "Restored"},
            headers=t_super,
        )
        assert (
            client.post(
                "/api/reports",
                json={"targetType": "Post", "targetId": post.id, "reason": "Spam post", "severity": "HIGH"},
                headers=t_student,
            ).status_code
            == 403
        )
        r_res = client.post(
            "/api/reports",
            json={"targetType": "Post", "targetId": post.id, "reason": "Spam post", "severity": "HIGH"},
            headers=t_mod,
        )
        assert r_res.status_code == 201
        report_id = r_res.json()["report"]["id"]
        notifs = db.query(Notification).filter(Notification.category == "moderation_report").all()
        notified_users = {n.userId for n in notifs}
        assert admin.id in notified_users
        assert super_admin.id in notified_users

        # 6. Admin CAN resolve reports and moderate posts, and Super Admin can override with audit trail
        admin_resolve = client.patch(
            f"/api/admin/reports/{report_id}",
            json={"status": "RESOLVED", "reason": "Reviewed by admin"},
            headers=t_admin,
        )
        assert admin_resolve.status_code == 200
        assert admin_resolve.json()["report"]["status"] == "RESOLVED"
        assert (
            client.patch(
                f"/api/admin/moderation/posts/{post.id}",
                json={"status": "REMOVED", "reason": "Confirmed spam"},
                headers=t_admin,
            ).status_code
            == 200
        )
        assert (
            client.post(
                f"/api/admin/reports/{report_id}/override",
                json={"status": "DISMISSED", "reason": "Super Admin review override"},
                headers=t_super,
            ).status_code
            == 200
        )
    finally:
        db.close()
        fastapi_app.dependency_overrides.clear()
