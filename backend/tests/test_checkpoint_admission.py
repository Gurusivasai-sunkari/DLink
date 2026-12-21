"""Admission lifetime tests using a real executor and deterministic worker gates."""
import asyncio
import threading
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi import HTTPException

from app.database import session as sessions


@pytest.mark.parametrize("stage", ["work", "close"])
def test_cancelled_worker_retains_admission(monkeypatch, stage):
    async def scenario():
        sem = asyncio.BoundedSemaphore(2)
        monkeypatch.setattr(sessions, "_get_db_semaphore", lambda: sem)
        monkeypatch.setattr(sessions, "_DB_ADMISSION_TIMEOUT_SECONDS", 0.05)
        gates = [threading.Event(), threading.Event()]
        entered = [asyncio.Event(), asyncio.Event()]
        loop = asyncio.get_running_loop()
        before = sessions._pool_telemetry.copy()

        class FakeSession:
            def block(self):
                loop.call_soon_threadsafe(entered[self.index].set)
                assert gates[self.index].wait(5)

            def close(self):
                if stage == "close":
                    self.block()

        monkeypatch.setattr(sessions, "get_session_factory", lambda: FakeSession)

        def callback(index):
            def work(db):
                db.index = index
                if stage == "work":
                    db.block()
            return work

        tasks = [asyncio.create_task(sessions.run_short_db_tx(callback(i))) for i in range(2)]
        try:
            await asyncio.wait_for(asyncio.gather(*(e.wait() for e in entered)), 3)
            waiting = asyncio.create_task(sessions.run_short_db_tx(callback(0)))
            await asyncio.sleep(0)
            waiting.cancel()
            for task in tasks:
                task.cancel()
                task.cancel()
            for task in [waiting, *tasks]:
                with pytest.raises(asyncio.CancelledError):
                    await task
            assert sem.locked(), "cancelled workers still own both sessions"
            assert sessions._pool_telemetry["sessionsClosed"] == before["sessionsClosed"]
            with pytest.raises(HTTPException) as saturated:
                await sessions.run_short_db_tx(callback(0))
            assert saturated.value.status_code == 503
        finally:
            for gate in gates:
                gate.set()
        for _ in tasks:
            await asyncio.wait_for(sem.acquire(), 3)
        assert sem.locked()
        for _ in tasks:
            sem.release()
        assert sessions._pool_telemetry["sessionsOpened"] - before["sessionsOpened"] == 2
        assert sessions._pool_telemetry["sessionsClosed"] - before["sessionsClosed"] == 2
        await sessions.run_short_db_tx(callback(0))

    asyncio.run(scenario())


@pytest.mark.parametrize("failure", ["none", "factory", "work", "commit", "rollback", "close"])
def test_exception_lifecycle(monkeypatch, failure):
    events = []
    class Fake:
        def __init__(self):
            events.append("factory")
            if failure == "factory":
                raise ValueError("factory")
        def commit(self):
            events.append("commit")
            if failure == "commit":
                raise ValueError("commit")
        def rollback(self):
            events.append("rollback")
            if failure == "rollback":
                raise ValueError("rollback")
        def close(self):
            events.append("close")
            if failure == "close":
                raise ValueError("close")

    def work(db):
        events.append("work")
        if failure in ("work", "rollback"):
            raise ValueError("work")
        db.commit()
        return 7

    async def exercise():
        sem = asyncio.BoundedSemaphore(1)
        before = sessions._pool_telemetry.copy()
        monkeypatch.setattr(sessions, "get_session_factory", lambda: Fake)
        monkeypatch.setattr(sessions, "_get_db_semaphore", lambda: sem)
        if failure == "none":
            assert await sessions.run_short_db_tx(work) == 7
        else:
            with pytest.raises(ValueError, match=failure):
                await sessions.run_short_db_tx(work)
        assert not sem.locked()
        with pytest.raises(ValueError):
            sem.release()
        assert ("rollback" in events) == (failure in ("work", "commit", "rollback"))
        assert sessions._pool_telemetry["sessionsOpened"] - before["sessionsOpened"] == (failure != "factory")
        assert sessions._pool_telemetry["sessionsClosed"] - before["sessionsClosed"] == (failure not in ("factory", "close"))
    asyncio.run(exercise())


def test_cancel_queued_worker(monkeypatch):
    async def exercise():
        loop = asyncio.get_running_loop()
        loop.set_default_executor(ThreadPoolExecutor(max_workers=1))
        gate = threading.Event()
        blocker = loop.run_in_executor(None, gate.wait, 5)
        sem = asyncio.BoundedSemaphore(1)
        monkeypatch.setattr(sessions, "_get_db_semaphore", lambda: sem)
        monkeypatch.setattr(sessions, "get_session_factory", lambda: lambda: pytest.fail("queued session opened"))
        task = asyncio.create_task(sessions.run_short_db_tx(lambda _: None))
        await asyncio.sleep(0)
        assert sem.locked()
        try:
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
        finally:
            gate.set()
        await blocker
        await asyncio.wait_for(sem.acquire(), 2)
        sem.release()
    asyncio.run(exercise())


def test_dependency_override_receives_failure(monkeypatch):
    from types import SimpleNamespace
    observed = []
    def override():
        try:
            yield object()
        except ValueError:
            observed.append("rollback")
            raise
        finally:
            observed.append("closed")
    def fail(_):
        raise ValueError("callback")
    monkeypatch.setattr(sessions, "get_session_factory", lambda: pytest.fail("used production factory"))
    app = SimpleNamespace(dependency_overrides={sessions.get_db: override})
    with pytest.raises(ValueError, match="callback"):
        asyncio.run(sessions.run_short_db_tx(fail, app=app))
    assert observed == ["rollback", "closed"]


def test_cancelled_request_dependency_closes_before_release(monkeypatch):
    async def exercise():
        loop = asyncio.get_running_loop()
        sem = asyncio.BoundedSemaphore(1)
        entered, gate = asyncio.Event(), threading.Event()
        class Fake:
            def close(self):
                loop.call_soon_threadsafe(entered.set)
                assert gate.wait(5)
        monkeypatch.setattr(sessions, "_get_db_semaphore", lambda: sem)
        monkeypatch.setattr(sessions, "get_session_factory", lambda: Fake)
        dependency = sessions.get_db()
        await anext(dependency)
        closing = asyncio.create_task(dependency.aclose())
        try:
            await asyncio.wait_for(entered.wait(), 2)
            closing.cancel()
            with pytest.raises(asyncio.CancelledError):
                await closing
            assert sem.locked()
        finally:
            gate.set()
        await asyncio.wait_for(sem.acquire(), 2)
        sem.release()
    asyncio.run(exercise())
