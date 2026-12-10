import math
import threading
import time
from collections import deque

from fastapi import HTTPException, Request, status

MAX_TRACKED_KEYS = 10_000


class SlidingWindowRateLimiter:
    def __init__(self, max_requests: int, window_seconds: int, message: str):
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self.message = message
        self._hits: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def _purge(self, cutoff: float) -> None:
        stale = [k for k, q in self._hits.items() if not q or q[-1] <= cutoff]
        for k in stale:
            del self._hits[k]

    def __call__(self, request: Request) -> None:
        key = request.client.host if request.client else "unknown"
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
    20, 900, "Too many authentication attempts. Please try again later."
)
report_rate_limiter = SlidingWindowRateLimiter(
    15, 900, "Report rate limit exceeded. Please wait before submitting more reports."
)
content_write_rate_limiter = SlidingWindowRateLimiter(
    20, 60, "Posting too fast. Please wait a moment before submitting again."
)
upload_rate_limiter = SlidingWindowRateLimiter(
    30, 900, "Upload rate limit exceeded. Please wait before uploading more files."
)