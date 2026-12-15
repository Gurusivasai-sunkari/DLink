"""Add post campus-sharing, confession target name, canonical hashtags, and post views

Revision ID: 0011_post_publishing_and_hashtags
Revises: 0010_remove_builtin_dictionary
Create Date: 2026-12-15 00:00:00.000000
"""

from datetime import datetime, timezone
import json
import uuid

from alembic import op
import sqlalchemy as sa


revision = "0011_post_publishing_and_hashtags"
down_revision = "0010_remove_builtin_dictionary"
branch_labels = None
depends_on = None


def _new_id() -> str:
    return uuid.uuid4().hex[:24]


def upgrade() -> None:
    op.add_column(
        "Post",
        sa.Column("isSharedToCampus", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        "Post",
        sa.Column("confessionTargetName", sa.String(length=120), nullable=True),
    )
    op.create_index(
        "Post_isSharedToCampus_moderationStatus_createdAt_idx",
        "Post",
        ["isSharedToCampus", "moderationStatus", "createdAt"],
        unique=False,
    )

    op.create_table(
        "Hashtag",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("slug", sa.String(length=60), nullable=False),
        sa.Column("displayName", sa.String(length=60), nullable=False),
        sa.Column("isOfficial", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="ACTIVE"),
        sa.Column("createdById", sa.String(length=36), nullable=True),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updatedAt", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["createdById"], ["User.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("slug", name="Hashtag_slug_key"),
    )
    op.create_index("Hashtag_isOfficial_status_idx", "Hashtag", ["isOfficial", "status"], unique=False)
    op.create_index("Hashtag_status_idx", "Hashtag", ["status"], unique=False)

    op.create_table(
        "PostHashtag",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("postId", sa.String(length=36), nullable=False),
        sa.Column("hashtagId", sa.String(length=36), nullable=False),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["hashtagId"], ["Hashtag.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["postId"], ["Post.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("postId", "hashtagId", name="PostHashtag_postId_hashtagId_key"),
    )
    op.create_index("PostHashtag_postId_idx", "PostHashtag", ["postId"], unique=False)
    op.create_index("PostHashtag_hashtagId_idx", "PostHashtag", ["hashtagId"], unique=False)

    op.create_table(
        "PostView",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("userId", sa.String(length=36), nullable=False),
        sa.Column("postId", sa.String(length=36), nullable=False),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["postId"], ["Post.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["userId"], ["User.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("userId", "postId", name="PostView_userId_postId_key"),
    )
    op.create_index("PostView_userId_createdAt_idx", "PostView", ["userId", "createdAt"], unique=False)
    op.create_index("PostView_postId_idx", "PostView", ["postId"], unique=False)

    # Backfill canonical Hashtag and PostHashtag rows from existing Post.tags JSON arrays.
    if op.get_context().as_sql:
        return
    bind = op.get_bind()
    now = datetime.now(timezone.utc)
    posts = bind.execute(sa.text('SELECT id, tags FROM "Post"')).fetchall()
    slug_to_id: dict[str, str] = {}
    seen_pairs: set[tuple[str, str]] = set()

    for post_id, raw_tags in posts:
        if isinstance(raw_tags, str):
            try:
                raw_tags = json.loads(raw_tags)
            except Exception:
                raw_tags = []
        if not isinstance(raw_tags, list):
            continue
        for raw in raw_tags:
            if not isinstance(raw, str):
                continue
            cleaned = raw.strip().lstrip("#").strip()
            if not cleaned:
                continue
            slug = cleaned.lower()[:60]
            if not slug:
                continue
            hashtag_id = slug_to_id.get(slug)
            if hashtag_id is None:
                hashtag_id = _new_id()
                slug_to_id[slug] = hashtag_id
                bind.execute(
                    sa.text(
                        'INSERT INTO "Hashtag" (id, slug, "displayName", "isOfficial", status, "createdAt", "updatedAt") '
                        "VALUES (:id, :slug, :displayName, :isOfficial, :status, :createdAt, :updatedAt)"
                    ),
                    {
                        "id": hashtag_id,
                        "slug": slug,
                        "displayName": cleaned[:60],
                        "isOfficial": False,
                        "status": "ACTIVE",
                        "createdAt": now,
                        "updatedAt": now,
                    },
                )
            pair = (post_id, hashtag_id)
            if pair not in seen_pairs:
                seen_pairs.add(pair)
                bind.execute(
                    sa.text(
                        'INSERT INTO "PostHashtag" (id, "postId", "hashtagId", "createdAt") '
                        "VALUES (:id, :postId, :hashtagId, :createdAt)"
                    ),
                    {
                        "id": _new_id(),
                        "postId": post_id,
                        "hashtagId": hashtag_id,
                        "createdAt": now,
                    },
                )


def downgrade() -> None:
    op.drop_index("PostView_postId_idx", table_name="PostView")
    op.drop_index("PostView_userId_createdAt_idx", table_name="PostView")
    op.drop_table("PostView")

    op.drop_index("PostHashtag_hashtagId_idx", table_name="PostHashtag")
    op.drop_index("PostHashtag_postId_idx", table_name="PostHashtag")
    op.drop_table("PostHashtag")

    op.drop_index("Hashtag_status_idx", table_name="Hashtag")
    op.drop_index("Hashtag_isOfficial_status_idx", table_name="Hashtag")
    op.drop_table("Hashtag")

    op.drop_index("Post_isSharedToCampus_moderationStatus_createdAt_idx", table_name="Post")
    op.drop_column("Post", "confessionTargetName")
    op.drop_column("Post", "isSharedToCampus")
