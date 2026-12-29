"""REVIEW-10C.1 regression tests for load_compact_viewer_context_batch (UNION ALL parity)."""
from __future__ import annotations

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database.session import Base
from app.models import (
    Bookmark,
    Comment,
    CommentLike,
    PollVote,
    Post,
    PostReaction,
    User,
    UserRole,
)
from app.services.saved_posts import load_compact_viewer_context_batch, saved_reaction_context


def _make_session():
    eng = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(eng)
    return sessionmaker(bind=eng)()


def test_load_compact_viewer_context_batch_exact_parity():
    db = _make_session()
    try:
        u1 = User(id="u1", email="u1@gmail.com", displayName="User 1", handle="@u1", role=UserRole.STUDENT)
        u2 = User(id="u2", email="u2@gmail.com", displayName="User 2", handle="@u2", role=UserRole.STUDENT)
        u3 = User(id="u3", email="u3@gmail.com", displayName="User 3", handle="@u3", role=UserRole.STUDENT)
        p1 = Post(id="p1", authorId="u1", category="general", content="hello", tags=[])
        p2 = Post(id="p2", authorId="u2", category="general", content="poll", tags=[], pollJson={"question": "q", "options": [{"id": "a", "label": "A"}, {"id": "b", "label": "B"}]})
        c1 = Comment(id="c1", postId="p1", authorId="u2", content="nice")
        c2 = Comment(id="c2", postId="p1", authorId="u1", content="thx")
        db.add_all([u1, u2, u3, p1, p2, c1, c2])
        db.add_all([
            Bookmark(userId="u1", postId="p2"),
            PostReaction(postId="p1", userId="u1", type="like"),
            PostReaction(postId="p1", userId="u2", type="like"),
            PostReaction(postId="p1", userId="u3", type="laugh"),  # distinct type check
            PollVote(postId="p2", userId="u1", optionId="a"),
            PollVote(postId="p2", userId="u2", optionId="a"),
            CommentLike(commentId="c1", userId="u1"),
        ])
        db.commit()

        # Empty input guard
        empty = load_compact_viewer_context_batch(db, [], "u1")
        assert empty == (set(), {}, {}, {}, {}, set())

        bm, rx_counts, my_rx, pv_counts, my_pv, cl_ids = load_compact_viewer_context_batch(
            db,
            ["p1", "p2"],
            "u1",
            poll_post_ids=["p2"],
            comment_ids=["c1", "c2"],
        )
        # Exact parity with legacy saved_reaction_context
        ref_counts, ref_mine = saved_reaction_context(db, ["p1", "p2"], "u1")
        assert rx_counts == ref_counts
        assert my_rx == ref_mine
        assert bm == {"p2"}
        assert rx_counts["p1"] == {"like": 2, "laugh": 1}
        assert my_rx["p1"] == "like"
        assert pv_counts == {"p2": {"a": 2}}
        assert my_pv == {"p2": "a"}
        assert cl_ids == {"c1"}
    finally:
        db.close()
