"""Production Saved routes: pagination, authorization, hydration, transaction and SQL budgets."""
import base64
from datetime import datetime, timedelta, timezone
import json

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base, get_db
from app.core.config import get_settings
from app.main import fastapi_app
from app.models import Bookmark, Comment, Community, CommunityCategory, CommunityMember, ModerationStatus, Post, PostReaction, User, UserRole
from app.security.jwt import sign_auth_token


@pytest.fixture()
def saved_env(monkeypatch):
    engine = create_engine('sqlite://', connect_args={'check_same_thread': False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    factory.active_sessions = 0
    with factory() as db:
        for ident, role in [('viewer', UserRole.STUDENT), ('other', UserRole.STUDENT), ('author', UserRole.STUDENT),
                            ('admin', UserRole.ADMIN), ('moderator', UserRole.MODERATOR), ('super', UserRole.SUPER_ADMIN)]:
            db.add(User(id=ident, displayName=ident, email=ident+'@synthetic.invalid', handle='@'+ident,
                role=role, onboardingCompleted=True, mustChangePassword=False))
        db.commit()
    def dependency():
        factory.active_sessions += 1
        try:
            with factory() as db:
                yield db
        finally:
            factory.active_sessions -= 1
    old = dict(fastapi_app.dependency_overrides)
    fastapi_app.dependency_overrides[get_db] = dependency
    emitted = []
    monkeypatch.setattr('app.api.routes.posts.emit_realtime_sync', lambda name, payload, **options: emitted.append((name, payload, options)))
    roles = {'admin': UserRole.ADMIN, 'super': UserRole.SUPER_ADMIN, 'moderator': UserRole.MODERATOR}
    headers = lambda user='viewer': {'Authorization': 'Bearer '+sign_auth_token(user, roles.get(user, UserRole.STUDENT))}
    client = TestClient(fastapi_app, raise_server_exceptions=False)
    def seed(count, user='viewer', prefix='p', equal=False, **fields):
        with factory() as db:
            for index in range(count):
                ident = f'{prefix}{index:05}'
                db.add(Post(id=ident, authorId='author', category='opinion', content='Synthetic '+ident,
                    createdAt=datetime(2024,1,1,tzinfo=timezone.utc)-timedelta(days=index),
                    moderationStatus=ModerationStatus.PUBLISHED, **fields))
                db.add(Bookmark(id='b'+ident, userId=user, postId=ident,
                    createdAt=datetime(2025,1,1,tzinfo=timezone.utc)+timedelta(seconds=0 if equal else index)))
            db.commit()
        return [f'{prefix}{index:05}' for index in reversed(range(count))]
    def page(user='viewer', **params):
        return client.get('/api/posts/bookmarks/me', params={'pagination':'cursor', **params}, headers=headers(user))
    try:
        yield factory, client, headers, seed, page, emitted, engine
    finally:
        client.close()
        fastapi_app.dependency_overrides.clear(); fastapi_app.dependency_overrides.update(old)
        engine.dispose()
        get_settings.cache_clear()


def test_authentication_empty_and_current_user_isolation(saved_env):
    _, client, headers, seed, page, _, _ = saved_env
    assert client.get('/api/posts/bookmarks/me?pagination=cursor').status_code == 401
    assert page().json() == {'items':[], 'nextCursor':None, 'hasMore':False}
    ids = seed(2)
    assert [p['id'] for p in page().json()['items']] == ids
    assert page('other').json()['items'] == []


@pytest.mark.parametrize('limit', [0,-1,51,1000,'not-an-integer'])
def test_invalid_page_size_is_rejected(saved_env, limit):
    assert saved_env[4](limit=limit).status_code == 400


def test_default_maximum_and_legacy_contract_do_not_silently_truncate(saved_env):
    _, client, headers, seed, page, _, _ = saved_env
    ids = seed(61)
    assert len(page().json()['items']) == 20
    assert len(page(limit=50).json()['items']) == 50
    legacy = client.get('/api/posts/bookmarks/me', headers=headers()).json()
    assert len(legacy['bookmarks']) == 61
    assert set(ids) == {p['id'] for p in legacy['bookmarks']}


@pytest.mark.parametrize('cursor', ['', '%%%bad', 'e30', 'a'*769])
def test_invalid_cursors_fail_safely(saved_env, cursor):
    assert saved_env[4](cursor=cursor).status_code in (400,422)


@pytest.mark.parametrize('count,limit,equal', [(20,1,False),(100,10,False),(500,50,False),(1000,50,False),(61,20,True)])
def test_ordering_and_complete_cursor_traversal(saved_env, count, limit, equal):
    _, _, _, seed, page, _, _ = saved_env
    expected = seed(count, equal=equal)
    seen = []; cursor = None; pages = 0
    while True:
        response = page(limit=limit, **({'cursor':cursor} if cursor else {}))
        assert response.status_code == 200
        value = response.json(); pages += 1
        assert value['items']
        seen.extend(post['id'] for post in value['items'])
        assert pages <= count+1
        if not value['hasMore']:
            assert value['nextCursor'] is None
            break
        assert value['nextCursor'] and value['nextCursor'] != cursor
        cursor = value['nextCursor']
    assert seen == expected
    assert len(seen) == len(set(seen)) == count


def test_cursor_is_viewer_bound_and_never_authorization(saved_env):
    _, _, _, seed, page, _, _ = saved_env
    seed(3)
    cursor = page(limit=1).json()['nextCursor']
    assert page('other', cursor=cursor).status_code == 400
    data = json.loads(base64.urlsafe_b64decode(cursor+'='*(-len(cursor)%4)))
    data['u'] = 'other'
    forged = base64.urlsafe_b64encode(json.dumps(data).encode()).decode().rstrip('=')
    assert page('other', cursor=forged).json()['items'] == []


def test_bookmark_insertion_and_removal_between_pages(saved_env):
    factory, _, _, seed, page, _, _ = saved_env
    ids = seed(5)
    first = page(limit=2).json()
    with factory() as db:
        db.query(Bookmark).filter(Bookmark.postId == ids[0]).delete()
        db.query(Bookmark).filter(Bookmark.postId == ids[2]).delete()
        db.commit()
    inserted = seed(1, prefix='new')
    with factory() as db:
        db.query(Bookmark).filter(Bookmark.postId == inserted[0]).update({'createdAt':datetime(2030,1,1,tzinfo=timezone.utc)})
        db.commit()
    later = page(limit=20, cursor=first['nextCursor']).json()
    assert [p['id'] for p in later['items']] == ids[3:]
    assert page(limit=1).json()['items'][0]['id'] == inserted[0]


@pytest.mark.parametrize('state', [ModerationStatus.REMOVED, ModerationStatus.PENDING_REVIEW])
def test_moderation_exclusion(saved_env, state):
    factory, _, _, seed, page, _, _ = saved_env
    ids = seed(2)
    with factory() as db:
        db.get(Post, ids[0]).moderationStatus = state
        db.commit()
    assert [p['id'] for p in page().json()['items']] == ids[1:]


def test_deleted_and_archived_posts_are_not_exposed(saved_env):
    factory, _, _, seed, page, _, _ = saved_env
    ids = seed(3)
    with factory() as db:
        db.get(Post, ids[0]).isArchived = True
        db.delete(db.get(Post, ids[1])); db.commit()
    assert [p['id'] for p in page().json()['items']] == ids[2:]


def test_visibility_before_limit_fills_page_and_keeps_inaccessible_bookmarks(saved_env):
    factory, _, _, seed, page, _, _ = saved_env
    ids = seed(40)
    with factory() as db:
        db.add(Community(id='private',name='Private',description='',category=CommunityCategory.CLUB,visibility='PRIVATE'))
        db.flush()
        db.query(Post).filter(Post.id.in_(ids[:15])).update({'communityId':'private'})
        db.commit()
    first = page().json()
    assert [p['id'] for p in first['items']] == ids[15:35]
    assert first['hasMore'] is True
    assert [p['id'] for p in page(cursor=first['nextCursor']).json()['items']] == ids[35:]
    with factory() as db:
        assert db.query(Bookmark).count() == 40
        db.add(CommunityMember(userId='viewer',communityId='private',status='JOINED'))
        db.commit()
    assert [p['id'] for p in page(limit=50).json()['items']] == ids
    with factory() as db:
        db.query(CommunityMember).delete(); db.commit()
    assert [p['id'] for p in page(limit=50).json()['items']] == ids[15:]


@pytest.mark.parametrize('role', ['viewer','moderator','admin','super'])
def test_private_inactive_and_public_shared_rules_match_post_detail(saved_env, role):
    factory, _, _, seed, page, _, _ = saved_env
    ids = seed(4, user=role)
    with factory() as db:
        for ident, public, active in [('private',False,True),('public',True,True),('inactive',True,False)]:
            db.add(Community(id=ident,name=ident,description='',category=CommunityCategory.CLUB,
                visibility='PUBLIC' if public else 'PRIVATE',isActive=active))
        db.flush()
        for ident, room, shared in [(ids[0],'private',False),(ids[1],'public',True),(ids[2],'inactive',True)]:
            post=db.get(Post,ident);post.communityId=room;post.isSharedToCampus=shared
        db.commit()
    expected=ids if role in {'admin','super'} else [ids[1],ids[3]]
    assert [p['id'] for p in page(role).json()['items']] == expected


def test_complete_contract_anonymity_reactions_and_bounded_comment_previews(saved_env):
    factory, _, _, seed, page, _, _ = saved_env
    ident=seed(1,isAnonymous=True)[0]
    with factory() as db:
        for i in range(10):
            db.add(Comment(id=f'c{i}',postId=ident,authorId='author',content='Synthetic anonymous comment',
                isAnonymous=True,moderationStatus=ModerationStatus.PUBLISHED))
        db.add(PostReaction(postId=ident,userId='viewer',type='like'))
        db.commit()
    item=page().json()['items'][0]
    assert item['author'] is None and item['isOwnPost'] is False
    assert item['isAnonymous'] and item['bookmarked']
    assert item['reactions']=={'like':1} and item['myReaction']=='like'
    assert len(item['comments'])==3 and item['commentCount']==10
    assert all(c['author'] is None and c['isOwnComment'] is False for c in item['comments'])
    assert 'moderationEvidence' not in json.dumps(item) and 'authorId' not in json.dumps(item)
    assert {'communityId','communityName','isSharedToCampus','createdAt','tags','poll','attachments','imageUrls',
            'title','content','bookmarkId','bookmarkedAt'}.issubset(item)


def test_confession_privacy_even_when_legacy_anonymous_flag_is_false(saved_env):
    factory, client, headers, seed, page, _, _=saved_env
    ident=seed(1)[0]
    with factory() as db: db.get(Post,ident).category='confession';db.commit()
    assert page().json()['items'][0]['author'] is None
    legacy=client.get('/api/posts/bookmarks/me',headers=headers()).json()['bookmarks'][0]
    assert legacy['author'] is None and legacy['isAnonymous'] is True


def test_query_count_is_bounded_for_1_10_20_50(saved_env):
    _, _, _, seed, page, _, engine=saved_env
    seed(70)
    measured=[]
    def count(*_): measured.append(1)
    event.listen(engine,'before_cursor_execute',count)
    try:
        counts=[]
        for size in (1,10,20,50):
            measured.clear();response=page(limit=size)
            assert response.status_code==200 and len(response.json()['items'])==size
            counts.append(len(measured))
        assert max(counts)<=12 and max(counts)-min(counts)<=1
    finally: event.remove(engine,'before_cursor_execute',count)


def test_private_event_after_commit_and_no_event_on_failure(saved_env):
    factory, client, headers, seed, _, emitted, _=saved_env
    ident=seed(1)[0]
    response=client.post(f'/api/posts/{ident}/bookmark',headers=headers())
    assert response.json()['bookmarked'] is False
    assert len(emitted)==1
    name,payload,options=emitted[0]
    assert name=='bookmark:updated' and payload=={'postId':ident,'bookmarked':False,'eventId':response.json()['eventId']}
    assert options=={'rooms':['user:viewer']}
    with factory() as db: assert db.query(Bookmark).count()==0
    emitted.clear()
    def reject(*_): raise RuntimeError('Synthetic rejected transaction')
    event.listen(factory.class_,'before_commit',reject)
    try:
        assert client.post(f'/api/posts/{ident}/bookmark',headers=headers()).status_code==500
        assert emitted==[]
    finally: event.remove(factory.class_,'before_commit',reject)


def test_bounded_reconciliation_states_are_private_and_do_not_delete_records(saved_env):
    factory,client,headers,seed,_,_,_=saved_env
    ident=seed(1)[0]
    response=client.post('/api/posts/bookmarks/me/states',headers=headers(),json={'postIds':[ident,ident,'missing']})
    assert response.status_code==200
    values=response.json()['items'];assert len(values)==2 and values[0]['bookmarked'] is True
    other=client.get('/api/posts/bookmarks/me/state',params={'postId':ident},headers=headers('other')).json()
    assert other['bookmarked'] is False and other['bookmarkId'] is None
    with factory() as db: assert db.query(Bookmark).count()==1


@pytest.mark.parametrize('change', ['membership','role','suspension','password'])
def test_authorization_changes_between_selection_and_hydration(saved_env,change):
    factory,_,_,seed,page,_,engine=saved_env
    viewer='admin' if change in {'role','password'} else 'viewer'
    ident=seed(1,user=viewer,communityId=None)[0]
    with factory() as db:
        db.add(Community(id='private',name='Private',description='',category=CommunityCategory.CLUB,visibility='PRIVATE'))
        db.flush();db.get(Post,ident).communityId='private'
        db.add(CommunityMember(userId=viewer,communityId='private',status='JOINED'))
        db.commit()
    changed=False
    def intervene(conn,cursor,statement,*_):
        nonlocal changed
        if changed or 'ORDER BY' not in statement or 'Bookmark' not in statement or 'LIMIT' not in statement:return
        changed=True
        with factory() as db:
            db.query(CommunityMember).delete()
            if change=='role':db.get(User,viewer).role=UserRole.MODERATOR
            elif change=='suspension':db.get(User,viewer).isSuspended=True
            elif change=='password':db.get(User,viewer).mustChangePassword=True
            db.commit()
    event.listen(engine,'after_cursor_execute',intervene)
    try:
        response=page(viewer)
        assert changed
        if change in {'suspension','password'}:assert response.status_code==403
        else:assert response.status_code==200 and response.json()['items']==[]
        with factory() as db:assert db.query(Bookmark).count()==1
    finally:event.remove(engine,'after_cursor_execute',intervene)


def test_anonymous_media_uses_opaque_authorized_paths_and_releases_db_before_io(saved_env,monkeypatch):
    import io
    from PIL import Image
    from app.models import MediaAsset,MediaAttachment,MediaStatus
    factory,client,headers,seed,page,_,_=saved_env
    ident=seed(1,isAnonymous=True)[0]
    with factory() as db:
        db.add(MediaAsset(id='asset',ownerId='author',objectKey='uploads/post_image/author/image.png',mimeType='image/png',
            extension='png',sizeBytes=100,purpose='post_image',mediaKind='image',status=MediaStatus.VERIFIED,
            publicUrl='https://cdn.synthetic.invalid/uploads/post_image/author/image.png',
            expiresAt=datetime(2030,1,1,tzinfo=timezone.utc),variantsJson={}))
        db.flush();db.add(MediaAttachment(mediaId='asset',targetType='post',targetId=ident,position=0));db.commit()
    image=io.BytesIO();Image.new('RGB',(1200,600)).save(image,format='PNG')
    class Storage:
        def download_bytes(self,key,maximum):
            assert factory.active_sessions==0
            assert key=='uploads/post_image/author/image.png'
            return image.getvalue()
    monkeypatch.setattr('app.services.post_media_privacy.get_media_storage',lambda _:Storage())
    value=page().json()['items'][0]
    assert 'author/' not in json.dumps(value) and value['author'] is None
    attachment=value['attachments'][0]
    assert attachment['id']=='asset' and attachment['originalUrl']==f'/api/posts/{ident}/media/asset/access'
    direct=client.get('/api/media/asset/access',headers=headers()).json()
    assert direct['url']==attachment['originalUrl']
    for variant,width in [('thumb',320),('feed',1080),('original',1200)]:
        response=client.get(attachment['originalUrl'],params={'variant':variant},headers=headers())
        assert response.status_code==200 and response.headers['Content-Type'].startswith('image/webp')
        assert response.headers['Cache-Control']=='private, no-store'
        with Image.open(io.BytesIO(response.content)) as decoded:assert decoded.width==width and not decoded.getexif()
    with factory() as db:
        db.add(Community(id='private',name='Private',description='',category=CommunityCategory.CLUB,visibility='PRIVATE'))
        db.flush();db.get(Post,ident).communityId='private';db.commit()
    assert client.get(attachment['originalUrl'],headers=headers()).status_code==404
    assert client.get('/api/media/asset/access',headers=headers()).status_code==404


def test_anonymous_nested_reply_media_does_not_reveal_uploader(saved_env):
    from app.models import MediaAsset,MediaAttachment,MediaStatus
    factory,_,_,seed,page,_,_=saved_env;ident=seed(1)[0]
    with factory() as db:
        db.add(Comment(id='parent',postId=ident,authorId='author',content='Public parent',moderationStatus=ModerationStatus.PUBLISHED))
        db.flush();db.add(Comment(id='reply',postId=ident,parentId='parent',authorId='other',content='Anonymous reply',isAnonymous=True,moderationStatus=ModerationStatus.PUBLISHED))
        db.add(MediaAsset(id='reply-asset',ownerId='other',objectKey='uploads/reply_image/other/image.png',mimeType='image/png',extension='png',
            sizeBytes=100,purpose='reply_image',mediaKind='image',status=MediaStatus.VERIFIED,
            publicUrl='https://cdn.synthetic.invalid/uploads/reply_image/other/image.png',expiresAt=datetime(2030,1,1,tzinfo=timezone.utc)))
        db.flush();db.add(MediaAttachment(mediaId='reply-asset',targetType='comment',targetId='reply',position=0));db.commit()
    reply=page().json()['items'][0]['comments'][0]['replies'][0]
    assert reply['author'] is None and reply['isOwnComment'] is False and 'other' not in json.dumps(reply)
    assert reply['attachments'][0]['originalUrl']==f'/api/posts/{ident}/media/reply-asset/access'


def test_resolve_is_bounded_authorized_and_fully_hydrated(saved_env):
    _,client,headers,seed,_,_,_=saved_env;ids=seed(3)
    response=client.post('/api/posts/bookmarks/me/resolve',headers=headers(),json={'postIds':ids})
    assert response.status_code==200 and [p['id'] for p in response.json()['items']]==ids
    assert all('attachments' in p and 'commentCount' in p for p in response.json()['items'])
    assert client.post('/api/posts/bookmarks/me/resolve',headers=headers(),json={'postIds':['x']*51}).status_code==400
    assert client.post('/api/posts/bookmarks/me/resolve',headers=headers('other'),json={'postIds':ids}).json()['items']==[]
