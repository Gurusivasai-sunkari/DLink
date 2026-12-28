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
    # Flat tuple representation eliminates >20,000 dict.get() calls, set intersections,
    # and builtin max() frames per request while preserving bit-for-bit identical ranking.
    _bucket_map = {"home": 0, "study": 1, "fun_zone": 2}
    target_r0 = ctx.distribution.home_ratio
    target_r1 = ctx.distribution.study_ratio
    target_r2 = ctx.distribution.fun_zone_ratio
    targets = (target_r0, target_r1, target_r2)
    div_weight = ctx.weights.diversity

    scored_tuples = []
    for it in items:
        cat_l = it.category.strip().lower()
        t_set = frozenset(t.strip().lstrip("#").lower() for t in it.tags if t.strip())
        base_s = compute_candidate_score(
            it,
            ctx,
            now,
            _explicit_interests=explicit_interests,
            _comm_interests=comm_interests,
            _joined=joined,
            _item_tags=t_set,  # type: ignore[arg-type]
            _cat_lower=cat_l,
            _user_dept_lower=user_dept_lower,
        )
        b_idx = _bucket_map.get(it.bucket, -1)
        is_non_post = it.source_type != "post"
        scored_tuples.append(
            (base_s, it.created_at.timestamp(), it.id, it, cat_l, t_set, b_idx, it.author_id, it.source_type, is_non_post)
        )
    scored_tuples.sort(key=lambda t: (t[0], t[1], t[2]), reverse=True)

    pool = scored_tuples
    selected: list[CandidateItem] = []
    seen_ids: set[str] = set()
    bucket_counts = [0, 0, 0]
    _empty_fs: frozenset[str] = frozenset()

    last_cat: str | None = None
    last_source: str | None = None
    last_author: str | None = None
    last_tags: frozenset[str] = _empty_fs

    while pool and len(selected) < limit:
        best_idx = 0
        best_total = -1.0
        n_sel = len(selected)
        inv_total = 1.0 / (n_sel if n_sel > 0 else 1)

        # Precompute bucket boost booleans once per outer step (exact parity with current_ratio < target)
        need_b0 = (bucket_counts[0] * inv_total) < target_r0
        need_b1 = (bucket_counts[1] * inv_total) < target_r1
        need_b2 = (bucket_counts[2] * inv_total) < target_r2
        need_flags = (need_b0, need_b1, need_b2)
        has_last_tags = bool(last_tags)

        # Bounded lookahead with provably exact upper-bound pruning:
        # Since pool is sorted descending by base_score and max possible diversity
        # bonus is div_weight * 1.25 (div_bonus <= 1.0 + 0.25), once
        # base_score + max_div <= best_total, no later candidate can beat best_total.
        max_div_contribution = div_weight * 1.25
        lookahead = len(pool)
        if lookahead > 24:
            lookahead = 24
        for idx in range(lookahead):
            tup = pool[idx]
            if best_total >= tup[0] + max_div_contribution:
                break
            cand_id = tup[2]
            if cand_id in seen_ids:
                continue
            div_bonus = 1.0
            if last_cat and tup[4] == last_cat:
                div_bonus -= 0.35
            cand_author = tup[7]
            if last_author and cand_author and cand_author == last_author:
                div_bonus -= 0.35
            if has_last_tags and not last_tags.isdisjoint(tup[5]):
                div_bonus -= 0.25
            if last_source and tup[8] == last_source and tup[9]:
                div_bonus -= 0.30
            b_idx = tup[6]
            if b_idx >= 0:
                if need_flags[b_idx]:
                    div_bonus += 0.25
            else:
                div_bonus += 0.25
            total_score = tup[0] + div_weight * (div_bonus if div_bonus > 0.0 else 0.0)
            if total_score > best_total:
                best_total = total_score
                best_idx = idx

        chosen_tup = pool.pop(best_idx)
        chosen_id = chosen_tup[2]
        if chosen_id in seen_ids:
            continue
        seen_ids.add(chosen_id)
        selected.append(chosen_tup[3])
        last_cat = chosen_tup[4]
        last_tags = chosen_tup[5]
        b_idx = chosen_tup[6]
        if b_idx >= 0:
            bucket_counts[b_idx] += 1
        last_author = chosen_tup[7]
        last_source = chosen_tup[8]

    return selected


def diversify_fast_candidates(
    candidates: list[dict],
    react_map: dict[str, int],
    comm_map: dict[str, int],
    book_map: dict[str, int],
    ctx: RankingContext,
    limit: int,
    *,
    now: datetime | None = None,
) -> list[str]:
    """Zero-dataclass, pre-normalized fast path for global For You post ranking.

    Mathematically identical to constructing ``CandidateItem`` objects and calling
    ``diversify_ranked_items(..., limit=limit)`` — eliminates 200 dataclass allocations,
    24,000 tag-normalization generator frames, and repeated datetime conversions per request.
    """
    if not candidates or limit <= 0:
        return []
    raw_now = now if now is not None else datetime.now(timezone.utc)
    q_now = raw_now.replace(minute=(raw_now.minute // 5) * 5, second=0, microsecond=0)
    now_ts = q_now.timestamp()

    w = ctx.weights
    w_interest = w.interest_match
    w_engagement = w.engagement_quality
    w_recency = w.recency
    w_relevance = w.content_relevance
    div_weight = w.diversity
    max_div_contribution = div_weight * 1.25

    explicit_interests = {i.strip().lower() for i in ctx.user_interests if i.strip()}
    comm_interests = {i.strip().lower() for i in ctx.community_interest_tags if i.strip()}
    topic_affinities = ctx.topic_affinities
    has_signal = bool(explicit_interests or topic_affinities or comm_interests)
    joined = set(ctx.joined_community_ids)
    user_dept_lower = ctx.user_department.lower() if ctx.user_department else ""
    target_r0 = ctx.distribution.home_ratio

    _log1p = math.log1p
    _opinion_cats = {"opinion", "opinions", "campus_voice", "general"}
    _rmap_get = react_map.get
    _cmap_get = comm_map.get
    _bmap_get = book_map.get
    _aff_get = topic_affinities.get
    # Assign compact integer bitmasks to tags within this call so the hot
    # greedy diversity loop tests overlap with a single bitwise AND instead
    # of calling frozenset.isdisjoint() thousands of times per request.
    _tag_bit_map: dict[str, int] = {}
    _next_bit = 1

    scored_tuples = []
    for row in candidates:
        pid = row["id"]
        cat_l = row.get("_cat_l")
        if cat_l is None:
            cat_l = row["category"].strip().lower()
        t_set = row.get("_t_set")
        if t_set is None:
            t_set = frozenset(t.strip().lstrip("#").lower() for t in (row["tags"] or ()) if t.strip())
        c_ts = row.get("_created_ts")
        if c_ts is None:
            dt = row["createdAt"]
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            c_ts = dt.timestamp()

        if has_signal:
            tag_hits = len(t_set & explicit_interests) if explicit_interests else 0
            comm_tag_hits = len(t_set & comm_interests) if comm_interests else 0
            cat_hit = 1.0 if cat_l in explicit_interests else 0.0
            affinity_sum = 0.0
            if topic_affinities:
                for t in t_set:
                    affinity_sum += _aff_get(t, 0.0)
                affinity_sum += _aff_get(f"cat:{cat_l}", 0.0) * 0.5
            ls_raw = _log1p(affinity_sum if affinity_sum > 0.0 else 0.0) / _LOG1P_6
            learned_score = ls_raw if ls_raw < 1.0 else 1.0
            es_raw = (tag_hits * 0.45) + (comm_tag_hits * 0.25) + (cat_hit * 0.6)
            explicit_score = es_raw if es_raw < 1.0 else 1.0
            cand_learned = learned_score * 0.85 + explicit_score * 0.35
            is_raw = explicit_score if explicit_score >= cand_learned else cand_learned
            interest_score = is_raw if is_raw < 1.0 else 1.0
        else:
            interest_score = 0.35

        age_hours = (now_ts - c_ts) / 3600.0
        if age_hours < 0.0:
            age_hours = 0.0
        eng_raw = float(_rmap_get(pid, 0) + _cmap_get(pid, 0) * 2 + _bmap_get(pid, 0) * 1.5)
        en_raw = _log1p(eng_raw if eng_raw > 0.0 else 0.0) / _LOG1P_30
        engagement_norm = en_raw if en_raw < 1.0 else 1.0
        age_damp = 1.0 / (1.0 + age_hours / 168.0)
        engagement_score = engagement_norm * (0.65 + 0.35 * age_damp)
        recency_score = 1.0 / (1.0 + age_hours / 36.0)

        relevance_score = 0.15
        comm_id = row["communityId"]
        if comm_id and comm_id in joined:
            relevance_score += 0.45
        elif row["isSharedToCampus"]:
            relevance_score += 0.10
        if user_dept_lower and not row["isAnonymous"]:
            dept_l = row.get("_dept_l")
            if dept_l is None:
                raw_d = row.get("author_dept")
                dept_l = raw_d.lower() if raw_d else ""
            if dept_l == user_dept_lower:
                relevance_score += 0.25
        if t_set:
            relevance_score += 0.15
        if cat_l in _opinion_cats:
            relevance_score += 0.05
        if relevance_score > 1.0:
            relevance_score = 1.0

        base_s = (
            w_interest * interest_score
            + w_engagement * engagement_score
            + w_recency * recency_score
            + w_relevance * relevance_score
        )
        t_mask = 0
        if t_set:
            for t in t_set:
                bit = _tag_bit_map.get(t)
                if bit is None:
                    bit = _next_bit
                    _tag_bit_map[t] = bit
                    _next_bit <<= 1
                t_mask |= bit
        author_id = None if row["isAnonymous"] else row["authorId"]
        scored_tuples.append((base_s, c_ts, pid, cat_l, t_mask, author_id))

    scored_tuples.sort(key=lambda t: (t[0], t[1], t[2]), reverse=True)

    pool = scored_tuples
    selected_ids: list[str] = []
    seen_ids: set[str] = set()
    bucket_0_count = 0
    last_cat: str | None = None
    last_author: str | None = None
    last_tag_mask = 0

    while pool and len(selected_ids) < limit:
        best_idx = 0
        best_total = -1.0
        n_sel = len(selected_ids)
        need_b0 = (bucket_0_count / (n_sel if n_sel > 0 else 1)) < target_r0
        lookahead = len(pool)
        if lookahead > 24:
            lookahead = 24
        for idx in range(lookahead):
            tup = pool[idx]
            if best_total >= tup[0] + max_div_contribution:
                break
            cand_id = tup[2]
            if cand_id in seen_ids:
                continue
            div_bonus = 1.0
            if last_cat and tup[3] == last_cat:
                div_bonus -= 0.35
            cand_author = tup[5]
            if last_author and cand_author and cand_author == last_author:
                div_bonus -= 0.35
            if last_tag_mask and (last_tag_mask & tup[4]):
                div_bonus -= 0.25
            if need_b0:
                div_bonus += 0.25
            total_score = tup[0] + div_weight * (div_bonus if div_bonus > 0.0 else 0.0)
            if total_score > best_total:
                best_total = total_score
                best_idx = idx

        chosen = pool.pop(best_idx)
        chosen_id = chosen[2]
        if chosen_id in seen_ids:
            continue
        seen_ids.add(chosen_id)
        selected_ids.append(chosen_id)
        last_cat = chosen[3]
        last_tag_mask = chosen[4]
        bucket_0_count += 1
        last_author = chosen[5]

    return selected_ids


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
