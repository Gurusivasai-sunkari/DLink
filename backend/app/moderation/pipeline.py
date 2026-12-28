from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import logging
from pathlib import Path
import random
import threading
import time
from typing import Any, Literal

from sqlalchemy.orm import Session

from app.models import ModerationKeyword, ModerationStatus
from app.moderation.engine import ModerationConfig, check_text_moderation

logger = logging.getLogger("dlink.moderation")

ModeratedTargetType = Literal["post", "comment", "reply", "community_message"]

ML_FLAG_THRESHOLD = 0.70  # Calibrated on campus-domain eval set (P=1.00, R=0.60 cal / 0.67 held-out, 0 FP)
ML_HIGH_RISK_THRESHOLD = 0.80
DEFAULT_MODEL_PATH = Path(__file__).resolve().parents[2] / "ml" / "moderation_model.joblib"


@dataclass
class ModerationDecision:
    status: ModerationStatus
    flagged: bool
    evidence: dict[str, Any] | None
    ml_score: float = 0.0
    source: str | None = None  # "trie" | "ml" | "hybrid" | None
    matched_terms: list[str] = field(default_factory=list)
    high_risk: bool = False


class ModerationClassifier(ABC):
    """Pluggable interface allowing a future ML classifier without route changes."""

    def warmup(self) -> bool:
        """Optional one-time startup warmup; returns True when ready."""
        return False

    @abstractmethod
    def evaluate(
        self,
        db: Session,
        text: str,
        target_type: ModeratedTargetType,
    ) -> ModerationDecision:
        ...


_KEYWORD_CACHE_TTL_SEC = 30.0
_KEYWORD_CACHE_MAX_ENTRIES = 16
_keyword_cache_lock = threading.Lock()
_keyword_cache: dict[str, tuple[float, float, list[str]]] = {}


def invalidate_moderation_keyword_cache() -> None:
    """Clear cached moderation keywords after admin dictionary mutations."""
    with _keyword_cache_lock:
        _keyword_cache.clear()


class DictionaryModerationClassifier(ModerationClassifier):
    def __init__(self, config: ModerationConfig | None = None):
        self.config = config

    def evaluate(
        self,
        db: Session,
        text: str,
        target_type: ModeratedTargetType,
    ) -> ModerationDecision:
        raw_url = str(db.get_bind().url)
        bind_key = hashlib.sha256(raw_url.encode("utf-8")).hexdigest()[:16]
        now = time.monotonic()
        with _keyword_cache_lock:
            cached = _keyword_cache.get(bind_key)
            if cached is not None and (now - cached[0]) < cached[1]:
                keywords = cached[2]
            else:
                keywords = None

        if keywords is None:
            rows = (
                db.query(ModerationKeyword.word)
                .filter(
                    ModerationKeyword.isEnabled.is_(True),
                    ModerationKeyword.source != "BUILT_IN",
                )
                .all()
            )
            keywords = [r[0] for r in rows]
            ttl_with_jitter = _KEYWORD_CACHE_TTL_SEC + random.uniform(-3.0, 3.0)
            with _keyword_cache_lock:
                if len(_keyword_cache) >= _KEYWORD_CACHE_MAX_ENTRIES:
                    oldest_key = min(_keyword_cache, key=lambda k: _keyword_cache[k][0])
                    del _keyword_cache[oldest_key]
                _keyword_cache[bind_key] = (now, ttl_with_jitter, keywords)
        version_key = f"{len(keywords)}:{keywords[0] if keywords else ''}"
        result = check_text_moderation(text, keywords, version_key, self.config)

        if not result.flagged:
            return ModerationDecision(
                status=ModerationStatus.PUBLISHED,
                flagged=False,
                evidence=None,
                ml_score=0.0,
                source=None,
                matched_terms=[],
                high_risk=False,
            )

        # Optional custom rules flag for human review only; never auto-blocks or auto-punishes.
        return ModerationDecision(
            status=ModerationStatus.PENDING_REVIEW,
            flagged=True,
            evidence={
                "matchedWords": result.matched_words,
                "normalizedPreview": result.normalized_text[:300],
                "targetType": target_type,
                "pipelineVersion": "aho-corasick-py-v1",
                "flaggedAt": datetime.now(timezone.utc).isoformat(),
            },
            ml_score=0.0,
            source="trie",
            matched_terms=list(result.matched_words),
            high_risk=False,
        )


def _extract_top_ml_tokens(model: Any, text: str, top_k: int = 5) -> list[str]:
    """Return top positive contributing TF-IDF n-grams for a LogisticRegression pipeline."""
    try:
        vectorizer = model.named_steps.get("tfidf")
        clf = model.named_steps.get("clf")
        if vectorizer is None or clf is None:
            return []
        vec = vectorizer.transform([text])
        if vec.nnz == 0:
            return []
        coefs = clf.coef_[0]
        feature_names = vectorizer.get_feature_names_out()
        contributions: list[tuple[float, str]] = []
        for idx, val in zip(vec.indices, vec.data):
            score = float(val * coefs[idx])
            if score > 0:
                contributions.append((score, str(feature_names[idx])))
        contributions.sort(key=lambda item: item[0], reverse=True)
        return [tok for _, tok in contributions[:top_k]]
    except Exception:
        return []


class HybridModerationClassifier(ModerationClassifier):
    """Hybrid Aho-Corasick trie + scikit-learn TF-IDF/LogReg classifier.

    Always publishes content immediately (``ModerationStatus.PUBLISHED``) so
    students are never blocked, while flagging items with ``ml_score >= 0.45``
    or a trie match for human Admin review. Falls back cleanly to trie-only
    mode if the model artifact is missing or fails to load.
    """

    def __init__(
        self,
        model_path: Path | str | None = None,
        *,
        config: ModerationConfig | None = None,
        flag_threshold: float = ML_FLAG_THRESHOLD,
        high_risk_threshold: float = ML_HIGH_RISK_THRESHOLD,
    ):
        self._trie = DictionaryModerationClassifier(config=config)
        self._model_path = Path(model_path) if model_path is not None else DEFAULT_MODEL_PATH
        self._flag_threshold = flag_threshold
        self._high_risk_threshold = high_risk_threshold
        self._model: Any = None
        self._model_state: Literal["idle", "loading", "ready", "failed"] = "idle"
        self._model_load_attempted = False
        self._load_lock = threading.Lock()

    @property
    def model_state(self) -> str:
        return self._model_state

    def _get_model(self) -> Any:
        # Only fast-path once loading has COMPLETED so concurrent callers wait on
        # _load_lock instead of observing self._model == None during joblib.load().
        if self._model_state in ("ready", "failed") or (
            self._model_load_attempted and self._model is not None
        ):
            return self._model
        with self._load_lock:
            if self._model_state in ("ready", "failed") or (
                self._model_load_attempted and self._model is not None
            ):
                return self._model
            self._model_state = "loading"
            if not self._model_path.exists():
                logger.warning(
                    "ML moderation model not found at %s; falling back to trie-only moderation.",
                    self._model_path,
                )
                self._model = None
                self._model_state = "failed"
                self._model_load_attempted = True
                return None
            try:
                import joblib

                loaded = joblib.load(self._model_path)
                self._model = loaded
                self._model_state = "ready"
                logger.info("Loaded ML moderation model from %s", self._model_path)
            except Exception as exc:
                logger.warning(
                    "Failed to load ML moderation model from %s (%s); falling back to trie-only moderation.",
                    self._model_path,
                    type(exc).__name__,
                )
                self._model = None
                self._model_state = "failed"
            finally:
                self._model_load_attempted = True
            return self._model

    def warmup(self) -> bool:
        """Load the ML moderation artifact once and run a tiny dummy inference."""
        started = time.perf_counter()
        model = self._get_model()
        if model is None:
            return False
        try:
            model.predict_proba(["hello campus"])
            elapsed_ms = (time.perf_counter() - started) * 1000.0
            logger.info("ML moderation warmup complete in %.1f ms", elapsed_ms)
            return True
        except Exception as exc:
            logger.warning("ML moderation warmup inference failed (%s)", type(exc).__name__)
            return False

    def evaluate(
        self,
        db: Session,
        text: str,
        target_type: ModeratedTargetType,
    ) -> ModerationDecision:
        # 1. Always run existing Aho-Corasick trie first (preserves Indic/Telugu/Hindi normalization)
        trie_decision = self._trie.evaluate(db, text, target_type)
        trie_flagged = bool(trie_decision.flagged)
        trie_words = list(trie_decision.matched_terms)

        # 2. Run lightweight ML classifier if available
        ml_score = 0.0
        ml_tokens: list[str] = []
        model = self._get_model()
        clean_text = (text or "").strip()
        if model is not None and clean_text:
            try:
                proba = model.predict_proba([clean_text])[0]
                ml_score = round(float(proba[1]), 4)
                if ml_score >= self._flag_threshold:
                    ml_tokens = _extract_top_ml_tokens(model, clean_text, top_k=5)
            except Exception as exc:
                logger.warning(
                    "ML moderation inference failed (%s); using trie result only.",
                    type(exc).__name__,
                )
                ml_score = 0.0

        ml_flagged = ml_score >= self._flag_threshold
        flagged = trie_flagged or ml_flagged
        high_risk = ml_score >= self._high_risk_threshold

        if trie_flagged and ml_flagged:
            source: str | None = "hybrid"
        elif trie_flagged:
            source = "trie"
        elif ml_flagged:
            source = "ml"
        else:
            source = None

        matched_terms: list[str] = []
        seen_terms: set[str] = set()
        for term in [*trie_words, *ml_tokens]:
            norm = term.lower()
            if norm not in seen_terms:
                seen_terms.add(norm)
                matched_terms.append(term)

        evidence: dict[str, Any] | None = None
        if flagged:
            evidence = {
                "matchedWords": trie_words,
                "matchedTerms": matched_terms,
                "mlScore": ml_score,
                "source": source,
                "highRisk": high_risk,
                "targetType": target_type,
                "pipelineVersion": "hybrid-trie-tfidf-lr-v1",
                "flaggedAt": datetime.now(timezone.utc).isoformat(),
            }

        # Normal approved content publishes immediately; flagged content enters
        # PENDING_REVIEW so it never leaks publicly before human Admin review.
        return ModerationDecision(
            status=ModerationStatus.PENDING_REVIEW if flagged else ModerationStatus.PUBLISHED,
            flagged=flagged,
            evidence=evidence,
            ml_score=ml_score,
            source=source,
            matched_terms=matched_terms,
            high_risk=high_risk,
        )


moderation_pipeline: ModerationClassifier = HybridModerationClassifier()
