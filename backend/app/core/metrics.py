"""Lightweight, low-cardinality in-process observability metrics.

Tracks HTTP request counts, status classes, latency buckets, and in-flight concurrency
without storing user IDs, message IDs, or arbitrary URLs.
"""
from __future__ import annotations

import threading

_LATENCY_BUCKETS_MS = (50.0, 100.0, 300.0, 500.0, 1000.0)


class RuntimeMetrics:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._in_flight = 0
        self._status_counts: dict[str, int] = {
            "2xx": 0,
            "3xx": 0,
            "4xx": 0,
            "429": 0,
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
        self._total_requests = 0

    def inc_in_flight(self) -> None:
        with self._lock:
            self._in_flight += 1

    def dec_in_flight(self) -> None:
        with self._lock:
            self._in_flight = max(0, self._in_flight - 1)

    def record_request(self, status_code: int, elapsed_ms: float) -> None:
        if status_code == 429:
            status_key = "429"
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
            self._latency_buckets[lat_key] = self._latency_buckets.get(lat_key, 0) + 1

    def snapshot(self) -> dict[str, object]:
        with self._lock:
            return {
                "totalRequests": self._total_requests,
                "inFlight": self._in_flight,
                "statusCounts": dict(self._status_counts),
                "latencyBuckets": dict(self._latency_buckets),
            }


runtime_metrics = RuntimeMetrics()
