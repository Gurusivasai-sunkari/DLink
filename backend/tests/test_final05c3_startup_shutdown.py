import asyncio
from types import SimpleNamespace
import pytest
from app.core.config import get_settings
from app.database import session as database
from app.database.session import Base
from tests.test_final05c3_bootstrap_safety import c3db


def test_readiness_checks_schema_without_creating_accounts(tmp_path,monkeypatch):
    monkeypatch.setenv('ENVIRONMENT','test')
    monkeypatch.setenv('DATABASE_URL','sqlite:///'+(tmp_path/'owned.db').as_posix())
    get_settings.cache_clear();database.reset_engine_cache()
    try:
        assert database.check_database_readiness()=='schema_incompatible'
        Base.metadata.create_all(database.get_engine())
        for _ in range(5): assert database.check_database_readiness()=='connected'
        with database.get_engine().connect() as connection:
            assert connection.exec_driver_sql('SELECT count(*) FROM "User"').scalar()==0
        stats=database.get_pool_stats()
        assert stats['checkedout']==0 and stats['checkouts']==stats['checkins']
    finally:
        database.reset_engine_cache();get_settings.cache_clear()


def test_partial_startup_failure_cleans_resources_without_secret_exception(c3db,monkeypatch):
    import app.main as main
    calls=[]
    def start(): raise RuntimeError('synthetic-startup-secret-sentinel')
    async def stop(): calls.append('stop')
    monkeypatch.setattr(main,'start_realtime_control_listener',start)
    monkeypatch.setattr(main,'stop_realtime_control_listener',stop)
    monkeypatch.setattr(main,'graceful_shutdown_socketio',stop)
    monkeypatch.setattr(main,'close_redis_clients',stop)
    monkeypatch.setattr(main,'close_s3_clients',lambda:calls.append('storage'))
    monkeypatch.setattr(main,'reset_engine_cache',lambda:calls.append('database'))
    async def run():
        with pytest.raises(RuntimeError,match=r'^Realtime startup failed \(RuntimeError\)\.$'):
            async with main.lifespan(SimpleNamespace(state=SimpleNamespace())): pass
    asyncio.run(run())
    assert calls==['stop','stop','stop','storage','database']


def test_shutdown_disposes_database_even_when_storage_cleanup_raises(c3db,monkeypatch):
    import app.main as main
    calls=[]
    async def stop(): pass
    monkeypatch.setattr(main,'start_realtime_control_listener',lambda:None)
    monkeypatch.setattr(main,'stop_realtime_control_listener',stop)
    monkeypatch.setattr(main,'graceful_shutdown_socketio',stop)
    monkeypatch.setattr(main,'close_redis_clients',stop)
    def storage(): raise RuntimeError('Synthetic storage cleanup failure')
    monkeypatch.setattr(main,'close_s3_clients',storage)
    monkeypatch.setattr(main,'reset_engine_cache',lambda:calls.append('database'))
    async def run():
        with pytest.raises(RuntimeError,match='storage cleanup'):
            async with main.lifespan(SimpleNamespace(state=SimpleNamespace())): pass
    asyncio.run(run())
    assert calls==['database']


def test_socket_database_error_is_fail_closed_and_sanitized(c3db,monkeypatch,caplog):
    from app.integrations.realtime import socketio_server as sockets
    from app.security.jwt import sign_auth_token
    from app.models import UserRole
    server=sockets.create_socketio_server()
    def fail(*_): raise RuntimeError('synthetic-authorization-secret-sentinel')
    monkeypatch.setattr(sockets,'_authenticate_socket_user',fail)
    result=asyncio.run(server.handlers['/']['connect']('synthetic-sid',{},
        {'token':sign_auth_token('synthetic-user',UserRole.STUDENT)}))
    assert result is False
    assert 'RuntimeError' in caplog.text
    assert 'secret-sentinel' not in caplog.text


@pytest.mark.parametrize('code,http_status', [('SlowDown',503),('AccessDenied',403),('NoSuchBucket',404)])
def test_storage_failure_is_retryable_and_never_reported_as_missing(c3db,monkeypatch,caplog,code,http_status):
    from botocore.exceptions import ClientError
    from fastapi.testclient import TestClient
    from app.main import create_fastapi_app
    from app.integrations.storage.s3_compatible import S3CompatibleStorageProvider
    error=ClientError({'Error':{'Code':code,'Message':'synthetic-storage-private-sentinel'},
                       'ResponseMetadata':{'HTTPStatusCode':http_status}},'HeadObject')
    class FailedClient:
        def head_object(self,**_): raise error
    provider=S3CompatibleStorageProvider()
    monkeypatch.setattr(provider,'_client_and_bucket',lambda:(FailedClient(),'synthetic-bucket',''))
    app=create_fastapi_app()
    @app.get('/synthetic-storage-failure')
    def operation(): return provider.get_metadata('synthetic-owned-object')
    response=TestClient(app).get('/synthetic-storage-failure',headers={'Origin':get_settings().frontend_url})
    assert response.status_code==503
    assert response.headers['X-DLink-Error-Code']=='MEDIA_STORAGE_UNAVAILABLE'
    assert response.headers['Retry-After']=='3'
    assert response.headers['Access-Control-Allow-Origin']==get_settings().frontend_url
    assert 'private-sentinel' not in response.text+caplog.text


def test_missing_storage_object_remains_missing(monkeypatch):
    from botocore.exceptions import ClientError
    from app.integrations.storage.s3_compatible import S3CompatibleStorageProvider
    class MissingClient:
        def head_object(self,**_):
            raise ClientError({'Error':{'Code':'NoSuchKey'},'ResponseMetadata':{'HTTPStatusCode':404}},'HeadObject')
    provider=S3CompatibleStorageProvider()
    monkeypatch.setattr(provider,'_client_and_bucket',lambda:(MissingClient(),'synthetic-bucket',''))
    assert provider.get_metadata('synthetic-missing-object') is None
