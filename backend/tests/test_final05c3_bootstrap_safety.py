"""No implicit privileged writes; explicit provisioning is atomic and preserves identities."""
import asyncio
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.database.session import Base, get_db
from app.models import AuditLog, User, UserRole
from app.security.jwt import sign_auth_token
from app.security.passwords import hash_password, verify_password
from app.services.bootstrap import ensure_super_admin_bootstrap, main as provision_cli


@pytest.fixture
def c3db(monkeypatch):
    monkeypatch.setenv('ENVIRONMENT','test')
    monkeypatch.setenv('JWT_SECRET','c3-synthetic-signing-value-at-least-32-characters')
    get_settings.cache_clear()
    engine=create_engine('sqlite://',poolclass=StaticPool,connect_args={'check_same_thread':False})
    Base.metadata.create_all(engine)
    factory=sessionmaker(bind=engine,expire_on_commit=False)
    yield engine,factory
    engine.dispose()
    get_settings.cache_clear()


def provision(db, **overrides):
    values=dict(execute=True,registration_number='C3-INITIAL',email='initial@synthetic.invalid',
                handle='@c3-initial',password='C3-synthetic-initial-password!',actor='synthetic-operator',reason='Isolated initial provisioning')
    values.update(overrides)
    return ensure_super_admin_bootstrap(db,**values)


def test_dry_run_has_zero_writes(c3db):
    _,factory=c3db
    with factory() as db:
        assert ensure_super_admin_bootstrap(db)=='not_provisioned'
        assert db.query(User).count()==0
        assert db.query(AuditLog).count()==0


def test_configuration_errors_hide_sensitive_values_and_ignore_unused_legacy_bootstrap():
    from app.core.config import Settings
    sentinel='synthetic-storage-secret-must-not-enter-errors'
    with pytest.raises(ValueError) as error:
        Settings(environment='production',frontend_url='https://synthetic.invalid',jwt_secret='short',
                 s3_secret_access_key=sentinel)
    assert sentinel not in str(error.value)
    Settings(environment='production',frontend_url='https://synthetic.invalid',jwt_secret='z'*40,
             super_admin_initial_password='short-unused-legacy')


def test_explicit_provisioning_atomic_audited_and_idempotent(c3db,capsys):
    _,factory=c3db
    with factory() as db:
        assert provision(db)=='provisioned'
        user=db.query(User).one()
        original=(user.id,user.passwordHash,user.email,user.registrationNumber,user.isSuspended)
        assert verify_password('C3-synthetic-initial-password!',user.passwordHash)
        assert user.mustChangePassword is True
        assert provision(db,registration_number='OTHER-ACCOUNT',email='other@synthetic.invalid',handle='@other-c3')=='already_provisioned'
        db.expire_all()
        user=db.query(User).one()
        assert (user.id,user.passwordHash,user.email,user.registrationNumber,user.isSuspended)==original
        assert db.query(AuditLog).count()==1
    assert 'password' not in capsys.readouterr().out.lower()


@pytest.mark.parametrize('field',['registrationNumber','email','collegeEmail','handle'])
def test_identity_collisions_never_promote(c3db,field):
    _,factory=c3db
    with factory() as db:
        row=User(id='ordinary',displayName='Synthetic',handle='@ordinary',role=UserRole.STUDENT)
        setattr(row,field,{'registrationNumber':'c3-initial','email':'INITIAL@synthetic.invalid','collegeEmail':'initial@synthetic.invalid','handle':'@C3-INITIAL'}[field])
        db.add(row);db.commit()
        with pytest.raises(ValueError,match='conflicts'):
            provision(db)
        assert db.query(User).one().role==UserRole.STUDENT
        assert db.query(AuditLog).count()==0


def test_suspended_existing_admin_preserved(c3db):
    _,factory=c3db
    with factory() as db:
        provision(db)
        row=db.query(User).one(); row.isSuspended=True; db.commit()
        before=(row.id,row.passwordHash,row.isSuspended,row.mustChangePassword)
        assert provision(db)=='already_provisioned'
        row=db.query(User).one()
        assert (row.id,row.passwordHash,row.isSuspended,row.mustChangePassword)==before


def test_failed_audit_rolls_back_user(c3db):
    _,factory=c3db
    with factory() as db:
        def reject_audit(session,*_):
            if any(isinstance(row,AuditLog) for row in session.new):
                raise RuntimeError('Synthetic audit failure')
        event.listen(db,'before_flush',reject_audit)
        with pytest.raises(RuntimeError,match='audit failure'):
            provision(db)
        assert db.query(User).count()==0
        assert db.query(AuditLog).count()==0


@pytest.mark.parametrize('password',['','short','placeholder-password-forbidden'])
def test_invalid_password_never_creates_account(c3db,password):
    _,factory=c3db
    with factory() as db:
        with pytest.raises(ValueError): provision(db,password=password)
        assert db.query(User).count()==0


def test_cli_confirmation_and_hidden_password(c3db,monkeypatch,capsys):
    import app.database.session as database
    _,factory=c3db
    monkeypatch.setattr(database,'get_session_factory',lambda:factory)
    monkeypatch.setenv('DATABASE_URL','postgresql://synthetic:secret-sentinel@127.0.0.1:54329/synthetic')
    get_settings.cache_clear()
    args=['--execute','--reg-no','C3-INITIAL','--email','initial@synthetic.invalid','--handle','@c3-initial','--actor','synthetic','--reason','isolated verification']
    assert provision_cli(args,password_fn=lambda _: 'C3-synthetic-initial-password!',confirm_fn=lambda _: 'PROVISION test:127.0.0.1/synthetic')==0
    output=capsys.readouterr().out
    assert 'secret-sentinel' not in output and 'C3-synthetic-initial-password!' not in output
    assert 'provisioned' in output


@pytest.mark.parametrize('administrators',['empty','active','suspended','multiple'])
def test_startup_never_uses_bootstrap_or_mutates_accounts(c3db,monkeypatch,capsys,administrators):
    import app.main as main
    _,factory=c3db
    with factory() as db:
        if administrators!='empty':
            provision(db)
            admin=db.query(User).one()
            admin.isSuspended=administrators=='suspended'
            if administrators=='multiple':
                db.add(User(id='second-admin',displayName='Synthetic Second',handle='@second-admin',
                            role=UserRole.SUPER_ADMIN,passwordHash='synthetic-preserved-hash'))
            db.commit()
        before=[(u.id,u.passwordHash,u.isSuspended,u.role,u.email,u.handle) for u in db.query(User).order_by(User.id)]
    calls=[]
    monkeypatch.setattr(main,'start_realtime_control_listener',lambda:calls.append('start'))
    async def end(): calls.append('end')
    monkeypatch.setattr(main,'stop_realtime_control_listener',end)
    monkeypatch.setattr(main,'graceful_shutdown_socketio',end)
    monkeypatch.setattr(main,'close_redis_clients',end)
    monkeypatch.setattr(main,'reset_engine_cache',lambda:None)
    monkeypatch.setattr(main,'get_session_factory',lambda:(_ for _ in ()).throw(AssertionError('Startup touched account DB')))
    monkeypatch.setenv('SUPER_ADMIN_INITIAL_PASSWORD','legacy-secret-must-never-be-used')
    app=main.create_fastapi_app()
    for _ in range(2):
        with TestClient(app) as client:
            assert client.get('/api/health/live').json()['ok'] is True
    with factory() as db:
        after=[(u.id,u.passwordHash,u.isSuspended,u.role,u.email,u.handle) for u in db.query(User).order_by(User.id)]
        assert after==before
    assert 'legacy-secret' not in capsys.readouterr().out
    assert calls.count('start')==2


@pytest.mark.parametrize('role',[UserRole.SUPER_ADMIN,UserRole.ADMIN,UserRole.MODERATOR,UserRole.COMMUNITY_MODERATOR])
def test_password_change_required_on_http_and_socket(c3db,role,monkeypatch):
    from app.main import fastapi_app
    from app.integrations.realtime import socketio_server as sockets
    _,factory=c3db
    password='C3-original-temporary-password!'
    with factory() as db:
        db.add(User(id='portal',registrationNumber='C3-PORTAL',email='portal@synthetic.invalid',
                    displayName='Portal',handle='@portal',role=role,onboardingCompleted=True,
                    mustChangePassword=True,passwordHash=hash_password(password)))
        db.commit()
    def dependency():
        with factory() as db: yield db
    fastapi_app.dependency_overrides[get_db]=dependency
    monkeypatch.setattr(sockets,'get_session_factory',lambda:factory)
    token=sign_auth_token('portal',role); headers={'Authorization':'Bearer '+token}
    client=TestClient(fastapi_app)
    try:
        denied=client.get('/api/users/notifications',headers=headers)
        assert denied.status_code==403 and denied.headers['X-DLink-Error-Code']=='PASSWORD_CHANGE_REQUIRED'
        assert client.get('/api/auth/me',headers=headers).status_code==200
        assert sockets._authenticate_socket_user('portal',role.value)[0] is False
        result=client.post('/api/auth/admin/change-password',headers=headers,
            json={'currentPassword':password,'newPassword':'C3-permanent-different-password!'})
        assert result.status_code==200
        assert client.get('/api/users/notifications',headers=headers).status_code==200
        assert sockets._authenticate_socket_user('portal',role.value)[0] is True
        with factory() as db: assert db.query(AuditLog).filter_by(action='ADMIN_PASSWORD_CHANGED').count()==1
    finally:
        fastapi_app.dependency_overrides.clear()
