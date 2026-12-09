from abc import ABC, abstractmethod
from dataclasses import dataclass

from app.models import Post


@dataclass
class RankingContext:
    user_id: str
    user_interests: list[str]
    joined_community_ids: list[str]
    filter_mode: str = "for_you"


class FeedRanker(ABC):
    """Extension point for future ML-based feed recommendations."""

    @abstractmethod
    def rank(self, posts: list[Post], ctx: RankingContext) -> list[Post]: ...


class DefaultFeedRanker(FeedRanker):
    """Deterministic V1 ranking preserving existing For You / Latest / Trending / Popular / Opinions filters."""

    def rank(self, posts: list[Post], ctx: RankingContext) -> list[Post]:
        if ctx.filter_mode == "latest":
            return sorted(posts, key=lambda p: p.createdAt, reverse=True)
        if ctx.filter_mode == "popular":
            return sorted(posts, key=lambda p: (len(p.reactions), p.createdAt), reverse=True)
        if ctx.filter_mode == "trending":
            return sorted(
                posts,
                key=lambda p: (len(p.reactions) + len(p.comments) * 4, p.createdAt),
                reverse=True,
            )

        interests = {i.lower() for i in ctx.user_interests}
        joined = set(ctx.joined_community_ids)

        def score(p: Post) -> tuple[int, float]:
            boost = 0
            if p.communityId and p.communityId in joined:
                boost += 2
            if any(tag.lower() in interests for tag in (p.tags or [])):
                boost += 1
            return (boost, p.createdAt.timestamp())

        return sorted(posts, key=score, reverse=True)


feed_ranker: FeedRanker = DefaultFeedRanker()
