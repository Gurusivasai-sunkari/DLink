"""FINAL-05E permanent regression tests for ranker precomputation, fast reaction/comment projection, and privacy."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.api.routes.posts import _load_comments_for_posts, _load_reactions_for_posts
from app.database.session import Base
from app.models import (
    Comment,
    Community,
    ModerationStatus,
    Post,
    PostReaction,
    User,
    UserRole,
)
from app.recommendations.ranker import CandidateItem, RankingContext, compute_candidate_score, diversify_ranked_items


def test_ranker_precomputation_preserves_scores_and_diversity_order() -> None:
    now = datetime(2026, 12, 24, 12, 0, tzinfo=timezone.utc)
    items = [
        CandidateItem(
            id=f"p{i}",
            source_type="post",
            bucket="home",
            category=("OPINION", "CONFESSION", "GENERAL")[i % 3],
            tags=[f"Tag{i % 5}", "SRMAP"],
            community_id=f"c{i % 4}",
            department=("cse", "ECE", "ME")[i % 3],
            engagement_raw=float(i % 15),
            created_at=now - timedelta(minutes=i * 15),
            author_id=f"u{i % 10}",
            is_shared_to_campus=True,
        )
        for i in range(60)
    ]
    ctx = RankingContext(
        user_id="viewer",
        user_interests=["tag1", "opinion"],
        joined_community_ids=["c0", "c1"],
        user_department="CSE",
        topic_affinities={"tag1": 2.0, "cat:opinion": 1.25},
        community_interest_tags=["srmap"],
    )

    s_direct = compute_candidate_score(items[0], ctx, now)
    s_pre = compute_candidate_score(
        items[0],
        ctx,
        now,
        _explicit_interests={"tag1", "opinion"},
        _comm_interests={"srmap"},
        _joined={"c0", "c1"},
        _item_tags={"tag0", "srmap"},
        _cat_lower="opinion",
        _user_dept_lower="cse",
    )
    assert s_direct == s_pre

    ranked_a = [x.id for x in diversify_ranked_items(items, ctx, 20)]
    ranked_b = [x.id for x in diversify_ranked_items(items, ctx, 20)]
    assert ranked_a == ranked_b
    assert len(ranked_a) == 20
    assert len(set(ranked_a)) == 20


def test_load_reactions_and_comments_projection_and_anonymous_isolation() -> None:
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    db_session = sessionmaker(bind=engine)()
    now = datetime.now(timezone.utc)
    user = User(
        id="u_f05e_1",
        email="f05e_1@srmap.edu.in",
        registrationNumber="AP221105E001",
        displayName="Alice F05E",
        handle="@alice_f05e",
        department="CSE",
        semester="5",
        year="3rd Year",
        role=UserRole.STUDENT,
        onboardingCompleted=True,
    )
    comm = Community(
        id="c_f05e_1",
        name="F05E Hub",
        description="Test",
        category="CLUB",
        visibility="PUBLIC",
        purpose="Test",
    )
    post = Post(
        id="p_f05e_1",
        communityId=comm.id,
        category="GENERAL",
        isAnonymous=False,
        authorId=user.id,
        content="Hello F05E",
        moderationStatus=ModerationStatus.PUBLISHED,
        createdAt=now,
        updatedAt=now,
    )
    db_session.add_all([user, comm, post])
    db_session.flush()

    db_session.add_all([
        PostReaction(id="r_f05e_1", postId=post.id, userId=user.id, type="HEART"),
        PostReaction(id="r_f05e_2", postId=post.id, userId="u_other", type="FIRE"),
        Comment(
            id="cm_f05e_1",
            postId=post.id,
            authorId=user.id,
            isAnonymous=False,
            content="Public comment",
            moderationStatus=ModerationStatus.PUBLISHED,
            createdAt=now,
            updatedAt=now,
        ),
        Comment(
            id="cm_f05e_2",
            postId=post.id,
            authorId=user.id,
            isAnonymous=True,
            content="Anonymous comment by same user",
            moderationStatus=ModerationStatus.PUBLISHED,
            createdAt=now + timedelta(seconds=1),
            updatedAt=now + timedelta(seconds=1),
        ),
        Comment(
            id="cm_f05e_3",
            postId=post.id,
            authorId=user.id,
            isAnonymous=False,
            content="Second public comment reusing author cache",
            moderationStatus=ModerationStatus.PUBLISHED,
            createdAt=now + timedelta(seconds=2),
            updatedAt=now + timedelta(seconds=2),
        ),
    ])
    db_session.commit()

    rx = _load_reactions_for_posts(db_session, [post.id])
    assert rx[post.id] == [
        {"userId": user.id, "type": "HEART"},
        {"userId": "u_other", "type": "FIRE"},
    ]

    comments_map, likes_map = _load_comments_for_posts(db_session, [post.id], user.id)
    clist = comments_map[post.id]
    assert len(clist) == 3
    assert clist[0].author is not None and clist[0].author["id"] == user.id
    # Anonymous comment by the exact same user MUST remain strictly None
    assert clist[1].isAnonymous is True
    assert clist[1].author is None
    # Repeated non-anonymous author reuses the request-local dict safely
    assert clist[2].author is clist[0].author
    assert likes_map == {}
