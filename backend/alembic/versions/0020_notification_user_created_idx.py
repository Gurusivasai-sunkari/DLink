"""Add covering descending index on Notification (userId, createdAt DESC, id DESC)."""
import sqlalchemy as sa
from alembic import op

revision = "0020_notification_user_created_idx"
down_revision = "0019_funzone_schedule_lifecycle"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.create_index(
        "Notification_userId_createdAt_id_idx",
        "Notification",
        ["userId", sa.text('"createdAt" DESC'), sa.text('"id" DESC')],
        schema="public",
        if_not_exists=True,
    )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.drop_index(
        "Notification_userId_createdAt_id_idx",
        table_name="Notification",
        schema="public",
        if_exists=True,
    )
