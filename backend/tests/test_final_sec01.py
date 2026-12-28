"""FINAL-SEC-01 permanent regression tests for session revocation, password change, Socket auth, post idempotency, and migration 0018."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from starlette.requests import Request

from app.api.routes.auth import (
    ChangePasswordRequest,
    _issue_user_session_token,
    change_admin_password,
    logout,
)
from app.api.routes.posts import CreatePostRequest, create_post
from app.database.session import Base
from app.integrations.realtime.socketio_server import _authenticate_socket_user
from app.models import Community, CommunityMember, ModerationStatus, Post, User, UserRole, UserSession
from app.security.jwt import AuthPayload, decode_auth_token, sign_auth_token
from app.security.passwords import hash_password
from app.security.rbac import _decode_and_load_user


def _make_db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine)


def _req(method: str = "GET", path: str = "/api/auth/me") -> Request:
    return Request({"type": "http", "method": method, "path": path, "headers": [], "query_string": b""})


def test_single_device_logout_preserves_other_device_session() -> None:
    factory = _make_db()
    db = factory()
    user = User(
        id="u_sec01_ld",
        email="sec01_ld@srmap.edu.in",
        registrationNumber="AP2211SEC001",
        displayName="Multi Device",
        handle="@sec01_ld",
        role=UserRole.STUDENT,
        onboardingCompleted=True,
    )
    db.add(user)
    db.commit()

    tok_a = _issue_user_session_token(db, user)
    tok_b = _issue_user_session_token(db, user)
    payload_a = decode_auth_token(tok_a)

    # Logout device A
    logout(auth=payload_a, db=db)

    # Device A must now be rejected (401)
    try:
        _decode_and_load_user(
            _req(),
            HTTPAuthorizationCredentials(scheme="Bearer", credentials=tok_a),
            db,
            allow_suspended=False,
            allow_unboarded=False,
        )
        raise AssertionError("Revoked device A token should fail")
    except HTTPException as exc:
        assert exc.status_code == 401

    # Device B must remain valid
    auth_b = _decode_and_load_user(
        _req(),
        HTTPAuthorizationCredentials(scheme="Bearer", credentials=tok_b),
        db,
        allow_suspended=False,
        allow_unboarded=False,
    )
    assert auth_b.user_id == user.id


def test_password_change_revokes_all_prior_sessions_and_socket_auth() -> None:
    factory = _make_db()
    db = factory()
    admin = User(
        id="u_sec01_adm",
        email="sec01_adm@srmap.edu.in",
        registrationNumber="ADMSEC001",
        displayName="Admin Sec01",
        handle="@sec01_adm",
        passwordHash=hash_password("OldTempPass#1234"),
        role=UserRole.ADMIN,
        mustChangePassword=True,
        onboardingCompleted=True,
    )
    db.add(admin)
    db.commit()

    old_tok = _issue_user_session_token(db, admin)
    old_payload = decode_auth_token(old_tok)

    res = change_admin_password(
        body=ChangePasswordRequest(
            currentPassword="OldTempPass#1234",
            newPassword="NewStrongPass#5678",
        ),
        auth=old_payload,
        db=db,
    )
    assert res["ok"] is True
    assert isinstance(res["token"], str) and res["token"] != old_tok

    # Old token rejected for HTTP
    try:
        _decode_and_load_user(
            _req(),
            HTTPAuthorizationCredentials(scheme="Bearer", credentials=old_tok),
            db,
            allow_suspended=False,
            allow_unboarded=False,
        )
        raise AssertionError("Old admin token should be rejected after password change")
    except HTTPException as exc:
        assert exc.status_code == 401

    # Old token rejected for Socket.IO connect
    with patch("app.integrations.realtime.socketio_server.get_session_factory", return_value=factory):
        ok_old, _ = _authenticate_socket_user(
            old_payload.user_id,
            old_payload.role.value,
            token_version=old_payload.token_version,
            session_id=old_payload.session_id,
        )
        assert ok_old is False

        new_payload = decode_auth_token(res["token"])
        ok_new, live_role = _authenticate_socket_user(
            new_payload.user_id,
            new_payload.role.value,
            token_version=new_payload.token_version,
            session_id=new_payload.session_id,
        )
        assert ok_new is True
        assert live_role == UserRole.ADMIN.value


def test_role_downgrade_and_legacy_token_compatibility() -> None:
    factory = _make_db()
    db = factory()
    user = User(
        id="u_sec01_role",
        email="sec01_role@srmap.edu.in",
        registrationNumber="AP2211SEC002",
        displayName="Downgraded",
        handle="@sec01_role",
        role=UserRole.STUDENT,
        onboardingCompleted=True,
    )
    db.add(user)
    db.commit()

    # Legacy token claiming ADMIN (no tv/sid) still loads live DB role = STUDENT
    stale_admin_tok = sign_auth_token(user.id, UserRole.ADMIN)
    auth = _decode_and_load_user(
        _req(),
        HTTPAuthorizationCredentials(scheme="Bearer", credentials=stale_admin_tok),
        db,
        allow_suspended=False,
        allow_unboarded=False,
    )
    assert auth.role == UserRole.STUDENT


def test_post_creation_idempotency_replay_conflict_and_deleted() -> None:
    factory = _make_db()
    db = factory()
    user = User(
        id="u_sec01_p1",
        email="sec01_p1@srmap.edu.in",
        registrationNumber="AP2211SEC003",
        displayName="Poster",
        handle="@sec01_p1",
        role=UserRole.STUDENT,
        onboardingCompleted=True,
    )
    comm = Community(
        id="c_sec01_p1",
        name="Sec01 Hub",
        description="Test",
        category="CLUB",
        visibility="PUBLIC",
        purpose="Test",
    )
    db.add_all([user, comm])
    db.flush()
    db.add(CommunityMember(userId=user.id, communityId=comm.id, status="JOINED"))
    db.commit()

    auth = AuthPayload(user_id=user.id, role=UserRole.STUDENT)
    body = CreatePostRequest(
        communityId=comm.id,
        category="GENERAL",
        content="Idempotent post test",
        clientSubmissionId="sub-sec01-00001",
    )

    with patch("app.api.routes.posts.emit_realtime_sync") as mock_emit:
        r1 = create_post(body=body, request=_req("POST", "/api/posts"), auth=auth, db=db)
        r2 = create_post(body=body, request=_req("POST", "/api/posts"), auth=auth, db=db)
        assert r1["post"]["id"] == r2["post"]["id"]
        assert db.query(Post).count() == 1
        assert mock_emit.call_count == 1  # No duplicate broadcast on replay

    # Incompatible payload with same clientSubmissionId -> 409
    bad_body = CreatePostRequest(
        communityId=comm.id,
        category="GENERAL",
        content="DIFFERENT content",
        clientSubmissionId="sub-sec01-00001",
    )
    try:
        create_post(body=bad_body, request=_req("POST", "/api/posts"), auth=auth, db=db)
        raise AssertionError("Conflicting idempotency payload must return 409")
    except HTTPException as exc:
        assert exc.status_code == 409

    # Conflicting tags with same clientSubmissionId -> 409
    bad_tags = CreatePostRequest(
        communityId=comm.id,
        category="GENERAL",
        content="Idempotent post test",
        tags=["differenttag"],
        clientSubmissionId="sub-sec01-00001",
    )
    try:
        create_post(body=bad_tags, request=_req("POST", "/api/posts"), auth=auth, db=db)
        raise AssertionError("Conflicting tags must return 409")
    except HTTPException as exc:
        assert exc.status_code == 409

    # Deleted / archived original -> 409
    p = db.query(Post).first()
    p.isArchived = True
    db.commit()
    try:
        create_post(body=body, request=_req("POST", "/api/posts"), auth=auth, db=db)
        raise AssertionError("Archived submission replay must return 409")
    except HTTPException as exc:
        assert exc.status_code == 409

    # Omitting clientSubmissionId allows two legitimate identical-text posts
    no_key = CreatePostRequest(communityId=comm.id, category="GENERAL", content="Same text twice")
    p_a = create_post(body=no_key, request=_req("POST", "/api/posts"), auth=auth, db=db)
    p_b = create_post(body=no_key, request=_req("POST", "/api/posts"), auth=auth, db=db)
    assert p_a["post"]["id"] != p_b["post"]["id"]


def test_post_creation_flush_integrity_error_rolls_back_and_replays() -> None:
    from sqlalchemy.exc import IntegrityError

    factory = _make_db()
    db = factory()
    user = User(
        id="u_sec01_fl",
        email="sec01_fl@srmap.edu.in",
        registrationNumber="AP2211SEC099",
        displayName="Flush Race",
        handle="@sec01_fl",
        role=UserRole.STUDENT,
        onboardingCompleted=True,
    )
    comm = Community(
        id="c_sec01_fl",
        name="Flush Hub",
        description="Test",
        category="CLUB",
        visibility="PUBLIC",
        purpose="Test",
    )
    db.add_all([user, comm])
    db.flush()
    db.add(CommunityMember(userId=user.id, communityId=comm.id, status="JOINED"))
    db.commit()

    auth = AuthPayload(user_id=user.id, role=UserRole.STUDENT)
    body = CreatePostRequest(
        communityId=comm.id,
        category="GENERAL",
        content="Flush IntegrityError race test",
        tags=["flushtest"],
        clientSubmissionId="sub-sec01-flush-0001",
    )

    with patch("app.api.routes.posts.emit_realtime_sync") as mock_emit:
        r1 = create_post(body=body, request=_req("POST", "/api/posts"), auth=auth, db=db)
        assert mock_emit.call_count == 1

        # Simulate concurrent flush-time IntegrityError bypassing the pre-check query
        orig_query = db.query
        first_post_check = {"skipped": False}

        def _query_bypass_once(*args, **kwargs):
            q = orig_query(*args, **kwargs)
            if not first_post_check["skipped"] and args and args[0] is Post:
                first_post_check["skipped"] = True

                class _EmptyQuery:
                    def filter(self, *_a, **_kw):
                        return self

                    def first(self):
                        return None

                return _EmptyQuery()
            return q

        orig_flush = db.flush

        def _raise_flush_integrity(*args, **kwargs):
            if first_post_check["skipped"] and not first_post_check.get("raised"):
                first_post_check["raised"] = True
                raise IntegrityError("INSERT", {}, Exception("Post_authorId_clientSubmissionId_key"))
            return orig_flush(*args, **kwargs)

        with (
            patch.object(db, "query", side_effect=_query_bypass_once),
            patch.object(db, "flush", side_effect=_raise_flush_integrity),
            patch.object(db, "rollback", wraps=db.rollback) as mock_rollback,
        ):
            r2 = create_post(body=body, request=_req("POST", "/api/posts"), auth=auth, db=db)
            assert mock_rollback.call_count == 1
        assert r2["post"]["id"] == r1["post"]["id"]
        assert mock_emit.call_count == 1  # No duplicate realtime event on flush-race replay


def test_alembic_single_head_is_0018_and_offline_ddl() -> None:
    import subprocess, sys
    backend_dir = Path(__file__).resolve().parents[1]
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    script = ScriptDirectory.from_config(cfg)
    assert script.get_heads() == ["0020_notification_user_created_idx"]
    assert script.get_revision("0018_sessions_post_idem") is not None
    assert script.get_revision("0017_ml_moderation_logs").down_revision == "0018_sessions_post_idem"
    assert script.get_revision("0019_funzone_schedule_lifecycle").down_revision == "0017_ml_moderation_logs"
    # New/undeployed migration revision ID MUST fit default PostgreSQL alembic_version.version_num VARCHAR(32)
    assert len(script.get_revision("0018_sessions_post_idem").revision) <= 32
    # Offline SQL generation in a subprocess so Alembic fileConfig cannot disable pytest loggers
    r = subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "0017_feed_performance_indexes:0018_sessions_post_idem", "--sql"],
        cwd=str(backend_dir),
        capture_output=True,
        text=True,
        check=True,
    )
    assert "tokenVersion" in r.stdout
    assert "UserSession" in r.stdout
    assert "clientSubmissionId" in r.stdout
    assert "submissionFingerprint" in r.stdout


def test_require_session_claims_rejects_legacy_tokens_and_allows_transition() -> None:
    from types import SimpleNamespace

    factory = _make_db()
    db = factory()
    user = User(
        id="u_sec01_leg",
        email="sec01_leg@srmap.edu.in",
        registrationNumber="AP2211SEC010",
        displayName="Legacy Token User",
        handle="@sec01_leg",
        role=UserRole.STUDENT,
        onboardingCompleted=True,
        tokenVersion=2,
    )
    db.add(user)
    db.commit()

    legacy_tok = sign_auth_token(user.id, UserRole.STUDENT)  # no tv, no sid
    fresh_tok = _issue_user_session_token(db, user)
    fresh_payload = decode_auth_token(fresh_tok)

    # Default transition mode (require_session_claims=False): legacy token still accepted
    # and note that tokenVersion=2 cannot invalidate a token that omits tv.
    with patch("app.security.rbac.get_settings", return_value=SimpleNamespace(require_session_claims=False)):
        ok_auth = _decode_and_load_user(
            _req(),
            HTTPAuthorizationCredentials(scheme="Bearer", credentials=legacy_tok),
            db,
            allow_suspended=False,
            allow_unboarded=False,
        )
        assert ok_auth.user_id == user.id

    # Strict post-launch mode (require_session_claims=True): legacy token rejected on HTTP & Socket.IO
    with (
        patch("app.security.rbac.get_settings", return_value=SimpleNamespace(require_session_claims=True)),
        patch("app.integrations.realtime.socketio_server.get_settings", return_value=SimpleNamespace(require_session_claims=True)),
        patch("app.integrations.realtime.socketio_server.get_session_factory", return_value=factory),
    ):
        try:
            _decode_and_load_user(
                _req(),
                HTTPAuthorizationCredentials(scheme="Bearer", credentials=legacy_tok),
                db,
                allow_suspended=False,
                allow_unboarded=False,
            )
            raise AssertionError("Legacy token without tv/sid must be rejected when require_session_claims=True")
        except HTTPException as exc:
            assert exc.status_code == 401

        ok_sock_legacy, _ = _authenticate_socket_user(user.id, UserRole.STUDENT.value, token_version=None, session_id=None)
        assert ok_sock_legacy is False

        ok_fresh_http = _decode_and_load_user(
            _req(),
            HTTPAuthorizationCredentials(scheme="Bearer", credentials=fresh_tok),
            db,
            allow_suspended=False,
            allow_unboarded=False,
        )
        assert ok_fresh_http.user_id == user.id

        ok_sock_fresh, _ = _authenticate_socket_user(
            fresh_payload.user_id,
            fresh_payload.role.value,
            token_version=fresh_payload.token_version,
            session_id=fresh_payload.session_id,
        )
        assert ok_sock_fresh is True


def test_expired_user_session_rejected_on_http_socket_and_batch_revalidation() -> None:
    from datetime import timedelta
    from app.integrations.realtime.socketio_server import _find_revoked_state

    factory = _make_db()
    db = factory()
    user = User(
        id="u_sec01_exp",
        email="sec01_exp@srmap.edu.in",
        registrationNumber="AP2211SEC011",
        displayName="Expired Session User",
        handle="@sec01_exp",
        role=UserRole.STUDENT,
        onboardingCompleted=True,
    )
    db.add(user)
    db.commit()

    tok = _issue_user_session_token(db, user)
    payload = decode_auth_token(tok)
    sess = db.query(UserSession).filter(UserSession.id == payload.session_id).first()
    assert sess is not None
    sess.expiresAt = datetime.now(timezone.utc) - timedelta(seconds=5)
    db.commit()

    try:
        _decode_and_load_user(
            _req(),
            HTTPAuthorizationCredentials(scheme="Bearer", credentials=tok),
            db,
            allow_suspended=False,
            allow_unboarded=False,
        )
        raise AssertionError("Expired UserSession must be rejected with 401")
    except HTTPException as exc:
        assert exc.status_code == 401

    with patch("app.integrations.realtime.socketio_server.get_session_factory", return_value=factory):
        ok_sock, _ = _authenticate_socket_user(
            payload.user_id,
            payload.role.value,
            token_version=payload.token_version,
            session_id=payload.session_id,
        )
        assert ok_sock is False

        rev_users, rev_rooms, rev_sids = _find_revoked_state(
            [user.id],
            [],
            [("sock-exp-1", user.id, payload.token_version, payload.session_id)],
        )
        assert user.id not in rev_users
        assert rev_rooms == []
        assert rev_sids == ["sock-exp-1"]


def test_password_change_revokes_active_sockets_immediately() -> None:
    factory = _make_db()
    db = factory()
    admin = User(
        id="u_sec01_admsock",
        email="sec01_admsock@srmap.edu.in",
        registrationNumber="ADMSECSOCK01",
        displayName="Admin Socket Revoke",
        handle="@sec01_admsock",
        passwordHash=hash_password("OldTempPass#1234"),
        role=UserRole.ADMIN,
        mustChangePassword=True,
        onboardingCompleted=True,
    )
    db.add(admin)
    db.commit()

    tok = _issue_user_session_token(db, admin)
    payload = decode_auth_token(tok)
    with patch("app.api.routes.auth.run_async_from_thread") as mock_run:
        res = change_admin_password(
            body=ChangePasswordRequest(
                currentPassword="OldTempPass#1234",
                newPassword="NewStrongPass#5678",
            ),
            auth=payload,
            db=db,
        )
        assert res["ok"] is True
        assert mock_run.call_count == 1
        assert mock_run.call_args.args[1] == admin.id
