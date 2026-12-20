from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import random
import threading
import time
from typing import Any, Literal

from sqlalchemy.orm import Session

from app.models import ModerationKeyword, ModerationStatus
from app.moderation.engine import ModerationConfig, check_text_moderation

ModeratedTargetType = Literal["post", "comment", "reply", "community_message"]


@dataclass
class ModerationDecision:
    status: ModerationStatus
    flagged: bool
    evidence: dict[str, Any] | None


class ModerationClassifier(ABC):
    """Pluggable interface allowing a future ML classifier without route changes."""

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
        )


moderation_pipeline: ModerationClassifier = DictionaryModerationClassifier()
