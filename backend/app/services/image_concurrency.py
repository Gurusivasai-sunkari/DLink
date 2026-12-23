import asyncio
from contextlib import asynccontextmanager

from fastapi import HTTPException, status

from app.core.config import get_settings


class BoundedImageProcessingGate:
    """
    Process-local async concurrency gate for CPU/memory-heavy image processing.

    Caps both active workers (`concurrency`) and waiting requests (`max_queue`)
    before downloading or decoding image bytes, preventing unbounded memory growth
    on small-memory containers (e.g. 512 MB RAM).
    """

    def __init__(self) -> None:
        self._loop: asyncio.AbstractEventLoop | None = None
        self._semaphore: asyncio.Semaphore | None = None
        self._in_flight: int = 0
        self._active: int = 0

    def _ensure_loop_state(self) -> tuple[asyncio.Semaphore, int, int, float]:
        settings = get_settings()
        concurrency = max(1, int(settings.image_processing_concurrency))
        max_queue = max(0, int(settings.image_processing_max_queue))
        timeout = max(0.05, float(settings.image_processing_acquire_timeout_seconds))
        loop = asyncio.get_running_loop()
        if self._loop is not loop or self._semaphore is None:
            self._loop = loop
            self._semaphore = asyncio.Semaphore(concurrency)
            self._in_flight = 0
            self._active = 0
        return self._semaphore, concurrency, max_queue, timeout

    def reset_for_tests(self) -> None:
        self._loop = None
        self._semaphore = None
        self._in_flight = 0
        self._active = 0

    @property
    def in_flight(self) -> int:
        return self._in_flight

    @property
    def active(self) -> int:
        return self._active

    @asynccontextmanager
    async def acquire(self):
        semaphore, concurrency, max_queue, timeout = self._ensure_loop_state()
        capacity = concurrency + max_queue
        if self._in_flight >= capacity:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Image processing queue is full. Please retry shortly.",
                headers={
                    "Retry-After": "3",
                    "X-DLink-Error-Code": "IMAGE_PROCESSING_BUSY",
                },
            )

        self._in_flight += 1
        acquired = False
        try:
            try:
                await asyncio.wait_for(semaphore.acquire(), timeout=timeout)
                acquired = True
            except TimeoutError:
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Image processing timed out waiting for capacity. Please retry shortly.",
                    headers={
                        "Retry-After": "3",
                        "X-DLink-Error-Code": "IMAGE_PROCESSING_BUSY",
                    },
                )

            self._active += 1
            yield
        finally:
            if acquired:
                self._active = max(0, self._active - 1)
                semaphore.release()
            self._in_flight = max(0, self._in_flight - 1)


image_processing_gate = BoundedImageProcessingGate()
