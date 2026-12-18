import ipaddress
import math
import threading
import time
from collections import deque

from fastapi import HTTPException, Request, status

from app.core.config import get_settings
from app.security.jwt import decode_auth_token

MAX_TRACKED_KEYS = 10_000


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
    if settings.trust_proxy_headers:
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
                try:
                    payload = decode_auth_token(token)
                    return f"user:{payload.user_id}"
                except Exception:
                    pass
    return f"ip:{_extract_client_ip(request)}"


class SlidingWindowRateLimiter:
    """
    Process-local sliding-window rate limiter.
    Note: In-memory counters are per-instance and not shared across multiple backend instances.
    """

    def __init__(
        self,
        max_requests: int,
        window_seconds: int,
        message: str,
        *,
        prefer_user: bool = False,
    ):
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self.message = message
        self.prefer_user = prefer_user
        self._hits: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def _purge(self, cutoff: float) -> None:
        stale = [k for k, q in self._hits.items() if not q or q[-1] <= cutoff]
        for k in stale:
            del self._hits[k]

    def __call__(self, request: Request) -> None:
        key = _extract_rate_limit_key(request, prefer_user=self.prefer_user)
        now = time.monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            if len(self._hits) >= MAX_TRACKED_KEYS:
                self._purge(cutoff)
            q = self._hits.get(key)
            if q is None:
                q = deque()
                self._hits[key] = q
            while q and q[0] <= cutoff:
                q.popleft()
            if len(q) >= self.max_requests:
                retry_after = max(1, math.ceil(q[0] + self.window_seconds - now))
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=self.message,
                    headers={"Retry-After": str(retry_after)},
                )
            q.append(now)


auth_rate_limiter = SlidingWindowRateLimiter(
    20, 900, "Too many authentication attempts. Please try again later.", prefer_user=False
)
report_rate_limiter = SlidingWindowRateLimiter(
    15, 900, "Report rate limit exceeded. Please wait before submitting more reports.", prefer_user=True
)
content_write_rate_limiter = SlidingWindowRateLimiter(
    20, 60, "Posting too fast. Please wait a moment before submitting again.", prefer_user=True
)
upload_rate_limiter = SlidingWindowRateLimiter(
    30, 900, "Upload rate limit exceeded. Please wait before uploading more files.", prefer_user=True
)
