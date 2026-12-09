"""Remove obsolete college email OTP verification structures

Revision ID: 0003_remove_college_email_otp
Revises: 0002_phase4_5_onboarding_and_terms
Create Date: 2026-12-09
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0003_remove_college_email_otp"
down_revision: Union[str, None] = "0002_phase4_5_onboarding_and_terms"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_index("CollegeEmailVerification_userId_email_idx", table_name="CollegeEmailVerification")
    op.drop_table("CollegeEmailVerification")
    with op.batch_alter_table("User") as batch_op:
        batch_op.drop_column("collegeEmailVerified")


def downgrade() -> None:
    with op.batch_alter_table("User") as batch_op:
        batch_op.add_column(
            sa.Column("collegeEmailVerified", sa.Boolean(), nullable=False, server_default=sa.false())
        )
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
