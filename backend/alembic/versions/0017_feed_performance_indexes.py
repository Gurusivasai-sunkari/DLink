"""Add feed performance indexes on PostReaction, Comment, and Bookmark."""
import sqlalchemy as sa
from alembic import context, op

revision = "0017_feed_performance_indexes"
down_revision = "0016_chat_message_idempotency"
branch_labels = None
depends_on = None

_INDEXES = (
    ("PostReaction_userId_createdAt_idx", "PostReaction", ["userId", "createdAt"]),
    ("Comment_authorId_createdAt_idx", "Comment", ["authorId", "createdAt"]),
    ("Bookmark_postId_idx", "Bookmark", ["postId"]),
)


def _drop_invalid_pg_index(conn: sa.Connection, index_name: str) -> None:
    row = conn.execute(
        sa.text(
            """
            SELECT i.indisvalid
            FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            JOIN pg_index i ON i.indexrelid = c.oid
            WHERE n.nspname = 'public' AND c.relname = :idx
            """
        ),
        {"idx": index_name},
    ).fetchone()
    if row is not None and not bool(row[0]):
        op.drop_index(index_name, schema="public", postgresql_concurrently=True, if_exists=True)


def upgrade() -> None:
    if context.is_offline_mode():
        for idx_name, tbl, cols in _INDEXES:
            cols_sql = ", ".join(f'"{c}"' for c in cols)
            op.execute(f'CREATE INDEX CONCURRENTLY IF NOT EXISTS "{idx_name}" ON public."{tbl}" ({cols_sql})')
        return

    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        with op.get_context().autocommit_block():
            for idx_name, tbl, cols in _INDEXES:
                _drop_invalid_pg_index(bind, idx_name)
                op.create_index(
                    idx_name,
                    tbl,
                    cols,
                    schema="public",
                    if_not_exists=True,
                    postgresql_concurrently=True,
                )
    else:
        for idx_name, tbl, cols in _INDEXES:
            op.create_index(idx_name, tbl, cols, if_not_exists=True)


def downgrade() -> None:
    if context.is_offline_mode():
        for idx_name, _tbl, _cols in reversed(_INDEXES):
            op.execute(f'DROP INDEX CONCURRENTLY IF EXISTS public."{idx_name}"')
        return

    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        with op.get_context().autocommit_block():
            for idx_name, tbl, _cols in reversed(_INDEXES):
                op.drop_index(
                    idx_name,
                    table_name=tbl,
                    schema="public",
                    if_exists=True,
                    postgresql_concurrently=True,
                )
    else:
        for idx_name, tbl, _cols in reversed(_INDEXES):
            op.drop_index(idx_name, table_name=tbl, if_exists=True)
