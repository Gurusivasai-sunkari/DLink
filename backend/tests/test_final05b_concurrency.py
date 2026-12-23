"""Permanent regression tests for FINAL-05B DB admission, cancellation, and session accounting."""

from __future__ import annotations

import asyncio

import pytest
from sqlalchemy import text

from app.core.config import get_settings
from app.database import session as db_sess


def test_run_short_db_tx_cancellation_and_semaphore_accounting(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    db_url = f"sqlite:///{(tmp_path / 'conc_05b.db').as_posix()}"
    monkeypatch.setenv("DATABASE_URL", db_url)
    monkeypatch.setenv("JWT_SECRET", "conc-05b-test-secret-32chars!!")
    monkeypatch.setenv("ENVIRONMENT", "test")
    get_settings.cache_clear()
    db_sess.reset_engine_cache()

    async def _exercise():
        sem = db_sess._get_db_semaphore()
        initial_value = sem._value
        before_stats = db_sess.get_pool_stats()
        before_delta = int(before_stats["sessionsOpened"]) - int(before_stats["sessionsClosed"])

        # Normal concurrent transactions
        async def _ok_tx():
            return await db_sess.run_short_db_tx(lambda db: db.execute(text("SELECT 1")).scalar_one())

        results = await asyncio.gather(*[_ok_tx() for _ in range(10)])
        assert results == [1] * 10
        assert sem._value == initial_value

        # Cancelled transaction must not double-release or leak semaphore permits
        async def _slow_tx():
            return await db_sess.run_short_db_tx(lambda db: db.execute(text("SELECT 1")).scalar_one())

        task = asyncio.create_task(_slow_tx())
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        await asyncio.sleep(0.05)
        assert sem._value == initial_value

        stats = db_sess.get_pool_stats()
        after_delta = int(stats["sessionsOpened"]) - int(stats["sessionsClosed"])
        assert after_delta == before_delta

    try:
        asyncio.run(_exercise())
    finally:
        db_sess.reset_engine_cache()
        get_settings.cache_clear()
