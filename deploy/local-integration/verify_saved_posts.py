"""Saved Posts PG18/HTTP/Socket.IO rehearsal. Only a fresh, owned local Docker database.

Run with the checkout's installed Python against an environment-file-free source snapshot:
  python verify_saved_posts.py --source-root <TEMP snapshot> --report-directory <fresh TEMP directory>
No production URL arguments, browser, new dependencies, storage writes or developer ports.
"""
from __future__ import annotations
import argparse
import asyncio
import contextvars
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import socket
import statistics
import subprocess
import sys
import tempfile
import time

from isolated_validation import clean_environment
from owned_stack import OwnedStack


def percentile(values, fraction):
    return sorted(values)[min(len(values)-1, int((len(values)-1)*fraction))]


def worker(report):
    import uvicorn
    from sqlalchemy import event
    from app.database.session import get_engine
    from app.main import app, fastapi_app
    from app.api.routes import posts
    metric = contextvars.ContextVar('saved_measurement', default=None)
    engine = get_engine()
    @event.listens_for(engine, 'before_cursor_execute')
    def before(conn, cursor, statement, parameters, context, many):
        context.saved_started = time.perf_counter()
    @event.listens_for(engine, 'after_cursor_execute')
    def after(conn, cursor, statement, parameters, context, many):
        value = metric.get()
        if value is not None:
            value['sqlCount'] += 1
            value['sqlMs'] += (time.perf_counter()-context.saved_started)*1000
    @event.listens_for(engine, 'checkout')
    def checkout(connection, record, proxy):
        record.info['saved_checkout'] = time.perf_counter()
        value=metric.get()
        if value is not None:value['checkouts']+=1
    @event.listens_for(engine, 'checkin')
    def checkin(connection, record):
        value = metric.get()
        if value is not None:
            value['checkins']+=1
            value['holdMs'] += (time.perf_counter()-record.info.pop('saved_checkout',time.perf_counter()))*1000
    hydrate = posts._saved_bookmark_items
    def timed(*args, **kwargs):
        started=time.perf_counter()
        try:return hydrate(*args, **kwargs)
        finally:
            value=metric.get()
            if value is not None:value['hydrationMs']+=(time.perf_counter()-started)*1000
    posts._saved_bookmark_items=timed
    class Measurements:
        def __init__(self, app):self.app=app
        async def __call__(self, scope, receive, send):
            if scope['type']!='http':return await self.app(scope,receive,send)
            value={'path':scope['path'],'sqlCount':0,'sqlMs':0.,'holdMs':0.,'hydrationMs':0.,'checkouts':0,'checkins':0}
            token=metric.set(value)
            async def measured_send(message):
                if message['type']=='http.response.start':value['status']=message['status']
                await send(message)
            try:await self.app(scope,receive,measured_send)
            finally:
                value['checkedOut']=engine.pool.checkedout()
                with (report/'requests.jsonl').open('a',encoding='utf-8') as stream:stream.write(json.dumps(value)+'\n')
                metric.reset(token)
    fastapi_app.add_middleware(Measurements)
    bound=socket.socket(socket.AF_INET,socket.SOCK_STREAM);bound.bind(('127.0.0.1',0))
    assert bound.getsockname()[1] not in (4000,5173)
    (report/'port.txt').write_text(str(bound.getsockname()[1]))
    uvicorn.Server(uvicorn.Config(app,host='127.0.0.1',port=0,log_level='warning')).run(sockets=[bound])


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source-root',required=True)
    parser.add_argument('--report-directory',required=True)
    parser.add_argument('--worker',action='store_true',help=argparse.SUPPRESS)
    args=parser.parse_args()
    source=Path(args.source_root).resolve();report=Path(args.report_directory).resolve();temporary=Path(tempfile.gettempdir()).resolve()
    if not source.is_relative_to(temporary) or not (source/'backend/app/main.py').is_file():
        raise RuntimeError('Use an environment-file-free source snapshot under TEMP.')
    if list((source/'backend').glob('.env*')):raise RuntimeError('Snapshot contains environment files.')
    sys.path.insert(0,str(source/'backend'))
    if args.worker:return worker(report)
    if report.exists() or not report.is_relative_to(temporary):raise RuntimeError('Use a fresh TEMP report directory.')
    report.mkdir(parents=True)
    results={'status':'RUNNING','localOnly':True,'datasets':[]}
    process=None;log=None
    try:
      with OwnedStack(report) as stack:
        database=stack.require_database()
        env=clean_environment();env.update(DATABASE_URL=database,JWT_SECRET=stack.jwt,PYTHONPATH=str(source/'backend'),DB_POOL_SIZE='3',DB_MAX_OVERFLOW='5')
        os.environ.clear();os.environ.update(env)
        from sqlalchemy import create_engine, text
        from sqlalchemy.orm import sessionmaker
        from app.database.session import Base, normalize_postgres_url
        from app.models import Bookmark, ModerationStatus, Post, User, UserRole
        from app.security.jwt import sign_auth_token, AuthPayload
        from app.services.saved_posts import published_visible
        engine=create_engine(normalize_postgres_url(database));Base.metadata.create_all(engine);factory=sessionmaker(engine)
        with factory() as db:
            users=[User(id='saved-'+str(n),displayName='Synthetic '+str(n),email=str(n)+'@saved.synthetic.invalid',handle='@saved'+str(n),role=UserRole.STUDENT,onboardingCompleted=True,mustChangePassword=False) for n in (20,100,500,1000,5000)]
            users += [User(id='outsider',displayName='Synthetic outsider',email='outsider@saved.synthetic.invalid',handle='@outsider',role=UserRole.STUDENT,onboardingCompleted=True)]
            db.add_all(users);db.commit()
            for count in (20,100,500,1000,5000):
                db.add_all([Post(id=f'p{count}-{i}',authorId='outsider',category='opinion',content='Synthetic saved content '+str(i),moderationStatus=ModerationStatus.PUBLISHED,createdAt=datetime(2024,1,1,tzinfo=timezone.utc)) for i in range(count)])
                db.flush()
                db.add_all([Bookmark(id=f'b{count}-{i:05}',userId='saved-'+str(count),postId=f'p{count}-{i}',createdAt=datetime(2025,1,1,tzinfo=timezone.utc)+timedelta(seconds=i//3)) for i in range(count)])
                db.commit()
            db.add(Post(id='socket-post',authorId='outsider',category='opinion',content='Synthetic socket post',moderationStatus=ModerationStatus.PUBLISHED));db.commit()
            db.execute(text('ANALYZE'));db.commit()
        plans={}
        with factory() as db:
            for count in (20,100,500,1000,5000):
                auth=AuthPayload(user_id='saved-'+str(count),role=UserRole.STUDENT)
                q=db.query(Bookmark.id,Bookmark.createdAt,Bookmark.postId).join(Post,Post.id==Bookmark.postId).filter(Bookmark.userId==auth.user_id,published_visible(auth)).order_by(Bookmark.createdAt.desc(),Bookmark.id.desc()).limit(21)
                sql=str(q.statement.compile(engine,compile_kwargs={'literal_binds':True}))
                plans[str(count)]=db.execute(text('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) '+sql)).scalar()
        (report/'plans.json').write_text(json.dumps(plans,indent=2,default=str))
        log=(report/'server.log').open('w',encoding='utf-8')
        process=subprocess.Popen([sys.executable,str(Path(__file__).resolve()),'--source-root',str(source),'--report-directory',str(report),'--worker'],cwd=source/'backend',env=env,stdout=log,stderr=subprocess.STDOUT)
        import httpx
        deadline=time.monotonic()+60
        while not (report/'port.txt').exists() and process.poll() is None and time.monotonic()<deadline:time.sleep(.05)
        assert (report/'port.txt').exists(),'Owned server did not bind.'
        port=int((report/'port.txt').read_text());assert port not in (4000,5173);base=f'http://127.0.0.1:{port}'
        http=httpx.Client(base_url=base,timeout=20)
        while time.monotonic()<deadline:
            try:
                if http.get('/api/health/ready').status_code==200:break
            except httpx.TransportError:pass
            time.sleep(.1)
        else:raise AssertionError('Owned server did not become ready.')
        def headers(user):return {'Authorization':'Bearer '+sign_auth_token(user,UserRole.STUDENT)}
        for count in (20,100,500,1000,5000):
            timings=[];sizes=[];lengths=[]
            for _ in range(12):
                start=time.perf_counter();response=http.get('/api/posts/bookmarks/me',params={'pagination':'cursor','limit':20},headers=headers('saved-'+str(count)))
                timings.append((time.perf_counter()-start)*1000);assert response.status_code==200,(count,response.status_code)
                sizes.append(len(response.content));lengths.append(len(response.json()['items']))
            assert lengths==[20]*12
            walked=[];cursor=None;pages=0
            while True:
                params={'pagination':'cursor','limit':50}
                if cursor:params['cursor']=cursor
                response=http.get('/api/posts/bookmarks/me',params=params,headers=headers('saved-'+str(count)));assert response.status_code==200
                data=response.json();walked.extend(item['id'] for item in data['items']);pages+=1
                if not data['hasMore']:break
                assert data['nextCursor'] and data['nextCursor']!=cursor;cursor=data['nextCursor'];assert pages<=101
            assert len(walked)==len(set(walked))==count
            results['datasets'].append({'bookmarks':count,'pageSize':20,'samples':12,'httpP50Ms':statistics.median(timings),'httpP95Ms':percentile(timings,.95),'responseBytes':sizes,'completeWalkRows':len(walked),'completeWalkPages':pages})
        budgets=[]
        for limit in (1,10,20,50):
            response=http.get('/api/posts/bookmarks/me',params={'pagination':'cursor','limit':limit},headers=headers('saved-5000'));assert response.status_code==200
            budgets.append({'pageSize':limit,'returned':len(response.json()['items'])})
        results['queryBudgets']=budgets
        async def sockets():
            import socketio
            clients=[socketio.AsyncClient(reconnection=False) for _ in range(3)];received=[[],[],[]]
            for i,client in enumerate(clients):
                async def handler(payload,index=i):received[index].append(payload)
                client.on('bookmark:updated',handler)
            try:
                for i,client in enumerate(clients):await client.connect(base,auth={'token':sign_auth_token('saved-20' if i<2 else 'outsider',UserRole.STUDENT)},wait_timeout=10)
                async with httpx.AsyncClient(base_url=base,timeout=10) as live:
                    acknowledgements=[]
                    for expected in (True,False):
                        response=await live.post('/api/posts/socket-post/bookmark',headers=headers('saved-20'));assert response.status_code==200,response.text
                        ack=response.json();assert ack['bookmarked'] is expected;acknowledgements.append(ack)
                        state=await live.get('/api/posts/bookmarks/me/state',params={'postId':'socket-post'},headers=headers('saved-20'));assert state.json()['bookmarked'] is expected
                        deadline=time.monotonic()+5
                        while (len(received[0])<len(acknowledgements) or len(received[1])<len(acknowledgements)) and time.monotonic()<deadline:await asyncio.sleep(.02)
                    await asyncio.sleep(.15)
                    assert [len(x) for x in received]==[2,2,0], [len(x) for x in received]
                    for events in received[:2]:
                        assert [value['eventId'] for value in events]==[value['eventId'] for value in acknowledgements]
                        assert [value['bookmarked'] for value in events]==[True,False]
                        assert all(set(value)<= {'eventId','postId','bookmarked'} for value in events)
                return {'clients':3,'sameUserClients':2,'expectedDeliveries':4,'actualDeliveries':4,'outsiderDeliveries':0,'duplicateDeliveries':0,'afterCommitStateReads':2}
            finally:
                for client in clients:
                    if client.connected:await client.disconnect()
        results['socket']=asyncio.run(sockets())
        http.close();engine.dispose()
        process.terminate();process.wait(timeout=20);process=None;log.close();log=None
        rows=[json.loads(line) for line in (report/'requests.jsonl').read_text().splitlines()]
        pages=[row for row in rows if row['path']=='/api/posts/bookmarks/me']
        assert all(row['checkouts']==row['checkins'] for row in pages),'A request did not release its own checked-out connections.'
        assert max(row['sqlCount'] for row in pages)<=12
        results['pageMetrics']={'samples':len(pages),'sqlCounts':sorted(set(row['sqlCount'] for row in pages)),'maxHoldMs':max(row['holdMs'] for row in pages),'maxHydrationMs':max(row['hydrationMs'] for row in pages),'allConnectionsReleased':True}
        results['status']='PASS'
    finally:
        if process is not None:
            process.terminate()
            try:process.wait(timeout=20)
            except subprocess.TimeoutExpired:process.kill();process.wait(timeout=10)
        if log:log.close()
        (report/'result.json').write_text(json.dumps(results,indent=2))
    print(json.dumps(results,indent=2))


if __name__=='__main__':main()
