import os
from logging.config import fileConfig

from alembic import context
from sqlalchemy import engine_from_config, pool, text

from app.core.config import get_settings
from app.database.session import Base, build_postgres_connect_args, normalize_postgres_url
from app.database.target_guard import validate_local_target
import app.models  # noqa: F401 - register all SQLAlchemy models

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata


def get_migration_url() -> str:
    settings = get_settings()
    if os.environ.get("DLINK_REQUIRE_LOCAL_DB", "").strip() == "1":
        expected_db = os.environ.get("DLINK_EXPECTED_LOCAL_DB", "").strip()
        validate_local_target(
            database_url=settings.database_url,
            direct_url=settings.direct_url,
            expected_database=expected_db,
        )
    url = settings.direct_url.strip() or settings.database_url.strip()
    if not url:
        raise RuntimeError("DIRECT_URL or DATABASE_URL must be set to run Alembic migrations.")
    return normalize_postgres_url(url)


def run_migrations_offline() -> None:
    url = get_migration_url()
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    migration_url = get_migration_url()
    section = config.get_section(config.config_ini_section, {})
    section["sqlalchemy.url"] = migration_url
    connect_args = (
        {}
        if migration_url.startswith("sqlite")
        else build_postgres_connect_args(migration_url)
    )
    connectable = engine_from_config(
        section,
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
        connect_args=connect_args,
    )
    with connectable.connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata)
        with context.begin_transaction():
            if connection.dialect.name == "postgresql":
                connection.execute(
                    text(
                        "CREATE TABLE IF NOT EXISTS alembic_version ("
                        "version_num VARCHAR(64) NOT NULL, "
                        "CONSTRAINT alembic_version_pkc PRIMARY KEY (version_num))"
                    )
                )
                connection.execute(
                    text("ALTER TABLE alembic_version ALTER COLUMN version_num TYPE VARCHAR(64)")
                )
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
