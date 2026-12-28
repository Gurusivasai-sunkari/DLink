import ipaddress
import logging
import math
import threading
import time
import uuid
from collections import deque
from typing import Callable

import redis
from fastapi import HTTPException, Request, status

from app.core.config import get_settings
from app.integrations.redis_client import get_redis_client
from app.security.jwt import decode_auth_token

logger = logging.getLogger(__name__)

MAX_TRACKED_KEYS = 10_000

_REDIS_SLIDING_WINDOW_LUA = """
local key = KEYS[1]
local now = tonumber(ARGV[1])
local cutoff = tonumber(ARGV[2])
local max_req = tonumber(ARGV[3])
local window_ms = tonumber(ARGV[4])
local member = ARGV[5]

redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff)
local count = redis.call('ZCARD', key)
if count >= max_req then
    local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
    local retry_after = 1
    if oldest and #oldest >= 2 then
        local oldest_ts = tonumber(oldest[2])
        retry_after = math.max(1, math.ceil((oldest_ts + (window_ms / 1000.0)) - now))
    end
    return {0, retry_after}
end
redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window_ms)
return {1, 0}
"""


def _normalize_ip(raw: str | None) -> str | None:
    if not raw:
        return None
    candidate = raw.strip()
    if not candidate:
        return None
    try:
        return str(ipaddress.ip_address(candidate))
    except ValueError:
        return None


def _extract_client_ip(request: Request) -> str:
    """
    Extract client IP safely.
    Only trusts X-Forwarded-For when TRUST_PROXY_HEADERS=true, reading from the right
    by TRUSTED_PROXY_HOPS so spoofed left-hand client headers cannot bypass limits.
    """
    direct_ip = _normalize_ip(request.client.host if request.client else None)
    settings = get_settings()
    trusted_peer = False
    if direct_ip:
        try:
            trusted_peer = any(
                ipaddress.ip_address(direct_ip) in ipaddress.ip_network(cidr.strip(), strict=False)
                for cidr in settings.trusted_proxy_cidrs.split(",") if cidr.strip()
            )
        except ValueError:
            trusted_peer = False
    if settings.trust_proxy_headers and trusted_peer:
        xff = request.headers.get("x-forwarded-for", "")
        if xff:
            parts = [ip for ip in (_normalize_ip(p) for p in xff.split(",")) if ip is not None]
            if parts:
                hops = max(1, int(settings.trusted_proxy_hops))
                idx = max(0, len(parts) - hops)
                return parts[idx]
    return direct_ip or "unknown"


def _extract_rate_limit_key(request: Request, *, prefer_user: bool) -> str:
    if prefer_user:
        auth_state = getattr(request.state, "auth", None)
        if auth_state is not None and getattr(auth_state, "user_id", None):
            return f"user:{auth_state.user_id}"
        auth_header = request.headers.get("authorization", "")
        if auth_header.lower().startswith("bearer "):
            token = auth_header[7:].strip()
            if token:
                cached_jwt = getattr(request.state, "_validated_jwt", None)
                if (
                    isinstance(cached_jwt, tuple)
                    and len(cached_jwt) == 2
                    and cached_jwt[0] == token
                    and getattr(cached_jwt[1], "user_id", None)
                ):
                    return f"user:{cached_jwt[1].user_id}"
                try:
                    payload = decode_auth_token(token)
                    return f"user:{payload.user_id}"
                except Exception:
                    pass
    return f"ip:{_extract_client_ip(request)}"


class SlidingWindowRateLimiter:
    """
    Sliding-window rate limiter supporting process-local memory and atomic Redis backends.
    """

    def __init__(
        self,
        max_requests: int,
        window_seconds: int,
        message: str,
        *,
        prefer_user: bool = False,
        scope: str = "default",
        fail_closed_on_redis_error: bool = False,
        fallback_divisor: int = 2,
        exponential_backoff: bool = False,
        limit_resolver: Callable[[], tuple[int, int]] | None = None,
    ):
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self.message = message
        self.prefer_user = prefer_user
        self.scope = scope
        self.fail_closed_on_redis_error = fail_closed_on_redis_error
        self.fallback_divisor = max(1, int(fallback_divisor))
        self.exponential_backoff = exponential_backoff
        self._limit_resolver = limit_resolver
        self._hits: dict[str, deque[float]] = {}
        self._strikes: dict[str, tuple[int, float]] = {}  # key -> (strike_count, blocked_until_monotonic)
        self._lock = threading.Lock()
        self._lua_sha: str | None = None

    def _effective_limits(self) -> tuple[int, int]:
        if self._limit_resolver is not None:
            try:
                max_req, win_sec = self._limit_resolver()
                return max(1, int(max_req)), max(1, int(win_sec))
            except Exception:
                pass
        return self.max_requests, self.window_seconds

    def _purge(self, cutoff: float) -> None:
        stale = [k for k, q in self._hits.items() if not q or q[-1] <= cutoff]
        for k in stale:
            del self._hits[k]

    def _check_memory(self, key: str, *, max_override: int | None = None) -> None:
        now = time.monotonic()
        eff_max, eff_window = self._effective_limits()
        cutoff = now - eff_window
        limit = max_override if max_override is not None else eff_max
        settings = get_settings()
        with self._lock:
            if self.exponential_backoff and key in self._strikes:
                strikes, blocked_until = self._strikes[key]
                if now < blocked_until:
                    retry_after = max(1, math.ceil(blocked_until - now))
                    raise HTTPException(
                        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                        detail=self.message,
                        headers={"Retry-After": str(retry_after)},
                    )
                if now - blocked_until > eff_window:
                    del self._strikes[key]

            if len(self._hits) >= MAX_TRACKED_KEYS:
                self._purge(cutoff)
            q = self._hits.get(key)
            if q is None:
                q = deque()
                self._hits[key] = q
            while q and q[0] <= cutoff:
                q.popleft()
            if len(q) >= limit:
                retry_after = max(1, math.ceil(q[0] + eff_window - now))
                if self.exponential_backoff:
                    prev_strikes = self._strikes.get(key, (0, 0.0))[0]
                    next_strikes = prev_strikes + 1
                    backoff_sec = min(
                        settings.rate_limit_auth_backoff_max_seconds,
                        settings.rate_limit_auth_backoff_base_seconds * (2 ** min(next_strikes - 1, 8)),
                    )
                    self._strikes[key] = (next_strikes, now + backoff_sec)
                    retry_after = max(retry_after, int(backoff_sec))
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=self.message,
                    headers={"Retry-After": str(retry_after)},
                )
            q.append(now)

    def _fallback_memory_limit(self) -> int | None:
        settings = get_settings()
        if settings.multi_instance_mode:
            return max(1, self.max_requests // self.fallback_divisor)
        return None

    def _check_redis(self, key: str) -> None:
        settings = get_settings()
        client = get_redis_client()
        if client is None:
            if self.fail_closed_on_redis_error:
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Rate limit service unavailable.",
                )
            self._check_memory(key, max_override=self._fallback_memory_limit())
            return

        redis_key = f"{settings.effective_redis_prefix}:rl:{self.scope}:{key}"
        now = time.time()
        cutoff = now - self.window_seconds
        window_ms = int(self.window_seconds * 1000)
        member = f"{now:.6f}:{uuid.uuid4().hex[:8]}"

        try:
            if isinstance(client, redis.Redis):
                cached = getattr(self, "_registered_script_entry", None)
                if cached is None or cached[0] != id(client):
                    script = client.register_script(_REDIS_SLIDING_WINDOW_LUA)
                    self._registered_script_entry = (id(client), script)
                else:
                    script = cached[1]
                res = script(
                    keys=[redis_key],
                    args=[
                        f"{now:.6f}",
                        f"{cutoff:.6f}",
                        str(self.max_requests),
                        str(window_ms),
                        member,
                    ],
                )
            else:
                res = client.eval(
                    _REDIS_SLIDING_WINDOW_LUA,
                    1,
                    redis_key,
                    f"{now:.6f}",
                    f"{cutoff:.6f}",
                    str(self.max_requests),
                    str(window_ms),
                    member,
                )
            allowed = int(res[0]) if res else 1
            retry_after = int(res[1]) if res and len(res) > 1 else 1
        except HTTPException:
            raise
        except Exception as exc:
            logger.warning(
                "Redis rate-limit check failed for scope=%s (%s)",
                self.scope,
                type(exc).__name__,
            )
            if self.fail_closed_on_redis_error:
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Rate limit service temporarily unavailable.",
                ) from exc
            self._check_memory(key, max_override=self._fallback_memory_limit())
            return

        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=self.message,
                headers={"Retry-After": str(max(1, retry_after))},
            )

    def __call__(self, request: Request) -> None:
        key = _extract_rate_limit_key(request, prefer_user=self.prefer_user)
        settings = get_settings()
        if settings.rate_limit_backend == "redis":
            self._check_redis(key)
        else:
            self._check_memory(key)


auth_rate_limiter = SlidingWindowRateLimiter(
    20,
    900,
    "Too many authentication attempts. Please try again later.",
    prefer_user=False,
    scope="auth",
    fail_closed_on_redis_error=True,
    exponential_backoff=True,
    limit_resolver=lambda: (
        get_settings().rate_limit_auth_max,
        get_settings().rate_limit_auth_window_seconds,
    ),
)
public_read_rate_limiter = SlidingWindowRateLimiter(
    120,
    60,
    "Too many requests. Please slow down briefly.",
    prefer_user=True,
    scope="public_read",
    limit_resolver=lambda: (
        get_settings().rate_limit_public_max,
        get_settings().rate_limit_public_window_seconds,
    ),
)
report_rate_limiter = SlidingWindowRateLimiter(
    15,
    900,
    "Report rate limit exceeded. Please wait before submitting more reports.",
    prefer_user=True,
    scope="report",
    fail_closed_on_redis_error=True,
    limit_resolver=lambda: (
        get_settings().rate_limit_report_max,
        get_settings().rate_limit_report_window_seconds,
    ),
)
content_write_rate_limiter = SlidingWindowRateLimiter(
    20,
    60,
    "Posting too fast. Please wait a moment before submitting again.",
    prefer_user=True,
    scope="content_write",
    fallback_divisor=4,
    limit_resolver=lambda: (
        get_settings().rate_limit_write_max,
        get_settings().rate_limit_write_window_seconds,
    ),
)
upload_rate_limiter = SlidingWindowRateLimiter(
    30,
    900,
    "Upload rate limit exceeded. Please wait before uploading more files.",
    prefer_user=True,
    scope="upload",
    fail_closed_on_redis_error=True,
    limit_resolver=lambda: (
        get_settings().rate_limit_upload_max,
        get_settings().rate_limit_upload_window_seconds,
    ),
)
