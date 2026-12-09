import time
from collections import defaultdict, deque

from fastapi import HTTPException, Request, status


class SlidingWindowRateLimiter:
    def __init__(self, max_requests: int, window_seconds: int, message: str):
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self.message = message
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def __call__(self, request: Request) -> None:
        key = request.client.host if request.client else "unknown"
        now = time.monotonic()
        cutoff = now - self.window_seconds
        q = self._hits[key]
        while q and q[0] < cutoff:
            q.popleft()
        if len(q) >= self.max_requests:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=self.message,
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
