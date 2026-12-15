from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database.session import Base, get_db
from app.main import fastapi_app
from app.middleware.rate_limit import content_write_rate_limiter
from app.models import (
    AuditLog,
    Community,
    CommunityCategory,
    CommunityMember,
    Hashtag,
    ModerationStatus,
    Post,
    PostHashtag,
    PostView,
    User,
    UserRole,
)
from app.recommendations.ranker import CandidateItem, RankingContext, compute_candidate_score
from app.security.jwt import sign_auth_token


@pytest.fixture()
def pub_db(tmp_path: Path):
    db_file = tmp_path / "pub_hashtags.db"
    engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False},
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autocommit=False, autoflush=False)

    def _override_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    content_write_rate_limiter._hits.clear()
    fastapi_app.dependency_overrides[get_db] = _override_db
    db = TestingSession()
    try:
        yield db
    finally:
        db.close()
        content_write_rate_limiter._hits.clear()
        fastapi_app.dependency_overrides.clear()
        engine.dispose()


def _make_user(db, uid: str, role: UserRole = UserRole.STUDENT, dept: str = "CSE") -> tuple[User, dict[str, str]]:
    u = User(
        id=uid,
        email=f"{uid}@srmap.edu.in",
        displayName=f"User {uid}",
        handle=f"@{uid}",
        department=dept,
        year="2nd Year",
        role=role,
        onboardingCompleted=True,
    )
    db.add(u)
    db.commit()
    token = sign_auth_token(u.id, u.role)
    return u, {"Authorization": f"Bearer {token}"}


def test_publishing_destinations_and_membership_enforcement(pub_db):
    member, member_h = _make_user(pub_db, "u_mem")
    pending, pending_h = _make_user(pub_db, "u_pend")
    outsider, outsider_h = _make_user(pub_db, "u_out")

    pub_comm = Community(
        id="c_pub",
        name="CSE Club",
        description="Public CSE club",
        category=CommunityCategory.CLUB,
        visibility="PUBLIC",
    )
    priv_comm = Community(
        id="c_priv",
        name="Vedavathi Hostel",
        description="Private hostel",
        category=CommunityCategory.HOSTEL,
        visibility="PRIVATE",
    )
    pub_db.add_all([pub_comm, priv_comm])
    pub_db.flush()
    pub_db.add_all([
        CommunityMember(userId=member.id, communityId=pub_comm.id, status="JOINED", role="MEMBER"),
        CommunityMember(userId=member.id, communityId=priv_comm.id, status="JOINED", role="MEMBER"),
        CommunityMember(userId=pending.id, communityId=priv_comm.id, status="PENDING", role="MEMBER"),
    ])
    pub_db.commit()

    client = TestClient(fastapi_app)

    # 1. General post has communityId=None, isSharedToCampus=False, and optional title
    gen = client.post(
        "/api/posts",
        headers=member_h,
        json={
            "category": "campus_voice",
            "title": "Library Floor 3",
            "content": "Best quiet study spot.",
            "isAnonymous": False,
            "tags": [],
        },
    )
    assert gen.status_code == 201, gen.text
    assert gen.json()["post"]["communityId"] is None
    assert gen.json()["post"]["isSharedToCampus"] is False
    assert gen.json()["post"]["tags"] == []  # No auto-attached #SRMAP

    # 2. PENDING member cannot post to private community
    pend_post = client.post(
        "/api/posts",
        headers=pending_h,
        json={"communityId": priv_comm.id, "category": "campus_voice", "content": "Pending try"},
    )
    assert pend_post.status_code == 403

    # 3. Community-only post (default OFF) does NOT leak to outsider's global feed or detail API
    comm_only = client.post(
        "/api/posts",
        headers=member_h,
        json={
            "communityId": pub_comm.id,
            "category": "opinion",
            "content": "Internal club feedback",
            "isSharedToCampus": False,
        },
    )
    assert comm_only.status_code == 201
    comm_only_id = comm_only.json()["post"]["id"]

    # Non-member blocked from community-only post via global feed, community filter, detail, and interactions
    assert comm_only_id not in [p["id"] for p in client.get("/api/posts?filter=latest", headers=outsider_h).json()["posts"]]
    assert comm_only_id not in [p["id"] for p in client.get(f"/api/posts?communityId={pub_comm.id}", headers=outsider_h).json()["posts"]]
    assert client.get(f"/api/posts/{comm_only_id}", headers=outsider_h).status_code == 404
    assert client.post(f"/api/posts/{comm_only_id}/comments", headers=outsider_h, json={"content": "hi"}).status_code == 404
    assert client.post(f"/api/posts/{comm_only_id}/react", headers=outsider_h, json={"type": "like"}).status_code == 404
    assert client.post(f"/api/posts/{comm_only_id}/bookmark", headers=outsider_h).status_code == 404

    # Member CAN see community-only post
    assert client.get(f"/api/posts/{comm_only_id}", headers=member_h).status_code == 200
    assert comm_only_id in [p["id"] for p in client.get(f"/api/posts?communityId={pub_comm.id}", headers=member_h).json()["posts"]]

    # 4. Shared-to-campus PUBLIC community post uses same canonical ID in both places
    shared = client.post(
        "/api/posts",
        headers=member_h,
        json={
            "communityId": pub_comm.id,
            "category": "campus_voice",
            "content": "Open hackathon invite!",
            "isSharedToCampus": True,
        },
    )
    assert shared.status_code == 201
    shared_id = shared.json()["post"]["id"]
    assert shared.json()["post"]["isSharedToCampus"] is True

    global_latest = client.get("/api/posts?filter=latest", headers=outsider_h).json()["posts"]
    assert shared_id in [p["id"] for p in global_latest]
    assert client.get(f"/api/posts/{shared_id}", headers=outsider_h).status_code == 200

    # 5. Private community post cannot be shared to campus
    priv_post = client.post(
        "/api/posts",
        headers=member_h,
        json={
            "communityId": priv_comm.id,
            "category": "opinion",
            "content": "Hostel mess timing",
            "isSharedToCampus": True,
        },
    )
    assert priv_post.status_code == 201
    assert priv_post.json()["post"]["isSharedToCampus"] is False
    priv_post_id = priv_post.json()["post"]["id"]
    assert client.get(f"/api/posts/{priv_post_id}", headers=outsider_h).status_code == 404
    assert client.get(f"/api/posts?communityId={priv_comm.id}", headers=outsider_h).status_code == 403

    # 6. Archived post excluded from community details
    assert client.patch(f"/api/posts/{comm_only_id}/archive", headers=member_h).status_code == 200
    detail = client.get(f"/api/communities/{pub_comm.id}", headers=member_h).json()["community"]
    assert comm_only_id not in [p["id"] for p in detail["posts"]]


def test_confession_rules_and_anonymity_enforcement(pub_db):
    author, author_h = _make_user(pub_db, "c_auth")
    viewer, viewer_h = _make_user(pub_db, "c_view")

    comm = Community(
        id="c_conf_test",
        name="ECE Hub",
        description="ECE",
        category=CommunityCategory.DEPARTMENT,
        visibility="PUBLIC",
    )
    pub_db.add(comm)
    pub_db.flush()
    pub_db.add(CommunityMember(userId=author.id, communityId=comm.id, status="JOINED", role="MEMBER"))
    pub_db.commit()

    client = TestClient(fastapi_app)

    # Missing confessionTargetName is rejected
    bad = client.post(
        "/api/posts",
        headers=author_h,
        json={"category": "confession", "content": "Secret", "isAnonymous": False},
    )
    assert bad.status_code in {400, 422}

    # Even if client tries to force isAnonymous=False and communityId=comm.id, backend overrides
    ok = client.post(
        "/api/posts",
        headers=author_h,
        json={
            "category": "confession",
            "communityId": comm.id,
            "isAnonymous": False,
            "isSharedToCampus": True,
            "confessionTargetName": "The guitarist at Block C",
            "title": "Evening melody",
            "content": "You made everyone's evening better.",
        },
    )
    assert ok.status_code == 201, ok.text
    data = ok.json()["post"]
    assert data["communityId"] is None
    assert data["isAnonymous"] is True
    assert data["isSharedToCampus"] is False
    assert data["confessionTargetName"] == "The guitarist at Block C"

    # Viewer sees confession in Confessions, Latest, and For You with zero author PII
    for f in ("confessions", "latest", "for_you"):
        posts = client.get(f"/api/posts?filter={f}", headers=viewer_h).json()["posts"]
        match = next((p for p in posts if p["id"] == data["id"]), None)
        assert match is not None
        assert match["author"] is None
        assert match["confessionTargetName"] == "The guitarist at Block C"
        assert author.id not in str(match)
        assert author.email not in str(match)


def test_official_and_custom_hashtags_lifecycle_and_rbac(pub_db):
    super_admin, sa_h = _make_user(pub_db, "u_sa", role=UserRole.SUPER_ADMIN)
    admin, adm_h = _make_user(pub_db, "u_adm", role=UserRole.ADMIN)
    student, stu_h = _make_user(pub_db, "u_stu", role=UserRole.STUDENT)

    client = TestClient(fastapi_app)

    # Non-SUPER_ADMIN cannot manage official hashtags
    assert client.post("/api/admin/hashtags", headers=stu_h, json={"displayName": "Aloha"}).status_code == 403
    assert client.post("/api/admin/hashtags", headers=adm_h, json={"displayName": "Aloha"}).status_code == 403
    assert client.get("/api/admin/hashtags", headers=adm_h).status_code == 403

    # SUPER_ADMIN creates official hashtag
    c1 = client.post("/api/admin/hashtags", headers=sa_h, json={"displayName": "#CampusLife"})
    assert c1.status_code == 201, c1.text
    h1 = c1.json()["hashtag"]
    assert h1["slug"] == "campuslife"
    assert h1["displayName"] == "CampusLife"
    assert h1["isOfficial"] is True

    # Duplicate casing rejected for official hashtag
    dup = client.post("/api/admin/hashtags", headers=sa_h, json={"displayName": "campuslife"})
    assert dup.status_code == 409

    # Student sees active official hashtag in suggestions
    suggestions = client.get("/api/posts/hashtags/official", headers=stu_h).json()["hashtags"]
    assert [s["slug"] for s in suggestions] == ["campuslife"]

    # Student creates post with different casing + custom tag -> reuses canonical Hashtag
    p1 = client.post(
        "/api/posts",
        headers=stu_h,
        json={
            "category": "campus_voice",
            "content": "Campus vibes today",
            "tags": ["CAMPUSLIFE", "aloha", "#Aloha"],
        },
    )
    assert p1.status_code == 201, p1.text
    assert p1.json()["post"]["tags"] == ["CampusLife", "aloha"]
    assert pub_db.query(Hashtag).count() == 2

    # Deactivating official hashtag removes it from suggestions, keeps it on historical post & filterable
    deact = client.patch(f"/api/admin/hashtags/{h1['id']}", headers=sa_h, json={"status": "INACTIVE"})
    assert deact.status_code == 200
    assert client.get("/api/posts/hashtags/official", headers=stu_h).json()["hashtags"] == []

    filtered = client.get("/api/posts?tag=campuslife", headers=stu_h).json()["posts"]
    assert [p["id"] for p in filtered] == [p1.json()["post"]["id"]]

    # Audit logs recorded
    actions = {a.action for a in pub_db.query(AuditLog).all()}
    assert "OFFICIAL_HASHTAG_CREATED" in actions
    assert "OFFICIAL_HASHTAG_UPDATED" in actions


def test_for_you_ranking_signals_and_pagination(pub_db):
    user, user_h = _make_user(pub_db, "u_rank")
    now = datetime.now(timezone.utc)

    # Learned hashtag affinity boosts matching post over non-matching post of same age
    ctx = RankingContext(
        user_id=user.id,
        user_interests=[],
        joined_community_ids=[],
        topic_affinities={"placements": 3.5, "dsa": 2.0},
    )
    matching = CandidateItem(
        id="p_match",
        source_type="post",
        bucket="home",
        category="opinion",
        tags=["Placements", "DSA"],
        community_id=None,
        department="CSE",
        engagement_raw=2.0,
        created_at=now - timedelta(hours=2),
    )
    non_matching = CandidateItem(
        id="p_other",
        source_type="post",
        bucket="home",
        category="opinion",
        tags=["Canteen"],
        community_id=None,
        department="CSE",
        engagement_raw=2.0,
        created_at=now - timedelta(hours=2),
    )
    assert compute_candidate_score(matching, ctx, now) > compute_candidate_score(non_matching, ctx, now)

    # Cold-start user still receives eligible posts without duplicates across pages
    client = TestClient(fastapi_app)
    for i in range(5):
        res = client.post(
            "/api/posts",
            headers=user_h,
            json={"category": "campus_voice", "content": f"Campus post {i}", "tags": [f"tag{i}"]},
        )
        assert res.status_code == 201

    p1 = client.get("/api/posts?filter=for_you&page=1&limit=3", headers=user_h).json()["posts"]
    p2 = client.get("/api/posts?filter=for_you&page=2&limit=3", headers=user_h).json()["posts"]
    ids1 = [p["id"] for p in p1]
    ids2 = [p["id"] for p in p2]
    assert len(ids1) == 3
    assert len(ids2) == 2
    assert set(ids1).isdisjoint(set(ids2))


def test_post_view_idempotency_and_remaining_auth_paths(pub_db):
    author, author_h = _make_user(pub_db, "v_auth")
    outsider, outsider_h = _make_user(pub_db, "v_out")

    comm = Community(
        id="c_vtest",
        name="Robotics",
        description="Robotics club",
        category=CommunityCategory.CLUB,
        visibility="PUBLIC",
    )
    pub_db.add(comm)
    pub_db.flush()
    pub_db.add(CommunityMember(userId=author.id, communityId=comm.id, status="JOINED", role="MEMBER"))
    pub_db.commit()

    client = TestClient(fastapi_app)

    # Community-only post with poll and tag
    res = client.post(
        "/api/posts",
        headers=author_h,
        json={
            "communityId": comm.id,
            "category": "opinion",
            "content": "Club poll",
            "tags": ["RoboticsTag"],
            "isSharedToCampus": False,
            "pollJson": {
                "question": "Meeting day?",
                "options": [{"text": "Sat"}, {"text": "Sun"}],
            },
        },
    )
    assert res.status_code == 201
    pid = res.json()["post"]["id"]

    # Non-member cannot see community-only post via tag filter, public profile, or poll vote
    assert pid not in [p["id"] for p in client.get("/api/posts?tag=roboticstag", headers=outsider_h).json()["posts"]]
    assert pid not in [p["id"] for p in client.get(f"/api/users/{author.id}/public", headers=outsider_h).json()["posts"]]
    assert client.post(f"/api/posts/{pid}/poll/vote", headers=outsider_h, json={"optionId": "opt-1"}).status_code == 404

    # General post: feed listing creates 0 PostView rows; repeated detail opens create exactly 1 PostView row
    gen = client.post(
        "/api/posts",
        headers=author_h,
        json={"category": "campus_voice", "content": "Campus update"},
    )
    gid = gen.json()["post"]["id"]
    client.get("/api/posts?filter=for_you", headers=outsider_h)
    assert pub_db.query(PostView).filter(PostView.userId == outsider.id, PostView.postId == gid).count() == 0

    assert client.get(f"/api/posts/{gid}", headers=outsider_h).status_code == 200
    assert client.get(f"/api/posts/{gid}", headers=outsider_h).status_code == 200
    assert pub_db.query(PostView).filter(PostView.userId == outsider.id, PostView.postId == gid).count() == 1

    # Editing a community post without isSharedToCampus preserves its existing setting
    edit_res = client.patch(f"/api/posts/{pid}", headers=author_h, json={"content": "Updated club poll"})
    assert edit_res.status_code == 200
    assert edit_res.json()["post"]["isSharedToCampus"] is False


def test_avatar_allowlist_chat_author_and_community_identity_permissions(pub_db):
    admin, admin_h = _make_user(pub_db, "av_adm", role=UserRole.ADMIN)
    super_admin, sa_h = _make_user(pub_db, "av_sa", role=UserRole.SUPER_ADMIN)
    student, stu_h = _make_user(pub_db, "av_stu", role=UserRole.STUDENT)
    client = TestClient(fastapi_app)

    # 1. All 40 avatar IDs (including new avatar_27..avatar_40) are accepted, persisted in /auth/me & posts, and unsupported IDs rejected
    assert client.patch("/api/users/me", headers=stu_h, json={"avatarId": "avatar_99"}).status_code == 400
    for aid in ("avatar_01", "avatar_10", "avatar_24", "avatar_25", "avatar_27", "avatar_35", "avatar_40", "avatar_26"):
        r = client.patch("/api/users/me", headers=stu_h, json={"avatarId": aid})
        assert r.status_code == 200, r.text
        assert r.json()["user"]["avatarId"] == aid
    me_res = client.get("/api/auth/me", headers=stu_h)
    assert me_res.status_code == 200 and me_res.json()["user"]["avatarId"] == "avatar_26"

    p_pub = client.post("/api/posts", headers=stu_h, json={"category": "opinion", "content": "Avatar check post", "isAnonymous": False})
    p_anon = client.post("/api/posts", headers=stu_h, json={"category": "opinion", "content": "Anon avatar check", "isAnonymous": True})
    assert p_pub.status_code == 201 and p_anon.status_code == 201
    feed_posts = client.get("/api/posts", headers=stu_h).json()["posts"]
    pub_item = next(p for p in feed_posts if p["id"] == p_pub.json()["post"]["id"])
    anon_item = next(p for p in feed_posts if p["id"] == p_anon.json()["post"]["id"])
    assert pub_item["author"]["avatarId"] == "avatar_26"
    assert anon_item["author"] is None

    # 2. Students cannot create or update communities
    assert (
        client.post(
            "/api/communities",
            headers=stu_h,
            json={"name": "Rogue", "description": "Test desc", "category": "CLUB"},
        ).status_code
        == 403
    )

    # 3. Admin can create & edit community with logoUrl and coverUrl
    c_res = client.post(
        "/api/communities",
        headers=admin_h,
        json={
            "name": "Design Guild",
            "description": "Campus design community",
            "category": "CLUB",
            "logoUrl": "https://api.dicebear.com/9.x/icons/svg?seed=creative-studio-art&backgroundColor=3f4e42&radius=22",
            "coverUrl": "from-[#3F4E42] to-[#5C7060]",
        },
    )
    assert c_res.status_code == 201, c_res.text
    cid = c_res.json()["community"]["id"]
    assert "dicebear.com" in c_res.json()["community"]["logoUrl"]

    assert (
        client.patch(
            f"/api/communities/{cid}",
            headers=stu_h,
            json={"name": "Hacked"},
        ).status_code
        == 403
    )

    # 4. Student joins community, sends non-anonymous + anonymous chat messages; avatarId exposed only on non-anonymous
    assert client.post(f"/api/communities/{cid}/join", headers=stu_h).status_code == 200
    assert client.post(f"/api/communities/{cid}/messages", headers=stu_h, json={"text": "Hello!", "isAnonymous": False}).status_code == 201
    assert client.post(f"/api/communities/{cid}/messages", headers=stu_h, json={"text": "Anon!", "isAnonymous": True}).status_code == 201

    msgs = client.get(f"/api/communities/{cid}/messages", headers=stu_h).json()["messages"]
    assert msgs[0]["author"]["avatarId"] == "avatar_26"
    assert msgs[1]["author"] is None

    # 5. SUPER_ADMIN can also create & edit communities and both portals see the same records
    sa_c_res = client.post(
        "/api/communities",
        headers=sa_h,
        json={
            "name": "Robotics Lab",
            "description": "Autonomous campus robotics",
            "category": "CLUB",
            "logoUrl": "https://api.dicebear.com/9.x/icons/svg?seed=robotics-lab&backgroundColor=2b4257&radius=22",
            "coverUrl": "from-[#2B4257] to-[#4A6B82]",
        },
    )
    assert sa_c_res.status_code == 201, sa_c_res.text
    sa_cid = sa_c_res.json()["community"]["id"]
    assert "dicebear.com" in sa_c_res.json()["community"]["logoUrl"]
    assert sa_c_res.json()["community"]["coverUrl"] == "from-[#2B4257] to-[#4A6B82]"

    sa_patch = client.patch(
        f"/api/communities/{cid}",
        headers=sa_h,
        json={"description": "Updated by Super Admin"},
    )
    assert sa_patch.status_code == 200, sa_patch.text
    assert sa_patch.json()["community"]["description"] == "Updated by Super Admin"

    adm_list = [c["id"] for c in client.get("/api/communities", headers=admin_h).json()["communities"]]
    sa_list = [c["id"] for c in client.get("/api/communities", headers=sa_h).json()["communities"]]
    assert cid in adm_list and sa_cid in adm_list
    assert cid in sa_list and sa_cid in sa_list


def test_fun_zone_suggestion_persistence_and_admin_queue(pub_db):
    _sa, sa_h = _make_user(pub_db, "fz_sa", role=UserRole.SUPER_ADMIN)
    _stu, stu_h = _make_user(pub_db, "fz_stu", role=UserRole.STUDENT)
    client = TestClient(fastapi_app)

    # Whitespace-only suggestions rejected
    assert client.post("/api/fun-zone/qotd/suggest", headers=stu_h, json={"prompt": "    "}).status_code in {400, 422}

    # Student submits QOTD & Battle suggestions -> persisted with isActive=False
    q_res = client.post(
        "/api/fun-zone/qotd/suggest",
        headers=stu_h,
        json={"prompt": "Best midnight snack spot near Vedavati?", "isAnonymous": True},
    )
    assert q_res.status_code == 201, q_res.text
    qid = q_res.json()["question"]["id"]
    assert q_res.json()["question"]["isActive"] is False

    b_res = client.post(
        "/api/fun-zone/battles/suggest",
        headers=stu_h,
        json={"title": "Study Spot", "leftLabel": "Library Floor 3", "rightLabel": "Hostel Lounge", "isAnonymous": False},
    )
    assert b_res.status_code == 201, b_res.text
    bid = b_res.json()["battle"]["id"]
    assert b_res.json()["battle"]["isActive"] is False

    # Student cannot access queue or activate suggestions
    assert client.get("/api/admin/fun-zone/queue", headers=stu_h).status_code == 403
    assert client.post(f"/api/admin/fun-zone/qotd/{qid}/activate", headers=stu_h).status_code == 403
    assert client.post(f"/api/admin/fun-zone/battles/{bid}/activate", headers=stu_h).status_code == 403

    # Super Admin sees both in queue and can activate them
    queue = client.get("/api/admin/fun-zone/queue", headers=sa_h)
    assert queue.status_code == 200
    assert qid in [q["id"] for q in queue.json()["qotds"]]
    assert bid in [b["id"] for b in queue.json()["battles"]]

    act_q = client.post(f"/api/admin/fun-zone/qotd/{qid}/activate", headers=sa_h)
    assert act_q.status_code == 200 and act_q.json()["question"]["isActive"] is True

    act_b = client.post(f"/api/admin/fun-zone/battles/{bid}/activate", headers=sa_h)
    assert act_b.status_code == 200 and act_b.json()["battle"]["isActive"] is True
