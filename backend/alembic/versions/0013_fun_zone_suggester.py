"""Add suggestedById and isAnonymous to DailyQuestion and CampusBattle.

Revision ID: 0013_fun_zone_suggester
Revises: 0012_unified_moderation
Create Date: 2026-12-16
"""

from alembic import op
import sqlalchemy as sa


revision = "0013_fun_zone_suggester"
down_revision = "0012_unified_moderation"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("DailyQuestion", sa.Column("suggestedById", sa.String(length=36), nullable=True))
    op.add_column(
        "DailyQuestion",
        sa.Column("isAnonymous", sa.Boolean(), server_default=sa.text("false"), nullable=False),
    )
    op.create_foreign_key(
        "DailyQuestion_suggestedById_fkey",
        "DailyQuestion",
        "User",
        ["suggestedById"],
        ["id"],
        ondelete="SET NULL",
    )

    op.add_column("CampusBattle", sa.Column("suggestedById", sa.String(length=36), nullable=True))
    op.add_column(
        "CampusBattle",
        sa.Column("isAnonymous", sa.Boolean(), server_default=sa.text("false"), nullable=False),
    )
    op.create_foreign_key(
        "CampusBattle_suggestedById_fkey",
        "CampusBattle",
        "User",
        ["suggestedById"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    op.drop_constraint("CampusBattle_suggestedById_fkey", "CampusBattle", type_="foreignkey")
    op.drop_column("CampusBattle", "isAnonymous")
    op.drop_column("CampusBattle", "suggestedById")

    op.drop_constraint("DailyQuestion_suggestedById_fkey", "DailyQuestion", type_="foreignkey")
    op.drop_column("DailyQuestion", "isAnonymous")
    op.drop_column("DailyQuestion", "suggestedById")
