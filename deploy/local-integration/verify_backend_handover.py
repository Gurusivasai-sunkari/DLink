"""Owned, Redis-free production-image handover. No production configuration is accepted."""
from __future__ import annotations
import argparse
import asyncio
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import hashlib
import io
import json
from pathlib import Path
import random
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import urlparse, urlunparse
from urllib.parse import parse_qs, urlencode

import httpx
import jwt
import psycopg
from psycopg import sql
import socketio

from isolated_validation import ROOT, snapshot, clean_environment
from owned_stack import OwnedStack
from handover_proxy import HandoverProxy
from rehearsal_measurements import DeliveryLedger, RequestAccounting
import verify_bug1d_e2e as storage

ORIGIN='https://client.synthetic.invalid'
PASSWORD='Synthetic-initial-admin-password!'
PERMANENT_PASSWORD='Synthetic-confirmed-admin-password!'


def token(secret,uid,role='STUDENT',*,expired=False):
    now=datetime.now(timezone.utc)
    return jwt.encode({'userId':uid,'role':role,'iss':'dlink-srmap-api','aud':'dlink-srmap-web',
        'iat':now,'exp':now+timedelta(seconds=-30 if expired else 3600)},secret,algorithm='HS256')


def fingerprint(stack):
    result={}
    with psycopg.connect(stack.require_database()) as db:
        tables=db.execute("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename").fetchall()
        for (name,) in tables:
            rows=db.execute(sql.SQL('SELECT row_to_json(t) FROM {} t').format(sql.Identifier(name))).fetchall()
            serialized=sorted(json.dumps(row[0],sort_keys=True,default=str) for row in rows)
            keys=sorted(str(row[0].get('id',row[0].get('version_num',''))) for row in rows)
            result[name]={'count':len(rows),'keys':hashlib.sha256(json.dumps(keys).encode()).hexdigest(),
                          'content':hashlib.sha256('\n'.join(serialized).encode()).hexdigest()}
    return result


def object_fingerprints():
    with storage._S3_LOCK:
        return {key:hashlib.sha256(value[0]).hexdigest() for key,value in storage._S3_OBJECTS.items()}


async def readiness(url,*,expected=200,deadline=60):
    started=time.monotonic()
    last_status=None
    async with httpx.AsyncClient(timeout=6,trust_env=False) as client:
        while time.monotonic()-started<deadline:
            try:
                r=await client.get(url+'/api/health/ready')
                last_status=r.status_code
                if r.status_code==expected: return (time.monotonic()-started)*1000
            except (httpx.HTTPError,OSError): pass
            await asyncio.sleep(.1)
    raise RuntimeError(f'Owned backend readiness deadline exceeded (last HTTP status: {last_status}).')


class Rehearsal:
    def __init__(self,stack,image,report,*,defer_performance=False):
        self.stack=stack;self.image=image;self.report=report
        self.defer_performance=defer_performance
        self.results={'scenarios':{},'performance':[]}
        self.ids={};self.roles={};self.acks=[]
        self.tokens={}
        self.api=None
        class ControlledStorage(storage._LocalS3Handler):
            def respond_unavailable(self):
                self.send_response(503);self.send_header('Content-Length','0');self.send_header('Connection','close');self.end_headers()
            def do_GET(self):
                if not self.server.available: return self.respond_unavailable()
                values=parse_qs(urlparse(self.path).query)
                if 'X-Amz-Date' in values:
                    signed=datetime.strptime(values['X-Amz-Date'][0],'%Y%m%dT%H%M%SZ').replace(tzinfo=timezone.utc)
                    if (datetime.now(timezone.utc)-signed).total_seconds()>int(values.get('X-Amz-Expires',['0'])[0]):
                        self.send_response(403);self.send_header('Content-Length','0');self.send_header('Connection','close');self.end_headers();return
                if self.server.block_key and self.server.block_key in self.path:
                    self.server.read_started.set();self.server.release_read.wait(5)
                return super().do_GET()
            def do_HEAD(self):
                if not self.server.available: return self.respond_unavailable()
                return super().do_HEAD()
        self.storage_server=storage.ThreadingHTTPServer(('127.0.0.1',0),ControlledStorage)
        self.storage_server.available=True;self.storage_server.block_key=None
        self.storage_server.read_started=threading.Event();self.storage_server.release_read=threading.Event()
        self.storage_server.daemon_threads=True
        self.storage_port=self.storage_server.server_port
        if self.storage_port in (4000,5173): raise RuntimeError('Reserved developer port allocated.')
        threading.Thread(target=self.storage_server.serve_forever,daemon=True).start()
        self.settings=stack.runtime(MEDIA_STORAGE_PROVIDER='s3_compatible',
            S3_ENDPOINT_URL=f'http://host.docker.internal:{self.storage_port}',S3_REGION='auto',
            S3_ACCESS_KEY_ID='synthetic-access',S3_SECRET_ACCESS_KEY='synthetic-storage-secret',
            S3_PUBLIC_BUCKET_NAME='c3-public',S3_PRIVATE_BUCKET_NAME='c3-private',
            S3_PUBLIC_URL=f'http://host.docker.internal:{self.storage_port}/c3-public')

    async def stop_and_log(self,cid,label,*,kill=False):
        await asyncio.to_thread(self.stack.stop,cid,kill=kill)
        captured=self.stack.command('logs',cid)
        output=captured.stdout+captured.stderr
        for sensitive in (self.stack.password,self.stack.jwt,PASSWORD,PERMANENT_PASSWORD,'synthetic-storage-secret'):
            assert sensitive not in output,'Synthetic sensitive value reached container logs.'
        (self.report/(label+'.log')).write_text(output)

    async def request(self,method,path,uid='student-000',*,status=200,**kwargs):
        bearer=self.tokens.setdefault(uid,token(self.stack.jwt,uid,self.roles.get(uid,'STUDENT')))
        headers={'Authorization':'Bearer '+bearer,'Origin':ORIGIN}
        response=await self.api.request(method,self.proxy.url+path,headers=headers,**kwargs)
        if response.status_code!=status:
            raise AssertionError(f'Unexpected synthetic API status {method} {path}: {response.status_code}, expected {status}')
        return response.json()

    async def start_backend(self,label,**overrides):
        cid=await asyncio.to_thread(self.stack.start,label,self.image,{**self.settings,**overrides},port=8080,limits=True)
        contract=self.stack.command('inspect','--format','{{.Config.User}}|{{.HostConfig.NanoCpus}}|{{.HostConfig.Memory}}|{{.Image}}',cid).stdout.strip().split('|')
        assert contract==['appuser','2000000000','3758096384',self.image]
        self.results.setdefault('containerContracts',{})[label]={'user':contract[0],'cpuLimit':2,'memoryMiB':3584,'imageId':contract[3]}
        address='http://127.0.0.1:'+str(self.stack.address(cid,8080))
        return cid,address

    async def provision_and_seed(self):
        # Every invocation runs in a separate process/container and is serialized by PostgreSQL.
        script="""import json,sys
from app.database.session import get_session_factory
from app.services.bootstrap import ensure_super_admin_bootstrap
data=json.loads(sys.stdin.read())
with get_session_factory()() as db:
 print(json.dumps({'result':ensure_super_admin_bootstrap(db,execute=True,registration_number=data['reg'],email=data['email'],handle=data['handle'],password=data['password'],actor='synthetic-operator',reason='Disposable concurrency verification')}))
"""
        def provision(index):
            payload={'reg':f'C3-FIRST-{index}','email':f'initial-{index}@synthetic.invalid','handle':f'@initial-{index}','password':PASSWORD}
            r=self.stack.run_image(self.image,script,input=json.dumps(payload))
            return json.loads(r.stdout)['result']
        with ThreadPoolExecutor(max_workers=3) as executor:
            result=await asyncio.to_thread(lambda:list(executor.map(provision,range(3))))
        assert result.count('provisioned')==1 and result.count('already_provisioned')==2
        seed="""import json
from app.database.session import get_session_factory
from app.models import User,UserRole
from app.security.passwords import hash_password
with get_session_factory()() as db:
 admin=db.query(User).filter(User.role==UserRole.SUPER_ADMIN).one()
 for i in range(250):
  db.add(User(id=f'student-{i:03}',email=f'student-{i}@synthetic.invalid',displayName=f'Synthetic {i}',handle=f'@synthetic-{i}',role=UserRole.STUDENT,onboardingCompleted=True,department='CSE',interests=['coding']))
 for name,role in [('admin','ADMIN'),('moderator','MODERATOR'),('community-moderator','COMMUNITY_MODERATOR'),('outsider','STUDENT'),('revocable','STUDENT'),('suspended','STUDENT'),('incomplete','STUDENT')]:
  db.add(User(id=name,email=name+'@synthetic.invalid',displayName='Synthetic '+name,handle='@'+name,role=UserRole(role),onboardingCompleted=name!='incomplete',isSuspended=name=='suspended',passwordHash=hash_password('Synthetic-role-password!') if role!='STUDENT' else None))
 db.commit()
 print(json.dumps({'adminId':admin.id,'registrationNumber':admin.registrationNumber}))
"""
        seeded=json.loads((await asyncio.to_thread(self.stack.run_image,self.image,seed)).stdout)
        self.admin=seeded['adminId'];self.admin_reg=seeded['registrationNumber']
        self.roles={self.admin:'SUPER_ADMIN','admin':'ADMIN','moderator':'MODERATOR','community-moderator':'COMMUNITY_MODERATOR'}
        self.results['scenarios']['concurrent_initial_provisioning']={'attempts':3,'created':1,'preserved':2}

    def local_media_url(self,value):
        parsed=urlparse(value)
        if parsed.hostname!='host.docker.internal' or parsed.port!=self.storage_port:
            raise RuntimeError('Media URL is not owned local mock storage.')
        return urlunparse(parsed._replace(netloc=f'127.0.0.1:{self.storage_port}'))

    async def reserve(self,purpose='post_image',uid='student-000',*,data=None,put=False):
        data=storage.make_image_bytes() if data is None else data
        extension='pdf' if purpose=='study_note' else 'png'
        mime='application/pdf' if purpose=='study_note' else 'image/png'
        result=await self.request('POST','/api/media/presign',uid,status=201,
            json={'fileName':'synthetic.'+extension,'mimeType':mime,'sizeBytes':len(data),'purpose':purpose})
        if put:
            response=await self.api.put(self.local_media_url(result['uploadUrl']),content=data,headers=result.get('requiredHeaders',{}))
            assert response.status_code in (200,204)
        return result,data

    async def upload(self,purpose='post_image',uid='student-000',data=None):
        reservation,_=await self.reserve(purpose,uid,data=data,put=True)
        result=await self.request('POST',f"/api/media/{reservation['mediaId']}/complete",uid)
        return result['media']

    async def create_dataset(self):
        login=await self.request('POST','/api/auth/admin/login',self.admin,
            json={'registrationNumber':self.admin_reg,'password':PASSWORD})
        assert login['mustChangePassword'] is True
        self.tokens[self.admin]=login['token']
        await self.request('POST','/api/auth/admin/change-password',self.admin,
            json={'currentPassword':PASSWORD,'newPassword':PERMANENT_PASSWORD})
        self.rooms=[]
        for i in range(4):
            r=await self.request('POST','/api/communities',self.admin,status=201,
                json={'name':f'C3 synthetic room {i}','description':'Disposable migration room','category':'CLUB','visibility':'PRIVATE','purpose':'Synthetic portability verification'})
            self.rooms.append(r['community']['id'])
        # Private room assignments and workload seed rows require direct synthetic fixtures.
        seed="""import json,sys
from app.database.session import get_session_factory
from app.models import CommunityMember,Post,ModerationStatus,Notification
rooms=json.loads(sys.stdin.read())
with get_session_factory()() as db:
 for i in range(250):
  db.add(CommunityMember(userId=f'student-{i:03}',communityId=rooms[i%4],role='MEMBER',status='JOINED'))
 db.add(CommunityMember(userId='revocable',communityId=rooms[0],role='MEMBER',status='JOINED'))
 for i in range(80):
  db.add(Post(authorId=f'student-{i%250:03}',category='opinion',content=f'Synthetic workload post {i}',tags=['coding'],moderationStatus=ModerationStatus.PUBLISHED))
 db.add(Notification(id='c3-seeded-notification',userId='student-000',category='community',title='Synthetic notice',body='Synthetic persistent notice'))
 db.commit()
"""
        await asyncio.to_thread(self.stack.run_image,self.image,seed,input=json.dumps(self.rooms))
        # API membership transitions are exercised independently from the workload fixtures.
        room=await self.request('POST','/api/communities',self.admin,status=201,
            json={'name':'C3 public membership room','description':'Synthetic membership API check','category':'CLUB','visibility':'PUBLIC'})
        self.ids['publicRoom']=room['community']['id']
        await self.request('POST',f"/api/communities/{self.ids['publicRoom']}/join")
        opinion=await self.request('POST','/api/posts',status=201,json={'category':'opinion','content':'Synthetic public opinion','tags':['coding']})
        self.ids['opinion']=opinion['post']['id']
        self.ids['confession']=(await self.request('POST','/api/posts',status=201,json={
            'category':'confession','content':'Synthetic anonymous confession','confessionTargetName':'Synthetic Recipient'}))['post']['id']
        self.ids['privatePost']=(await self.request('POST','/api/posts',status=201,json={
            'category':'opinion','communityId':self.rooms[0],'content':'Synthetic community-only post'}))['post']['id']
        four=[await self.upload() for _ in range(4)]
        self.ids['fourMedia']=[m['id'] for m in four]
        self.ids['fourPost']=(await self.request('POST','/api/posts',status=201,json={
            'category':'opinion','content':'Synthetic four-image post','mediaIds':self.ids['fourMedia']}))['post']['id']
        comment=(await self.request('POST',f"/api/posts/{self.ids['opinion']}/comments",'student-004',status=201,json={'content':'Synthetic comment'}))['comment']['id']
        reply=await self.upload('reply_image','student-000')
        await self.request('POST',f"/api/posts/{self.ids['opinion']}/comments",status=201,
            json={'content':'Synthetic nested image reply','parentId':comment,'mediaIds':[reply['id']]})
        await self.request('POST',f"/api/posts/{self.ids['opinion']}/react",'student-004',json={'type':'like'})
        await self.request('POST',f"/api/posts/{self.ids['opinion']}/bookmark",'student-004')
        for anonymous in (False,True):
            r=await self.request('POST',f'/api/communities/{self.rooms[0]}/messages',status=201,
                json={'text':'Synthetic pre-cutover message','isAnonymous':anonymous,'clientMessageId':'pre-'+str(anonymous)})
            self.acks.append(r['id'])
        chat_media=[await self.upload('chat_attachment') for _ in range(4)]
        self.ids['privateMedia']=chat_media[0]['id']
        await self.request('POST',f'/api/communities/{self.rooms[0]}/messages',status=201,
            json={'text':'Synthetic four-image private message','mediaIds':[m['id'] for m in chat_media],'clientMessageId':'pre-four'})
        await self.request('PATCH','/api/users/notifications/c3-seeded-notification/read')
        doubt=(await self.request('POST','/api/study/doubts',status=201,json={
            'subject':'Algorithms','department':'CSE','semester':'Sem 4','category':'Academic','title':'Synthetic doubt','details':'Synthetic algorithm question'}))['doubt']['id']
        answer=(await self.request('POST',f'/api/study/doubts/{doubt}/answers','student-004',status=201,json={'content':'Synthetic answer'}))['answer']['id']
        await self.request('POST',f'/api/study/doubts/{doubt}/answers/{answer}/accept')
        note=await self.upload('study_note',data=b'%PDF-1.4\nsynthetic content\n%%EOF')
        await self.request('POST','/api/study/notes',status=201,json={
            'title':'Synthetic study note','subject':'Algorithms','department':'CSE','semester':'Sem 4',
            'description':'Synthetic durable study note','fileType':'PDF','mediaIds':[note['id']]})
        meme=await self.upload('fun_zone')
        await self.request('POST','/api/fun-zone/memes',status=201,json={'caption':'Synthetic campus meme','mediaIds':[meme['id']]})
        shot=await self.upload('campus_shot')
        await self.request('POST','/api/fun-zone/creative',status=201,json={'kind':'Photography','title':'Synthetic campus location',
            'content':'Synthetic campus shot','mediaIds':[shot['id']]})
        await self.request('POST','/api/reports','student-004',status=201,
            json={'targetType':'Post','targetId':self.ids['opinion'],'reason':'Synthetic moderation report'})
        await self.request('POST','/api/admin/pink-slips',self.admin,status=201,
            json={'userId':'student-008','reason':'Synthetic policy verification'})
        await self.request('POST','/api/users/appeals','student-008',status=201,
            json={'reason':'Synthetic appeal for disposable policy verification'})
        self.pending_before_put,self.pending_bytes=await self.reserve()
        self.pending_after_put,_=await self.reserve(put=True)
        expired,_=await self.reserve(put=True)
        with psycopg.connect(self.stack.require_database()) as db:
            db.execute('UPDATE "MediaAsset" SET "expiresAt"=now()-interval \'1 hour\' WHERE id=%s',(expired['mediaId'],))
        await self.request('POST',f"/api/media/{expired['mediaId']}/complete",status=410)
        self.results['scenarios']['expired_upload_reservation']={'status':'PASSED','clockFixture':'owned reservation timestamp advanced to past'}
        self.results['dataset']={'apiCreated':list(self.ids),'directFixtures':['synthetic role/student identities','workload room memberships','80 workload posts','one notification']}

    async def connect(self,uid,room=None,ledger=None):
        client=socketio.AsyncClient(reconnection=False)
        if ledger is not None:
            @client.on('community:message')
            async def message(payload): ledger.observe(uid,payload)
        bearer=self.tokens.setdefault(uid,token(self.stack.jwt,uid,self.roles.get(uid,'STUDENT')))
        await client.connect(self.proxy.url,auth={'token':bearer},
            headers={'Origin':ORIGIN},transports=['websocket'],wait_timeout=10)
        if room:
            response=await client.call('community:join',room,timeout=5)
            assert response['ok'] is True
        return client

    async def verify_state(self):
        assert (await self.request('GET','/api/auth/me'))['user']['id']=='student-000'
        assert (await self.request('GET','/api/auth/me',self.admin))['user']['role']=='super_admin'
        await self.request('GET','/api/users/notifications','suspended',status=403)
        await self.request('GET','/api/users/notifications','incomplete',status=403)
        await self.request('GET','/api/users/notifications','revocable',status=403)
        await self.request('GET',f"/api/posts/{self.ids['privatePost']}",'outsider',status=404)
        await self.request('GET',f"/api/media/{self.ids['privateMedia']}/access",'outsider',status=403)
        access=await self.request('GET',f"/api/media/{self.ids['privateMedia']}/access",'student-004')
        assert (await self.api.get(self.local_media_url(access['url']))).status_code==200
        assert (await self.request('GET',f"/api/posts/{self.ids['confession']}"))['post']['author'] is None
        four=(await self.request('GET',f"/api/posts/{self.ids['fourPost']}"))['post']['attachments']
        assert [m['id'] for m in four]==self.ids['fourMedia']
        notifications=(await self.request('GET','/api/users/notifications'))['notifications']
        assert next(n for n in notifications if n['id']=='c3-seeded-notification')['read'] is True

    async def realtime_contracts(self):
        events=[[],[],[],[],[]]
        specs=[('student-004',self.rooms[0]),('student-004',self.rooms[0]),('outsider',None),('revocable',self.rooms[0]),(self.admin,None)]
        clients=[]
        observed=('notification:created','notification:read','user:profile_updated','community:updated',
                  'moderation:enforcement_updated','fun_zone:content_owned','fun_zone:content_created','community:membership_revoked')
        try:
            for index,(uid,room) in enumerate(specs):
                client=await self.connect(uid,room)
                for name in observed:
                    async def record(data,_name=name,_index=index): events[_index].append((_name,data))
                    client.on(name,record)
                clients.append(client)
            await self.request('PATCH','/api/users/me','student-004',json={'avatarId':'avatar_03'})
            await self.request('PATCH',f'/api/communities/{self.rooms[0]}',self.admin,json={'description':'Synthetic updated community'})
            await self.request('POST','/api/fun-zone/creative','student-004',status=201,json={
                'kind':'Poetry','title':'Synthetic anonymous publication','content':'Synthetic publication text','isAnonymous':True})
            await self.request('POST','/api/admin/pink-slips',self.admin,status=201,
                json={'userId':'student-004','reason':'Synthetic realtime enforcement check'})
            deadline=time.monotonic()+5
            while time.monotonic()<deadline and not any(name=='notification:created' for name,_ in events[0]): await asyncio.sleep(.02)
            notice=next(data['notification']['id'] for name,data in events[0] if name=='notification:created')
            await self.request('PATCH',f'/api/users/notifications/{notice}/read','student-004')
            await self.request('DELETE',f'/api/communities/{self.rooms[0]}/members/revocable',self.admin)
            assert (await clients[3].call('community:join',self.rooms[0],timeout=5))['ok'] is False
            await self.request('PATCH','/api/admin/students/revocable/suspend',self.admin,
                json={'suspend':True,'reason':'Synthetic suspension persistence'})
            deadline=time.monotonic()+5
            while clients[3].connected and time.monotonic()<deadline: await asyncio.sleep(.02)
            assert not clients[3].connected
            for index in (0,1):
                names={name for name,_ in events[index]}
                assert {'notification:created','notification:read','user:profile_updated','community:updated',
                        'fun_zone:content_owned','fun_zone:content_created'}.issubset(names), sorted(names)
                assert 'moderation:enforcement_updated' not in names
            assert any(name=='moderation:enforcement_updated' for name,_ in events[4])
            assert not any(name in {'notification:created','notification:read','fun_zone:content_owned'} for name,_ in events[2])
            public=next(data for name,data in events[2] if name=='fun_zone:content_created')
            assert public['item']['author'] is None and 'authorId' not in public['item']
            self.results['scenarios']['realtime_multidevice_public_private_and_revocation']={'status':'PASSED','clients':5,'events':list(observed)}
        finally:
            await asyncio.gather(*(client.disconnect() for client in clients if client.connected),return_exceptions=True)

    async def cutover(self,source,target_url,*,name):
        before=fingerprint(self.stack);objects=object_fingerprints()
        started=time.monotonic()
        probing=True;probes=[]
        async def observe_outage():
            while probing:
                try:
                    response=await self.api.get(self.proxy.url+'/api/health/live')
                    probes.append((time.monotonic(),response.status_code))
                except httpx.HTTPError: probes.append((time.monotonic(),0))
                await asyncio.sleep(.05)
        monitor=asyncio.create_task(observe_outage())
        await self.proxy.fence()
        await self.stop_and_log(source,name+'-source')
        self.proxy.target=target_url;self.proxy.paused=False
        await self.verify_state()
        assert before==fingerprint(self.stack),'Handover changed durable records.'
        assert objects==object_fingerprints(),'Handover changed stored media.'
        connected=time.monotonic()
        client=await self.connect('student-000',self.rooms[0])
        reconnect_ms=(time.monotonic()-connected)*1000
        await client.disconnect()
        probing=False;await monitor
        failures=[when for when,status in probes if status!=200]
        recovered=[when for when,status in probes if status==200 and failures and when>failures[-1]]
        self.results['scenarios'][name]={'status':'PASSED','fence_to_verification_ms':(time.monotonic()-started)*1000,
            'interruption_ms':(recovered[0]-failures[0])*1000 if failures and recovered else None,
            'interruption_measurement':'MEASURED' if failures and recovered else 'NOT MEASURED',
            'probe_interval_ms':50,'probe_attempts':len(probes),'probe_failed_requests':len(failures),
            'reconnect_ms':reconnect_ms,'tables':before,'objects':objects}

    async def failure_checks(self,active_id,active_url):
        baseline=fingerprint(self.stack)
        original_target=self.proxy.target
        bad_url=self.settings['DATABASE_URL'].replace(':5432/',':1/')
        bad,bad_address=await self.start_backend('bad-database',DATABASE_URL=bad_url)
        await readiness(bad_address,expected=503)
        assert self.proxy.target==original_target
        await self.stop_and_log(bad,'bad-database')
        self.results['scenarios']['replacement_bad_database']={'status':'PASSED','switched':False}
        rotated,rotated_address=await self.start_backend('rotated-key',JWT_SECRET='synthetic-deliberately-rotated-signing-value-12345')
        await readiness(rotated_address)
        denied=await self.api.get(rotated_address+'/api/auth/me',headers={'Authorization':'Bearer '+token(self.stack.jwt,'student-000')})
        assert denied.status_code==401
        await self.stop_and_log(rotated,'rotated-key')
        self.results['scenarios']['rotated_key_rejects_old_tokens']={'status':'PASSED'}
        missing,missing_address=await self.start_backend('missing-key',JWT_SECRET='')
        for _ in range(70):
            state=json.loads(self.stack.command('inspect','--format','{{json .State}}',missing).stdout)
            if not state['Running']: break
            await asyncio.sleep(.1)
        assert not state['Running'] and state['ExitCode']!=0
        await self.stop_and_log(missing,'missing-key')
        self.results['scenarios']['missing_key_fails_closed']={'status':'PASSED'}
        cors,cors_url=await self.start_backend('wrong-origin',FRONTEND_URL='https://other.synthetic.invalid')
        await readiness(cors_url)
        response=await self.api.get(cors_url+'/api/health/live',headers={'Origin':ORIGIN})
        assert response.headers.get('Access-Control-Allow-Origin') is None
        await self.stop_and_log(cors,'wrong-origin')
        self.results['scenarios']['wrong_frontend_origin']={'status':'PASSED'}
        # Separate empty schema, strictly within this owned PostgreSQL instance.
        name=self.stack.database+'_empty_schema'
        with psycopg.connect(self.stack.require_database(),autocommit=True) as db:
            db.execute(sql.SQL('CREATE DATABASE {}').format(sql.Identifier(name)))
        schema_url=self.settings['DATABASE_URL'].split('?')[0].rsplit('/',1)[0]+'/'+name+'?sslmode=disable'
        incompatible,incompatible_url=await self.start_backend('incompatible-schema',DATABASE_URL=schema_url)
        await readiness(incompatible_url,expected=503)
        response=await self.api.get(incompatible_url+'/api/health/ready')
        assert response.json()['schema']=='incompatible' and response.headers['X-DLink-Error-Code']=='SCHEMA_INCOMPATIBLE'
        assert (await self.api.get(incompatible_url+'/api/health/live')).status_code==200
        await self.stop_and_log(incompatible,'incompatible-schema')
        self.results['scenarios']['incompatible_schema_blocks_ready_not_live']={'status':'PASSED'}
        expired=await self.api.get(self.proxy.url+'/api/auth/me',headers={'Authorization':'Bearer '+token(self.stack.jwt,'student-000',expired=True)})
        assert expired.status_code==401
        self.results['scenarios']['expired_authentication']={'status':'PASSED'}
        assert baseline==fingerprint(self.stack)
        # Existing signatures expire; the authorized API issues a fresh URL for the same object.
        access=await self.request('GET',f"/api/media/{self.ids['privateMedia']}/access")
        parsed=urlparse(self.local_media_url(access['url']));query=parse_qs(parsed.query)
        query['X-Amz-Date']=['20000101T000000Z']
        expired_url=urlunparse(parsed._replace(query=urlencode(query,doseq=True)))
        assert (await self.api.get(expired_url)).status_code==403
        assert (await self.api.get(self.local_media_url((await self.request('GET',f"/api/media/{self.ids['privateMedia']}/access"))['url']))).status_code==200
        self.results['scenarios']['expired_signed_url_recovery']={'status':'PASSED','mockScope':'timestamp enforcement; signature cryptography is not implemented by mock'}
        # Durable cleanup is committed before failed deletion, then resumed by the replacement.
        cleanup_media=await self.upload()
        cleanup_post=(await self.request('POST','/api/posts',status=201,json={
            'category':'opinion','content':'Synthetic cleanup obligation','mediaIds':[cleanup_media['id']]}))['post']['id']
        with psycopg.connect(self.stack.require_database()) as db:
            cleanup_key=db.execute('SELECT "objectKey" FROM "MediaAsset" WHERE id=%s',(cleanup_media['id'],)).fetchone()[0]
        storage._S3_FAIL_DELETE_PREFIX=cleanup_key.rsplit('.',1)[0]
        try: await self.request('DELETE',f'/api/posts/{cleanup_post}')
        finally: storage._S3_FAIL_DELETE_PREFIX=None
        with psycopg.connect(self.stack.require_database()) as db:
            metadata=db.execute('SELECT "variantsJson" FROM "MediaAsset" WHERE id=%s',(cleanup_media['id'],)).fetchone()[0]
            assert metadata['cleanupPending'] is True
        replacement,replacement_url=await self.start_backend('cleanup-replacement')
        await readiness(replacement_url)
        await self.cutover(active_id,replacement_url,name='cleanup_owner_replacement')
        active_id,active_url=replacement,replacement_url
        await self.request('POST','/api/media/cleanup',self.admin)
        await self.request('POST','/api/media/cleanup',self.admin)
        with psycopg.connect(self.stack.require_database()) as db:
            metadata=db.execute('SELECT "variantsJson" FROM "MediaAsset" WHERE id=%s',(cleanup_media['id'],)).fetchone()[0]
            assert metadata.get('cleanupPending') is not True
        self.results['scenarios']['durable_cleanup_retry']={'status':'PASSED','retries':2}
        # Owned database outage cannot migrate/reset data, and recovery restores readiness.
        before_outage=fingerprint(self.stack)
        await asyncio.to_thread(self.stack.stop,self.stack.db_id)
        try:
            await readiness(active_url,expected=503,deadline=15)
            response=await self.api.get(self.proxy.url+'/api/users/notifications',headers={'Authorization':'Bearer '+token(self.stack.jwt,'student-000')})
            assert response.status_code==503 and response.headers['X-DLink-Error-Code']=='DATABASE_UNAVAILABLE'
        finally:
            self.stack.assert_owner(self.stack.db_id);self.stack.command('start',self.stack.db_id)
        await readiness(active_url)
        assert before_outage==fingerprint(self.stack)
        self.results['scenarios']['owned_database_outage_recovery']={'status':'PASSED'}
        # Storage outage while resolving image metadata; no completed media row may be fabricated.
        reservation,_=await self.reserve(put=True)
        self.storage_server.available=False
        try:
            response=await self.api.post(self.proxy.url+f"/api/media/{reservation['mediaId']}/complete",headers={
                'Authorization':'Bearer '+token(self.stack.jwt,'student-000')})
            assert response.status_code==503 and response.headers['X-DLink-Error-Code']=='MEDIA_STORAGE_UNAVAILABLE'
        finally: self.storage_server.available=True
        await self.request('POST',f"/api/media/{reservation['mediaId']}/complete")
        self.results['scenarios']['storage_outage_pending_completion_recovery']={'status':'PASSED','outageHttpStatus':503,'errorCode':'MEDIA_STORAGE_UNAVAILABLE'}
        # Force a bounded Docker stop deadline while /complete waits on owned storage I/O.
        reservation,_=await self.reserve(put=True)
        self.storage_server.block_key=urlparse(reservation['uploadUrl']).path.split('/')[-1]
        self.storage_server.read_started.clear();self.storage_server.release_read.clear()
        operation=asyncio.create_task(self.api.post(self.proxy.url+f"/api/media/{reservation['mediaId']}/complete",
            headers={'Authorization':'Bearer '+self.tokens['student-000']}))
        assert await asyncio.to_thread(self.storage_server.read_started.wait,3)
        self.stack.assert_owner(active_id)
        await asyncio.to_thread(self.stack.command,'stop','--time','1',active_id)
        forced_exit=int(self.stack.command('inspect','--format','{{.State.ExitCode}}',active_id).stdout.strip())
        assert forced_exit==137, 'The intended forced-termination boundary was not reached.'
        self.storage_server.release_read.set();self.storage_server.block_key=None
        try: await operation
        except httpx.HTTPError: pass
        await self.proxy.fence()
        await self.stop_and_log(active_id,'interrupted-completion')
        recovered,recovered_url=await self.start_backend('after-interrupted-completion')
        await readiness(recovered_url)
        self.proxy.target=recovered_url;self.proxy.paused=False
        await self.request('POST',f"/api/media/{reservation['mediaId']}/complete")
        await self.request('POST',f"/api/media/{reservation['mediaId']}/complete")
        with psycopg.connect(self.stack.require_database()) as db:
            assert db.execute('SELECT count(*) FROM "MediaAsset" WHERE id=%s',(reservation['mediaId'],)).fetchone()[0]==1
        await self.verify_state()
        self.results['scenarios']['forced_shutdown_during_completion_recovery']={
            'status':'PASSED','exitCode':forced_exit,'phase':'download phase of real completion pipeline; CPU-decode interruption not claimed'}
        active_id,active_url=recovered,recovered_url
        return active_id,active_url

    async def verify_index_recovery(self):
        before=fingerprint(self.stack)
        names=['PostReaction_userId_createdAt_idx','Comment_authorId_createdAt_idx','Bookmark_postId_idx']
        with psycopg.connect(self.stack.require_database(),autocommit=True) as db:
            rows=db.execute('SELECT c.relname,i.indisvalid,pg_get_indexdef(i.indexrelid) FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid WHERE c.relname=ANY(%s)',(names,)).fetchall()
            assert len(rows)==3 and all(row[1] for row in rows)
            db.execute('DROP INDEX "Bookmark_postId_idx"')
        blocker=psycopg.connect(self.stack.require_database())
        blocker.execute('LOCK TABLE "Bookmark" IN ROW EXCLUSIVE MODE')
        ready=threading.Event();state={}
        def interrupted_build():
            try:
                with psycopg.connect(self.stack.require_database(),autocommit=True) as db:
                    state['pid']=db.info.backend_pid;ready.set()
                    db.execute('CREATE INDEX CONCURRENTLY "Bookmark_postId_idx" ON "Bookmark" ("postId")')
            except psycopg.errors.QueryCanceled: state['canceled']=True
        worker=threading.Thread(target=interrupted_build,daemon=True)
        worker.start()
        try:
            assert await asyncio.to_thread(ready.wait,5)
            invalid=False
            with psycopg.connect(self.stack.require_database(),autocommit=True) as db:
                for _ in range(50):
                    row=db.execute("SELECT i.indisvalid FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid WHERE c.relname='Bookmark_postId_idx'").fetchone()
                    if row is not None and row[0] is False: invalid=True;break
                    await asyncio.sleep(.05)
                assert invalid,'Real interrupted-index state was not reached.'
                db.execute('SELECT pg_cancel_backend(%s)',(state['pid'],))
                await asyncio.to_thread(worker.join,5)
                assert not worker.is_alive(), 'Owned index cancellation did not finish.'
        finally:
            blocker.rollback();blocker.close()
            await asyncio.to_thread(worker.join,5)
        assert state.get('canceled') is True
        command="from alembic import command; from alembic.config import Config; c=Config('alembic.ini'); command.stamp(c,'0016_chat_message_idempotency'); command.upgrade(c,'head')"
        await asyncio.to_thread(self.stack.run_image,self.image,command)
        with psycopg.connect(self.stack.require_database()) as db:
            valid=db.execute('SELECT c.relname,i.indisvalid FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid WHERE c.relname=ANY(%s)',(names,)).fetchall()
            assert len(valid)==3 and all(row[1] for row in valid)
            assert db.execute('SELECT version_num FROM alembic_version').fetchone()[0]=='0017_feed_performance_indexes'
        assert before==fingerprint(self.stack)
        self.results['scenarios']['0017_real_interrupted_index_recovery']={'status':'PASSED','indexDefinitions':[row[2] for row in rows]}

    async def limited_workloads(self,active_id):
        # Do not contaminate another actor's active benchmark or claim controlled timings.
        def utilization():
            result=self.stack.command('stats','--no-stream','--format','{{json .}}')
            rows=[json.loads(line) for line in result.stdout.splitlines() if line.strip()]
            return rows
        sample=await asyncio.to_thread(utilization)
        external=[{'name':row['Name'],'cpuPercent':float(row['CPUPerc'].strip('%'))}
                  for row in sample if not row['Name'].startswith('dlink-c3-')]
        if self.defer_performance or any(row['cpuPercent']>10 for row in external):
            self.results['performance'].append({'status':'BLOCKED','reason':'Unrelated active workload; no capacity measurement attempted.',
                                               'externalResourceSample':external})
            return active_id
        await self.stop_and_log(active_id,'before-limited-workloads')
        for students in (50,150,250):
            sample=await asyncio.to_thread(utilization)
            external=[{'name':row['Name'],'cpuPercent':float(row['CPUPerc'].strip('%'))}
                      for row in sample if not row['Name'].startswith('dlink-c3-')]
            if any(row['cpuPercent']>10 for row in external):
                self.results['performance'].append({'status':'BLOCKED','activeStudents':students,
                    'reason':'Unrelated workload active before this window.','externalResourceSample':external})
                break
            cid,url=await self.start_backend('workload-'+str(students))
            await readiness(url)
            self.proxy.target=url;self.proxy.paused=False
            ledger=DeliveryLedger(); accounting=RequestAccounting()
            recipients={room:{f'student-{i:03}' for i in range(students) if i%4==index}
                        for index,room in enumerate(self.rooms)}
            clients=[]
            for batch in range(0,students,20):
                clients.extend(await asyncio.gather(*[self.connect(f'student-{i:03}',self.rooms[i%4],ledger)
                    for i in range(batch,min(students,batch+20))]))
            assert len(clients)==students
            await asyncio.sleep(2)
            cpu=[];contention=[];started=time.monotonic();deadline=started+20
            async def sample_resources():
                nonlocal deadline
                while time.monotonic()<deadline:
                    observed=await asyncio.to_thread(utilization)
                    cpu.extend([row for row in observed
                                if row['Name'].startswith('dlink-c3-workload-')])
                    contention.extend({'name':row['Name'],'cpuPercent':float(row['CPUPerc'].strip('%'))}
                        for row in observed if not row['Name'].startswith('dlink-c3-') and float(row['CPUPerc'].strip('%'))>10)
                    if contention:
                        deadline=time.monotonic()
                        return
                    await asyncio.sleep(2)
            async def student(index):
                uid=f'student-{index:03}';room=self.rooms[index%4]
                generator=random.Random(students*1000+index);number=0
                while time.monotonic()<deadline:
                    await asyncio.sleep(generator.uniform(.5,1.5))
                    if time.monotonic()>=deadline: break
                    number+=1;choice=generator.random(); method='GET';body=None
                    if choice<.5: operation='for_you';path='/api/posts?filter=for-you&limit=20'
                    elif choice<.7: operation='notifications';path='/api/users/notifications'
                    elif choice<.9:
                        operation='chat_send';path=f'/api/communities/{room}/messages';method='POST'
                        tracking=f'c3load-{students}-{index}-{number}'
                        body={'text':tracking,'clientMessageId':tracking,'isAnonymous':index%2==0}
                    else: operation='latest';path='/api/posts?filter=latest&limit=20'
                    sent=accounting.begin()
                    if method=='POST': ledger.submit(tracking,room,recipients[room],started=sent)
                    try:
                        response=await self.api.request(method,self.proxy.url+path,
                            headers={'Authorization':'Bearer '+self.tokens[uid]},json=body)
                        accounting.finish(sent,operation,status=response.status_code,code=response.headers.get('X-DLink-Error-Code'))
                        if method=='POST' and response.status_code==201:
                            ledger.acknowledge(tracking,response.json()['id'])
                    except httpx.TimeoutException: accounting.finish(sent,operation,failure='client_timeout')
                    except httpx.HTTPError: accounting.finish(sent,operation,failure='connection_failure')
                    except asyncio.CancelledError:
                        accounting.finish(sent,operation,failure='cancelled_request');raise
            tasks=[asyncio.create_task(student(i)) for i in range(students)]
            monitor=asyncio.create_task(sample_resources())
            try:
                await asyncio.wait_for(asyncio.gather(*tasks),35)
                await monitor
                if contention:
                    self.results['performance'].append({'status':'BLOCKED','activeStudents':students,
                        'reason':'External workload began during window; timings discarded and further load stopped.',
                        'discardedWindowAttempts':accounting.attempted,'externalResourceSample':contention})
                    break
                await asyncio.sleep(3)
                with psycopg.connect(self.stack.require_database()) as db:
                    persisted=db.execute('SELECT id,text FROM "CommunityMessage" WHERE "clientMessageId" LIKE %s',
                                         (f'c3load-{students}-%',)).fetchall()
                for message_id,tracking in persisted:
                    if tracking in ledger.tracking: ledger.bind_persisted(tracking,message_id)
                result={'activeStudents':students,'authenticatedSockets':len(clients),'windowSeconds':20,
                        'requests':accounting.summary(),'realtime':ledger.summary(persisted=len(persisted)),
                        'resourceSamples':cpu,'externalBefore':external}
                self.results['performance'].append(result)
            finally:
                for task in tasks+[monitor]:
                    if not task.done(): task.cancel()
                await asyncio.gather(*tasks,monitor,return_exceptions=True)
                await asyncio.gather(*(client.disconnect() for client in clients),return_exceptions=True)
                await self.proxy.fence()
                await self.stop_and_log(cid,'workload-'+str(students))
        return None

    async def run(self):
        self.proxy=await HandoverProxy().start()
        self.api=httpx.AsyncClient(timeout=20,trust_env=False)
        try:
            migration="from alembic import command; from alembic.config import Config; command.upgrade(Config('alembic.ini'),'0016_chat_message_idempotency')"
            await asyncio.to_thread(self.stack.run_image,self.image,migration)
            cid_a,url_a=await self.start_backend('a-empty')
            self.results['readiness_0016_ms']=await readiness(url_a)
            with psycopg.connect(self.stack.require_database()) as db:
                assert db.execute('SELECT count(*) FROM "User"').fetchone()[0]==0
                assert db.execute('SELECT version_num FROM alembic_version').fetchone()[0]=='0016_chat_message_idempotency'
            await self.provision_and_seed()
            self.proxy.target=url_a;self.proxy.paused=False
            await self.request('GET','/api/posts?filter=for-you&limit=20')
            await self.request('GET','/api/users/notifications')
            self.results['scenarios']['authenticated_operation_on_0016']={'status':'PASSED'}
            await self.proxy.fence()
            await self.stop_and_log(cid_a,'empty-database-startup')
            await asyncio.to_thread(self.stack.run_image,self.image,"from alembic import command; from alembic.config import Config; command.upgrade(Config('alembic.ini'),'head')")
            cid_a,url_a=await self.start_backend('a')
            self.results['readiness_a_ms']=await readiness(url_a)
            self.proxy.target=url_a;self.proxy.paused=False
            await self.create_dataset()
            await self.realtime_contracts()
            await self.verify_state()
            await self.verify_index_recovery()
            self.results['pre_cutover']=fingerprint(self.stack)
            ledger=DeliveryLedger()
            clients=[await self.connect(uid,self.rooms[0],ledger) for uid in ('student-000','student-004')]
            other_room=await self.connect('student-001',self.rooms[1],ledger)
            outsider=await self.connect('outsider',ledger=ledger)
            tracking='c3-correct-event'
            ledger.submit(tracking,self.rooms[0],{'student-000','student-004'})
            ack=await self.request('POST',f'/api/communities/{self.rooms[0]}/messages',status=201,
                json={'text':tracking,'isAnonymous':True,'clientMessageId':tracking})
            ledger.acknowledge(tracking,ack['id'])
            await asyncio.sleep(.5)
            delivery=ledger.summary(persisted=1)
            assert delivery['actual_deliveries']==2 and delivery['unauthorized_deliveries']==0 and delivery['missing_deliveries']==0
            self.results['realtime']=delivery
            assert (await other_room.call('community:join',self.rooms[0],timeout=5))['ok'] is False
            for client in clients+[other_room,outsider]: await client.disconnect()
            # Lose an HTTP acknowledgement after the server committed, then retry after replacement.
            self.proxy.drop_chat_response=True
            try:
                await self.request('POST',f'/api/communities/{self.rooms[0]}/messages',status=201,
                    json={'text':'Synthetic ambiguous acknowledgement','clientMessageId':'c3-ambiguous'})
            except httpx.HTTPError: pass
            with psycopg.connect(self.stack.require_database()) as db:
                ambiguous=db.execute('SELECT id FROM "CommunityMessage" WHERE "clientMessageId"=%s',('c3-ambiguous',)).fetchone()[0]
            cid_b,url_b=await self.start_backend('b')
            self.results['readiness_b_ms']=await readiness(url_b)
            await self.cutover(cid_a,url_b,name='a_to_b')
            retried=await self.request('POST',f'/api/communities/{self.rooms[0]}/messages',status=201,
                json={'text':'Synthetic ambiguous acknowledgement','clientMessageId':'c3-ambiguous'})
            assert retried['id']==ambiguous and retried['deduplicated'] is True
            for reservation,put_done in ((self.pending_before_put,False),(self.pending_after_put,True)):
                if not put_done:
                    assert (await self.api.put(self.local_media_url(reservation['uploadUrl']),content=self.pending_bytes,
                        headers=reservation.get('requiredHeaders',{}))).status_code==200
                completed=await self.request('POST',f"/api/media/{reservation['mediaId']}/complete")
                repeated=await self.request('POST',f"/api/media/{reservation['mediaId']}/complete")
                assert completed['media']['id']==repeated['media']['id']==reservation['mediaId']
            self.ids['postOnB']=(await self.request('POST','/api/posts',status=201,json={'category':'opinion','content':'Synthetic write through replacement'}))['post']['id']
            await self.request('POST',f"/api/posts/{self.ids['postOnB']}/comments",'student-004',status=201,json={'content':'Synthetic replacement comment'})
            await self.request('POST',f"/api/posts/{self.ids['postOnB']}/react",'student-004',json={'type':'like'})
            await self.request('POST',f"/api/communities/{self.ids['publicRoom']}/join",'student-004')
            await self.request('POST','/api/admin/pink-slips',self.admin,status=201,
                json={'userId':'student-000','reason':'Synthetic notification written through replacement B'})
            notices=(await self.request('GET','/api/users/notifications'))['notifications']
            assert any(notice['createdAt'] for notice in notices)
            with psycopg.connect(self.stack.require_database()) as db:
                assert db.execute('SELECT count(*) FROM "PostReaction" WHERE "postId"=%s',(self.ids['postOnB'],)).fetchone()[0]==1
                assert db.execute('SELECT count(*) FROM "CommunityMember" WHERE "userId"=%s AND "communityId"=%s',('student-004',self.ids['publicRoom'])).fetchone()[0]==1
                assert db.execute('SELECT count(*) FROM "Notification" WHERE "userId"=%s',('student-000',)).fetchone()[0]>1
            await self.request('POST',f'/api/communities/{self.rooms[0]}/messages',status=201,json={'text':'Synthetic B message','clientMessageId':'c3-on-backend-b'})
            await self.request('PATCH','/api/users/me',json={'bio':'Synthetic preference survives rollback'})
            await self.upload()
            cid_a2,url_a2=await self.start_backend('a-restored')
            await readiness(url_a2)
            await self.cutover(cid_b,url_a2,name='b_to_a_same_image')
            assert (await self.request('GET',f"/api/posts/{self.ids['postOnB']}"))['post']['id']==self.ids['postOnB']
            cid_a2,url_a2=await self.failure_checks(cid_a2,url_a2)
            self.results['final_integrity']=fingerprint(self.stack)
            cid_a2=await self.limited_workloads(cid_a2)
            if cid_a2 is not None: await self.stop_and_log(cid_a2,'final-backend')
            self.results['image']=self.image
            return cid_a2,url_a2
        finally:
            await self.api.aclose()
            await self.proxy.close()
            self.storage_server.shutdown();self.storage_server.server_close()
            (self.report/'rehearsal.json').write_text(json.dumps(self.results,indent=2))


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--report-directory',required=True)
    parser.add_argument('--defer-performance',action='store_true',help='Defer load when shared-host availability cannot be guaranteed.')
    args=parser.parse_args()
    report=Path(args.report_directory).resolve()
    if not report.is_relative_to(Path(tempfile.gettempdir()).resolve()) or report.exists():
        raise RuntimeError('A fresh external temporary report directory is required.')
    report.mkdir(parents=True)
    source=snapshot(report/'snapshot')
    context=subprocess.run(['docker','context','inspect','--format','{{.Endpoints.docker.Host}}'],
        env=clean_environment(),capture_output=True,text=True,check=True).stdout.strip()
    if not context.startswith(('npipe:////./pipe/','unix:///')):
        raise RuntimeError('Refusing a non-local Docker daemon.')
    image='dlink-final05c3:verified-'+report.name[-12:].lower()
    build=subprocess.run(['docker','build','--progress','plain','--file',str(source/'backend/Dockerfile'),
        '--tag',image,str(source/'backend')],env=clean_environment(),capture_output=True,text=True)
    (report/'production-build.log').write_text(build.stdout+'\n'+build.stderr)
    if build.returncode: raise RuntimeError('Actual production Dockerfile build failed; see private local log.')
    inspected=subprocess.run(['docker','image','inspect','--format','{{.Id}}',image],capture_output=True,text=True,check=True)
    image_id=inspected.stdout.strip()
    (report/'image.json').write_text(json.dumps({'tag':image,'imageId':image_id,
        'dockerfileSha256':hashlib.sha256((source/'backend/Dockerfile').read_bytes()).hexdigest()}))
    with OwnedStack(report) as stack:
        rehearsal=Rehearsal(stack,image_id,report,defer_performance=args.defer_performance)
        try:
            asyncio.run(rehearsal.run())
        except BaseException:
            # Save sanitized failure diagnostics before the ownership context removes containers.
            for cid in stack.containers:
                stack.assert_owner(cid)
                captured=stack.command('logs',cid,check=False)
                output=captured.stdout+captured.stderr
                for sensitive in (stack.password,stack.jwt,PASSWORD,PERMANENT_PASSWORD,'synthetic-storage-secret'):
                    output=output.replace(sensitive,'[REDACTED]')
                (report/('failure-'+cid[:12]+'.log')).write_text(output)
            raise
    print(json.dumps({'status':'passed','report':str(report),'imageId':image_id}))


if __name__=='__main__': main()
