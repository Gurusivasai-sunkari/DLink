"""Async FIFO feed admission before FastAPI acquires request DB/session/thread resources.

Replaces the previous shared ``asyncio.Event`` (which caused a thundering-herd
wakeup of all waiters on every single permit release) with a cancellation-safe
FIFO ``collections.deque`` that wakes strictly ONE eligible waiter per released
permit. Also records the validated ``(raw_token, AuthPayload)`` pair on ASGI
``scope['state']`` so downstream RBAC avoids redundant PyJWT HMAC verification.
"""
import asyncio
from collections import deque
import threading
from urllib.parse import parse_qs

from starlette.responses import JSONResponse


class FeedLease:
    def __init__(self, gate, wake):
        self.gate = gate
        self.wake = wake
        self.lock = threading.Lock()
        self.started = False
        self.closed = False

    def start(self):
        with self.lock:
            if self.closed:
                return False
            self.started = True
            return True

    def finish(self, *, only_unstarted=False):
        with self.lock:
            if self.closed or (only_unstarted and self.started):
                return
            self.closed = True
        self.gate.release()
        self.wake()


class HeavyFeedAdmissionMiddleware:
    def __init__(self, app, gate_provider, wait_provider):
        self.app = app
        self.gate_provider = gate_provider
        self.wait_provider = wait_provider
        self._waiters_by_loop: dict[asyncio.AbstractEventLoop, deque[asyncio.Future[None]]] = {}
        self._stats = {"wakeups": 0, "admitted": 0, "rejected": 0, "cancelled": 0}

    def _wake_one_on_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        waiters = self._waiters_by_loop.get(loop)
        if not waiters:
            return
        while waiters:
            fut = waiters.popleft()
            if not fut.done():
                fut.set_result(None)
                self._stats["wakeups"] += 1
                return

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http' or scope['method'] != 'GET' or scope['path'] != '/api/posts':
            return await self.app(scope, receive, send)
        query = parse_qs(scope.get('query_string', b'').decode('utf-8', errors='replace'), keep_blank_values=True)
        mode = query.get('filter', ['latest'])[-1].strip().lower()
        if mode in {'latest', 'opinions', 'confessions'}:
            return await self.app(scope, receive, send)
        # Cursor-resumed pagination skips ranking and executes a lightweight ID hydration lookup.
        has_cursor = bool((query.get('cursor') or [''])[-1].strip())
        if has_cursor:
            return await self.app(scope, receive, send)
        from app.security.jwt import decode_auth_token
        headers = dict(scope.get('headers', []))
        raw_token = ''
        decoded_payload = None
        try:
            authorization = headers.get(b'authorization', b'').decode('ascii')
            valid_token = authorization.lower().startswith('bearer ')
            if valid_token:
                raw_token = authorization[7:].strip()
                decoded_payload = decode_auth_token(raw_token)
        except Exception:
            valid_token = False
        if not valid_token or decoded_payload is None:
            return await self.app(scope, receive, send)

        # Share verified JWT claims with downstream RBAC for this exact request only.
        state = scope.setdefault('state', {})
        state['_validated_jwt'] = (raw_token, decoded_payload)

        loop = asyncio.get_running_loop()
        waiters = self._waiters_by_loop.get(loop)
        if waiters is None:
            waiters = deque()
            self._waiters_by_loop = {loop: waiters}

        gate = self.gate_provider()

        def wake():
            try:
                loop.call_soon_threadsafe(self._wake_one_on_loop, loop)
            except RuntimeError:
                if not loop.is_closed():
                    raise

        lease = None
        import time as _time
        t_enter = _time.monotonic()
        try:
            async with asyncio.timeout(self.wait_provider()):
                while True:
                    if gate.acquire(timeout=0.0):
                        lease = FeedLease(gate, wake)
                        self._stats["admitted"] += 1
                        break
                    fut: asyncio.Future[None] = loop.create_future()
                    waiters.append(fut)
                    try:
                        await fut
                    finally:
                        if fut in waiters:
                            try:
                                waiters.remove(fut)
                            except ValueError:
                                pass
                    # If we were woken directly via wake(), re-attempt acquire immediately.
            state['_feed_admission_wait_ms'] = round((_time.monotonic() - t_enter) * 1000.0, 2)
        except TimeoutError:
            self._stats["rejected"] += 1
            wait_ms = round((_time.monotonic() - t_enter) * 1000.0, 2)
            try:
                from app.core.metrics import runtime_metrics
                runtime_metrics.record_request(
                    503,
                    wait_ms,
                    route_key="GET /api/posts",
                    error_code="FEED_CAPACITY_BUSY",
                )
            except Exception:
                pass
            if lease is not None:
                lease.finish()
            return await JSONResponse(
                {'error': 'Feed capacity temporarily saturated; please retry.',
                 'detail': 'Feed capacity temporarily saturated; please retry.'}, status_code=503,
                headers={'Retry-After': '1', 'X-DLink-Error-Code': 'FEED_CAPACITY_BUSY'},
            )(scope, receive, send)
        except BaseException:
            self._stats["cancelled"] += 1
            if lease is not None:
                lease.finish()
            raise
        state['heavy_feed_lease'] = lease
        try:
            await self.app(scope, receive, send)
        finally:
            # Actual synchronous work owns release once started, even after client cancellation.
            lease.finish(only_unstarted=True)
