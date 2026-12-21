"""Run integration checks with an explicitly owned local PostgreSQL 18 container."""
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
import uuid
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path
from unittest.mock import patch

import psycopg
from psycopg import sql


_owned_targets = ContextVar("integration_database_targets", default=None)


def require_owned_database(directory, url):
    targets = _owned_targets.get()
    if not targets or directory != targets[0] or url not in targets[1]:
        raise RuntimeError("Database is outside the current disposable integration run")


def isolated_environment(environ):
    for key, value in environ.items():
        name = key.upper()
        if value and (name in {"DATABASE_URL", "DIRECT_URL", "DOCKER_HOST", "DOCKER_CONTEXT",
                               "REDIS_URL", "AWS_PROFILE"} or name.startswith(("S3_", "R2_", "AWS_ACCESS", "AWS_SECRET"))):
            raise RuntimeError(f"Unset {name} before running isolated integration tests")
    if environ.get("ENVIRONMENT", "").lower() in {"production", "prod"}:
        raise RuntimeError("Refusing production environment")
    allowed = {"PATH", "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "HOME", "USERPROFILE",
               "LOCALAPPDATA", "APPDATA", "TEMP", "TMP", "LANG"}
    return {**{k: v for k, v in environ.items() if k.upper() in allowed},
            "ENVIRONMENT": "test", "REDIS_ENABLED": "false", "MEDIA_STORAGE_PROVIDER": "none",
            "REALTIME_MANAGER": "memory", "RATE_LIMIT_BACKEND": "memory",
            "JWT_SECRET": secrets.token_urlsafe(40), "AWS_EC2_METADATA_DISABLED": "true",
            "NO_PROXY": "127.0.0.1,localhost", "PYTHONDONTWRITEBYTECODE": "1"}


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True, timeout=90).strip()


def verify_owner(cid, token):
    if not re.fullmatch(r"[a-f0-9]{64}", cid):
        raise RuntimeError("Invalid container ID")
    label = docker("inspect", "--format", '{{index .Config.Labels "dlink.integration.run"}}', cid)
    if label != token:
        raise RuntimeError("Container ownership mismatch")


@contextmanager
def disposable_postgres(*roles):
    env = isolated_environment(os.environ)
    source = Path(__file__).resolve().parents[2] / "backend"
    token = uuid.uuid4().hex
    with patch.dict(os.environ, env, clear=True), tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        endpoint = docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}")
        if not (endpoint.startswith("unix:///") or endpoint.startswith("npipe:////./pipe/")):
            raise RuntimeError("A local Docker daemon is required")
        # Only app and migration sources enter the child working directory.
        for folder in ("app", "alembic"):
            shutil.copytree(source / folder, root / folder,
                            ignore=shutil.ignore_patterns("__pycache__", ".env*", "*.pyc"))
        shutil.copyfile(source / "alembic.ini", root / "alembic.ini")
        os.environ["PYTHONPATH"] = str(root)
        cidfile = root / "cid"
        password = secrets.token_urlsafe(32)
        user = "dlink_" + token
        try:
            subprocess.run(["docker", "run", "-d", "--name", "dlink-check-" + token,
                            "--label", "dlink.integration.run=" + token, "--cidfile", str(cidfile),
                            "-p", "127.0.0.1::5432", "-e", "POSTGRES_USER=" + user,
                            "-e", "POSTGRES_PASSWORD", "postgres:18"],
                           check=True, timeout=180, env={**os.environ, "POSTGRES_PASSWORD": password})
            cid = cidfile.read_text().strip()
            verify_owner(cid, token)
            bindings = json.loads(docker("inspect", "--format",
                                  '{{json (index .NetworkSettings.Ports "5432/tcp")}}', cid))
            if len(bindings) != 1 or bindings[0]["HostIp"] != "127.0.0.1":
                raise RuntimeError("Unexpected database port binding")
            port = int(bindings[0]["HostPort"])
            base = f"postgresql://{user}:{password}@127.0.0.1:{port}/"
            deadline = time.monotonic() + 45
            while True:
                try:
                    conn = psycopg.connect(base + "postgres", autocommit=True, connect_timeout=2)
                    break
                except psycopg.OperationalError:
                    if time.monotonic() >= deadline:
                        raise RuntimeError("Owned database did not start") from None
                    time.sleep(0.2)
            urls = []
            with conn:
                if conn.execute("select current_user, current_setting('server_version_num')::int / 10000").fetchone() != (user, 18):
                    raise RuntimeError("Unexpected database identity or version")
                for role in roles:
                    name = f"dlink_{role}_{token}"
                    conn.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
                    urls.append(base.replace("postgresql://", "postgresql+psycopg://") + name)
            os.environ.update(DATABASE_URL=urls[0], DIRECT_URL=urls[0])
            cwd = Path.cwd()
            os.chdir(root)
            sys.path.insert(0, str(root))
            ownership = _owned_targets.set((root, frozenset(urls)))
            try:
                yield root, urls
            finally:
                _owned_targets.reset(ownership)
                sys.path.remove(str(root))
                os.chdir(cwd)
        finally:
            if cidfile.exists() and cidfile.read_text().strip():
                cid = cidfile.read_text().strip()
                verify_owner(cid, token)
                docker("rm", "-f", "-v", cid)
