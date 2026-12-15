"""Add unified moderation PinkSlip incident tracking and enforcement indexes

Revision ID: 0012_unified_moderation_and_pink_slips
Revises: 0011_post_publishing_and_hashtags
Create Date: 2026-12-15 12:30:00.000000
"""

from alembic import op
import sqlalchemy as sa


revision = "0012_unified_moderation"
down_revision = "0011_post_publishing_and_hashtags"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("PinkSlip", sa.Column("targetType", sa.String(length=40), nullable=True))
    op.add_column("PinkSlip", sa.Column("targetId", sa.String(length=64), nullable=True))
    op.add_column("PinkSlip", sa.Column("incidentKey", sa.String(length=120), nullable=True))

    # Backfill targetType/targetId/incidentKey from linked Report rows when available.
    op.execute(
        sa.text(
            """
            UPDATE "PinkSlip" AS ps
            SET "targetType" = r."targetType",
                "targetId" = r."targetId",
                "incidentKey" = r."targetType" || ':' || r."targetId"
            FROM "Report" AS r
            WHERE ps."reportId" = r.id
              AND ps."incidentKey" IS NULL
            """
        )
    )

    op.create_index("PinkSlip_reportId_idx", "PinkSlip", ["reportId"], unique=False)
    op.create_index(
        "PinkSlip_reportId_active_uidx",
        "PinkSlip",
        ["reportId"],
        unique=True,
        sqlite_where=sa.text("\"reportId\" IS NOT NULL"),
        postgresql_where=sa.text("\"reportId\" IS NOT NULL"),
    )
    op.create_index(
        "PinkSlip_userId_incidentKey_active_uidx",
        "PinkSlip",
        ["userId", "incidentKey"],
        unique=True,
        sqlite_where=sa.text("\"incidentKey\" IS NOT NULL"),
        postgresql_where=sa.text("\"incidentKey\" IS NOT NULL"),
    )

    op.create_index("Report_reportedUserId_idx", "Report", ["reportedUserId"], unique=False)
    op.create_index("Report_communityId_idx", "Report", ["communityId"], unique=False)
    op.create_index("User_strikeCount_isSuspended_idx", "User", ["strikeCount", "isSuspended"], unique=False)


def downgrade() -> None:
    op.drop_index("User_strikeCount_isSuspended_idx", table_name="User")
    op.drop_index("Report_communityId_idx", table_name="Report")
    op.drop_index("Report_reportedUserId_idx", table_name="Report")

    op.drop_index("PinkSlip_userId_incidentKey_active_uidx", table_name="PinkSlip")
    op.drop_index("PinkSlip_reportId_active_uidx", table_name="PinkSlip")
    op.drop_index("PinkSlip_reportId_idx", table_name="PinkSlip")

    op.drop_column("PinkSlip", "incidentKey")
    op.drop_column("PinkSlip", "targetId")
    op.drop_column("PinkSlip", "targetType")
