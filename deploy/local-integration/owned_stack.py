"""Disposable Docker resources identified by nonce labels and random loopback ports only."""
from __future__ import annotations
import json
from pathlib import Path
import secrets
import subprocess
import time
import uuid
from urllib.parse import urlparse

from isolated_validation import clean_environment


class OwnedStack:
    def __init__(self, report):
        self.report=Path(report)
        self.token=uuid.uuid4().hex
        self.network='dlink-c3-'+self.token[:12]
        self.containers=[]
        self.password=secrets.token_urlsafe(28)
        self.user='c3_'+self.token[:12]
        self.database='c3_'+self.token[:12]
        self.jwt=secrets.token_urlsafe(40)
        self.env=clean_environment()
        self.db_id=None
        self.pg_url=None

    def command(self,*arguments,input=None,timeout=120,env=None,check=True):
        result=subprocess.run(['docker',*arguments],input=input,text=True,capture_output=True,
                              timeout=timeout,env={**self.env,**(env or {})})
        if check and result.returncode:
            # Native diagnostics can contain synthetic credentials; never print them as exceptions.
            raise RuntimeError('Owned Docker operation failed: '+arguments[0])
        return result

    def assert_owner(self,cid):
        if cid not in self.containers:
            raise RuntimeError('Container not owned by this run.')
        actual=self.command('inspect','--format','{{index .Config.Labels "dlink.final05c3.run"}}',cid).stdout.strip()
        if actual!=self.token:
            raise RuntimeError('Container ownership label mismatch.')

    def start(self,name,image,settings,*,port=None,limits=False,extra=(),command=(),stdin=None):
        args=['run','-d','--name','dlink-c3-'+name+'-'+self.token[:12],
              '--label','dlink.final05c3.run='+self.token,'--network',self.network]
        if port:
            args+=['-p',f'127.0.0.1::{port}']
        if limits:
            args+=['--cpus','2','--memory','3584m']
        for key in settings:
            args+=['--env',key]
        args+=list(extra)+[image]+list(command)
        cid=self.command(*args,env=settings).stdout.strip()
        self.containers.append(cid)
        self.assert_owner(cid)
        return cid

    def address(self,cid,port):
        self.assert_owner(cid)
        bindings=json.loads(self.command('inspect','--format',
            '{{json (index .NetworkSettings.Ports "'+str(port)+'/tcp")}}',cid).stdout)
        if len(bindings)!=1 or bindings[0]['HostIp']!='127.0.0.1':
            raise RuntimeError('Service is not bound exclusively to loopback.')
        host_port=int(bindings[0]['HostPort'])
        if host_port in (4000,5173):
            raise RuntimeError('Reserved developer port was allocated; refusing access.')
        return host_port

    def __enter__(self):
        endpoint=self.command('context','inspect','--format','{{.Endpoints.docker.Host}}').stdout.strip()
        if not endpoint.startswith(('npipe:////./pipe/','unix:///')):
            raise RuntimeError('A local Docker daemon is required.')
        self.command('network','create','--label','dlink.final05c3.run='+self.token,self.network)
        try:
            self.db_id=self.start('postgres','postgres:18',{
                'POSTGRES_USER':self.user,'POSTGRES_PASSWORD':self.password,'POSTGRES_DB':self.database},port=5432)
            for _ in range(100):
                ready=self.command('exec',self.db_id,'pg_isready','-U',self.user,'-d',self.database,check=False)
                if ready.returncode==0: break
                time.sleep(.2)
            else: raise RuntimeError('Owned PostgreSQL did not become ready.')
            port=self.address(self.db_id,5432)
            self.pg_url=f'postgresql://{self.user}:{self.password}@127.0.0.1:{port}/{self.database}'
            return self
        except BaseException:
            self.__exit__(None,None,None)
            raise

    def runtime(self,**overrides):
        values={'ENVIRONMENT':'production','FRONTEND_URL':'https://client.synthetic.invalid',
                'JWT_SECRET':self.jwt,'DATABASE_URL':f'postgresql://{self.user}:{self.password}@dlink-c3-postgres-{self.token[:12]}:5432/{self.database}?sslmode=disable',
                'DB_POOL_SIZE':'3','DB_MAX_OVERFLOW':'5','PORT':'8080','REDIS_ENABLED':'false',
                'REALTIME_MANAGER':'memory','RATE_LIMIT_BACKEND':'memory','MULTI_INSTANCE_MODE':'false',
                'MEDIA_STORAGE_PROVIDER':'none','TRUST_PROXY_HEADERS':'false'}
        values.update(overrides)
        return values

    def run_image(self,image,script,*,settings=None,input='',timeout=180):
        self.require_database()
        if settings is not None and (settings.get('DATABASE_URL')!=self.runtime()['DATABASE_URL'] or settings.get('DIRECT_URL')):
            raise RuntimeError('Image tasks may target only this exact owned database.')
        settings={**(self.runtime() if settings is None else settings),
                  'DLINK_SYNTHETIC_TASK_STDIN':input}
        # No interactive Docker attachment: some Windows clients remain attached after exit 0.
        # Fixture input travels through a child environment, never command-line values or files.
        # This helper accepts only the owned synthetic target, never operator/production input.
        args=['create','--label','dlink.final05c3.run='+self.token,'--network',self.network]
        for key in settings: args+=['--env',key]
        wrapper="import io,os,sys;sys.stdin=io.StringIO(os.environ.pop('DLINK_SYNTHETIC_TASK_STDIN'));exec("+repr(script)+")"
        args+=[image,'python','-c',wrapper]
        cid=self.command(*args,env=settings).stdout.strip()
        self.containers.append(cid)
        self.assert_owner(cid)
        self.command('start',cid)
        deadline=time.monotonic()+timeout
        while True:
            state=json.loads(self.command('inspect','--format','{{json .State}}',cid).stdout)
            if not state['Running']: break
            if time.monotonic()>deadline:
                (self.report/('owned-task-timeout-'+cid[:12]+'.json')).write_text(json.dumps(state))
                raise RuntimeError('Owned task exceeded its deadline; exact container retained for cleanup.')
            time.sleep(.15)
        if state['ExitCode']!=0:
            raise RuntimeError('Owned image task failed; no target outside this run was used.')
        return self.command('logs',cid)

    def require_database(self):
        self.assert_owner(self.db_id)
        parsed=urlparse(self.pg_url or '')
        if parsed.hostname!='127.0.0.1' or parsed.path!='/'+self.database or parsed.username!=self.user:
            raise RuntimeError('Database is outside this disposable run.')
        # Docker may reassign an ephemeral host port after stop/start. Re-read this owned binding.
        port=self.address(self.db_id,5432)
        self.pg_url=f'postgresql://{self.user}:{self.password}@127.0.0.1:{port}/{self.database}'
        return self.pg_url

    def stop(self,cid,*,kill=False):
        self.assert_owner(cid)
        self.command('kill' if kill else 'stop',*(() if kill else ('--time','15')),cid,check=False)

    def __exit__(self,*_):
        errors=[]
        discovered=self.command('ps','-aq','--filter','label=dlink.final05c3.run='+self.token,check=False)
        for cid in discovered.stdout.split():
            full=self.command('inspect','--format','{{.Id}}',cid).stdout.strip()
            if full not in self.containers: self.containers.append(full)
        for cid in reversed(self.containers):
            try:
                self.assert_owner(cid)
                self.command('rm','-f','-v',cid)
            except Exception as error: errors.append(type(error).__name__)
        owner=self.command('network','inspect','--format','{{index .Labels "dlink.final05c3.run"}}',self.network,check=False)
        if owner.returncode==0 and owner.stdout.strip()==self.token:
            self.command('network','rm',self.network)
        elif owner.returncode==0:
            errors.append('NetworkOwnershipMismatch')
        (self.report/'cleanup.json').write_text(json.dumps({'ownedContainers':len(self.containers),'errors':errors}))
        if errors:
            raise RuntimeError('Some owned disposable resources require cleanup review.')
