"""Add clientMessageId idempotency column and unique constraint to CommunityMessage."""
import sqlalchemy as sa
from alembic import op

revision = "0016_chat_message_idempotency"
down_revision = "0015_report_user_fks"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.add_column(
        "CommunityMessage",
        sa.Column("clientMessageId", sa.String(length=80), nullable=True),
        schema="public",
    )
    op.create_unique_constraint(
        "CommunityMessage_communityId_authorId_clientMessageId_key",
        "CommunityMessage",
        ["communityId", "authorId", "clientMessageId"],
        schema="public",
    )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.drop_constraint(
        "CommunityMessage_communityId_authorId_clientMessageId_key",
        "CommunityMessage",
        schema="public",
        type_="unique",
    )
    op.drop_column("CommunityMessage", "clientMessageId", schema="public")
