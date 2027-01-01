"""Managed Redis client lifecycle for distributed coordination, rate limiting, and caching.

All Redis credentials remain strictly inside configuration and are never logged.
"""
from __future__ import annotations

import logging
import threading
from typing import Literal

import redis
import redis.asyncio as aioredis

from app.core.config import get_settings

logger = logging.getLogger(__name__)

_sync_client: redis.Redis | None = None
_sync_url: str = ""
_sync_lock = threading.Lock()

_async_client: aioredis.Redis | None = None
_async_url: str = ""

_async_pubsub_client: aioredis.Redis | None = None
_async_pubsub_url: str = ""


def is_redis_configured() -> bool:
    settings = get_settings()
    return bool(settings.redis_enabled and settings.redis_url.strip())


def get_redis_client() -> redis.Redis | None:
    """Return a shared, pooled synchronous Redis client, or None if Redis is disabled."""
    global _sync_client, _sync_url
    settings = get_settings()
    if not settings.redis_enabled:
        return None
    raw_url = settings.redis_url.strip()
    if not raw_url:
        return None

    with _sync_lock:
        if _sync_client is None or _sync_url != raw_url:
            if _sync_client is not None:
                try:
                    _sync_client.close()
                except Exception:
                    pass
            _sync_client = redis.from_url(
                raw_url,
                decode_responses=True,
                socket_connect_timeout=settings.redis_connect_timeout_seconds,
                socket_timeout=settings.redis_operation_timeout_seconds,
                retry_on_timeout=False,
                health_check_interval=30,
                max_connections=50,
            )
            _sync_url = raw_url
    return _sync_client


def get_async_redis_client() -> aioredis.Redis | None:
    """Return a shared, pooled async Redis client, or None if Redis is disabled."""
    global _async_client, _async_url
    settings = get_settings()
    if not settings.redis_enabled:
        return None
    raw_url = settings.redis_url.strip()
    if not raw_url:
        return None

    if _async_client is None or _async_url != raw_url:
        _async_client = aioredis.from_url(
            raw_url,
            decode_responses=True,
            socket_connect_timeout=settings.redis_connect_timeout_seconds,
            socket_timeout=settings.redis_operation_timeout_seconds,
            retry_on_timeout=False,
            health_check_interval=30,
            max_connections=50,
        )
        _async_url = raw_url
    return _async_client


def get_async_redis_pubsub_client() -> aioredis.Redis | None:
    """Return a dedicated async Redis client with socket_timeout=None for long-lived pub/sub."""
    global _async_pubsub_client, _async_pubsub_url
    settings = get_settings()
    if not settings.redis_enabled:
        return None
    raw_url = settings.redis_url.strip()
    if not raw_url:
        return None

    if _async_pubsub_client is None or _async_pubsub_url != raw_url:
        _async_pubsub_client = aioredis.from_url(
            raw_url,
            decode_responses=True,
            socket_connect_timeout=settings.redis_connect_timeout_seconds,
            socket_timeout=None,
            health_check_interval=30,
            max_connections=10,
        )
        _async_pubsub_url = raw_url
    return _async_pubsub_client


def check_redis_readiness(timeout_seconds: float = 0.8) -> Literal["disabled", "connected", "unreachable"]:
    """Bounded Redis readiness probe bypassing the app pool retries (fails fast, never logs URLs)."""
    if not is_redis_configured():
        return "disabled"
    settings = get_settings()
    raw_url = settings.redis_url.strip()
    if not raw_url:
        return "disabled"
    bounded = max(0.2, min(float(timeout_seconds), 1.5))
    probe: redis.Redis | None = None
    try:
        from redis.backoff import NoBackoff
        from redis.retry import Retry

        probe = redis.from_url(
            raw_url,
            decode_responses=True,
            socket_connect_timeout=bounded,
            socket_timeout=bounded,
            retry=Retry(NoBackoff(), 0),
            retry_on_timeout=False,
        )
        if probe.ping():
            return "connected"
        return "unreachable"
    except Exception as exc:
        logger.warning("Redis readiness check failed (%s)", type(exc).__name__)
        return "unreachable"
    finally:
        if probe is not None:
            try:
                probe.close()
            except Exception:
                pass


async def close_redis_clients() -> None:
    """Close sync and async Redis connection pools cleanly during shutdown."""
    global _sync_client, _sync_url, _async_client, _async_url, _async_pubsub_client, _async_pubsub_url
    if _async_pubsub_client is not None:
        try:
            await _async_pubsub_client.aclose()
        except Exception:
            pass
        _async_pubsub_client = None
        _async_pubsub_url = ""
    if _async_client is not None:
        try:
            await _async_client.aclose()
        except Exception:
            pass
        _async_client = None
        _async_url = ""
    with _sync_lock:
        if _sync_client is not None:
            try:
                _sync_client.close()
            except Exception:
                pass
            _sync_client = None
            _sync_url = ""


def reset_redis_clients_for_tests() -> None:
    """Synchronous reset helper for isolated tests."""
    global _sync_client, _sync_url, _async_client, _async_url, _async_pubsub_client, _async_pubsub_url
    with _sync_lock:
        if _sync_client is not None:
            try:
                _sync_client.close()
            except Exception:
                pass
        _sync_client = None
        _sync_url = ""
    _async_client = None
    _async_url = ""
    _async_pubsub_client = None
    _async_pubsub_url = ""
