"""Async feed admission before FastAPI acquires request DB/session/thread resources."""
import asyncio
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
        self.events = {}

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http' or scope['method'] != 'GET' or scope['path'] != '/api/posts':
            return await self.app(scope, receive, send)
        query = parse_qs(scope.get('query_string', b'').decode('utf-8', errors='replace'), keep_blank_values=True)
        mode = query.get('filter', ['latest'])[-1].strip().lower()
        if mode in {'latest', 'opinions', 'confessions'}:
            return await self.app(scope, receive, send)
        from app.security.jwt import decode_auth_token
        headers = dict(scope.get('headers', []))
        try:
            authorization = headers.get(b'authorization', b'').decode('ascii')
            valid_token = authorization.lower().startswith('bearer ')
            if valid_token:
                decode_auth_token(authorization[7:].strip())
        except Exception:
            valid_token = False
        if not valid_token:
            return await self.app(scope, receive, send)
        loop = asyncio.get_running_loop()
        event = self.events.get(loop)
        if event is None:
            self.events = {loop: asyncio.Event()}
            event = self.events[loop]
        gate = self.gate_provider()
        def wake():
            try:
                loop.call_soon_threadsafe(event.set)
            except RuntimeError:
                if not loop.is_closed():
                    raise
        lease = None
        try:
            async with asyncio.timeout(self.wait_provider()):
                while True:
                    event.clear()
                    if gate.acquire(timeout=0.0):
                        lease = FeedLease(gate, wake)
                        break
                    await event.wait()
        except TimeoutError:
            if lease is not None:
                lease.finish()
            return await JSONResponse(
                {'error': 'Feed capacity temporarily saturated; please retry.',
                 'detail': 'Feed capacity temporarily saturated; please retry.'}, status_code=503,
                headers={'Retry-After': '1', 'X-DLink-Error-Code': 'FEED_CAPACITY_BUSY'},
            )(scope, receive, send)
        except BaseException:
            if lease is not None:
                lease.finish()
            raise
        scope.setdefault('state', {})['heavy_feed_lease'] = lease
        try:
            await self.app(scope, receive, send)
        finally:
            # Actual synchronous work owns release once started, even after client cancellation.
            lease.finish(only_unstarted=True)
