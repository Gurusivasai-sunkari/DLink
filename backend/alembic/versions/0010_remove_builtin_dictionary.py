"""Remove built-in profanity dictionary records while preserving custom rules and audit logs

Revision ID: 0010_remove_builtin_dictionary
Revises: 0009_multilingual_dictionary
Create Date: 2026-12-14 00:00:00.000000
"""

from alembic import op
import sqlalchemy as sa


revision = "0010_remove_builtin_dictionary"
down_revision = "0009_multilingual_dictionary"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    bind.execute(sa.text('DELETE FROM "ModerationKeyword" WHERE source = \'BUILT_IN\''))


def downgrade() -> None:
    # Built-in profanity entries are intentionally not re-seeded on downgrade.
    pass
