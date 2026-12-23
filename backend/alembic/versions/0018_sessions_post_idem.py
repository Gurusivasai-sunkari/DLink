"""Additive server-side session revocation and post creation idempotency (FINAL-SEC-01).

Revision ID: 0018_sessions_post_idem
Revises: 0017_feed_performance_indexes
Create Date: 2026-12-24
"""

from alembic import op
import sqlalchemy as sa

revision = "0018_sessions_post_idem"
down_revision = "0017_feed_performance_indexes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "User",
        sa.Column("tokenVersion", sa.Integer(), nullable=False, server_default="0"),
    )
    op.create_table(
        "UserSession",
        sa.Column("id", sa.String(length=64), primary_key=True, nullable=False),
        sa.Column(
            "userId",
            sa.String(length=36),
            sa.ForeignKey("User.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("expiresAt", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revokedAt", sa.DateTime(timezone=True), nullable=True),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "UserSession_userId_revokedAt_idx",
        "UserSession",
        ["userId", "revokedAt"],
    )
    op.add_column(
        "Post",
        sa.Column("clientSubmissionId", sa.String(length=80), nullable=True),
    )
    op.add_column(
        "Post",
        sa.Column("submissionFingerprint", sa.String(length=64), nullable=True),
    )
    op.create_unique_constraint(
        "Post_authorId_clientSubmissionId_key",
        "Post",
        ["authorId", "clientSubmissionId"],
    )


def downgrade() -> None:
    op.drop_constraint("Post_authorId_clientSubmissionId_key", "Post", type_="unique")
    op.drop_column("Post", "submissionFingerprint")
    op.drop_column("Post", "clientSubmissionId")
    op.drop_index("UserSession_userId_revokedAt_idx", table_name="UserSession")
    op.drop_table("UserSession")
    op.drop_column("User", "tokenVersion")
