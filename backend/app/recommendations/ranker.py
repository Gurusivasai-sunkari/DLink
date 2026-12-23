"""Lightweight deterministic V1 For You feed ranker.

Scoring formula (weights sum to 1.0):
- Interest match (30%): explicit user interests + decayed hashtag/topic affinity from
  reactions, bookmarks, comments, and opened posts + joined community interest tags.
- Engagement quality (25%): log-normalized reactions, comments, and bookmarks from
  other users (excluding the current viewer's own interactions).
- Recency (20%): smooth 36-hour half-life time decay.
- Content relevance (15%): joined community, department match, post type/metadata, tags.
- Diversity (10%): greedy penalty for consecutive same-author, same-category, or
  same-primary-tag items, plus soft 60/20/20 Home / Study / Fun Zone mix targets.
"""

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import datetime, timezone
import math

from app.models import Post


@dataclass(frozen=True)
class RecommendationWeights:
    interest_match: float = 0.30
    engagement_quality: float = 0.25
    recency: float = 0.20
    content_relevance: float = 0.15
    diversity: float = 0.10


@dataclass(frozen=True)
class ForYouDistribution:
    home_ratio: float = 0.60
    study_ratio: float = 0.20
    fun_zone_ratio: float = 0.20


@dataclass
class CandidateItem:
    id: str
    source_type: str  # "post" | "study_doubt" | "study_note" | "daily_question" | "campus_battle" | "campus_meme"
    bucket: str  # "home" | "study" | "fun_zone"
    category: str
    tags: list[str]
    community_id: str | None
    department: str | None
    engagement_raw: float
    created_at: datetime
    author_id: str | None = None
    is_shared_to_campus: bool = False
    payload: dict | None = None


@dataclass
class RankingContext:
    user_id: str
    user_interests: list[str]
    joined_community_ids: list[str]
    user_department: str = ""
    topic_affinities: dict[str, float] = field(default_factory=dict)
    community_interest_tags: list[str] = field(default_factory=list)
    filter_mode: str = "for_you"
    weights: RecommendationWeights = field(default_factory=RecommendationWeights)
    distribution: ForYouDistribution = field(default_factory=ForYouDistribution)


class FeedRanker(ABC):
    """Extension point for future ML-based feed recommendations."""

    @abstractmethod
    def rank(self, posts: list[Post], ctx: RankingContext) -> list[Post]: ...


_LOG1P_6 = math.log1p(6.0)
_LOG1P_30 = math.log1p(30.0)


def compute_candidate_score(
    item: CandidateItem,
    ctx: RankingContext,
    now: datetime,
    *,
    _explicit_interests: set[str] | None = None,
    _comm_interests: set[str] | None = None,
    _joined: set[str] | None = None,
    _item_tags: set[str] | None = None,
    _cat_lower: str | None = None,
    _user_dept_lower: str | None = None,
) -> float:
    w = ctx.weights
    explicit_interests = (
        _explicit_interests
        if _explicit_interests is not None
        else {i.strip().lower() for i in ctx.user_interests if i.strip()}
    )
    comm_interests = (
        _comm_interests
        if _comm_interests is not None
        else {i.strip().lower() for i in ctx.community_interest_tags if i.strip()}
    )
    joined = _joined if _joined is not None else set(ctx.joined_community_ids)
    item_tags = (
        _item_tags
        if _item_tags is not None
        else {t.strip().lstrip("#").lower() for t in item.tags if t.strip()}
    )
    cat_lower = _cat_lower if _cat_lower is not None else item.category.strip().lower()

    # 1. Interest match (30%)
    has_signal = bool(explicit_interests or ctx.topic_affinities or comm_interests)
    if has_signal:
        tag_hits = len(item_tags & explicit_interests)
        comm_tag_hits = len(item_tags & comm_interests)
        cat_hit = 1.0 if cat_lower in explicit_interests else 0.0

        # Learned hashtag/topic affinity (decayed sum across user's recent activity).
        # A single accidental view (~0.5) stays gentle; repeated engagement builds strong signal.
        affinity_sum = sum(ctx.topic_affinities.get(t, 0.0) for t in item_tags)
        affinity_sum += ctx.topic_affinities.get(f"cat:{cat_lower}", 0.0) * 0.5
        learned_score = min(1.0, math.log1p(max(0.0, affinity_sum)) / _LOG1P_6)

        explicit_score = min(1.0, (tag_hits * 0.45) + (comm_tag_hits * 0.25) + (cat_hit * 0.6))
        interest_score = min(1.0, max(explicit_score, learned_score * 0.85 + explicit_score * 0.35))
    else:
        # Cold-start fallback: neutral baseline so new users still get quality content
        interest_score = 0.35

    # 2. Engagement quality (25%) — log-normalized and mildly time-damped so old posts
    # cannot permanently dominate newer posts.
    created = item.created_at
    if created.tzinfo is None:
        created = created.replace(tzinfo=timezone.utc)
    age_hours = max(0.0, (now - created).total_seconds() / 3600.0)
    engagement_norm = min(1.0, math.log1p(max(0.0, item.engagement_raw)) / _LOG1P_30)
    age_damp = 1.0 / (1.0 + age_hours / 168.0)  # gentle 7-day damping
    engagement_score = engagement_norm * (0.65 + 0.35 * age_damp)

    # 3. Recency decay (20%)
    recency_score = 1.0 / (1.0 + age_hours / 36.0)

    # 4. Content relevance (15%)
    relevance_score = 0.15
    if item.community_id and item.community_id in joined:
        relevance_score += 0.45
    elif item.is_shared_to_campus:
        relevance_score += 0.10
    user_dept_lower = _user_dept_lower if _user_dept_lower is not None else (ctx.user_department.lower() if ctx.user_department else "")
    if user_dept_lower and item.department and item.department.lower() == user_dept_lower:
        relevance_score += 0.25
    if item_tags:
        relevance_score += 0.15
    if cat_lower in {"opinion", "opinions", "campus_voice", "general"}:
        relevance_score += 0.05
    relevance_score = min(1.0, relevance_score)

    return (
        w.interest_match * interest_score
        + w.engagement_quality * engagement_score
        + w.recency * recency_score
        + w.content_relevance * relevance_score
    )


def diversify_ranked_items(
    items: list[CandidateItem],
    ctx: RankingContext,
    limit: int,
) -> list[CandidateItem]:
    """Greedy diversity-aware selection avoiding consecutive same-author/category/tag streaks."""
    raw_now = datetime.now(timezone.utc)
    # Quantize to 5-minute buckets so repeated For You fetches/pagination within a session stay stable.
    now = raw_now.replace(minute=(raw_now.minute // 5) * 5, second=0, microsecond=0)

    explicit_interests = {i.strip().lower() for i in ctx.user_interests if i.strip()}
    comm_interests = {i.strip().lower() for i in ctx.community_interest_tags if i.strip()}
    joined = set(ctx.joined_community_ids)
    user_dept_lower = ctx.user_department.lower() if ctx.user_department else ""
    cat_lower_by_id: dict[str, str] = {it.id: it.category.strip().lower() for it in items}
    norm_tags_by_id: dict[str, set[str]] = {
        it.id: {t.strip().lstrip("#").lower() for t in it.tags if t.strip()}
        for it in items
    }
    scored: list[tuple[float, CandidateItem]] = [
        (
            compute_candidate_score(
                it,
                ctx,
                now,
                _explicit_interests=explicit_interests,
                _comm_interests=comm_interests,
                _joined=joined,
                _item_tags=norm_tags_by_id[it.id],
                _cat_lower=cat_lower_by_id[it.id],
                _user_dept_lower=user_dept_lower,
            ),
            it,
        )
        for it in items
    ]
    scored.sort(key=lambda pair: (pair[0], pair[1].created_at.timestamp(), pair[1].id), reverse=True)

    pool = list(scored)
    selected: list[CandidateItem] = []
    seen_ids: set[str] = set()
    bucket_counts = {"home": 0, "study": 0, "fun_zone": 0}
    target_ratios = {
        "home": ctx.distribution.home_ratio,
        "study": ctx.distribution.study_ratio,
        "fun_zone": ctx.distribution.fun_zone_ratio,
    }

    while pool and len(selected) < limit:
        best_idx = 0
        best_total = -1.0
        last_item = selected[-1] if selected else None
        last_cat = cat_lower_by_id.get(last_item.id) if last_item else None
        last_source = last_item.source_type if last_item else None
        last_author = last_item.author_id if last_item else None
        last_tags = norm_tags_by_id.get(last_item.id, set()) if last_item else set()
        total_so_far = max(1, len(selected))

        # Bounded lookahead for O(N) performance
        lookahead = min(len(pool), 24)
        for idx in range(lookahead):
            base_score, cand = pool[idx]
            if cand.id in seen_ids:
                continue
            div_bonus = 1.0
            if last_cat and cat_lower_by_id.get(cand.id) == last_cat:
                div_bonus -= 0.35
            if last_author and cand.author_id and cand.author_id == last_author:
                div_bonus -= 0.35
            if last_tags:
                cand_tags = norm_tags_by_id.get(cand.id, set())
                if cand_tags & last_tags:
                    div_bonus -= 0.25
            if last_source and cand.source_type == last_source and cand.source_type != "post":
                div_bonus -= 0.30
            # Soft target distribution nudge (60% home / 20% study / 20% fun_zone)
            current_ratio = bucket_counts.get(cand.bucket, 0) / total_so_far
            if current_ratio < target_ratios.get(cand.bucket, 0.2):
                div_bonus += 0.25
            total_score = base_score + ctx.weights.diversity * max(0.0, div_bonus)
            if total_score > best_total:
                best_total = total_score
                best_idx = idx

        _score, chosen = pool.pop(best_idx)
        if chosen.id in seen_ids:
            continue
        seen_ids.add(chosen.id)
        selected.append(chosen)
        bucket_counts[chosen.bucket] = bucket_counts.get(chosen.bucket, 0) + 1

    return selected


class DefaultFeedRanker(FeedRanker):
    """Deterministic V1 ranking preserving For You / Latest / Opinions / Confessions."""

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

        candidates = [
            CandidateItem(
                id=p.id,
                source_type="post",
                bucket="home",
                category=p.category,
                tags=list(p.tags or []),
                community_id=p.communityId,
                department=p.author.department if getattr(p, "author", None) else None,
                engagement_raw=float(
                    sum(1 for r in p.reactions if r.userId != ctx.user_id)
                    + sum(1 for c in p.comments if c.authorId != ctx.user_id) * 2
                    + sum(1 for b in p.bookmarks if b.userId != ctx.user_id) * 1.5
                ),
                created_at=p.createdAt,
                author_id=None if p.isAnonymous else p.authorId,
                is_shared_to_campus=bool(getattr(p, "isSharedToCampus", False)),
            )
            for p in posts
        ]
        ranked = diversify_ranked_items(candidates, ctx, limit=len(candidates))
        by_id = {p.id: p for p in posts}
        return [by_id[c.id] for c in ranked if c.id in by_id]


feed_ranker: FeedRanker = DefaultFeedRanker()
