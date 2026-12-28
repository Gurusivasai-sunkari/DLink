from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base, get_db
from app.main import fastapi_app
from app.middleware.rate_limit import content_write_rate_limiter
from app.models import AuditLog, ModerationKeyword, User, UserRole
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
    content_write_rate_limiter._hits.clear()
    return TestingSessionLocal


def test_human_led_moderation_optional_custom_rules_and_manual_suspension():
    SessionLocal = _setup_db()
    db = SessionLocal()
    try:
        # 1. Default dictionary is completely empty (zero built-in profanity entries)
        assert db.query(ModerationKeyword).count() == 0

        stu = User(email="h_stu@srmap.edu.in", displayName="Stu", handle="@hstu", role=UserRole.STUDENT, onboardingCompleted=True)
        mod = User(email="h_mod@srmap.edu.in", displayName="Mod", handle="@hmod", role=UserRole.MODERATOR, onboardingCompleted=True)
        cmod = User(email="h_cmod@srmap.edu.in", displayName="CMod", handle="@hcmod", role=UserRole.COMMUNITY_MODERATOR, onboardingCompleted=True)
        adm = User(email="h_adm@srmap.edu.in", displayName="Adm", handle="@hadm", role=UserRole.ADMIN, onboardingCompleted=True)
        sup = User(email="h_sup@srmap.edu.in", displayName="Sup", handle="@hsup", role=UserRole.SUPER_ADMIN, onboardingCompleted=True)
        db.add_all([stu, mod, cmod, adm, sup])
        db.commit()
        for u in (stu, mod, cmod, adm, sup):
            db.refresh(u)

        client = TestClient(fastapi_app)
        h_stu = {"Authorization": f"Bearer {sign_auth_token(stu.id, stu.role)}"}
        h_mod = {"Authorization": f"Bearer {sign_auth_token(mod.id, mod.role)}"}
        h_cmod = {"Authorization": f"Bearer {sign_auth_token(cmod.id, cmod.role)}"}
        h_adm = {"Authorization": f"Bearer {sign_auth_token(adm.id, adm.role)}"}
        h_sup = {"Authorization": f"Bearer {sign_auth_token(sup.id, sup.role)}"}

        # 2. Hybrid ML holds severe profanity (mlScore >= 0.70) for PENDING_REVIEW;
        # other casual campus posts publish freely without auto-blocking (no 422).
        for text, expected_status in (
            ("This exam was hard as fuck tbh", "PENDING_REVIEW"),
            ("Everyone class ki randi at 4pm!", "PUBLISHED"),
            ("That was a total shitshow haha", "PUBLISHED"),
        ):
            r = client.post("/api/posts", json={"category": "opinion", "content": text}, headers=h_stu)
            assert r.status_code == 201
            assert r.json()["post"]["moderationStatus"] == expected_status

        pid = r.json()["post"]["id"]
        c_res = client.post(f"/api/posts/{pid}/comments", json={"content": "Damn right"}, headers=h_stu)
        assert c_res.status_code == 201

        # 3. Human-led reporting & Admin resolution works (self-report blocked)
        self_rep = client.post(
            "/api/reports",
            json={"targetType": "Post", "targetId": pid, "reason": "Harassment check", "severity": "MEDIUM"},
            headers=h_stu,
        )
        assert self_rep.status_code == 403
        rep = client.post(
            "/api/reports",
            json={"targetType": "Post", "targetId": pid, "reason": "Harassment check", "severity": "MEDIUM"},
            headers=h_mod,
        )
        assert rep.status_code == 201
        rep_id = rep.json()["report"]["id"]
        res_rep = client.patch(
            f"/api/admin/reports/{rep_id}",
            json={"status": "RESOLVED", "reason": "Reviewed and removed by human admin"},
            headers=h_adm,
        )
        assert res_rep.status_code == 200

        # 4. Optional custom dictionary rules: Admin/Super Admin CRUD, others 403
        for h in (h_stu, h_mod, h_cmod):
            assert client.post("/api/admin/dictionary", json={"word": "customspam"}, headers=h).status_code == 403

        kw_res = client.post("/api/admin/dictionary", json={"word": "customspam", "category": "spam"}, headers=h_adm)
        assert kw_res.status_code == 201
        kw_id = kw_res.json()["keyword"]["id"]
        assert client.patch(f"/api/admin/dictionary/{kw_id}", json={"isEnabled": False}, headers=h_sup).status_code == 200
        assert client.delete(f"/api/admin/dictionary/{kw_id}", headers=h_adm).status_code == 200

        # 5. Manual-only suspension: Pink Slips never auto-suspend; only SUPER_ADMIN can suspend with mandatory reason
        assert client.post("/api/admin/pink-slips", json={"userId": stu.id, "slipNumber": 1, "reason": "Notice 1"}, headers=h_adm).status_code == 201
        db.refresh(stu)
        assert stu.isSuspended is False

        for h in (h_stu, h_mod, h_cmod, h_adm):
            assert client.patch(f"/api/admin/students/{stu.id}/suspend", json={"suspend": True, "reason": "Test"}, headers=h).status_code == 403
        assert client.patch(f"/api/admin/students/{stu.id}/suspend", json={"suspend": True, "reason": " "}, headers=h_sup).status_code == 400
        assert client.patch(f"/api/admin/students/{stu.id}/suspend", json={"suspend": True, "reason": "Manual review decision"}, headers=h_sup).status_code == 200
        assert db.query(AuditLog).filter(AuditLog.targetId == stu.id, AuditLog.action == "USER_SUSPENDED").first() is not None
    finally:
        db.close()
        fastapi_app.dependency_overrides.clear()
