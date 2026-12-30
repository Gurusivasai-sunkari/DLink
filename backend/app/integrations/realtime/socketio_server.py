import asyncio
import json
import logging
import random
import time
from collections.abc import Callable, Coroutine
from datetime import datetime, timezone
from functools import partial
from typing import Any, TypeVar

import anyio
import socketio

from app.core.config import get_settings
from app.database.session import get_session_factory
from app.integrations.redis_client import get_async_redis_client, get_async_redis_pubsub_client
from app.models import Community, CommunityMember, User, UserRole, UserSession
from app.security.jwt import LEEWAY_SECONDS, decode_auth_token

logger = logging.getLogger(__name__)

_REALTIME_STATS: dict[str, int] = {
    "heartbeatsReceived": 0,
    "idleDisconnects": 0,
}


def get_realtime_stats() -> dict[str, int]:
    """Return lightweight in-process realtime lifecycle counters."""
    return dict(_REALTIME_STATS)


def _extract_token(environ: dict[str, Any], auth: Any) -> str | None:
    if isinstance(auth, dict) and isinstance(auth.get("token"), str) and auth["token"].strip():
        token = auth["token"].strip()
        return token[7:].strip() if token.lower().startswith("bearer ") else token
    header = environ.get("HTTP_AUTHORIZATION")
    if isinstance(header, str) and header.lower().startswith("bearer "):
        return header[7:].strip()
    return None


def _authenticate_socket_user(
    user_id: str,
    fallback_role: str,
    *,
    token_version: int | None = None,
    session_id: str | None = None,
) -> tuple[bool, str]:
    """Verify live DB user status/onboarding and session revocation for Socket.IO connect."""
    factory = get_session_factory()
    if factory is None:
        return (False, fallback_role)
    db = factory()
    try:
        user = db.query(User).filter(User.id == user_id).first()
        if user is None or user.isSuspended or (user.role != UserRole.STUDENT and user.mustChangePassword):
            return (False, fallback_role)
        if get_settings().require_session_claims and (token_version is None or not session_id):
            return (False, fallback_role)
        if token_version is not None and token_version != int(getattr(user, "tokenVersion", 0) or 0):
            return (False, fallback_role)
        if session_id:
            sess = (
                db.query(UserSession.revokedAt, UserSession.expiresAt)
                .filter(UserSession.id == session_id, UserSession.userId == user.id)
                .first()
            )
            if sess is None or sess[0] is not None:
                return (False, fallback_role)
            expires_at = sess[1]
            if expires_at is not None:
                if expires_at.tzinfo is None:
                    expires_at = expires_at.replace(tzinfo=timezone.utc)
                if expires_at <= datetime.now(timezone.utc):
                    return (False, fallback_role)
        if user.role == UserRole.STUDENT and not user.onboardingCompleted:
            return (False, user.role.value)
        return (True, user.role.value)
    finally:
        db.close()


def _authorize_community_join(user_id: str, community_id: str) -> tuple[bool, str | None, str | None]:
    """Revalidate live DB user status, role, and community assignment before joining a room."""
    factory = get_session_factory()
    if factory is None:
        return (False, None, "Database unavailable")
    db = factory()
    try:
        user = db.query(User).filter(User.id == user_id).first()
        if user is None or user.isSuspended or (user.role != UserRole.STUDENT and user.mustChangePassword):
            return (False, None, "Account is inactive or suspended")
        if user.role == UserRole.STUDENT and not user.onboardingCompleted:
            return (False, user.role.value, "Onboarding required")

        comm = db.query(Community).filter(Community.id == community_id).first()
        if comm is None or not comm.isActive or comm.isArchived:
            return (False, user.role.value, "Community unavailable")

        if user.role in (UserRole.ADMIN, UserRole.SUPER_ADMIN):
            return (True, user.role.value, None)

        member = (
            db.query(CommunityMember)
            .filter(
                CommunityMember.userId == user_id,
                CommunityMember.communityId == community_id,
                CommunityMember.status == "JOINED",
            )
            .first()
        )
        if member is None:
            return (False, user.role.value, "Community membership required")

        if user.role in (UserRole.MODERATOR, UserRole.COMMUNITY_MODERATOR):
            if not member.isModerator:
                return (
                    False,
                    user.role.value,
                    "Moderator assignment required for this community",
                )
        return (True, user.role.value, None)
    finally:
        db.close()


_MAX_BULK_COMMUNITY_JOINS = 50
# Bound concurrent Socket.IO DB operations so reconnect storms cannot starve HTTP pool slots.
import threading as _threading
_SOCKET_DB_SEMAPHORE = _threading.BoundedSemaphore(4)
_SOCKET_DB_TIMEOUT_S = 5.0


def _authorize_community_join_many(
    user_id: str, community_ids: list[str]
) -> tuple[dict[str, tuple[bool, str | None, str | None]], str | None]:
    """Batch-authorize up to 50 communities in 1 DB session and <=4 SQL queries.

    Returns ``(results_by_cid, live_role)`` where each value is
    ``(allowed, error_code, error_message)``.
    """
    if not _SOCKET_DB_SEMAPHORE.acquire(timeout=_SOCKET_DB_TIMEOUT_S):
        return (
            {cid: (False, "RETRYABLE_CAPACITY_FAILURE", "Authorization capacity busy") for cid in community_ids},
            None,
        )
    try:
        factory = get_session_factory()
        if factory is None:
            return ({cid: (False, "TEMPORARY_BACKEND_FAILURE", "Database unavailable") for cid in community_ids}, None)
        db = factory()
        try:
            user = db.query(User).filter(User.id == user_id).first()
            if user is None or user.isSuspended or (user.role != UserRole.STUDENT and user.mustChangePassword):
                return (
                    {cid: (False, "ACCESS_DENIED", "Account is inactive or suspended") for cid in community_ids},
                    None,
                )
            live_role = user.role.value
            if user.role == UserRole.STUDENT and not user.onboardingCompleted:
                return (
                    {cid: (False, "ACCESS_DENIED", "Onboarding required") for cid in community_ids},
                    live_role,
                )

            comms = {
                c.id: c
                for c in db.query(Community)
                .filter(Community.id.in_(community_ids))
                .all()
            }
            if user.role in (UserRole.ADMIN, UserRole.SUPER_ADMIN):
                out: dict[str, tuple[bool, str | None, str | None]] = {}
                for cid in community_ids:
                    c = comms.get(cid)
                    if c is None or not c.isActive or c.isArchived:
                        out[cid] = (False, "COMMUNITY_UNAVAILABLE", "Community unavailable")
                    else:
                        out[cid] = (True, None, None)
                return out, live_role

            members = {
                m.communityId: m
                for m in db.query(CommunityMember)
                .filter(
                    CommunityMember.userId == user_id,
                    CommunityMember.communityId.in_(community_ids),
                    CommunityMember.status == "JOINED",
                )
                .all()
            }
            out = {}
            is_mod_role = user.role in (UserRole.MODERATOR, UserRole.COMMUNITY_MODERATOR)
            for cid in community_ids:
                c = comms.get(cid)
                if c is None or not c.isActive or c.isArchived:
                    out[cid] = (False, "COMMUNITY_UNAVAILABLE", "Community unavailable")
                    continue
                m = members.get(cid)
                if m is None:
                    out[cid] = (False, "MEMBERSHIP_REVOKED", "Community membership required")
                    continue
                if is_mod_role and not m.isModerator:
                    out[cid] = (False, "ACCESS_DENIED", "Moderator assignment required for this community")
                    continue
                out[cid] = (True, None, None)
            return out, live_role
        finally:
            db.close()
    finally:
        _SOCKET_DB_SEMAPHORE.release()


def _can_join_community(user_id: str, _role: UserRole, community_id: str) -> bool:
    allowed, _, _ = _authorize_community_join(user_id, community_id)
    return allowed


def _build_client_manager() -> socketio.AsyncManager | None:
    settings = get_settings()
    if settings.realtime_manager != "redis":
        return None
    channel = f"{settings.effective_redis_prefix}:socketio"
    return socketio.AsyncRedisManager(
        settings.redis_url.strip(),
        channel=channel,
        redis_options={
            "socket_connect_timeout": settings.redis_connect_timeout_seconds,
            "socket_timeout": None,  # Long-lived pub/sub listener must not time out when idle
            "health_check_interval": 30,
        },
    )


def create_socketio_server() -> socketio.AsyncServer:
    settings = get_settings()
    client_manager = _build_client_manager()
    sio_kwargs: dict[str, Any] = {
        "async_mode": "asgi",
        "cors_allowed_origins": [settings.frontend_url],
        "transports": settings.effective_socketio_transports,
        "ping_interval": 25,
        "ping_timeout": 20,
        "max_http_buffer_size": 65536,
    }
    if client_manager is not None:
        sio_kwargs["client_manager"] = client_manager
    sio = socketio.AsyncServer(**sio_kwargs)

    @sio.event
    async def connect(sid: str, environ: dict[str, Any], auth: Any = None) -> bool:
        max_conns = settings.socketio_max_connections
        if max_conns > 0:
            current = len(list(sio.manager.get_participants("/", None)))
            if current >= max_conns:
                return False
        token = _extract_token(environ, auth)
        if not token:
            return False
        try:
            payload = decode_auth_token(token)
        except Exception:
            return False
        try:
            if payload.token_version is not None or payload.session_id is not None:
                allowed, live_role = await anyio.to_thread.run_sync(
                    partial(
                        _authenticate_socket_user,
                        payload.user_id,
                        payload.role.value,
                        token_version=payload.token_version,
                        session_id=payload.session_id,
                    )
                )
            else:
                allowed, live_role = await anyio.to_thread.run_sync(
                    _authenticate_socket_user,
                    payload.user_id,
                    payload.role.value,
                )
        except Exception as exc:
            logger.warning("Socket authorization unavailable (%s)", type(exc).__name__)
            return False
        if not allowed:
            return False
        try:
            await sio.save_session(
                sid,
                {
                    "user_id": payload.user_id,
                    "role": live_role,
                    "expires_at": payload.expires_at,
                    "token_version": payload.token_version,
                    "session_id": payload.session_id,
                    "connected_at": time.time(),
                    "last_activity_at": time.time(),
                },
            )
            await sio.enter_room(sid, f"user:{payload.user_id}")
            await sio.enter_room(sid, "campus:global")
            if live_role in (UserRole.ADMIN.value, UserRole.SUPER_ADMIN.value):
                await sio.enter_room(sid, "role:admin")
            if live_role == UserRole.SUPER_ADMIN.value:
                await sio.enter_room(sid, "role:super_admin")
        except KeyError:
            # Client disconnected while DB auth was in flight; clean up any partial rooms.
            for room in list(sio.manager.get_rooms(sid, "/")):
                if room != sid:
                    try:
                        await sio.leave_room(sid, room)
                    except Exception:
                        pass
            return False
        return True

    @sio.on("community:join")
    async def on_join(sid: str, community_id: str) -> dict[str, Any]:
        if not isinstance(community_id, str) or not community_id.strip():
            return {"ok": False, "error": "Invalid communityId"}
        try:
            session = await sio.get_session(sid)
        except KeyError:
            return {"ok": False, "error": "Session disconnected"}
        user_id = session.get("user_id") if session else None
        if not user_id:
            return {"ok": False, "error": "Authentication required"}
        if session.get("expires_at") is not None and session["expires_at"] + LEEWAY_SECONDS <= time.time():
            await sio.disconnect(sid)
            return {"ok": False, "error": "Session expired"}
        clean_id = community_id.strip()
        try:
            allowed, live_role, err = await anyio.to_thread.run_sync(
                _authorize_community_join, user_id, clean_id
            )
        except Exception as exc:
            logger.warning("Socket room authorization unavailable (%s)", type(exc).__name__)
            return {"ok": False, "error": "Authorization unavailable", "code": "TEMPORARY_BACKEND_FAILURE"}
        try:
            if live_role:
                await sio.save_session(
                    sid,
                    {**session, "user_id": user_id, "role": live_role, "last_activity_at": time.time()},
                )
            if not allowed:
                return {"ok": False, "error": err or "Community membership required"}
            room = f"community:{clean_id}"
            await sio.enter_room(sid, room)
        except KeyError:
            return {"ok": False, "error": "Session disconnected"}
        return {"ok": True, "room": room}

    @sio.on("community:join_many")
    async def on_join_many(sid: str, community_ids: Any) -> dict[str, Any]:
        if not isinstance(community_ids, list):
            return {"ok": False, "error": "communityIds must be a list", "results": {}}
        cleaned: list[str] = []
        seen: set[str] = set()
        for raw_id in community_ids[:_MAX_BULK_COMMUNITY_JOINS]:
            if isinstance(raw_id, str):
                cid = raw_id.strip()
                if cid and len(cid) <= 64 and cid not in seen:
                    seen.add(cid)
                    cleaned.append(cid)
        if not cleaned:
            return {"ok": True, "results": {}}
        try:
            session = await sio.get_session(sid)
        except KeyError:
            return {"ok": False, "error": "Session disconnected", "results": {}}
        user_id = session.get("user_id") if session else None
        if not user_id:
            return {"ok": False, "error": "Authentication required", "code": "AUTH_EXPIRED", "results": {}}
        if session.get("expires_at") is not None and session["expires_at"] + LEEWAY_SECONDS <= time.time():
            await sio.disconnect(sid)
            return {"ok": False, "error": "Session expired", "code": "AUTH_EXPIRED", "results": {}}
        try:
            auth_results, live_role = await anyio.to_thread.run_sync(
                _authorize_community_join_many, user_id, cleaned
            )
        except Exception as exc:
            logger.warning("Bulk socket room authorization unavailable (%s)", type(exc).__name__)
            return {
                "ok": False,
                "error": "Authorization unavailable",
                "code": "TEMPORARY_BACKEND_FAILURE",
                "results": {
                    cid: {"ok": False, "error": "Authorization unavailable", "code": "TEMPORARY_BACKEND_FAILURE"}
                    for cid in cleaned
                },
            }
        per_room: dict[str, dict[str, Any]] = {}
        try:
            if live_role:
                await sio.save_session(
                    sid,
                    {**session, "user_id": user_id, "role": live_role, "last_activity_at": time.time()},
                )
            for cid in cleaned:
                allowed, code, err = auth_results.get(cid, (False, "ACCESS_DENIED", "Community membership required"))
                if allowed:
                    room = f"community:{cid}"
                    await sio.enter_room(sid, room)
                    per_room[cid] = {"ok": True, "room": room}
                else:
                    per_room[cid] = {"ok": False, "error": err or "Community membership required", "code": code}
        except KeyError:
            return {"ok": False, "error": "Session disconnected", "results": per_room}
        return {"ok": True, "results": per_room}

    @sio.on("presence:heartbeat")
    async def on_heartbeat(sid: str) -> dict[str, Any]:
        # S01: Zero-DB foreground presence ping so active readers stay connected
        # past the 240s idle threshold while hidden tabs sleep naturally.
        try:
            session = await sio.get_session(sid)
        except KeyError:
            return {"ok": False}
        user_id = session.get("user_id") if session else None
        if not user_id:
            return {"ok": False}
        if session.get("expires_at") is not None and session["expires_at"] + LEEWAY_SECONDS <= time.time():
            await sio.disconnect(sid)
            return {"ok": False}
        try:
            await sio.save_session(sid, {**session, "last_activity_at": time.time()})
        except KeyError:
            return {"ok": False}
        _REALTIME_STATS["heartbeatsReceived"] += 1
        return {"ok": True}

    @sio.on("community:leave")
    async def on_leave(sid: str, community_id: str) -> dict[str, Any]:
        if isinstance(community_id, str) and community_id.strip():
            room = f"community:{community_id.strip()}"
            await sio.leave_room(sid, room)
            return {"ok": True, "room": room}
        return {"ok": False, "error": "Invalid communityId"}

    return sio


sio = create_socketio_server()


_T = TypeVar("_T")
_main_loop: asyncio.AbstractEventLoop | None = None


def set_socketio_event_loop(loop: asyncio.AbstractEventLoop | None) -> None:
    """Register the ASGI event loop that owns `sio`."""
    global _main_loop
    _main_loop = loop


def run_async_from_thread(
    fn: Callable[..., Coroutine[Any, Any, _T]], *args: Any, **kwargs: Any
) -> _T:
    """Run an async Socket.IO coroutine on the main event loop from a sync worker thread."""
    call = partial(fn, *args, **kwargs)
    try:
        return anyio.from_thread.run(call)
    except RuntimeError:
        if _main_loop is not None and _main_loop.is_running():
            return asyncio.run_coroutine_threadsafe(call(), _main_loop).result(timeout=10)
        return asyncio.run(call())


def _is_distributed_manager() -> bool:
    return isinstance(sio.manager, socketio.AsyncRedisManager)


async def emit_realtime_event(
    event: str,
    payload: dict[str, Any],
    *,
    rooms: list[str] | tuple[str, ...],
) -> None:
    """Emit a Socket.IO event to one or more authorized rooms after DB commit."""
    distributed = _is_distributed_manager()
    timeout_s = get_settings().redis_operation_timeout_seconds if distributed else None
    # Every authenticated socket joins "campus:global" on connect. When broadcasting
    # to campus:global alongside narrower rooms (e.g., community:{id}), collapse to
    # campus:global alone so remote workers under Redis pub/sub never receive duplicates.
    clean_rooms = [r for r in dict.fromkeys(rooms) if r]
    if distributed and "campus:global" in clean_rooms:
        clean_rooms = ["campus:global"]
    # R10-11: Fast path for a single distributed target room — avoids enumerating
    # every participant SID into Python sets when no cross-room deduplication is needed.
    if distributed and len(clean_rooms) == 1:
        room = clean_rooms[0]
        coro = sio.emit(event, payload, room=room)
        if timeout_s is not None:
            try:
                await asyncio.wait_for(coro, timeout=timeout_s)
            except Exception as exc:
                logger.warning(
                    "Distributed realtime emit failed/timed out for event=%s room=%s (%s)",
                    event,
                    room,
                    type(exc).__name__,
                )
        else:
            await coro
        return
    delivered: set[str] = set()
    for room in clean_rooms:
        participants = {sid for sid, _ in sio.manager.get_participants("/", room)}
        if not distributed and not participants.difference(delivered):
            continue
        duplicates = participants.intersection(delivered)
        coro = sio.emit(
            event,
            payload,
            room=room,
            skip_sid=list(duplicates) if duplicates else None,
        )
        if timeout_s is not None:
            try:
                await asyncio.wait_for(coro, timeout=timeout_s)
            except Exception as exc:
                logger.warning(
                    "Distributed realtime emit failed/timed out for event=%s room=%s (%s)",
                    event,
                    room,
                    type(exc).__name__,
                )
        else:
            await coro
        delivered.update(participants)


def emit_realtime_sync(
    event: str,
    payload: dict[str, Any],
    *,
    rooms: list[str] | tuple[str, ...],
) -> None:
    """Thread-safe wrapper for def FastAPI routes to emit Socket.IO events."""
    run_async_from_thread(emit_realtime_event, event, payload, rooms=rooms)


async def _local_revoke_user_community_room(user_id: str, community_id: str) -> int:
    room = f"community:{community_id}"
    participants = list(sio.manager.get_participants("/", f"user:{user_id}"))
    revoked = 0
    for sid, _ in participants:
        await sio.leave_room(sid, room)
        revoked += 1
    return revoked


async def _local_revoke_user_sockets(user_id: str) -> int:
    participants = list(sio.manager.get_participants("/", f"user:{user_id}"))
    revoked = 0
    for sid, _ in participants:
        for room in list(sio.manager.get_rooms(sid, "/")):
            if room != sid:
                await sio.leave_room(sid, room)
        await sio.disconnect(sid)
        revoked += 1
    return revoked


async def _publish_realtime_control(payload: dict[str, Any]) -> None:
    if not _is_distributed_manager():
        return
    client = get_async_redis_client()
    if client is None:
        return
    settings = get_settings()
    channel = f"{settings.effective_redis_prefix}:realtime:control"
    try:
        await client.publish(channel, json.dumps(payload))
    except Exception as exc:
        logger.warning("Failed to publish realtime control event (%s)", type(exc).__name__)


async def revoke_user_community_room(user_id: str, community_id: str) -> int:
    """Immediately remove all active sockets for user_id from community:<community_id>."""
    revoked = await _local_revoke_user_community_room(user_id, community_id)
    await _publish_realtime_control(
        {"action": "revoke_community", "user_id": user_id, "community_id": community_id}
    )
    return revoked


async def revoke_user_sockets(user_id: str) -> int:
    """Immediately disconnect and clear rooms for all active sockets of user_id."""
    revoked = await _local_revoke_user_sockets(user_id)
    await _publish_realtime_control({"action": "revoke_user", "user_id": user_id})
    return revoked


_control_task: asyncio.Task[None] | None = None
_revalidate_task: asyncio.Task[None] | None = None


def _find_revoked_state(
    user_ids: list[str],
    room_pairs: list[tuple[str, str]],
    socket_sessions: list[tuple[str, str, int | None, str | None]] | None = None,
) -> tuple[list[str], list[tuple[str, str]], list[str]]:
    """Batch-check active socket users, sessions, and room memberships in a single DB session."""
    factory = get_session_factory()
    if factory is None or not user_ids:
        return ([], [], [])
    db = factory()
    try:
        user_rows = (
            db.query(
                User.id,
                User.role,
                User.tokenVersion,
                User.isSuspended,
                User.mustChangePassword,
                User.onboardingCompleted,
            )
            .filter(User.id.in_(user_ids))
            .all()
        )
        role_by_uid: dict[str, UserRole] = {}
        tv_by_uid: dict[str, int] = {}
        revoked_set: set[str] = set()
        for uid, role, tv, is_suspended, must_change_pw, onboarding_done in user_rows:
            role_by_uid[uid] = role
            tv_by_uid[uid] = int(tv or 0)
            if (
                is_suspended
                or (role != UserRole.STUDENT and must_change_pw)
                or (role == UserRole.STUDENT and not onboarding_done)
            ):
                revoked_set.add(uid)
        for uid in user_ids:
            if uid not in role_by_uid:
                revoked_set.add(uid)

        revoked_sids: list[str] = []
        if socket_sessions:
            require_claims = get_settings().require_session_claims
            sid_claims = list({s_claim for _sid, _uid, _tv, s_claim in socket_sessions if s_claim})
            active_sids: set[tuple[str, str]] = set()
            if sid_claims:
                now = datetime.now(timezone.utc)
                for sess_id, sess_uid, sess_exp in (
                    db.query(UserSession.id, UserSession.userId, UserSession.expiresAt)
                    .filter(UserSession.id.in_(sid_claims), UserSession.revokedAt.is_(None))
                    .all()
                ):
                    if sess_exp is not None:
                        if sess_exp.tzinfo is None:
                            sess_exp = sess_exp.replace(tzinfo=timezone.utc)
                        if sess_exp <= now:
                            continue
                    active_sids.add((sess_id, sess_uid))
            for sock_sid, uid, sock_tv, sock_sid_claim in socket_sessions:
                if uid in revoked_set:
                    continue
                if require_claims and (sock_tv is None or not sock_sid_claim):
                    revoked_sids.append(sock_sid)
                    continue
                if sock_tv is not None and sock_tv != tv_by_uid.get(uid, 0):
                    revoked_set.add(uid)
                elif sock_sid_claim and (sock_sid_claim, uid) not in active_sids:
                    revoked_sids.append(sock_sid)

        revoked_users = list(revoked_set)
        revoked_rooms: list[tuple[str, str]] = []
        if room_pairs:
            non_admin_pairs = [
                (uid, cid)
                for uid, cid in room_pairs
                if uid not in revoked_set
                and role_by_uid.get(uid) not in (UserRole.ADMIN, UserRole.SUPER_ADMIN)
            ]
            if non_admin_pairs:
                check_uids = list({uid for uid, _ in non_admin_pairs})
                active_members = set(
                    db.query(CommunityMember.userId, CommunityMember.communityId)
                    .filter(
                        CommunityMember.userId.in_(check_uids),
                        CommunityMember.status == "JOINED",
                    )
                    .all()
                )
                for uid, cid in non_admin_pairs:
                    if (uid, cid) not in active_members:
                        revoked_rooms.append((uid, cid))
        return (revoked_users, revoked_rooms, revoked_sids)
    finally:
        db.close()


def _find_revoked_users_and_memberships(
    user_ids: list[str],
    room_pairs: list[tuple[str, str]],
    socket_sessions: list[tuple[str, str, int | None, str | None]] | None = None,
) -> tuple[list[str], list[tuple[str, str]]]:
    """Batch-check active socket users for suspension, tokenVersion/session revocation, or removed membership."""
    revoked_users, revoked_rooms, _revoked_sids = _find_revoked_state(
        user_ids, room_pairs, socket_sessions
    )
    return (revoked_users, revoked_rooms)


_REVALIDATE_BATCH_SIZE = 100


async def revalidate_local_sockets() -> tuple[int, int]:
    """Reconcile connected sockets against DB state in bounded batches to avoid blocking."""
    sids = [sid for sid, _ in list(sio.manager.get_participants("/", None))]
    if not sids:
        return (0, 0)
    user_ids: list[str] = []
    seen_users: set[str] = set()
    room_pairs_by_uid: dict[str, list[tuple[str, str]]] = {}
    sessions_by_uid: dict[str, list[tuple[str, str, int | None, str | None]]] = {}
    for idx, sid in enumerate(sids):
        if idx > 0 and idx % _REVALIDATE_BATCH_SIZE == 0:
            await asyncio.sleep(0)
        try:
            sess = await sio.get_session(sid)
        except Exception:
            continue
        uid = sess.get("user_id") if sess else None
        if not uid:
            continue
        if sess.get("expires_at") is not None and sess["expires_at"] + LEEWAY_SECONDS <= time.time():
            await sio.disconnect(sid)
            continue
        if uid not in seen_users:
            seen_users.add(uid)
            user_ids.append(uid)
        sessions_by_uid.setdefault(uid, []).append(
            (sid, uid, sess.get("token_version"), sess.get("session_id"))
        )
        for room in list(sio.manager.get_rooms(sid, "/")):
            if isinstance(room, str) and room.startswith("community:"):
                pair = (uid, room[len("community:"):])
                bucket = room_pairs_by_uid.setdefault(uid, [])
                if pair not in bucket:
                    bucket.append(pair)

    if not user_ids:
        return (0, 0)

    total_revoked_users = 0
    total_revoked_rooms = 0
    idle_limit = max(0, int(get_settings().auth_idle_disconnect_seconds))
    now_wall = time.time()
    if idle_limit > 0:
        dormant_sids: list[str] = []
        for sid in sids:
            try:
                sess = await sio.get_session(sid)
            except Exception:
                continue
            last_act = float((sess or {}).get("last_activity_at") or (sess or {}).get("connected_at") or now_wall)
            if (now_wall - last_act) >= idle_limit:
                dormant_sids.append(sid)
        for dsid in dormant_sids:
            try:
                await sio.emit("session:idle_disconnect", {"reason": "idle_timeout"}, to=dsid)
            except Exception:
                pass
            try:
                await sio.disconnect(dsid)
            except Exception:
                pass
            total_revoked_users += 1
        if dormant_sids:
            _REALTIME_STATS["idleDisconnects"] += len(dormant_sids)
            dormant_set = set(dormant_sids)
            sids = [sid for sid in sids if sid not in dormant_set]
            if not sids:
                return (total_revoked_users, total_revoked_rooms)
    for start in range(0, len(user_ids), _REVALIDATE_BATCH_SIZE):
        if start > 0:
            await asyncio.sleep(0)
        batch_uids = user_ids[start : start + _REVALIDATE_BATCH_SIZE]
        batch_pairs = [
            pair for uid in batch_uids for pair in room_pairs_by_uid.get(uid, ())
        ]
        batch_sessions = [
            item for uid in batch_uids for item in sessions_by_uid.get(uid, ())
        ]
        revoked_users, revoked_rooms, revoked_sids = await anyio.to_thread.run_sync(
            _find_revoked_state, batch_uids, batch_pairs, batch_sessions
        )
        for uid in revoked_users:
            await _local_revoke_user_sockets(uid)
        for sock_sid in revoked_sids:
            await sio.disconnect(sock_sid)
        for uid, cid in revoked_rooms:
            await _local_revoke_user_community_room(uid, cid)
        total_revoked_users += len(revoked_users) + len(revoked_sids)
        total_revoked_rooms += len(revoked_rooms)
    return (total_revoked_users, total_revoked_rooms)


async def _periodic_revalidation_loop() -> None:
    settings = get_settings()
    interval = max(30, int(settings.auth_revalidate_interval_seconds))
    max_jitter = min(3.0, interval * 0.1)
    while True:
        # Bounded negative jitter staggers background DB checks without extending exposure.
        await asyncio.sleep(max(1.0, interval - random.uniform(0.0, max_jitter)))
        try:
            await revalidate_local_sockets()
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("Socket revalidation failed (%s)", type(exc).__name__)


async def _realtime_control_loop() -> None:
    settings = get_settings()
    channel = f"{settings.effective_redis_prefix}:realtime:control"
    backoff = 1.0
    had_disconnect = False
    while True:
        client = get_async_redis_pubsub_client()
        if client is None:
            return
        pubsub = client.pubsub()
        try:
            await pubsub.subscribe(channel)
            backoff = 1.0
            if had_disconnect:
                had_disconnect = False
                await revalidate_local_sockets()
            async for message in pubsub.listen():
                if message.get("type") != "message":
                    continue
                try:
                    data = json.loads(message.get("data") or "{}")
                    action = data.get("action")
                    user_id = data.get("user_id")
                    if not isinstance(user_id, str) or not user_id:
                        continue
                    if action == "revoke_community":
                        community_id = data.get("community_id")
                        if isinstance(community_id, str) and community_id:
                            await _local_revoke_user_community_room(user_id, community_id)
                    elif action == "revoke_user":
                        await _local_revoke_user_sockets(user_id)
                except Exception as exc:
                    logger.warning("Realtime control message error (%s)", type(exc).__name__)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            had_disconnect = True
            logger.warning("Realtime control listener disconnected (%s)", type(exc).__name__)
            await asyncio.sleep(backoff)
            backoff = min(backoff * 2.0, 30.0)
        finally:
            try:
                await pubsub.unsubscribe(channel)
                await pubsub.aclose()
            except Exception:
                pass


def start_realtime_control_listener() -> None:
    global _control_task, _revalidate_task
    if not _is_distributed_manager():
        return
    if _control_task is None or _control_task.done():
        _control_task = asyncio.create_task(_realtime_control_loop())
    if _revalidate_task is None or _revalidate_task.done():
        _revalidate_task = asyncio.create_task(_periodic_revalidation_loop())


async def stop_realtime_control_listener() -> None:
    global _control_task, _revalidate_task
    for task in (_control_task, _revalidate_task):
        if task is not None:
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass
    _control_task = None
    _revalidate_task = None


async def graceful_shutdown_socketio() -> int:
    """Disconnect all active Socket.IO clients cleanly during server shutdown."""
    sids = [sid for sid, _ in list(sio.manager.get_participants("/", None))]
    closed = 0
    for sid in sids:
        try:
            await sio.disconnect(sid)
            closed += 1
        except Exception:
            pass
    return closed
