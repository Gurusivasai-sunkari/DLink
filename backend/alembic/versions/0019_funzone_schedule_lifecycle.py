"""Add status, scheduledAt, wentLiveAt, and endedAt to DailyQuestion and CampusBattle."""
import sqlalchemy as sa
from alembic import op

revision = "0019_funzone_schedule_lifecycle"
down_revision = "0017_ml_moderation_logs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    for table in ("DailyQuestion", "CampusBattle"):
        op.add_column(
            table,
            sa.Column("status", sa.String(length=16), server_default="pending", nullable=False),
            schema="public",
        )
        op.add_column(
            table,
            sa.Column("scheduledAt", sa.DateTime(timezone=True), nullable=True),
            schema="public",
        )
        op.add_column(
            table,
            sa.Column("wentLiveAt", sa.DateTime(timezone=True), nullable=True),
            schema="public",
        )
        op.add_column(
            table,
            sa.Column("endedAt", sa.DateTime(timezone=True), nullable=True),
            schema="public",
        )
        op.execute(
            f'UPDATE public."{table}" '
            f'SET status = CASE WHEN "isActive" THEN \'live\' ELSE \'pending\' END, '
            f'"wentLiveAt" = CASE WHEN "isActive" THEN "createdAt" ELSE NULL END'
        )
        op.create_index(
            f"{table}_status_scheduledAt_idx",
            table,
            ["status", "scheduledAt"],
            schema="public",
        )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    for table in ("CampusBattle", "DailyQuestion"):
        op.drop_index(f"{table}_status_scheduledAt_idx", table_name=table, schema="public")
        op.drop_column(table, "endedAt", schema="public")
        op.drop_column(table, "wentLiveAt", schema="public")
        op.drop_column(table, "scheduledAt", schema="public")
        op.drop_column(table, "status", schema="public")
