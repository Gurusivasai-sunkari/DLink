"""Queue ownership, cancellation and saturation regressions for the real admission middleware."""
import asyncio
import threading
import pytest
from app.models import UserRole
from app.security.jwt import sign_auth_token
from app.services.feed_admission import FeedLease, HeavyFeedAdmissionMiddleware
from tests.test_final05c3_bootstrap_safety import c3db


def scope(token):
    return dict(type='http',method='GET',path='/api/posts',query_string=b'filter=for-you',
                headers=[(b'authorization',('Bearer '+token).encode())],state={})


@pytest.mark.parametrize('query',[b'filter=for-you',b'filter=',b'filter=latest&filter='])
def test_queue_wait_is_async_and_does_not_enter_db_dependencies(c3db,query):
    async def run():
        gate=threading.BoundedSemaphore(1);gate.acquire()
        calls=[];responses=[];ticks=[]
        async def app(*_): calls.append('DB dependencies entered')
        async def send(message): responses.append(message)
        async def receive(): return {'type':'http.request','body':b''}
        async def ticker():
            for _ in range(5): await asyncio.sleep(.005);ticks.append(1)
        middleware=HeavyFeedAdmissionMiddleware(app,lambda:gate,lambda:.04)
        request_scope=scope(sign_auth_token('synthetic',UserRole.STUDENT))
        request_scope['query_string']=query
        await asyncio.gather(middleware(request_scope,receive,send),ticker())
        assert not calls and len(ticks)==5
        assert responses[0]['status']==503
        assert dict(responses[0]['headers'])[b'x-dlink-error-code']==b'FEED_CAPACITY_BUSY'
        gate.release()
    asyncio.run(run())


def test_cancel_queued_request_never_acquires_or_leaks_a_permit(c3db):
    async def run():
        gate=threading.BoundedSemaphore(1);gate.acquire()
        async def app(*_): raise AssertionError('Queued request reached DB dependencies')
        middleware=HeavyFeedAdmissionMiddleware(app,lambda:gate,lambda:1)
        task=asyncio.create_task(middleware(scope(sign_auth_token('synthetic',UserRole.STUDENT)),None,None))
        await asyncio.sleep(.01); task.cancel()
        with pytest.raises(asyncio.CancelledError): await task
        gate.release()
        assert gate.acquire(timeout=0)
        gate.release()
    asyncio.run(run())


def test_exception_before_route_work_releases_permit(c3db):
    async def run():
        gate=threading.BoundedSemaphore(1)
        async def app(*_): raise RuntimeError('Synthetic dependency failure')
        middleware=HeavyFeedAdmissionMiddleware(app,lambda:gate,lambda:.1)
        with pytest.raises(RuntimeError): await middleware(scope(sign_auth_token('synthetic',UserRole.STUDENT)),None,None)
        assert gate.acquire(timeout=0);gate.release()
    asyncio.run(run())


def test_canceled_started_worker_keeps_permit_until_actual_completion(c3db):
    async def run():
        gate=threading.BoundedSemaphore(1); started=threading.Event(); finish=threading.Event()
        threads=[]
        async def app(request_scope,*_):
            lease=request_scope['state']['heavy_feed_lease']
            def work():
                assert lease.start();started.set()
                try: finish.wait(2)
                finally: lease.finish()
            worker=threading.Thread(target=work);threads.append(worker);worker.start()
            await asyncio.Future()
        middleware=HeavyFeedAdmissionMiddleware(app,lambda:gate,lambda:.1)
        task=asyncio.create_task(middleware(scope(sign_auth_token('synthetic',UserRole.STUDENT)),None,None))
        while not started.is_set(): await asyncio.sleep(.001)
        task.cancel()
        with pytest.raises(asyncio.CancelledError): await task
        assert not gate.acquire(timeout=0)
        finish.set()
        await asyncio.to_thread(threads[0].join,2)
        assert gate.acquire(timeout=0);gate.release()
    asyncio.run(run())


def test_finished_lease_is_idempotent_and_cannot_start():
    gate=threading.BoundedSemaphore(1);gate.acquire()
    lease=FeedLease(gate,lambda:None)
    lease.finish();lease.finish()
    assert lease.start() is False
    assert gate.acquire(timeout=0);gate.release()


def test_invalid_auth_request_is_not_replayed_after_exception(c3db):
    async def run():
        calls=[]
        async def app(*_): calls.append(1);raise RuntimeError('Synthetic auth failure')
        middleware=HeavyFeedAdmissionMiddleware(app,lambda:None,lambda:.1)
        with pytest.raises(RuntimeError): await middleware(scope('invalid'),None,None)
        assert len(calls)==1
    asyncio.run(run())
