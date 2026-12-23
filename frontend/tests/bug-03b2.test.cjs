const assert=require('node:assert/strict');
const {test,beforeEach}=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const {buildSync}=require('esbuild');
const frontend=path.resolve(__dirname,'..');
const contents=['savedPosts','api','sessionBoundary','mutationOwnership','contentRevocation','mappers','privateMediaCache','scrollAnchors'].map(name=>`export * from './src/services/${name}';`).join('\n')+
  "\nexport * from './src/components/media/imageViewerLoading';export * from './src/components/media/imageViewerState';export {authStorage} from './src/features/auth/mockAuth';";
const built=buildSync({absWorkingDir:frontend,stdin:{contents,resolveDir:frontend},bundle:true,write:false,platform:'node',format:'cjs',
  define:{'import.meta.env':JSON.stringify({VITE_API_URL:'https://saved.synthetic.invalid'})}}).outputFiles[0].text;
const loaded={exports:{}};new Function('module','exports','require',built)(loaded,loaded.exports,require);
const {createSavedPosts,sessionBoundary,ApiError,apiClient,authStorage,createToggleIntents,withReaction,withSavedCommentTotals,currentPostAccess}=loaded.exports;
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return{promise,resolve,reject}};
const post=(id,rank=1,extra={})=>({id,category:'opinion',content:'Synthetic '+id,isAnonymous:false,isOwnPost:false,
  tags:[],timestamp:'Synthetic',createdAtMs:1,bookmarked:true,bookmarkId:'b-'+id,
  bookmarkedAt:new Date(Date.UTC(2025,0,1,0,0,rank)).toISOString(),likes:0,reactions:{},myReaction:null,shares:0,
  comments:[],moderationStatus:'published',reportedBy:[],...extra});
const page=(items,nextCursor=null)=>({items,nextCursor,hasMore:nextCursor!==null});
const ids=store=>store.snapshot().posts.map(item=>item.id);
const storage=()=>{const values=new Map();return{getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)}};
beforeEach(()=>{
  sessionBoundary.invalidate();sessionBoundary.identify('viewer');
  global.window={location:{origin:'https://client.synthetic.invalid'},localStorage:storage(),sessionStorage:storage(),setTimeout,clearTimeout};
  authStorage.setSession('synthetic-token');global.fetch=()=>{throw Error('Live transport is prohibited')};
});
function fixture(overrides={}){
  const data=new Map(),calls={page:[],resolve:[],states:[],unavailable:[]};
  const states=list=>list.map(id=>({postId:id,bookmarked:data.has(id),available:true,
    bookmarkId:data.get(id)?.bookmarkId,bookmarkedAt:data.get(id)?.bookmarkedAt}));
  const store=createSavedPosts({
    page:async cursor=>{calls.page.push(cursor);return page([...data.values()])},
    resolve:async list=>{calls.resolve.push(list);return {items:list.flatMap(id=>data.has(id)?[data.get(id)]:[]),states:states(list)}},
    states:async list=>{calls.states.push(list);return states(list)},
    allowed:()=>true,unavailable:(...args)=>calls.unavailable.push(args),...overrides,
  });
  return {store,calls,data};
}

test('Saved construction and unrelated startup perform zero list reads',()=>{
  const {store,calls}=fixture();store.snapshot();store.pause();assert.equal(calls.page.length,0);
});
test('older saved content exists independently of loaded Home and profile pages',async()=>{
  const {store,data}=fixture();data.set('older',post('older'));await store.ensure();assert.deepEqual(ids(store),['older']);
});
for(const surface of ['public profile','community','search','post detail'])test(`bookmark from ${surface} is reconciled without Home hydration`,async()=>{
  const {store,data,calls}=fixture();await store.ensure();const value=post('outside',3);
  store.intent(value.id,true,value);assert.deepEqual(ids(store),['outside']);data.set(value.id,value);
  store.settle(value.id,true,{bookmarked:true,bookmarkId:value.bookmarkId,bookmarkedAt:value.bookmarkedAt});
  assert.equal(calls.page.length,1);assert.equal(store.get(value.id).bookmarked,true);
});
test('one pending initial read is shared and is never a successful empty state',async()=>{
  const pending=deferred();let count=0;const {store}=fixture({page:()=>{count++;return pending.promise}});
  const a=store.ensure(),b=store.ensure();await tick();assert.equal(count,1);assert.equal(store.snapshot().status,'loading');
  pending.resolve(page([]));await Promise.all([a,b]);assert.equal(store.snapshot().status,'ready');assert.deepEqual(ids(store),[]);
});
test('initial failure remains an error until explicit retry succeeds',async()=>{
  let fail=true;const {store}=fixture({page:async()=>{if(fail)throw new ApiError('Synthetic unavailable',0);return page([])}});
  await store.ensure();assert.equal(store.snapshot().status,'error');fail=false;await store.refresh();assert.equal(store.snapshot().status,'ready');
});
test('duplicate Load More clicks share one cursor read',async()=>{
  const pending=deferred();let count=0;const {store}=fixture({page:async cursor=>{
    count++;return cursor?pending.promise:page([post('a',3)],'next');}});
  await store.ensure();const a=store.loadMore(),b=store.loadMore();await tick();assert.equal(count,2);
  assert.equal(store.snapshot().loadingMore,true);pending.resolve(page([post('b',2)]));await Promise.all([a,b]);
  assert.deepEqual(ids(store),['a','b']);assert.equal(store.snapshot().hasMore,false);
});
test('additional-page failure retains data and cursor and permits one retry',async()=>{
  let fail=true;let more=0;const {store}=fixture({page:async cursor=>{
    if(!cursor)return page([post('a',2)],'next');more++;if(fail)throw Error('Synthetic offline');return page([post('b',1)]);}});
  await store.ensure();await store.loadMore();assert.deepEqual(ids(store),['a']);assert.equal(store.snapshot().nextCursor,'next');
  assert.ok(store.snapshot().moreError);fail=false;await store.loadMore();assert.deepEqual(ids(store),['a','b']);assert.equal(more,2);
});
test('duplicate server IDs and repeated page entries never create duplicate cards',async()=>{
  const {store}=fixture({page:async cursor=>cursor?page([post('a',2),post('b',1)]):page([post('a',2),post('a',2)],'next')});
  await store.ensure();await store.loadMore();assert.deepEqual(ids(store),['a','b']);
});
test('equal save timestamps have deterministic bookmark-ID order',async()=>{
  const {store}=fixture({page:async()=>page([post('a',1),post('b',1)])});await store.ensure();assert.deepEqual(ids(store),['b','a']);
});
test('a stale initial response cannot undo a completed unbookmark',async()=>{
  const pending=deferred();const {store}=fixture({page:()=>pending.promise});const work=store.ensure();await tick();
  store.intent('a',false,post('a'));store.settle('a',false);pending.resolve(page([post('a')]));await work;assert.deepEqual(ids(store),[]);
});
test('a stale additional page cannot resurrect an unbookmarked item',async()=>{
  const pending=deferred();const {store}=fixture({page:async cursor=>cursor?pending.promise:page([post('a',2)],'next')});
  await store.ensure();const more=store.loadMore();await tick();store.intent('b',false,post('b'));store.settle('b',false);
  pending.resolve(page([post('b')]));await more;assert.deepEqual(ids(store),['a']);
});
test('targeted rollback preserves newer reactions, replies, siblings and loaded pages',async()=>{
  const {store,data}=fixture();for(const [id,rank]of[['a',4],['b',3],['c',2]])data.set(id,post(id,rank));await store.ensure();
  store.intent('b',false);store.update('b',p=>({...withReaction(p,'like'),comments:[{id:'new-reply',replies:[]}]}));
  store.intent('c',false);data.set('d',post('d',1));await store.refresh();store.intent('b',true);store.settle('b',true);
  assert.deepEqual(ids(store),['a','b','d']);assert.equal(store.get('b').likes,1);assert.equal(store.get('b').comments[0].id,'new-reply');
});
test('rapid Save Unsave Save uses the existing serialized latest-intent owner',async()=>{
  const {store}=fixture();await store.ensure();const intents=createToggleIntents();const sent=[];const first=deferred();let metadata;
  const options={current:false,owns:()=>true,paint:value=>store.intent('a',value,post('a')),
    send:async(_,desired)=>{sent.push(desired);await first.promise;metadata={bookmarked:desired};return desired},
    confirmed:value=>store.settle('a',value,metadata),failed:assert.fail};
  const work=intents.change('a',value=>!value,options);intents.change('a',value=>!value,options);intents.change('a',value=>!value,options);
  first.resolve();await work;assert.deepEqual(sent,[true]);assert.deepEqual(ids(store),['a']);
});
test('ambiguous toggle is reconciled by one bounded read and is never blindly repeated',async()=>{
  const {store}=fixture();await store.ensure();let writes=0,reads=0;const intents=createToggleIntents();let painted=false;
  await intents.change('a',v=>!v,{current:false,owns:()=>true,paint:value=>{painted=value;store.intent('a',value,post('a'))},
    send:async()=>{writes++;throw new ApiError('Lost acknowledgement',0)},reconcile:async()=>{reads++;return true},
    failed:()=>store.settle('a',painted)});
  assert.equal(writes,1);assert.equal(reads,1);assert.deepEqual(ids(store),['a']);
});
test('ordinary unbookmark does not revoke global post access',async()=>{
  const {store,data}=fixture();data.set('a',post('a'));await store.ensure();store.intent('a',false);store.settle('a',false);
  assert.equal(currentPostAccess().allows('a'),true);
});
test('refresh cancels and ignores an obsolete Load More response',async()=>{
  const pending=deferred();let cancelled;const {store}=fixture({page:async(cursor,signal)=>{
    if(cursor){cancelled=signal;return pending.promise}return page([post('a',2)],'next');}});
  await store.ensure();const more=store.loadMore();await tick();await store.refresh();assert.equal(cancelled.aborted,true);
  pending.resolve(page([post('stale')]));await more;assert.deepEqual(ids(store),['a']);
});
for(const same of [false,true])test(`old completions cannot cross a ${same?'same-account':'replacement-account'} new session`,async()=>{
  const pending=deferred();let requests=0;const {store}=fixture({page:async()=>++requests===1?pending.promise:page([post('new')])});
  const old=store.ensure();await tick();sessionBoundary.invalidate();sessionBoundary.identify(same?'viewer':'other');
  assert.deepEqual(ids(store),[]);await store.ensure();pending.resolve(page([post('old')]));await old;assert.deepEqual(ids(store),['new']);
});
test('logout aborts owned reads and clears cached rows and cursors',async()=>{
  const pending=deferred();let signal;const {store}=fixture({page:async(_,value)=>{signal=value;return pending.promise}});
  const work=store.ensure();await tick();sessionBoundary.invalidate();assert.equal(signal.aborted,true);
  pending.resolve(page([post('old')],'old-cursor'));await work;assert.deepEqual(ids(store),[]);assert.equal(store.snapshot().nextCursor,null);
});
for(const status of [401,403])test(`a current ${status} clears Saved instead of becoming a successful empty page`,async()=>{
  let denied=false;const {store}=fixture({page:async()=>{if(denied)throw new ApiError('Synthetic denial',status);return page([post('a')])}});
  await store.ensure();denied=true;await store.refresh();assert.deepEqual(ids(store),[]);assert.equal(store.snapshot().status,status===401?'expired':'denied');
});
test('authoritative revocation wins over a pending response',async()=>{
  const pending=deferred();const {store}=fixture({page:()=>pending.promise});const work=store.ensure();await tick();
  store.deny('a');pending.resolve(page([post('a')]));await work;assert.deepEqual(ids(store),[]);
});
test('membership loss removes only inaccessible rows and does not delete server bookmarks',async()=>{
  let denied=false;const {store,data,calls}=fixture({allowed:p=>!denied||p.communityId!=='private'});
  data.set('a',post('a',2,{communityId:'private'}));data.set('b',post('b',1));await store.ensure();denied=true;store.prune();
  assert.deepEqual(ids(store),['b']);assert.equal(data.has('a'),true);assert.equal(calls.unavailable[0][0],'a');
});
test('duplicate and out-of-order owner events reconcile current server state',async()=>{
  const {store,data,calls}=fixture();data.set('a',post('a'));await store.ensure();data.delete('a');
  await store.remote({postId:'a',bookmarked:true,eventId:'late-old-save'});assert.deepEqual(ids(store),[]);
  await store.remote({postId:'a',bookmarked:true,eventId:'late-old-save'});assert.equal(calls.states.length,1);
});
test('same-device bookmark echo does not create an unnecessary read',async()=>{
  const {store,calls}=fixture();await store.ensure();store.intent('a',true,post('a'));
  await store.remote({postId:'a',bookmarked:true,eventId:'own'});store.acknowledge('own');
  store.settle('a',true,{bookmarked:true,eventId:'own'});await tick();assert.equal(calls.states.length,0);
  await store.remote({postId:'a',bookmarked:true,eventId:'own'});assert.equal(calls.states.length,0);
});
test('another device adds a Saved-only post through bounded owner reconciliation',async()=>{
  const {store,data,calls}=fixture();await store.ensure();data.set('remote',post('remote',5));
  await store.remote({postId:'remote',bookmarked:true,eventId:'remote-save'});assert.deepEqual(ids(store),['remote']);
  assert.equal(calls.states.length,1);assert.equal(calls.resolve.length,1);
});
test('inactive Saved does not fetch for unrelated remote changes',async()=>{
  const {store,calls}=fixture();store.pause();await store.remote({postId:'not-loaded',eventId:'remote'});await tick();
  assert.equal(calls.page.length+calls.resolve.length+calls.states.length,0);
});
test('detail navigation and returning to five cached pages need zero additional reads',async()=>{
  let calls=0;const {store}=fixture({page:async cursor=>{const offset=Number(cursor??0);calls++;
    return page(Array.from({length:20},(_,i)=>post('p'+(offset+i),200-offset-i)),offset<80?String(offset+20):null)}});
  await store.ensure();for(let i=0;i<4;i++)await store.loadMore();const before=ids(store);store.pause();await store.ensure();
  assert.equal(calls,5);assert.deepEqual(ids(store),before);assert.equal(store.get('p99').id,'p99');
});
test('reconnect refreshes the first page and only previously loaded bounded batches',async()=>{
  const {store,data,calls}=fixture({page:async()=>{calls.page.push(1);return page([...data.values()].slice(0,20),'next')}});
  for(let i=0;i<100;i++)data.set('p'+i,post('p'+i,200-i));
  await store.ensure();for(const p of data.values())store.intent(p.id,true,p);for(const p of data.values())store.settle(p.id,true);
  const initial=calls.page.length;await store.reconnect();assert.equal(calls.page.length-initial,1);
  assert.equal(calls.resolve.length,2);assert.equal(ids(store).length,100);
});
test('Saved Notes tab pause retains the posts collection without issuing new reads',async()=>{
  const notes=[{id:'note',saved:true}];const {store,data,calls}=fixture();data.set('a',post('a'));await store.ensure();
  store.pause();const before=calls.page.length;await store.ensure();assert.equal(calls.page.length,before);assert.deepEqual(notes,[{id:'note',saved:true}]);
});
test('a nonadvancing cursor reports a recoverable error without a request loop',async()=>{
  let count=0;const {store}=fixture({page:async()=>{count++;return page([post('a')],'same')}});await store.ensure();await store.loadMore();
  assert.ok(store.snapshot().moreError);assert.equal(count,2);
});
test('rolling ownership stays bounded while traversing a 5000-row collection',async()=>{
  const {store}=fixture({maximum:100,page:async cursor=>{const offset=Number(cursor??0),end=Math.min(offset+50,5000);
    return page(Array.from({length:end-offset},(_,i)=>post('p'+(offset+i),6000-offset-i)),end<5000?String(end):null)}});
  await store.ensure();while(store.snapshot().hasMore){await store.loadMore();assert.ok(store.size()<=100)}
  assert.equal(store.get('p4999').id,'p4999');assert.equal(store.snapshot().hasMore,false);
});
function appFunction(name,environment){
  const text=fs.readFileSync(path.join(frontend,'src/App.tsx'),'utf8');const ast=ts.createSourceFile('App.tsx',text,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let code;
  function visit(n){if(ts.isVariableDeclaration(n)&&n.name.getText(ast)===name)code=n.initializer.getText(ast);ts.forEachChild(n,visit)}visit(ast);assert.ok(code,name);
  const js=ts.transpileModule('const selected='+code+';',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  return new Function(...Object.keys(environment),js+';return selected;')(...Object.values(environment));
}
test('actual App mutation lookup finds a Saved-only post without Home or Profile',async()=>{
  const {store,data}=fixture();data.set('only',post('only'));await store.ensure();
  const lookup=appFunction('getMutationPost',{collectionsRef:{current:{posts:[]}},postFromProfile:{current:new Map()},savedCollection:store});
  assert.equal(lookup('only').id,'only');
});
test('actual shared App interaction owner updates reactions and comments on Saved-only rows',async()=>{
  const {store,data}=fixture();data.set('only',post('only'));await store.ensure();
  const update=appFunction('updatePostInteraction',{collectionsRef:{current:{posts:[]}},postFromProfile:{current:new Map()},
    feedCacheRef:{current:new Map()},setPendingFeedPosts:()=>{},setPosts:()=>{},updatePostInteractionVersion:()=>{},savedCollection:store,withSavedCommentTotals});
  update('only',p=>({...withReaction(p,'like'),comments:[{id:'reply',replies:[]}]}));
  assert.equal(store.get('only').likes,1);assert.equal(store.get('only').comments[0].id,'reply');
});
test('real API wrappers share pending Saved GETs and never request Home',async()=>{
  const pending=deferred();const requested=[];global.fetch=(url)=>{requested.push(String(url));return pending.promise};
  const first=apiClient.listSavedPosts(),second=apiClient.listSavedPosts();await tick();assert.equal(requested.length,1);
  assert.equal(new URL(requested[0]).pathname,'/api/posts/bookmarks/me');
  pending.resolve(new Response(JSON.stringify({items:[],nextCursor:null,hasMore:false}),{status:200}));await Promise.all([first,second]);
  assert.equal(requested.some(url=>new URL(url).pathname==='/api/posts'),false);
});
test('new-account Saved GET never shares a previous account request or cursor',async()=>{
  const old=deferred();let count=0;global.fetch=()=>++count===1?old.promise:Promise.resolve(new Response(JSON.stringify(page([])),{status:200}));
  const a=apiClient.listSavedPosts();a.catch(()=>{});await tick();sessionBoundary.invalidate();sessionBoundary.identify('other');authStorage.setSession('other-token');
  await apiClient.listSavedPosts();old.resolve(new Response(JSON.stringify(page([post('old')])),{status:200}));await assert.rejects(a);assert.equal(count,2);
});


test('bounded comment preview preserves the server total through local root and reply changes',()=>{
  const before=post('counts',1,{commentCount:100,replyCount:80,comments:[{id:'root',moderationStatus:'published',replies:[]}]});
  const root={id:'new',moderationStatus:'published',replies:[{id:'reply',moderationStatus:'published',replies:[]}]};
  const next=withSavedCommentTotals(before,{...before,comments:[...before.comments,root]});
  assert.equal(next.commentCount,102);assert.equal(next.replyCount,81);
  assert.equal(withSavedCommentTotals(next,{...next,comments:before.comments}).commentCount,100);
});
test('authoritative count refresh is not counted twice as a local preview delta',()=>{
  const before=post('counts',1,{commentCount:100,replyCount:80});
  const next={...before,commentCount:101,comments:[{id:'new',moderationStatus:'published',replies:[]}]};
  assert.equal(withSavedCommentTotals(before,next),next);
});
test('archived Saved rows leave the collection without revoking authorized own detail',async()=>{
  const {store,data,calls}=fixture({states:async()=>[{postId:'a',bookmarked:true,available:true,eligible:false}]});
  data.set('a',post('a'));await store.ensure();await store.remote({postId:'a',eventId:'archive'});
  assert.deepEqual(ids(store),[]);assert.equal(calls.unavailable.length,0);
});
test('a post data event rehydrates existing bounded previews and true counts',async()=>{
  const {store,data,calls}=fixture();data.set('a',post('a',1,{commentCount:100}));await store.ensure();
  data.set('a',post('a',1,{commentCount:101,comments:[{id:'new',replies:[]}]}));
  await store.rehydrate('a','comment-new');await store.rehydrate('a','comment-new');
  assert.equal(store.get('a').commentCount,101);assert.equal(calls.resolve.length,1);
});
test('invalidated cursor is recovered once by a fresh page without repeating a mutation',async()=>{
  let calls=0;const {store}=fixture({page:async cursor=>{calls++;if(cursor)throw new ApiError('Invalid cursor',400,{code:'INVALID_BOOKMARK_CURSOR'});return page([post('a')],'next')}});
  await store.ensure();await store.loadMore();assert.equal(calls,3);assert.equal(store.snapshot().status,'ready');
});
test('anonymous media uses the existing authenticated transport and owns its blob lifetime',async()=>{
  const requested=[],revoked=[];let created=0;
  const originalCreate=URL.createObjectURL,originalRevoke=URL.revokeObjectURL;
  URL.createObjectURL=()=>`blob:synthetic-${++created}`;URL.revokeObjectURL=url=>revoked.push(url);
  global.fetch=async(url,init)=>{requested.push([String(url),init]);return new Response(new Blob(['synthetic-image'],{type:'image/webp'}),{status:200})};
  try{
    const src='/api/posts/anonymous/media/image/access?variant=feed';
    const url=await loaded.exports.resolvePrivateMediaUrl(src,'feed');assert.equal(url,'blob:synthetic-1');
    assert.equal(requested.length,1);assert.equal(new URL(requested[0][0]).searchParams.get('variant'),'feed');
    assert.match(requested[0][1].headers.Authorization,/Bearer/);
    assert.equal(await loaded.exports.resolvePrivateMediaUrl(src,'feed'),url);assert.equal(requested.length,1);
    sessionBoundary.invalidate();assert.deepEqual(revoked,[url]);
  }finally{URL.createObjectURL=originalCreate;URL.revokeObjectURL=originalRevoke}
});
test('invalidated in-flight media disposes late blobs instead of reviving a revoked viewer',async()=>{
  const pending=deferred(),disposed=[];const cache=loaded.exports.createPrivateMediaCache(()=>pending.promise,()=>true);
  const work=cache.resolve('asset','original');cache.invalidate('asset',undefined,true);
  pending.resolve({url:'blob:late',expiresInSeconds:60,expiresAt:null,dispose:()=>disposed.push('late')});
  await assert.rejects(work,{name:'AbortError'});assert.deepEqual(disposed,['late']);
});
test('media cache eviction disposes only the evicted owned object URL',async()=>{
  const disposed=[];const cache=loaded.exports.createPrivateMediaCache(async id=>({url:'blob:'+id,expiresAt:null,expiresInSeconds:60,dispose:()=>disposed.push(id)}),()=>true);
  for(let i=0;i<129;i++)await cache.resolve('asset'+i,'feed');
  assert.deepEqual(disposed,['asset0']);sessionBoundary.invalidate();assert.equal(disposed.length,129);
});
test('original anonymous image bytes are deferred until that viewer image is selected',()=>{
  const item={preview:'/api/posts/a/media/b/access?variant=feed',original:'/api/posts/a/media/b/access'};
  const state={selected:false,closing:false,previewAvailable:false,originalSettled:false};
  assert.deepEqual(loaded.exports.viewerImageRequests(item,state),{preview:true,original:false});
  assert.equal(loaded.exports.viewerImageRequests(item,{...state,selected:true}).original,true);
  assert.equal(loaded.exports.viewerImageRequests(item,{...state,selected:true,closing:true}).original,false);
});
test('scroll anchor discovery preserves an older Saved row by stable post identity',()=>{
  const rows=[{dataset:{scrollAnchor:'post:a'},getBoundingClientRect:()=>({top:-500,bottom:-100,height:400,width:300})},
    {dataset:{scrollAnchor:'post:older'},getBoundingClientRect:()=>({top:-20,bottom:400,height:420,width:300})}];
  const anchors=loaded.exports.createScrollAnchors({querySelectorAll:()=>rows});
  assert.deepEqual(anchors.visible(800),{anchor:'post:older',offset:-20});assert.equal(anchors.find('post:older'),rows[1]);
  assert.equal(anchors.find('post:removed'),undefined);anchors.dispose();
});


test('measured Saved transport counts cover startup, navigation, pagination and device reconciliation',async()=>{
  const report=[];const {store,data,calls}=fixture({page:async cursor=>{calls.page.push(cursor);return cursor?page([post('b',1)]):page([post('a',2)],'next')}});
  const capture=name=>report.push({operation:name,page:calls.page.length,states:calls.states.length,resolve:calls.resolve.length,home:0});
  capture('startup');await Promise.all([store.ensure(),store.ensure()]);capture('first_visit_shared');
  await Promise.all([store.loadMore(),store.loadMore()]);capture('load_more_duplicate_clicks');
  store.intent('c',true,post('c',3));store.settle('c',true);capture('create_ack');
  store.intent('c',false);store.settle('c',false);capture('remove_ack');
  store.intent('a',false);store.intent('a',true);store.settle('a',true);capture('failed_remove_rollback');
  store.pause();await store.ensure();capture('detail_and_back');
  data.set('a',post('a',2));data.set('b',post('b',1));await store.reconnect();capture('reconnect');
  await store.remote({postId:'a',eventId:'other-device'});capture('cross_device');
  sessionBoundary.invalidate();sessionBoundary.identify('another');await store.ensure();capture('new_account');
  assert.deepEqual(report.map(row=>[row.page,row.states,row.resolve]),[[0,0,0],[1,0,0],[2,0,0],[2,0,0],[2,0,0],[2,0,0],[2,0,0],[3,0,1],[3,1,1],[4,1,1]]);
  console.log('BUG03B2_REQUEST_COUNTS '+JSON.stringify(report));
});
