from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import datetime, timezone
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


class DictionaryModerationClassifier(ModerationClassifier):
    def __init__(self, config: ModerationConfig | None = None):
        self.config = config

    def evaluate(
        self,
        db: Session,
        text: str,
        target_type: ModeratedTargetType,
    ) -> ModerationDecision:
        rows = (
            db.query(ModerationKeyword.word)
            .filter(
                ModerationKeyword.isEnabled.is_(True),
                ModerationKeyword.source != "BUILT_IN",
            )
            .all()
        )
        keywords = [r[0] for r in rows]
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
