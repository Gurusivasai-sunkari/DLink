"""Add MediaAttachment table and MediaAsset video metadata columns.

Revision ID: 0014_unified_media_attachments
Revises: 0013_fun_zone_suggester
Create Date: 2026-12-16
"""

from alembic import op
import sqlalchemy as sa


revision = "0014_unified_media_attachments"
down_revision = "0013_fun_zone_suggester"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "MediaAsset",
        sa.Column("mediaKind", sa.String(length=20), server_default="image", nullable=False),
    )
    op.add_column(
        "MediaAsset",
        sa.Column("durationSeconds", sa.Float(), nullable=True),
    )

    op.create_table(
        "MediaAttachment",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("mediaId", sa.String(length=36), nullable=False),
        sa.Column("targetType", sa.String(length=40), nullable=False),
        sa.Column("targetId", sa.String(length=36), nullable=False),
        sa.Column("position", sa.Integer(), server_default="0", nullable=False),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["mediaId"], ["MediaAsset.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("mediaId"),
    )
    op.create_index(
        "MediaAttachment_targetType_targetId_position_idx",
        "MediaAttachment",
        ["targetType", "targetId", "position"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("MediaAttachment_targetType_targetId_position_idx", table_name="MediaAttachment")
    op.drop_table("MediaAttachment")
    op.drop_column("MediaAsset", "durationSeconds")
    op.drop_column("MediaAsset", "mediaKind")
