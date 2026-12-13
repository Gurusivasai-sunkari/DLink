"""Add RBAC governance, pink slips, display name requests, announcements, and report workflow fields

Revision ID: 0006_rbac_governance
Revises: 0005_community_governance
Create Date: 2026-12-13 00:00:00.000000
"""

from alembic import op
import sqlalchemy as sa


revision = "0006_rbac_governance"
down_revision = "0005_community_governance"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        with op.get_context().autocommit_block():
            op.execute('ALTER TYPE "ReportStatus" ADD VALUE IF NOT EXISTS \'ESCALATED\'')

    op.add_column(
        "User",
        sa.Column("displayNameChangeCount", sa.Integer(), nullable=False, server_default="0"),
    )

    op.add_column(
        "Report",
        sa.Column("severity", sa.String(length=20), nullable=False, server_default="MEDIUM"),
    )
    op.add_column("Report", sa.Column("communityId", sa.String(length=36), nullable=True))
    op.add_column("Report", sa.Column("reportedUserId", sa.String(length=36), nullable=True))
    op.add_column("Report", sa.Column("assignedAdminId", sa.String(length=36), nullable=True))
    op.add_column("Report", sa.Column("resolvedById", sa.String(length=36), nullable=True))
    op.add_column("Report", sa.Column("resolutionAction", sa.String(length=60), nullable=True))
    op.add_column("Report", sa.Column("resolutionReason", sa.Text(), nullable=True))
    op.add_column("Report", sa.Column("resolvedAt", sa.DateTime(timezone=True), nullable=True))

    op.add_column("AuditLog", sa.Column("metadataJson", sa.JSON(), nullable=True))

    op.create_table(
        "DisplayNameRequest",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("userId", sa.String(length=36), sa.ForeignKey("User.id", ondelete="CASCADE"), nullable=False),
        sa.Column("previousName", sa.String(length=120), nullable=False),
        sa.Column("requestedName", sa.String(length=120), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False, server_default=""),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="PENDING"),
        sa.Column("reviewedById", sa.String(length=36), sa.ForeignKey("User.id", ondelete="SET NULL"), nullable=True),
        sa.Column("decisionReason", sa.Text(), nullable=True),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False),
        sa.Column("reviewedAt", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("DisplayNameRequest_status_createdAt_idx", "DisplayNameRequest", ["status", "createdAt"])
    op.create_index("DisplayNameRequest_userId_idx", "DisplayNameRequest", ["userId"])

    op.create_table(
        "PinkSlip",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("userId", sa.String(length=36), sa.ForeignKey("User.id", ondelete="CASCADE"), nullable=False),
        sa.Column("issuedById", sa.String(length=36), sa.ForeignKey("User.id", ondelete="CASCADE"), nullable=False),
        sa.Column("slipNumber", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="ACTIVE"),
        sa.Column("reportId", sa.String(length=36), nullable=True),
        sa.Column("expiresAt", sa.DateTime(timezone=True), nullable=True),
        sa.Column("reversedById", sa.String(length=36), sa.ForeignKey("User.id", ondelete="SET NULL"), nullable=True),
        sa.Column("reversedReason", sa.Text(), nullable=True),
        sa.Column("reversedAt", sa.DateTime(timezone=True), nullable=True),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("PinkSlip_userId_status_idx", "PinkSlip", ["userId", "status"])
    op.create_index("PinkSlip_createdAt_idx", "PinkSlip", ["createdAt"])

    op.create_table(
        "Announcement",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("title", sa.String(length=180), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("communityId", sa.String(length=36), sa.ForeignKey("Community.id", ondelete="SET NULL"), nullable=True),
        sa.Column("authorId", sa.String(length=36), sa.ForeignKey("User.id", ondelete="CASCADE"), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="PUBLISHED"),
        sa.Column("publishedAt", sa.DateTime(timezone=True), nullable=True),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updatedAt", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("Announcement_status_createdAt_idx", "Announcement", ["status", "createdAt"])

    op.create_table(
        "GovernanceSetting",
        sa.Column("key", sa.String(length=80), primary_key=True),
        sa.Column("valueJson", sa.JSON(), nullable=False),
        sa.Column("updatedById", sa.String(length=36), sa.ForeignKey("User.id", ondelete="SET NULL"), nullable=True),
        sa.Column("updatedAt", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("GovernanceSetting")
    op.drop_index("Announcement_status_createdAt_idx", table_name="Announcement")
    op.drop_table("Announcement")
    op.drop_index("PinkSlip_createdAt_idx", table_name="PinkSlip")
    op.drop_index("PinkSlip_userId_status_idx", table_name="PinkSlip")
    op.drop_table("PinkSlip")
    op.drop_index("DisplayNameRequest_userId_idx", table_name="DisplayNameRequest")
    op.drop_index("DisplayNameRequest_status_createdAt_idx", table_name="DisplayNameRequest")
    op.drop_table("DisplayNameRequest")
    op.drop_column("AuditLog", "metadataJson")
    op.drop_column("Report", "resolvedAt")
    op.drop_column("Report", "resolutionReason")
    op.drop_column("Report", "resolutionAction")
    op.drop_column("Report", "resolvedById")
    op.drop_column("Report", "assignedAdminId")
    op.drop_column("Report", "reportedUserId")
    op.drop_column("Report", "communityId")
    op.drop_column("Report", "severity")
    op.drop_column("User", "displayNameChangeCount")
