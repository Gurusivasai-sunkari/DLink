"""Exercise the revision through Alembic's PostgreSQL DDL compiler, offline."""
from io import StringIO

import pytest
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.operations import Operations
from alembic.script import ScriptDirectory


@pytest.mark.parametrize("direction", ["upgrade", "downgrade"])
def test_report_attribution_ddl(direction, monkeypatch):
    revision = ScriptDirectory.from_config(Config("alembic.ini")).get_revision("0015_report_user_fks").module
    output = StringIO()
    context = MigrationContext.configure(dialect_name="postgresql", opts={"as_sql": True, "output_buffer": output})
    monkeypatch.setattr(revision, "op", Operations(context))
    getattr(revision, direction)()
    sql = output.getvalue()
    for column in ("reportedUserId", "assignedAdminId", "resolvedById"):
        expected = f'CONSTRAINT "Report_{column}_fkey"'
        if direction == "upgrade":
            assert f'ADD {expected} FOREIGN KEY("{column}") REFERENCES public."User" (id) ON DELETE SET NULL' in sql
        else:
            assert f'DROP {expected}' in sql
    assert 'reporterId' not in sql and 'CASCADE' not in sql
