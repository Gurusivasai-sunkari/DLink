"""Add profile avatarId, profileSetupState, and Post isArchived

Revision ID: 0007_profile_redesign
Revises: 0006_rbac_governance
Create Date: 2026-12-14 00:00:00.000000
"""

from alembic import op
import sqlalchemy as sa


revision = "0007_profile_redesign"
down_revision = "0006_rbac_governance"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("User", sa.Column("avatarId", sa.String(length=32), nullable=True))
    op.add_column("User", sa.Column("profileSetupState", sa.String(length=20), nullable=True))
    op.add_column(
        "Post",
        sa.Column("isArchived", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.create_index("Post_authorId_isArchived_idx", "Post", ["authorId", "isArchived"])


def downgrade() -> None:
    op.drop_index("Post_authorId_isArchived_idx", table_name="Post")
    op.drop_column("Post", "isArchived")
    op.drop_column("User", "profileSetupState")
    op.drop_column("User", "avatarId")
