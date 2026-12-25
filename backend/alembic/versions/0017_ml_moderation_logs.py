"""Add ModerationLog table for hybrid ML moderation and admin feedback."""
import sqlalchemy as sa
from alembic import op

revision = "0017_ml_moderation_logs"
down_revision = "0018_sessions_post_idem"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.create_table(
        "ModerationLog",
        sa.Column("id", sa.String(length=36), primary_key=True, nullable=False),
        sa.Column("contentId", sa.String(length=64), nullable=False),
        sa.Column("contentType", sa.String(length=24), nullable=False),
        sa.Column("authorId", sa.String(length=36), nullable=False),
        sa.Column("rawText", sa.Text(), nullable=False),
        sa.Column("mlScore", sa.Float(), server_default="0", nullable=False),
        sa.Column("source", sa.String(length=16), nullable=False),
        sa.Column("matchedTerms", sa.JSON(), nullable=False),
        sa.Column("adminDecision", sa.String(length=24), server_default="pending", nullable=False),
        sa.Column("finalLabel", sa.Integer(), nullable=True),
        sa.Column("reviewedBy", sa.String(length=36), nullable=True),
        sa.Column("reviewedAt", sa.DateTime(timezone=True), nullable=True),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["authorId"], ["User.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["reviewedBy"], ["User.id"], ondelete="SET NULL"),
        schema="public",
    )
    op.create_index(
        "ModerationLog_contentId_contentType_idx",
        "ModerationLog",
        ["contentId", "contentType"],
        schema="public",
    )
    op.create_index(
        "ModerationLog_authorId_adminDecision_idx",
        "ModerationLog",
        ["authorId", "adminDecision"],
        schema="public",
    )
    op.create_index(
        "ModerationLog_adminDecision_mlScore_idx",
        "ModerationLog",
        ["adminDecision", "mlScore"],
        schema="public",
    )
    op.create_index(
        "ModerationLog_createdAt_idx",
        "ModerationLog",
        ["createdAt"],
        schema="public",
    )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.drop_index("ModerationLog_createdAt_idx", table_name="ModerationLog", schema="public")
    op.drop_index("ModerationLog_adminDecision_mlScore_idx", table_name="ModerationLog", schema="public")
    op.drop_index("ModerationLog_authorId_adminDecision_idx", table_name="ModerationLog", schema="public")
    op.drop_index("ModerationLog_contentId_contentType_idx", table_name="ModerationLog", schema="public")
    op.drop_table("ModerationLog", schema="public")
