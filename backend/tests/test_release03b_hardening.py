"""RELEASE-03B permanent regression tests: campus NAT rate-limiter isolation & ML threshold boundaries."""
from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
from fastapi import HTTPException

from app.core.config import get_settings
from app.middleware.rate_limit import (
    SlidingWindowRateLimiter,
    _extract_rate_limit_key,
    public_read_rate_limiter,
)
from app.models import ModerationStatus, UserRole
from app.moderation.pipeline import (
    ML_FLAG_THRESHOLD,
    ML_HIGH_RISK_THRESHOLD,
    HybridModerationClassifier,
)
from app.security.jwt import sign_auth_token


def _fake_request(*, ip: str = "203.0.113.10", token: str | None = None):
    headers = {}
    if token is not None:
        headers["authorization"] = f"Bearer {token}"
    return SimpleNamespace(
        client=SimpleNamespace(host=ip),
        headers=headers,
        state=SimpleNamespace(),
    )


def test_public_read_rate_limiter_uses_authenticated_user_identity(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "test")
    monkeypatch.setenv("JWT_SECRET", "release03b-rate-limit-secret-min-32-chars!!")
    get_settings.cache_clear()
    try:
        assert public_read_rate_limiter.prefer_user is True
        tok_a = sign_auth_token("u-nat-a", UserRole.STUDENT, token_version=0, session_id="s-a")
        tok_b = sign_auth_token("u-nat-b", UserRole.STUDENT, token_version=0, session_id="s-b")

        req_a = _fake_request(ip="198.51.100.1", token=tok_a)
        req_b = _fake_request(ip="198.51.100.1", token=tok_b)
        req_bad = _fake_request(ip="198.51.100.1", token="invalid.jwt.token")
        req_anon = _fake_request(ip="198.51.100.1", token=None)

        # Authenticated students behind the same campus NAT IP get distinct keys
        assert _extract_rate_limit_key(req_a, prefer_user=True) == "user:u-nat-a"
        assert _extract_rate_limit_key(req_b, prefer_user=True) == "user:u-nat-b"
        # Invalid or missing tokens cannot obtain authenticated user quotas
        assert _extract_rate_limit_key(req_bad, prefer_user=True) == "ip:198.51.100.1"
        assert _extract_rate_limit_key(req_anon, prefer_user=True) == "ip:198.51.100.1"

        # Exhausting student A's quota behind shared IP does NOT throttle student B
        limiter = SlidingWindowRateLimiter(2, 60, "Too many", prefer_user=True, scope="test_nat")
        limiter._check_memory(_extract_rate_limit_key(req_a, prefer_user=True))
        limiter._check_memory(_extract_rate_limit_key(req_a, prefer_user=True))
        with pytest.raises(HTTPException) as exc:
            limiter._check_memory(_extract_rate_limit_key(req_a, prefer_user=True))
        assert exc.value.status_code == 429

        # Same user cannot evade limit by switching IP
        req_a_ip2 = _fake_request(ip="198.51.100.99", token=tok_a)
        with pytest.raises(HTTPException) as exc2:
            limiter._check_memory(_extract_rate_limit_key(req_a_ip2, prefer_user=True))
        assert exc2.value.status_code == 429

        # Student B on the SAME campus NAT IP still succeeds
        limiter._check_memory(_extract_rate_limit_key(req_b, prefer_user=True))
    finally:
        get_settings.cache_clear()


class _FixedProbModel:
    def __init__(self, prob: float):
        self._prob = prob
        self.named_steps = {}

    def predict_proba(self, texts):
        return np.array([[1.0 - self._prob, self._prob] for _ in texts])


def test_hybrid_ml_exact_threshold_boundaries():
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from app.database.session import Base

    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    db = sessionmaker(bind=engine)()
    try:
        assert ML_FLAG_THRESHOLD == 0.70
        assert ML_HIGH_RISK_THRESHOLD == 0.80
        cases = [
            (0.699, ModerationStatus.PUBLISHED, False, False),
            (0.700, ModerationStatus.PENDING_REVIEW, True, False),
            (0.799, ModerationStatus.PENDING_REVIEW, True, False),
            (0.800, ModerationStatus.PENDING_REVIEW, True, True),
        ]
        for prob, expected_status, expected_flag, expected_high in cases:
            clf = HybridModerationClassifier(model_path=Path("missing.joblib"))
            clf._model_load_attempted = True
            clf._model = _FixedProbModel(prob)
            dec = clf.evaluate(db, "synthetic boundary test", "post")
            assert dec.status == expected_status, f"prob={prob}: got {dec.status}"
            assert dec.flagged is expected_flag
            assert dec.high_risk is expected_high
    finally:
        db.close()
        engine.dispose()
