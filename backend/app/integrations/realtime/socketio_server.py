import asyncio
from collections.abc import Callable, Coroutine
from functools import partial
from typing import Any, TypeVar

import anyio
import socketio

from app.core.config import get_settings
from app.database.session import get_session_factory
from app.models import Community, CommunityMember, User, UserRole
from app.security.jwt import decode_auth_token


def _extract_token(environ: dict[str, Any], auth: Any) -> str | None:
    if isinstance(auth, dict) and isinstance(auth.get("token"), str) and auth["token"].strip():
        token = auth["token"].strip()
        return token[7:].strip() if token.lower().startswith("bearer ") else token
    header = environ.get("HTTP_AUTHORIZATION")
    if isinstance(header, str) and header.lower().startswith("bearer "):
        return header[7:].strip()
    return None


def _authenticate_socket_user(user_id: str, fallback_role: str) -> tuple[bool, str]:
    """Verify live DB user status/onboarding for Socket.IO connect in a dedicated worker session."""
    factory = get_session_factory()
    if factory is None:
        return (True, fallback_role)
    db = factory()
    try:
        user = db.query(User).filter(User.id == user_id).first()
        if user is None or user.isSuspended:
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
        if user is None or user.isSuspended:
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


def _can_join_community(user_id: str, _role: UserRole, community_id: str) -> bool:
    allowed, _, _ = _authorize_community_join(user_id, community_id)
    return allowed


def create_socketio_server() -> socketio.AsyncServer:
    settings = get_settings()
    sio = socketio.AsyncServer(
        async_mode="asgi",
        cors_allowed_origins=[settings.frontend_url],
    )

    @sio.event
    async def connect(sid: str, environ: dict[str, Any], auth: Any = None) -> bool:
        token = _extract_token(environ, auth)
        if not token:
            return False
        try:
            payload = decode_auth_token(token)
        except Exception:
            return False
        allowed, live_role = await anyio.to_thread.run_sync(
            _authenticate_socket_user, payload.user_id, payload.role.value
        )
        if not allowed:
            return False
        await sio.save_session(sid, {"user_id": payload.user_id, "role": live_role})
        await sio.enter_room(sid, f"user:{payload.user_id}")
        await sio.enter_room(sid, "campus:global")
        if live_role in (UserRole.ADMIN.value, UserRole.SUPER_ADMIN.value):
            await sio.enter_room(sid, "role:admin")
        if live_role == UserRole.SUPER_ADMIN.value:
            await sio.enter_room(sid, "role:super_admin")
        return True

    @sio.on("community:join")
    async def on_join(sid: str, community_id: str) -> dict[str, Any]:
        if not isinstance(community_id, str) or not community_id.strip():
            return {"ok": False, "error": "Invalid communityId"}
        session = await sio.get_session(sid)
        user_id = session.get("user_id") if session else None
        if not user_id:
            return {"ok": False, "error": "Authentication required"}
        clean_id = community_id.strip()
        allowed, live_role, err = await anyio.to_thread.run_sync(
            _authorize_community_join, user_id, clean_id
        )
        if live_role:
            await sio.save_session(sid, {"user_id": user_id, "role": live_role})
        if not allowed:
            return {"ok": False, "error": err or "Community membership required"}
        room = f"community:{clean_id}"
        await sio.enter_room(sid, room)
        return {"ok": True, "room": room}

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


async def emit_realtime_event(
    event: str,
    payload: dict[str, Any],
    *,
    rooms: list[str] | tuple[str, ...],
) -> None:
    """Emit a Socket.IO event to one or more authorized rooms after DB commit."""
    delivered: set[str] = set()
    for room in rooms:
        if not room:
            continue
        participants = {sid for sid, _ in sio.manager.get_participants("/", room)}
        if not participants.difference(delivered):
            continue
        duplicates = participants.intersection(delivered)
        await sio.emit(
            event, payload, room=room,
            skip_sid=list(duplicates) if duplicates else None,
        )
        delivered.update(participants)


def emit_realtime_sync(
    event: str,
    payload: dict[str, Any],
    *,
    rooms: list[str] | tuple[str, ...],
) -> None:
    """Thread-safe wrapper for def FastAPI routes to emit Socket.IO events."""
    run_async_from_thread(emit_realtime_event, event, payload, rooms=rooms)


async def revoke_user_community_room(user_id: str, community_id: str) -> int:
    """Immediately remove all active sockets for user_id from community:<community_id>."""
    room = f"community:{community_id}"
    participants = list(sio.manager.get_participants("/", f"user:{user_id}"))
    revoked = 0
    for sid, _ in participants:
        await sio.leave_room(sid, room)
        revoked += 1
    return revoked


async def revoke_user_sockets(user_id: str) -> int:
    """Immediately disconnect and clear rooms for all active sockets of user_id."""
    participants = list(sio.manager.get_participants("/", f"user:{user_id}"))
    revoked = 0
    for sid, _ in participants:
        for room in list(sio.manager.get_rooms(sid, "/")):
            if room != sid:
                await sio.leave_room(sid, room)
        await sio.disconnect(sid)
        revoked += 1
    return revoked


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
