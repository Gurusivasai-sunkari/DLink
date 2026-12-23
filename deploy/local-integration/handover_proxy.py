"""Temporary loopback HTTP/WebSocket router. Maintenance fences both HTTP and existing sockets."""
import asyncio
from aiohttp import ClientError, ClientSession, WSMsgType, web


class HandoverProxy:
    def __init__(self):
        self.target=None
        self.paused=True
        self.active_http=0
        self.websockets=set()
        self.drop_chat_response=False

    async def start(self):
        self.session=ClientSession()
        app=web.Application(client_max_size=20*1024*1024)
        app.router.add_route('*','/{tail:.*}',self.handle)
        self.runner=web.AppRunner(app,access_log=None)
        await self.runner.setup()
        site=web.TCPSite(self.runner,'127.0.0.1',0)
        await site.start()
        self.port=site._server.sockets[0].getsockname()[1]
        if self.port in (4000,5173): raise RuntimeError('Reserved local port allocated.')
        self.url=f'http://127.0.0.1:{self.port}'
        return self

    async def fence(self):
        self.paused=True
        deadline=asyncio.get_running_loop().time()+15
        while self.active_http:
            if asyncio.get_running_loop().time()>deadline: raise RuntimeError('HTTP drain deadline exceeded.')
            await asyncio.sleep(.01)
        for websocket in list(self.websockets): await websocket.close()

    async def close(self):
        await self.fence()
        await self.session.close()
        await self.runner.cleanup()

    async def handle(self,request):
        if self.paused or self.target is None:
            return web.json_response({'error':'Synthetic maintenance fence'},status=503)
        target=self.target+str(request.rel_url)
        excluded={'host','connection','content-length','transfer-encoding','x-forwarded-for','forwarded','x-real-ip'}
        headers={k:v for k,v in request.headers.items() if k.lower() not in excluded}
        headers['X-Forwarded-For']=request.remote
        if request.headers.get('Upgrade','').lower()=='websocket':
            outgoing=web.WebSocketResponse()
            try:
                async with self.session.ws_connect(target,headers={k:v for k,v in headers.items() if k.lower() not in {
                    'upgrade','sec-websocket-key','sec-websocket-version','sec-websocket-extensions'}}) as upstream:
                    await outgoing.prepare(request)
                    self.websockets.add(outgoing)
                    async def pipe(source,destination):
                        async for msg in source:
                            if msg.type==WSMsgType.TEXT: await destination.send_str(msg.data)
                            elif msg.type==WSMsgType.BINARY: await destination.send_bytes(msg.data)
                    tasks=[asyncio.create_task(pipe(outgoing,upstream)),asyncio.create_task(pipe(upstream,outgoing))]
                    _,pending=await asyncio.wait(tasks,return_when=asyncio.FIRST_COMPLETED)
                    for task in pending: task.cancel()
                    await asyncio.gather(*tasks,return_exceptions=True)
            finally:
                self.websockets.discard(outgoing)
            return outgoing
        self.active_http+=1
        try:
            async with self.session.request(request.method,target,headers=headers,data=await request.read(),allow_redirects=False) as response:
                body=await response.read()
                if self.drop_chat_response and request.method=='POST' and request.path.endswith('/messages'):
                    self.drop_chat_response=False
                    request.transport.close()
                    return web.Response(status=503)
                return web.Response(status=response.status,body=body,headers={k:v for k,v in response.headers.items()
                    if k.lower() not in {'content-length','transfer-encoding','connection','content-encoding'}})
        except (ClientError, OSError, asyncio.TimeoutError):
            return web.json_response({'error':'Owned upstream unavailable'},status=503)
        finally:
            self.active_http-=1
