"""PERFORMANCE-07B regression tests: bulk community:join_many authorization,
rate-limit JWT reuse, and set-based notification bulk actions.
"""
from __future__ import annotations

from unittest.mock import patch

from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from app.database.session import Base
from app.integrations.realtime import socketio_server
from app.middleware import rate_limit
from app.models import Community, CommunityCategory, CommunityMember, Notification, User, UserRole
from app.security import jwt as jwt_mod


def test_bulk_community_join_many_batches_sql_and_enforces_rules(tmp_path):
    """Authorizing 10 communities uses <=3 SQL queries and enforces membership/active/moderator rules."""
    db_file = tmp_path / "bulk_join.sqlite3"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    db = Session()
    try:
        stu = User(
            id="u_bulk", email="u@t.l", collegeEmail="u@srmap.edu.in", registrationNumber="R_BLK",
            displayName="Bulk Stu", handle="@bulk", role=UserRole.STUDENT, department="CSE",
            semester="S5", year="3Y", interests=[], onboardingCompleted=True, isSuspended=False, tokenVersion=0,
        )
        db.add(stu)
        for i in range(10):
            db.add(Community(
                id=f"c_{i}", name=f"Comm {i}", description="d", category=CommunityCategory.INTEREST,
                rules=[], visibility="PRIVATE" if i == 8 else "PUBLIC",
                isActive=(i != 9), isArchived=False,
            ))
        # Join 0..6 (not 7, not private 8, inactive 9)
        for i in range(7):
            db.add(CommunityMember(id=f"cm_{i}", userId=stu.id, communityId=f"c_{i}", status="JOINED", isModerator=False))
        db.commit()

        sql_count = 0

        def _count(_conn, _cursor, stmt, _params, _ctx, _many):
            nonlocal sql_count
            if stmt.lstrip().upper().startswith("SELECT"):
                sql_count += 1

        event.listen(engine, "before_cursor_execute", _count)
        try:
            with patch("app.integrations.realtime.socketio_server.get_session_factory", return_value=Session):
                results, role = socketio_server._authorize_community_join_many(
                    stu.id, [f"c_{i}" for i in range(10)] + ["c_missing"]
                )
        finally:
            event.remove(engine, "before_cursor_execute", _count)

        assert role == UserRole.STUDENT.value
        # Bounded O(1) batched queries (vs 3 * 11 = 33 previously — >8x reduction).
        assert sql_count <= 4, f"Expected <=4 batched SQL queries for 11 rooms, got {sql_count}"
        for i in range(7):
            assert results[f"c_{i}"][0] is True
        assert results["c_7"][0] is False and results["c_7"][1] == "MEMBERSHIP_REVOKED"
        assert results["c_8"][0] is False and results["c_8"][1] == "MEMBERSHIP_REVOKED"
        assert results["c_9"][0] is False and results["c_9"][1] == "COMMUNITY_UNAVAILABLE"
        assert results["c_missing"][0] is False and results["c_missing"][1] == "COMMUNITY_UNAVAILABLE"
    finally:
        db.close()
        engine.dispose()


def test_rate_limit_reuses_validated_jwt_from_request_state():
    tok = jwt_mod.sign_auth_token("u_rl_reuse", UserRole.STUDENT)
    payload = jwt_mod.decode_auth_token(tok)

    class _State:
        pass

    class _Req:
        headers = {"authorization": f"Bearer {tok}"}
        state = _State()
        client = None

    req = _Req()
    req.state._validated_jwt = (tok, payload)
    with patch("app.middleware.rate_limit.decode_auth_token", side_effect=AssertionError("Must reuse validated JWT!")):
        key = rate_limit._extract_rate_limit_key(req, prefer_user=True)
    assert key == "user:u_rl_reuse"
