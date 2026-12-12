"""Add community governance, visibility, metadata, and member roles

Revision ID: 0005_community_governance
Revises: 0004_phase5_persistence
Create Date: 2026-12-12 00:00:00.000000
"""

from alembic import op
import sqlalchemy as sa


revision = "0005_community_governance"
down_revision = "0004_phase5_persistence"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("Community", sa.Column("visibility", sa.String(length=20), nullable=False, server_default="PUBLIC"))
    op.add_column("Community", sa.Column("purpose", sa.Text(), nullable=False, server_default=""))
    op.add_column("Community", sa.Column("department", sa.String(length=80), nullable=True))
    op.add_column("Community", sa.Column("hostel", sa.String(length=80), nullable=True))
    op.add_column("Community", sa.Column("clubType", sa.String(length=80), nullable=True))
    op.add_column("Community", sa.Column("interestTags", sa.JSON(), nullable=False, server_default="[]"))
    op.add_column("Community", sa.Column("logoUrl", sa.String(length=500), nullable=True))
    op.add_column("Community", sa.Column("isActive", sa.Boolean(), nullable=False, server_default=sa.true()))
    op.add_column("Community", sa.Column("isArchived", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.create_index(
        "Community_active_archived_category_idx",
        "Community",
        ["isActive", "isArchived", "category"],
    )

    op.add_column("CommunityMember", sa.Column("role", sa.String(length=30), nullable=False, server_default="MEMBER"))
    op.add_column("CommunityMember", sa.Column("status", sa.String(length=20), nullable=False, server_default="JOINED"))


def downgrade() -> None:
    op.drop_column("CommunityMember", "status")
    op.drop_column("CommunityMember", "role")

    op.drop_index("Community_active_archived_category_idx", table_name="Community")
    op.drop_column("Community", "isArchived")
    op.drop_column("Community", "isActive")
    op.drop_column("Community", "logoUrl")
    op.drop_column("Community", "interestTags")
    op.drop_column("Community", "clubType")
    op.drop_column("Community", "hostel")
    op.drop_column("Community", "department")
    op.drop_column("Community", "purpose")
    op.drop_column("Community", "visibility")
