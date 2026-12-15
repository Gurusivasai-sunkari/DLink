from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import datetime, timezone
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
_keyword_cache_lock = threading.Lock()
_keyword_cache: dict[str, tuple[float, list[str]]] = {}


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
        bind_key = str(db.get_bind().url)
        now = time.monotonic()
        with _keyword_cache_lock:
            cached = _keyword_cache.get(bind_key)
            if cached is not None and (now - cached[0]) < _KEYWORD_CACHE_TTL_SEC:
                keywords = cached[1]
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
            with _keyword_cache_lock:
                _keyword_cache[bind_key] = (now, keywords)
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
