"""Add persistent Fun Zone QOTD replies/reactions and CreativeEntry reactions.

Revision ID: 0022_fun_zone_replies_reactions
Revises: 0021_study_experiences
Create Date: 2026-12-31
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision = "0022_fun_zone_replies_reactions"
down_revision = "0021_study_experiences"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    is_pg = bind.dialect.name == "postgresql"
    mod_enum = (
        postgresql.ENUM(
            "PUBLISHED",
            "PENDING_REVIEW",
            "REMOVED",
            name="ModerationStatus",
            create_type=False,
        )
        if is_pg
        else sa.Enum("PUBLISHED", "PENDING_REVIEW", "REMOVED", name="ModerationStatus")
    )

    op.create_table(
        "DailyQuestionResponseReaction",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column(
            "responseId",
            sa.String(length=36),
            sa.ForeignKey("DailyQuestionResponse.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "userId",
            sa.String(length=36),
            sa.ForeignKey("User.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("type", sa.String(length=20), nullable=False),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint(
            "responseId",
            "userId",
            name="DailyQuestionResponseReaction_responseId_userId_key",
        ),
    )
    op.create_index(
        "DailyQuestionResponseReaction_responseId_type_idx",
        "DailyQuestionResponseReaction",
        ["responseId", "type"],
    )

    op.create_table(
        "DailyQuestionResponseReply",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column(
            "responseId",
            sa.String(length=36),
            sa.ForeignKey("DailyQuestionResponse.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "parentReplyId",
            sa.String(length=36),
            sa.ForeignKey("DailyQuestionResponseReply.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column(
            "authorId",
            sa.String(length=36),
            sa.ForeignKey("User.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("isAnonymous", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("moderationStatus", mod_enum, nullable=False, server_default="PUBLISHED"),
        sa.Column("moderationEvidence", sa.JSON(), nullable=True),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index(
        "DailyQuestionResponseReply_responseId_createdAt_idx",
        "DailyQuestionResponseReply",
        ["responseId", "createdAt"],
    )
    op.create_index(
        "DailyQuestionResponseReply_modStatus_createdAt_idx",
        "DailyQuestionResponseReply",
        ["moderationStatus", "createdAt"],
    )

    op.create_table(
        "DailyQuestionReplyReaction",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column(
            "replyId",
            sa.String(length=36),
            sa.ForeignKey("DailyQuestionResponseReply.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "userId",
            sa.String(length=36),
            sa.ForeignKey("User.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("type", sa.String(length=20), nullable=False),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint(
            "replyId",
            "userId",
            name="DailyQuestionReplyReaction_replyId_userId_key",
        ),
    )
    op.create_index(
        "DailyQuestionReplyReaction_replyId_type_idx",
        "DailyQuestionReplyReaction",
        ["replyId", "type"],
    )

    op.create_table(
        "CreativeEntryReaction",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column(
            "entryId",
            sa.String(length=36),
            sa.ForeignKey("CreativeEntry.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "userId",
            sa.String(length=36),
            sa.ForeignKey("User.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("type", sa.String(length=20), nullable=False),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint(
            "entryId",
            "userId",
            name="CreativeEntryReaction_entryId_userId_key",
        ),
    )
    op.create_index(
        "CreativeEntryReaction_entryId_type_idx",
        "CreativeEntryReaction",
        ["entryId", "type"],
    )

    # Backfill legacy CreativeEntryLike rows as 'laugh' reactions without duplicating.
    if is_pg:
        op.execute(
            sa.text(
                """
                INSERT INTO "CreativeEntryReaction" ("id", "entryId", "userId", "type", "createdAt")
                SELECT "id", "entryId", "userId", 'laugh', "createdAt"
                FROM "CreativeEntryLike"
                ON CONFLICT ("entryId", "userId") DO NOTHING
                """
            )
        )
    else:
        op.execute(
            sa.text(
                """
                INSERT OR IGNORE INTO "CreativeEntryReaction" ("id", "entryId", "userId", "type", "createdAt")
                SELECT "id", "entryId", "userId", 'laugh', "createdAt"
                FROM "CreativeEntryLike"
                """
            )
        )


def downgrade() -> None:
    op.drop_index("CreativeEntryReaction_entryId_type_idx", table_name="CreativeEntryReaction")
    op.drop_table("CreativeEntryReaction")

    op.drop_index("DailyQuestionReplyReaction_replyId_type_idx", table_name="DailyQuestionReplyReaction")
    op.drop_table("DailyQuestionReplyReaction")

    op.drop_index(
        "DailyQuestionResponseReply_modStatus_createdAt_idx",
        table_name="DailyQuestionResponseReply",
    )
    op.drop_index(
        "DailyQuestionResponseReply_responseId_createdAt_idx",
        table_name="DailyQuestionResponseReply",
    )
    op.drop_table("DailyQuestionResponseReply")

    op.drop_index(
        "DailyQuestionResponseReaction_responseId_type_idx",
        table_name="DailyQuestionResponseReaction",
    )
    op.drop_table("DailyQuestionResponseReaction")
