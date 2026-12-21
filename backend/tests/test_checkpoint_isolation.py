import importlib.util
from pathlib import Path

import pytest


path = Path(__file__).resolve().parents[2] / "deploy/local-integration/disposable_postgres.py"
spec = importlib.util.spec_from_file_location("disposable_postgres", path)
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)


@pytest.mark.parametrize("name", ["DATABASE_URL", "DIRECT_URL", "S3_ENDPOINT_URL", "R2_TOKEN",
                                  "AWS_SECRET_ACCESS_KEY", "DOCKER_HOST", "DOCKER_CONTEXT", "REDIS_URL"])
def test_refuses_inherited_service_config(name):
    with pytest.raises(RuntimeError, match=name):
        runner.isolated_environment({name: "synthetic-production-config"})


def test_environment_allowlist():
    result = runner.isolated_environment({"PATH": "bin", "UNRELATED_KEY": "sample"})
    assert result["MEDIA_STORAGE_PROVIDER"] == "none"
    assert result["PATH"] == "bin" and "UNRELATED_KEY" not in result


def test_cleanup_requires_owned_immutable_container_id(monkeypatch):
    monkeypatch.setattr(runner, "docker", lambda *args: "another-run")
    with pytest.raises(RuntimeError, match="ownership"):
        runner.verify_owner("a" * 64, "current-run")
    with pytest.raises(RuntimeError, match="Invalid"):
        runner.verify_owner("unrelated-container", "current-run")


def test_only_exact_database_and_directory_from_current_run_authorized(tmp_path):
    url = "postgresql://127.0.0.1:12345/current"
    with pytest.raises(RuntimeError):
        runner.require_owned_database(tmp_path, url)
    token = runner._owned_targets.set((tmp_path, frozenset([url])))
    try:
        runner.require_owned_database(tmp_path, url)
        for directory, target in [(tmp_path.parent, url), (tmp_path, url + "2"),
                                  (tmp_path, "postgresql://127.0.0.1:5432/postgres"),
                                  (tmp_path, "postgresql://remote.invalid/current")]:
            with pytest.raises(RuntimeError):
                runner.require_owned_database(directory, target)
    finally:
        runner._owned_targets.reset(token)
    with pytest.raises(RuntimeError):
        runner.require_owned_database(tmp_path, url)
