"""Add StudyExperience, StudyExperienceLike, and StudyExperienceReply tables (REVIEW-13 F01)."""
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql
from alembic import op

revision = "0021_study_experiences"
down_revision = "0020_notification_user_created_idx"
branch_labels = None
depends_on = None


def upgrade() -> None:
    mod_status_enum = postgresql.ENUM(
        "PUBLISHED", "PENDING", "REMOVED", "FLAGGED",
        name="ModerationStatus",
        create_type=False,
    )
    op.create_table(
        "StudyExperience",
        sa.Column("id", sa.String(length=36), primary_key=True, nullable=False),
        sa.Column("authorId", sa.String(length=36), sa.ForeignKey("User.id", ondelete="CASCADE"), nullable=False),
        sa.Column("category", sa.String(length=40), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("topic", sa.String(length=120), nullable=False, server_default=""),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("isAnonymous", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("moderationStatus", mod_status_enum, nullable=False, server_default="PUBLISHED"),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updatedAt", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index(
        "StudyExperience_mod_created_id_idx",
        "StudyExperience",
        ["moderationStatus", "createdAt", "id"],
    )
    op.create_index(
        "StudyExperience_cat_mod_created_idx",
        "StudyExperience",
        ["category", "moderationStatus", "createdAt"],
    )
    op.create_index(
        "StudyExperience_authorId_createdAt_idx",
        "StudyExperience",
        ["authorId", "createdAt"],
    )

    op.create_table(
        "StudyExperienceLike",
        sa.Column("id", sa.String(length=36), primary_key=True, nullable=False),
        sa.Column("experienceId", sa.String(length=36), sa.ForeignKey("StudyExperience.id", ondelete="CASCADE"), nullable=False),
        sa.Column("userId", sa.String(length=36), sa.ForeignKey("User.id", ondelete="CASCADE"), nullable=False),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("experienceId", "userId", name="StudyExperienceLike_exp_user_key"),
    )
    op.create_index("StudyExperienceLike_experienceId_idx", "StudyExperienceLike", ["experienceId"])

    op.create_table(
        "StudyExperienceReply",
        sa.Column("id", sa.String(length=36), primary_key=True, nullable=False),
        sa.Column("experienceId", sa.String(length=36), sa.ForeignKey("StudyExperience.id", ondelete="CASCADE"), nullable=False),
        sa.Column("authorId", sa.String(length=36), sa.ForeignKey("User.id", ondelete="CASCADE"), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("isAnonymous", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("moderationStatus", mod_status_enum, nullable=False, server_default="PUBLISHED"),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index(
        "StudyExperienceReply_exp_mod_created_idx",
        "StudyExperienceReply",
        ["experienceId", "moderationStatus", "createdAt"],
    )


def downgrade() -> None:
    op.drop_index("StudyExperienceReply_exp_mod_created_idx", table_name="StudyExperienceReply")
    op.drop_table("StudyExperienceReply")
    op.drop_index("StudyExperienceLike_experienceId_idx", table_name="StudyExperienceLike")
    op.drop_table("StudyExperienceLike")
    op.drop_index("StudyExperience_authorId_createdAt_idx", table_name="StudyExperience")
    op.drop_index("StudyExperience_cat_mod_created_idx", table_name="StudyExperience")
    op.drop_index("StudyExperience_mod_created_id_idx", table_name="StudyExperience")
    op.drop_table("StudyExperience")
