"""Regression tests for PERFORMANCE-04 JS safe-integer reaction versions."""
from __future__ import annotations

import json
import subprocess
from unittest.mock import MagicMock, patch

from app.api.routes import posts as posts_mod


def test_reaction_versions_are_js_safe_and_strictly_ordered_same_ms():
    """Verify 25 consecutive same-millisecond revisions survive JSON.parse in Node.js."""
    posts_mod._LAST_REACTION_VERSION = 0
    seq = {"v": 0}
    mock_redis = MagicMock()
    mock_redis.incr.side_effect = lambda _k: (seq.__setitem__("v", seq["v"] + 1) or seq["v"])

    fixed_ns = 1_798_447_000_000_000_000  # fixed millisecond
    with (
        patch("app.integrations.redis_client.get_redis_client", return_value=mock_redis),
        patch("app.api.routes.posts.time.time_ns", return_value=fixed_ns),
    ):
        versions = [posts_mod._next_reaction_version("p_same_ms") for _ in range(25)]

    assert all(0 < v <= (1 << 53) - 1 for v in versions)
    assert versions == sorted(set(versions))

    payload = json.dumps({"versions": versions})
    js = (
        "const d = JSON.parse(process.argv[1]);"
        "for (let i = 0; i < d.versions.length; i++) {"
        "  if (!Number.isSafeInteger(d.versions[i])) process.exit(2);"
        "  if (i > 0 && !(d.versions[i] > d.versions[i-1])) process.exit(3);"
        "}"
        "console.log('OK', d.versions.length);"
    )
    proc = subprocess.run(["node", "-e", js, payload], capture_output=True, text=True, check=False)
    assert proc.returncode == 0, f"JS precision check failed: {proc.stdout} {proc.stderr}"
    assert "OK 25" in proc.stdout


def test_reaction_version_fallback_is_also_js_safe_and_strictly_increasing():
    posts_mod._LAST_REACTION_VERSION = 0
    fixed_ns = 1_798_447_000_000_000_000
    with (
        patch("app.integrations.redis_client.get_redis_client", return_value=None),
        patch("app.api.routes.posts.time.time_ns", return_value=fixed_ns),
    ):
        v1 = posts_mod._next_reaction_version("p_fb")
        v2 = posts_mod._next_reaction_version("p_fb")
        v3 = posts_mod._next_reaction_version("p_fb")
    assert v1 < v2 < v3 <= (1 << 53) - 1
