"""Enforce nullable Report attribution without deleting moderation records."""
from alembic import op

revision = "0015_report_user_fks"
down_revision = "0014_unified_media_attachments"
branch_labels = None
depends_on = None

COLUMNS = ("reportedUserId", "assignedAdminId", "resolvedById")


def upgrade() -> None:
    # Fail atomically on contention or orphans. No record cleanup.
    op.execute("SET LOCAL lock_timeout = '3s'")
    for column in COLUMNS:
        op.create_foreign_key(
            f"Report_{column}_fkey", "Report", "User", [column], ["id"],
            source_schema="public", referent_schema="public", ondelete="SET NULL",
        )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    for column in reversed(COLUMNS):
        op.drop_constraint(f"Report_{column}_fkey", "Report", schema="public", type_="foreignkey")
