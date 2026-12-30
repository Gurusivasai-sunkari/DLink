from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base, get_db
from app.main import fastapi_app
from app.models import (
    Appeal,
    AuditLog,
    Comment,
    Community,
    CommunityCategory,
    ModerationStatus,
    PinkSlip,
    Post,
    Report,
    User,
    UserRole,
)
from app.security.jwt import sign_auth_token


@pytest.fixture()
def mod_db():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    db = TestingSession()

    def override_get_db():
        req_db = TestingSession()
        try:
            yield req_db
        finally:
            req_db.close()

    fastapi_app.dependency_overrides[get_db] = override_get_db
    try:
        yield db
    finally:
        fastapi_app.dependency_overrides.clear()
        db.close()
        Base.metadata.drop_all(bind=engine)


def _user(db, prefix: str, role: UserRole = UserRole.STUDENT, reg: str | None = None):
    u = User(
        email=f"{prefix}@srmap.edu.in",
        collegeEmail=f"{prefix}@srmap.edu.in",
        registrationNumber=reg or f"AP24{prefix.upper()}",
        officialName=prefix.title(),
        displayName=prefix.title(),
        handle=prefix,
        department="CSE",
        year=2,
        role=role,
        onboardingCompleted=True,
    )
    db.add(u)
    db.commit()
    db.refresh(u)
    token = sign_auth_token(u.id, u.role)
    return u, {"Authorization": f"Bearer {token}"}


def test_unified_moderation_rbac_pink_slips_and_escalations(mod_db):
    admin, h_adm = _user(mod_db, "um_adm", role=UserRole.ADMIN)
    super_admin, h_sup = _user(mod_db, "um_sup", role=UserRole.SUPER_ADMIN)
    stu, h_stu = _user(mod_db, "um_stu", role=UserRole.STUDENT, reg="AP24110010001")
    rep1, h_rep1 = _user(mod_db, "um_rep1", role=UserRole.STUDENT)
    rep2, h_rep2 = _user(mod_db, "um_rep2", role=UserRole.STUDENT)

    comm = Community(
        name="Mod Test Club",
        description="Test community",
        category=CommunityCategory.CLUB,
    )
    mod_db.add(comm)
    mod_db.commit()
    mod_db.refresh(comm)

    p1 = Post(authorId=stu.id, communityId=comm.id, category="opinion", content="Violation 1 post")
    p2 = Post(authorId=stu.id, category="opinion", content="Violation 2 post")
    p3 = Post(authorId=stu.id, category="opinion", content="Violation 3 post")
    p4 = Post(authorId=stu.id, category="opinion", content="Delete only post")
    p5 = Post(authorId=stu.id, category="opinion", content="Dismiss post")
    mod_db.add_all([p1, p2, p3, p4, p5])
    mod_db.commit()

    c1 = Comment(postId=p1.id, authorId=stu.id, content="Bad comment")
    mod_db.add(c1)
    mod_db.commit()

    # Two different reporters report p1 (same incident!)
    r1_a = Report(reporterId=rep1.id, targetType="Post", targetId=p1.id, snippet="Violation 1", reason="Abuse", communityId=comm.id, reportedUserId=stu.id)
    r1_b = Report(reporterId=rep2.id, targetType="Post", targetId=p1.id, snippet="Violation 1", reason="Spam", communityId=comm.id, reportedUserId=stu.id)
    r2 = Report(reporterId=rep1.id, targetType="Post", targetId=p2.id, snippet="Violation 2", reason="Harassment", reportedUserId=stu.id)
    r3 = Report(reporterId=rep1.id, targetType="Post", targetId=p3.id, snippet="Violation 3", reason="Rules", reportedUserId=stu.id)
    r4 = Report(reporterId=rep1.id, targetType="Comment", targetId=c1.id, snippet="Bad comment", reason="Tone", reportedUserId=stu.id)
    r5 = Report(reporterId=rep1.id, targetType="Post", targetId=p5.id, snippet="Dismiss post", reason="False report", reportedUserId=stu.id)
    mod_db.add_all([r1_a, r1_b, r2, r3, r4, r5])
    mod_db.commit()

    client = TestClient(fastapi_app)

    # STUDENT blocked from moderation & enforcement
    assert client.get("/api/admin/reports", headers=h_stu).status_code == 403
    assert client.post(f"/api/admin/reports/{r1_a.id}/moderate", headers=h_stu, json={"action": "DISMISS"}).status_code == 403
    assert client.get("/api/admin/enforcement/students", headers=h_stu).status_code == 403

    # ADMIN blocked from suspension, restoration, and Super Admin enforcement endpoint
    assert client.patch(f"/api/admin/students/{stu.id}/suspend", headers=h_adm, json={"suspend": True, "reason": "Unauthorized"}).status_code == 403
    assert client.get("/api/admin/enforcement/students", headers=h_adm).status_code == 403

    # 1. Dismiss keeps content and does not issue slip
    d_res = client.post(f"/api/admin/reports/{r5.id}/moderate", headers=h_adm, json={"action": "DISMISS", "reason": "Valid post"})
    assert d_res.status_code == 200
    assert d_res.json()["contentDeleted"] is False
    assert d_res.json()["pinkSlip"] is None
    mod_db.refresh(p5)
    assert p5.moderationStatus == ModerationStatus.PUBLISHED

    # 2. Delete content only deletes comment without issuing Pink Slip
    del_res = client.post(f"/api/admin/reports/{r4.id}/moderate", headers=h_adm, json={"action": "DELETE_CONTENT", "reason": "Off-topic"})
    assert del_res.status_code == 200
    assert del_res.json()["contentDeleted"] is True
    assert del_res.json()["pinkSlip"] is None
    mod_db.refresh(c1)
    mod_db.refresh(stu)
    assert c1.moderationStatus == ModerationStatus.REMOVED
    assert stu.strikeCount == 0

    # 3. Pink Slip #1 via DELETE_AND_PINK_SLIP
    ps1 = client.post(f"/api/admin/reports/{r1_a.id}/moderate", headers=h_adm, json={"action": "DELETE_AND_PINK_SLIP", "reason": "Confirmed violation 1"})
    assert ps1.status_code == 200
    assert ps1.json()["pinkSlip"]["slipNumber"] == 1
    assert ps1.json()["escalatedToSuperAdmin"] is False
    mod_db.refresh(stu)
    assert stu.strikeCount == 1
    assert stu.isSuspended is False

    # Duplicate report r1_b for the same incident (Post:p1) MUST NOT issue a second Pink Slip
    dup = client.post(f"/api/admin/reports/{r1_b.id}/moderate", headers=h_adm, json={"action": "ISSUE_PINK_SLIP", "reason": "Duplicate report"})
    assert dup.status_code == 409
    mod_db.refresh(stu)
    assert stu.strikeCount == 1

    # 4. Pink Slip #2 via ISSUE_PINK_SLIP (keeps content)
    ps2 = client.post(f"/api/admin/reports/{r2.id}/moderate", headers=h_adm, json={"action": "ISSUE_PINK_SLIP", "reason": "Confirmed violation 2"})
    assert ps2.status_code == 200
    assert ps2.json()["pinkSlip"]["slipNumber"] == 2
    mod_db.refresh(p2)
    mod_db.refresh(stu)
    assert p2.moderationStatus == ModerationStatus.PUBLISHED
    assert stu.strikeCount == 2

    # 5. Pink Slip #3 triggers Super Admin escalation, NEVER auto-suspends
    ps3 = client.post(f"/api/admin/reports/{r3.id}/moderate", headers=h_adm, json={"action": "DELETE_AND_PINK_SLIP", "reason": "Confirmed violation 3"})
    assert ps3.status_code == 200
    assert ps3.json()["pinkSlip"]["slipNumber"] == 3
    assert ps3.json()["escalatedToSuperAdmin"] is True
    mod_db.refresh(stu)
    assert stu.strikeCount == 3
    assert stu.isSuspended is False

    # Super Admin sees student in PENDING_REVIEW enforcement queue
    enf = client.get("/api/admin/enforcement/students?filter=PENDING_REVIEW", headers=h_sup)
    assert enf.status_code == 200
    assert enf.json()["highPriorityCount"] == 1
    assert stu.id in [s["id"] for s in enf.json()["students"]]

    # Report search & filter works
    rep_search = client.get(f"/api/admin/reports?q={stu.registrationNumber}&hasPinkSlips=true&page=1&pageSize=10", headers=h_adm)
    assert rep_search.status_code == 200
    assert rep_search.json()["total"] >= 3
    assert rep_search.json()["reports"][0]["reportedUser"]["activePinkSlipCount"] == 3

    # 6. Appeal reversal of Pink Slip #2: ADMIN blocked (403), SUPER_ADMIN allowed & recalculates strikeCount -> 2
    slip2_id = ps2.json()["pinkSlip"]["id"]
    ap_res = client.post("/api/users/appeals", headers=h_stu, json={"targetType": "PINK_SLIP", "targetId": slip2_id, "reason": "Context was misunderstood"})
    assert ap_res.status_code == 201
    appeal_id = ap_res.json()["appeal"]["id"]

    assert client.patch(f"/api/admin/appeals/{appeal_id}", headers=h_adm, json={"status": "Approved", "decisionReason": "Admin try"}).status_code == 403
    sup_ap = client.patch(f"/api/admin/appeals/{appeal_id}", headers=h_sup, json={"status": "Approved", "decisionReason": "Overturned by Super Admin"})
    assert sup_ap.status_code == 200
    mod_db.refresh(stu)
    assert stu.strikeCount == 2

    # Reversing a Pink Slip must NOT permit re-issuing for the same already-resolved report/incident
    reissue = client.post(f"/api/admin/reports/{r2.id}/moderate", headers=h_adm, json={"action": "ISSUE_PINK_SLIP", "reason": "Try re-issue after reversal"})
    assert reissue.status_code == 409

    # Cross-account reportId -> userId manipulation must be rejected
    mismatch = client.post(
        "/api/admin/pink-slips",
        headers=h_adm,
        json={"userId": rep1.id, "reportId": r2.id, "reason": "Mismatched student test"},
    )
    assert mismatch.status_code == 400

    # 7. SUPER_ADMIN can suspend and restore student, and Admin actions appear in Audit Logs
    assert client.patch(f"/api/admin/students/{stu.id}/suspend", headers=h_sup, json={"suspend": True, "reason": "Policy breach"}).status_code == 200
    mod_db.refresh(stu)
    assert stu.isSuspended is True
    assert client.patch(f"/api/admin/students/{stu.id}/suspend", headers=h_sup, json={"suspend": False, "reason": "Restored after review"}).status_code == 200
    mod_db.refresh(stu)
    assert stu.isSuspended is False

    logs_res = client.get("/api/admin/audit-logs", headers=h_sup)
    assert logs_res.status_code == 200
    actions = {l["action"] for l in logs_res.json()["logs"]}
    assert {"REPORT_DISMISSED", "CONTENT_DELETED", "PINK_SLIP_1_ISSUED", "PINK_SLIP_3_ESCALATION_TRIGGERED", "APPEAL_APPROVED", "USER_SUSPENDED", "USER_RESTORED"}.issubset(actions)


def test_cors_headers_present_on_500_and_options_preflight():
    from app.main import create_fastapi_app

    test_app = create_fastapi_app()

    @test_app.get("/api/_test_boom")
    def _boom():
        raise RuntimeError("Intentional 500 regression test")

    client = TestClient(test_app, raise_server_exceptions=False)
    origin = "http://localhost:5173"

    preflight = client.options(
        "/api/admin/pink-slips",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "authorization,content-type",
        },
    )
    assert preflight.status_code == 200
    assert preflight.headers.get("access-control-allow-origin") == origin

    err_res = client.get("/api/_test_boom", headers={"Origin": origin})
    assert err_res.status_code == 500
    assert err_res.headers.get("access-control-allow-origin") == origin
    assert err_res.headers.get("access-control-allow-credentials") == "true"
