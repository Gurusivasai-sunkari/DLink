"""Add action-linked appeal columns for moderation appeals workflow

Revision ID: 0008_public_profile_and_appeals
Revises: 0007_profile_redesign
Create Date: 2026-12-14 00:00:00.000000
"""

from alembic import op
import sqlalchemy as sa


revision = "0008_public_profile_and_appeals"
down_revision = "0007_profile_redesign"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("Appeal", sa.Column("targetType", sa.String(length=40), nullable=True))
    op.add_column("Appeal", sa.Column("targetId", sa.String(length=64), nullable=True))
    op.add_column("Appeal", sa.Column("reviewedById", sa.String(length=36), nullable=True))
    op.add_column("Appeal", sa.Column("decisionReason", sa.Text(), nullable=True))
    op.add_column("Appeal", sa.Column("reviewedAt", sa.DateTime(timezone=True), nullable=True))
    op.create_index("Appeal_userId_target_idx", "Appeal", ["userId", "targetType", "targetId"])


def downgrade() -> None:
    op.drop_index("Appeal_userId_target_idx", table_name="Appeal")
    op.drop_column("Appeal", "reviewedAt")
    op.drop_column("Appeal", "decisionReason")
    op.drop_column("Appeal", "reviewedById")
    op.drop_column("Appeal", "targetId")
    op.drop_column("Appeal", "targetType")
