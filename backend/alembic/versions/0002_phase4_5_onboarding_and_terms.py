"""Phase 4.5 student onboarding, college email verification, and terms acceptance

Revision ID: 0002_phase4_5_onboarding_and_terms
Revises: 0001_initial_schema
Create Date: 2026-12-09
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0002_phase4_5_onboarding_and_terms"
down_revision: Union[str, None] = "0001_initial_schema"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("User") as batch_op:
        batch_op.add_column(sa.Column("collegeEmail", sa.String(length=255), nullable=True))
        batch_op.add_column(
            sa.Column("collegeEmailVerified", sa.Boolean(), nullable=False, server_default=sa.false())
        )
        batch_op.add_column(sa.Column("officialName", sa.String(length=160), nullable=True))
        batch_op.add_column(sa.Column("dateOfBirth", sa.String(length=10), nullable=True))
        batch_op.add_column(
            sa.Column("onboardingCompleted", sa.Boolean(), nullable=False, server_default=sa.false())
        )
        batch_op.add_column(sa.Column("termsAcceptedVersion", sa.String(length=32), nullable=True))
        batch_op.add_column(sa.Column("termsAcceptedAt", sa.DateTime(timezone=True), nullable=True))
        batch_op.create_unique_constraint("User_collegeEmail_key", ["collegeEmail"])
        batch_op.create_index("User_collegeEmail_idx", ["collegeEmail"], unique=False)
        batch_op.create_index("User_onboardingCompleted_idx", ["onboardingCompleted"], unique=False)

    op.create_table(
        "CollegeEmailVerification",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("userId", sa.String(length=36), nullable=False),
        sa.Column("collegeEmail", sa.String(length=255), nullable=False),
        sa.Column("codeHash", sa.String(length=128), nullable=False),
        sa.Column("expiresAt", sa.DateTime(timezone=True), nullable=False),
        sa.Column("verifiedAt", sa.DateTime(timezone=True), nullable=True),
        sa.Column("createdAt", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["userId"], ["User.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "CollegeEmailVerification_userId_email_idx",
        "CollegeEmailVerification",
        ["userId", "collegeEmail"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("CollegeEmailVerification_userId_email_idx", table_name="CollegeEmailVerification")
    op.drop_table("CollegeEmailVerification")
    with op.batch_alter_table("User") as batch_op:
        batch_op.drop_index("User_onboardingCompleted_idx")
        batch_op.drop_index("User_collegeEmail_idx")
        batch_op.drop_constraint("User_collegeEmail_key", type_="unique")
        batch_op.drop_column("termsAcceptedAt")
        batch_op.drop_column("termsAcceptedVersion")
        batch_op.drop_column("onboardingCompleted")
        batch_op.drop_column("dateOfBirth")
        batch_op.drop_column("officialName")
        batch_op.drop_column("collegeEmailVerified")
        batch_op.drop_column("collegeEmail")
