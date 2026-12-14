"""Add language, source, classification, and actor audit fields to ModerationKeyword

Revision ID: 0009_multilingual_dictionary
Revises: 0008_public_profile_and_appeals
Create Date: 2026-12-14 00:00:00.000000
"""

from alembic import op
import sqlalchemy as sa


revision = "0009_multilingual_dictionary"
down_revision = "0008_public_profile_and_appeals"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "ModerationKeyword",
        sa.Column("language", sa.String(length=20), nullable=False, server_default="en"),
    )
    op.add_column(
        "ModerationKeyword",
        sa.Column("source", sa.String(length=20), nullable=False, server_default="CUSTOM"),
    )
    op.add_column(
        "ModerationKeyword",
        sa.Column("classification", sa.String(length=30), nullable=False, server_default="TARGETED_HARASSMENT"),
    )
    op.add_column(
        "ModerationKeyword",
        sa.Column("createdById", sa.String(length=36), nullable=True),
    )
    op.add_column(
        "ModerationKeyword",
        sa.Column("updatedById", sa.String(length=36), nullable=True),
    )
    op.create_index("ModerationKeyword_language_idx", "ModerationKeyword", ["language"])


def downgrade() -> None:
    op.drop_index("ModerationKeyword_language_idx", table_name="ModerationKeyword")
    op.drop_column("ModerationKeyword", "updatedById")
    op.drop_column("ModerationKeyword", "createdById")
    op.drop_column("ModerationKeyword", "classification")
    op.drop_column("ModerationKeyword", "source")
    op.drop_column("ModerationKeyword", "language")
