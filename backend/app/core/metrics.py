"""Lightweight, low-cardinality in-process observability metrics.

Tracks HTTP request counts, status classes, latency buckets, in-flight concurrency,
and bounded per-route latency summaries without storing user IDs, message IDs, or
arbitrary URLs.
"""
from __future__ import annotations

import threading
from collections import deque

_LATENCY_BUCKETS_MS = (50.0, 100.0, 300.0, 500.0, 1000.0)
_MAX_ROUTE_SAMPLES = 512
_MAX_TRACKED_ROUTES = 128


def _percentile(sorted_vals: list[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = min(len(sorted_vals) - 1, int(pct * (len(sorted_vals) - 1)))
    return round(sorted_vals[idx], 1)


class RuntimeMetrics:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._in_flight = 0
        self._status_counts: dict[str, int] = {
            "2xx": 0,
            "3xx": 0,
            "4xx": 0,
            "429": 0,
            "503": 0,
            "5xx": 0,
        }
        self._latency_buckets: dict[str, int] = {
            "le_50ms": 0,
            "le_100ms": 0,
            "le_300ms": 0,
            "le_500ms": 0,
            "le_1000ms": 0,
            "gt_1000ms": 0,
        }
        self._error_codes: dict[str, int] = {}
        self._routes: dict[str, dict[str, object]] = {}
        self._total_requests = 0

    def inc_in_flight(self) -> None:
        with self._lock:
            self._in_flight += 1

    def dec_in_flight(self) -> None:
        with self._lock:
            self._in_flight = max(0, self._in_flight - 1)

    def record_request(
        self,
        status_code: int,
        elapsed_ms: float,
        *,
        route_key: str | None = None,
        error_code: str | None = None,
    ) -> None:
        if status_code == 429:
            status_key = "429"
        elif status_code == 503:
            status_key = "503"
        elif 200 <= status_code < 300:
            status_key = "2xx"
        elif 300 <= status_code < 400:
            status_key = "3xx"
        elif 400 <= status_code < 500:
            status_key = "4xx"
        else:
            status_key = "5xx"

        if elapsed_ms <= 50.0:
            lat_key = "le_50ms"
        elif elapsed_ms <= 100.0:
            lat_key = "le_100ms"
        elif elapsed_ms <= 300.0:
            lat_key = "le_300ms"
        elif elapsed_ms <= 500.0:
            lat_key = "le_500ms"
        elif elapsed_ms <= 1000.0:
            lat_key = "le_1000ms"
        else:
            lat_key = "gt_1000ms"

        with self._lock:
            self._total_requests += 1
            self._status_counts[status_key] = self._status_counts.get(status_key, 0) + 1
            if status_code == 503:
                self._status_counts["5xx"] = self._status_counts.get("5xx", 0) + 1
            self._latency_buckets[lat_key] = self._latency_buckets.get(lat_key, 0) + 1
            if error_code and len(self._error_codes) < 32:
                self._error_codes[error_code] = self._error_codes.get(error_code, 0) + 1
            if route_key:
                entry = self._routes.get(route_key)
                if entry is None:
                    if len(self._routes) >= _MAX_TRACKED_ROUTES:
                        return
                    entry = {
                        "count": 0,
                        "errors": 0,
                        "status503": 0,
                        "samples": deque(maxlen=_MAX_ROUTE_SAMPLES),
                    }
                    self._routes[route_key] = entry
                entry["count"] = int(entry["count"]) + 1  # type: ignore[arg-type]
                if status_code >= 400:
                    entry["errors"] = int(entry["errors"]) + 1  # type: ignore[arg-type]
                if status_code == 503:
                    entry["status503"] = int(entry["status503"]) + 1  # type: ignore[arg-type]
                entry["samples"].append(elapsed_ms)  # type: ignore[union-attr]

    def snapshot(self) -> dict[str, object]:
        with self._lock:
            route_stats: dict[str, dict[str, object]] = {}
            for key, entry in self._routes.items():
                samples = sorted(entry["samples"])  # type: ignore[arg-type]
                route_stats[key] = {
                    "count": entry["count"],
                    "errors": entry["errors"],
                    "status503": entry["status503"],
                    "p50Ms": _percentile(samples, 0.50),
                    "p95Ms": _percentile(samples, 0.95),
                    "p99Ms": _percentile(samples, 0.99),
                }
            return {
                "totalRequests": self._total_requests,
                "inFlight": self._in_flight,
                "statusCounts": dict(self._status_counts),
                "latencyBuckets": dict(self._latency_buckets),
                "errorCodes": dict(self._error_codes),
                "routes": route_stats,
            }


runtime_metrics = RuntimeMetrics()
