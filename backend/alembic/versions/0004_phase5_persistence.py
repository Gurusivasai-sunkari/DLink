"""Phase 5 V1 persistence models (PollVote, CommentLike, Fun Zone tables)

Revision ID: 0004_phase5_persistence
Revises: 0003_remove_college_email_otp
Create Date: 2026-12-09
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0004_phase5_persistence"
down_revision: Union[str, None] = "0003_remove_college_email_otp"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    mod_status = sa.Enum("PUBLISHED", "PENDING_REVIEW", "REMOVED", name="ModerationStatus", create_type=False)

    op.create_table(
        "PollVote",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("postId", sa.String(length=36), nullable=False),
        sa.Column("userId", sa.String(length=36), nullable=False),
        sa.Column("optionId", sa.String(length=80), nullable=False),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["postId"], ["Post.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["userId"], ["User.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("postId", "userId", name="PollVote_postId_userId_key"),
    )
    op.create_index("PollVote_postId_optionId_idx", "PollVote", ["postId", "optionId"], unique=False)

    op.create_table(
        "CommentLike",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("commentId", sa.String(length=36), nullable=False),
        sa.Column("userId", sa.String(length=36), nullable=False),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["commentId"], ["Comment.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["userId"], ["User.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("commentId", "userId", name="CommentLike_commentId_userId_key"),
    )
    op.create_index("CommentLike_commentId_idx", "CommentLike", ["commentId"], unique=False)

    op.create_table(
        "DailyQuestion",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("prompt", sa.String(length=400), nullable=False),
        sa.Column("isActive", sa.Boolean(), nullable=False),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "DailyQuestionResponse",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("questionId", sa.String(length=36), nullable=False),
        sa.Column("authorId", sa.String(length=36), nullable=False),
        sa.Column("isAnonymous", sa.Boolean(), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("moderationStatus", mod_status, nullable=False),
        sa.Column("moderationEvidence", sa.JSON(), nullable=True),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["authorId"], ["User.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["questionId"], ["DailyQuestion.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("questionId", "authorId", name="DailyQuestionResponse_questionId_authorId_key"),
    )
    op.create_index(
        "DailyQuestionResponse_questionId_createdAt_idx",
        "DailyQuestionResponse",
        ["questionId", "createdAt"],
        unique=False,
    )

    op.create_table(
        "CampusMeme",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("authorId", sa.String(length=36), nullable=False),
        sa.Column("isAnonymous", sa.Boolean(), nullable=False),
        sa.Column("tag", sa.String(length=80), nullable=False),
        sa.Column("caption", sa.Text(), nullable=False),
        sa.Column("imageUrl", sa.String(length=500), nullable=True),
        sa.Column("moderationStatus", mod_status, nullable=False),
        sa.Column("moderationEvidence", sa.JSON(), nullable=True),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["authorId"], ["User.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "CampusMeme_moderationStatus_createdAt_idx",
        "CampusMeme",
        ["moderationStatus", "createdAt"],
        unique=False,
    )
    op.create_table(
        "CampusMemeReaction",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("memeId", sa.String(length=36), nullable=False),
        sa.Column("userId", sa.String(length=36), nullable=False),
        sa.Column("type", sa.String(length=20), nullable=False),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["memeId"], ["CampusMeme.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["userId"], ["User.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("memeId", "userId", name="CampusMemeReaction_memeId_userId_key"),
    )
    op.create_index("CampusMemeReaction_memeId_idx", "CampusMemeReaction", ["memeId"], unique=False)

    op.create_table(
        "CampusBattle",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("leftLabel", sa.String(length=120), nullable=False),
        sa.Column("rightLabel", sa.String(length=120), nullable=False),
        sa.Column("isActive", sa.Boolean(), nullable=False),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "CampusBattleVote",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("battleId", sa.String(length=36), nullable=False),
        sa.Column("userId", sa.String(length=36), nullable=False),
        sa.Column("side", sa.String(length=10), nullable=False),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["battleId"], ["CampusBattle.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["userId"], ["User.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("battleId", "userId", name="CampusBattleVote_battleId_userId_key"),
    )
    op.create_index("CampusBattleVote_battleId_side_idx", "CampusBattleVote", ["battleId", "side"], unique=False)

    op.create_table(
        "CreativeEntry",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("authorId", sa.String(length=36), nullable=False),
        sa.Column("kind", sa.String(length=40), nullable=False),
        sa.Column("title", sa.String(length=160), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("imageUrl", sa.String(length=500), nullable=True),
        sa.Column("isAnonymous", sa.Boolean(), nullable=False),
        sa.Column("moderationStatus", mod_status, nullable=False),
        sa.Column("moderationEvidence", sa.JSON(), nullable=True),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["authorId"], ["User.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "CreativeEntry_moderationStatus_createdAt_idx",
        "CreativeEntry",
        ["moderationStatus", "createdAt"],
        unique=False,
    )
    op.create_table(
        "CreativeEntryLike",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("entryId", sa.String(length=36), nullable=False),
        sa.Column("userId", sa.String(length=36), nullable=False),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["entryId"], ["CreativeEntry.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["userId"], ["User.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("entryId", "userId", name="CreativeEntryLike_entryId_userId_key"),
    )
    op.create_index("CreativeEntryLike_entryId_idx", "CreativeEntryLike", ["entryId"], unique=False)


def downgrade() -> None:
    op.drop_index("CreativeEntryLike_entryId_idx", table_name="CreativeEntryLike")
    op.drop_table("CreativeEntryLike")
    op.drop_index("CreativeEntry_moderationStatus_createdAt_idx", table_name="CreativeEntry")
    op.drop_table("CreativeEntry")
    op.drop_index("CampusBattleVote_battleId_side_idx", table_name="CampusBattleVote")
    op.drop_table("CampusBattleVote")
    op.drop_table("CampusBattle")
    op.drop_index("CampusMemeReaction_memeId_idx", table_name="CampusMemeReaction")
    op.drop_table("CampusMemeReaction")
    op.drop_index("CampusMeme_moderationStatus_createdAt_idx", table_name="CampusMeme")
    op.drop_table("CampusMeme")
    op.drop_index("DailyQuestionResponse_questionId_createdAt_idx", table_name="DailyQuestionResponse")
    op.drop_table("DailyQuestionResponse")
    op.drop_table("DailyQuestion")
    op.drop_index("CommentLike_commentId_idx", table_name="CommentLike")
    op.drop_table("CommentLike")
    op.drop_index("PollVote_postId_optionId_idx", table_name="PollVote")
    op.drop_table("PollVote")
