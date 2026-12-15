from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker

from app.database.session import Base, get_db
from app.main import fastapi_app
from app.models import CampusBattle, ModerationKeyword, User, UserRole
from app.moderation.pipeline import (
    DictionaryModerationClassifier,
    invalidate_moderation_keyword_cache,
)
from app.security.jwt import sign_auth_token


def _make_test_env(tmp_path: Path, name: str = "perf_safety.db"):
    db_file = tmp_path / name
    db_url = f"sqlite:///{db_file}"
    engine = create_engine(db_url, connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(
        bind=engine,
        autoflush=False,
        autocommit=False,
        expire_on_commit=False,
    )
    return engine, TestingSession


def test_expire_on_commit_false_rollback_and_concurrent_updates(tmp_path: Path):
    engine, TestingSession = _make_test_env(tmp_path, "expire_safety.db")
    db1 = TestingSession()
    db2 = TestingSession()
    try:
        u1 = User(
            email="exp1@srmap.edu.in",
            registrationNumber="EXP1",
            officialName="Exp One",
            displayName="Exp One",
            handle="exp1",
            department="CSE",
            year=2,
            role=UserRole.STUDENT,
            onboardingCompleted=True,
        )
        db1.add(u1)
        db1.commit()
        # Post-commit attribute access works without DB round-trip
        assert u1.displayName == "Exp One"

        # Rollback after IntegrityError expires dirty state cleanly
        dup = User(
            email="exp1@srmap.edu.in",
            registrationNumber="EXP2",
            officialName="Dup",
            displayName="Dup",
            handle="exp1_dup",
            department="CSE",
            year=2,
            role=UserRole.STUDENT,
            onboardingCompleted=True,
        )
        db1.add(dup)
        try:
            db1.commit()
            raise AssertionError("Expected IntegrityError on duplicate email")
        except IntegrityError:
            db1.rollback()

        # Concurrent update in db2 is visible in a fresh session
        u_in_2 = db2.query(User).filter(User.id == u1.id).first()
        assert u_in_2 is not None
        u_in_2.displayName = "Concurrent Name"
        db2.commit()

        db3 = TestingSession()
        try:
            u_in_3 = db3.query(User).filter(User.id == u1.id).first()
            assert u_in_3 is not None
            assert u_in_3.displayName == "Concurrent Name"
        finally:
            db3.close()
    finally:
        db1.close()
        db2.close()
        engine.dispose()


def test_request_state_current_user_isolation_and_db_authority(tmp_path: Path):
    engine, TestingSession = _make_test_env(tmp_path, "rbac_req.db")

    def _override_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    fastapi_app.dependency_overrides[get_db] = _override_db
    invalidate_moderation_keyword_cache()
    try:
        db = TestingSession()
        try:
            student = User(
                email="req_s@srmap.edu.in",
                registrationNumber="REQS1",
                officialName="Req Student",
                displayName="Original Name",
                handle="req_s",
                department="CSE",
                year=2,
                role=UserRole.STUDENT,
                onboardingCompleted=True,
            )
            db.add(student)
            db.commit()
            sid = student.id
            tok = sign_auth_token(student.id, student.role)
        finally:
            db.close()

        client = TestClient(fastapi_app)
        # Request 1 succeeds
        r1 = client.post(
            "/api/posts",
            headers={"Authorization": f"Bearer {tok}"},
            json={"category": "opinion", "content": "First request post", "isAnonymous": False},
        )
        assert r1.status_code == 201

        # Update role & suspend in DB between requests; token still carries STUDENT
        db = TestingSession()
        try:
            u = db.query(User).filter(User.id == sid).first()
            assert u is not None
            u.isSuspended = True
            db.commit()
        finally:
            db.close()

        r2 = client.post(
            "/api/posts",
            headers={"Authorization": f"Bearer {tok}"},
            json={"category": "opinion", "content": "Suspended request", "isAnonymous": False},
        )
        assert r2.status_code == 403

        # Unsuspend and promote to ADMIN in DB -> immediate DB authority
        db = TestingSession()
        try:
            u = db.query(User).filter(User.id == sid).first()
            assert u is not None
            u.isSuspended = False
            u.role = UserRole.ADMIN
            db.commit()
        finally:
            db.close()

        r3 = client.get(
            "/api/admin/fun-zone/queue",
            headers={"Authorization": f"Bearer {tok}"},
        )
        assert r3.status_code == 200
    finally:
        fastapi_app.dependency_overrides.clear()
        engine.dispose()


def test_moderation_keyword_cache_lifecycle_and_isolation(tmp_path: Path, monkeypatch):
    engine1, Session1 = _make_test_env(tmp_path, "kw_db1.db")
    engine2, Session2 = _make_test_env(tmp_path, "kw_db2.db")

    def _override_db():
        db = Session1()
        try:
            yield db
        finally:
            db.close()

    fastapi_app.dependency_overrides[get_db] = _override_db
    invalidate_moderation_keyword_cache()
    try:
        db = Session1()
        try:
            adm = User(
                email="kw_adm@srmap.edu.in",
                registrationNumber="KWA1",
                officialName="KW Admin",
                displayName="KW Admin",
                handle="kw_adm",
                department="CSE",
                year=4,
                role=UserRole.ADMIN,
                onboardingCompleted=True,
            )
            stu = User(
                email="kw_stu@srmap.edu.in",
                registrationNumber="KWS1",
                officialName="KW Student",
                displayName="KW Student",
                handle="kw_stu",
                department="CSE",
                year=2,
                role=UserRole.STUDENT,
                onboardingCompleted=True,
            )
            db.add_all([adm, stu])
            db.commit()
            tok_adm = sign_auth_token(adm.id, adm.role)
            tok_stu = sign_auth_token(stu.id, stu.role)
        finally:
            db.close()

        client = TestClient(fastapi_app)
        # Warm cache (clean)
        r = client.post(
            "/api/posts",
            headers={"Authorization": f"Bearer {tok_stu}"},
            json={"category": "opinion", "content": "Testing zxqvword clean"},
        )
        assert r.status_code == 201 and r.json()["heldForReview"] is False

        # Add keyword -> invalidates cache immediately
        add_r = client.post(
            "/api/admin/dictionary",
            headers={"Authorization": f"Bearer {tok_adm}"},
            json={"word": "zxqvword", "language": "en", "classification": "TARGETED_HARASSMENT", "severity": "MEDIUM"},
        )
        assert add_r.status_code == 201
        kw_id = add_r.json()["keyword"]["id"]

        r2 = client.post(
            "/api/posts",
            headers={"Authorization": f"Bearer {tok_stu}"},
            json={"category": "opinion", "content": "Testing zxqvword flagged"},
        )
        assert r2.status_code == 201 and r2.json()["heldForReview"] is True

        # Update keyword (disable) -> invalidates cache immediately
        upd_r = client.patch(
            f"/api/admin/dictionary/{kw_id}",
            headers={"Authorization": f"Bearer {tok_adm}"},
            json={"isEnabled": False},
        )
        assert upd_r.status_code == 200

        r3 = client.post(
            "/api/posts",
            headers={"Authorization": f"Bearer {tok_stu}"},
            json={"category": "opinion", "content": "Testing zxqvword disabled"},
        )
        assert r3.status_code == 201 and r3.json()["heldForReview"] is False

        # Delete keyword -> invalidates cache immediately
        del_r = client.delete(
            f"/api/admin/dictionary/{kw_id}",
            headers={"Authorization": f"Bearer {tok_adm}"},
        )
        assert del_r.status_code == 200

        # Bulk import -> invalidates cache immediately
        bulk_r = client.post(
            "/api/admin/dictionary/bulk",
            headers={"Authorization": f"Bearer {tok_adm}"},
            json={"words": ["bulkbadword"], "language": "en", "classification": "TARGETED_HARASSMENT", "severity": "MEDIUM"},
        )
        assert bulk_r.status_code == 201

        r4 = client.post(
            "/api/posts",
            headers={"Authorization": f"Bearer {tok_stu}"},
            json={"category": "opinion", "content": "Contains bulkbadword here"},
        )
        assert r4.status_code == 201 and r4.json()["heldForReview"] is True

        # Multiple DB URLs: db2 does NOT see db1's cached keywords
        clf = DictionaryModerationClassifier()
        db2 = Session2()
        try:
            dec2 = clf.evaluate(db2, "Contains bulkbadword here", "post")
            assert dec2.flagged is False
        finally:
            db2.close()

        # Failed transaction (rollback) does not poison cache
        db1 = Session1()
        try:
            db1.add(
                ModerationKeyword(
                    word="uncommittedkw",
                    language="English",
                    source="CUSTOM",
                    classification="Spam",
                )
            )
            db1.rollback()
            assert clf.evaluate(db1, "Contains uncommittedkw here", "post").flagged is False
        finally:
            db1.close()

        # Cache TTL expiry (>30s) reloads direct DB insertion
        db1 = Session1()
        try:
            db1.add(
                ModerationKeyword(
                    word="ttlreloadkw",
                    language="English",
                    source="CUSTOM",
                    classification="Spam",
                    isEnabled=True,
                )
            )
            db1.commit()
            # Before TTL expires, cached list does not yet include ttlreloadkw
            assert clf.evaluate(db1, "Contains ttlreloadkw", "post").flagged is False
            # Advance monotonic clock past TTL
            import app.moderation.pipeline as pipe_mod

            orig_mono = pipe_mod.time.monotonic
            monkeypatch.setattr(pipe_mod.time, "monotonic", lambda: orig_mono() + 35.0)
            assert clf.evaluate(db1, "Contains ttlreloadkw", "post").flagged is True
        finally:
            db1.close()
    finally:
        fastapi_app.dependency_overrides.clear()
        invalidate_moderation_keyword_cache()
        engine1.dispose()
        engine2.dispose()
