from typing import Any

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


def _can_join_community(user_id: str, role: UserRole, community_id: str) -> bool:
    factory = get_session_factory()
    if factory is None:
        return False
    db = factory()
    try:
        comm = db.query(Community).filter(Community.id == community_id).first()
        if comm is None or not comm.isActive or comm.isArchived:
            return False
        if role in (UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MODERATOR):
            return True
        member = (
            db.query(CommunityMember)
            .filter(
                CommunityMember.userId == user_id,
                CommunityMember.communityId == community_id,
                CommunityMember.status == "JOINED",
            )
            .first()
        )
        return member is not None
    finally:
        db.close()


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
        factory = get_session_factory()
        if factory is not None:
            db = factory()
            try:
                user = db.query(User).filter(User.id == payload.user_id).first()
                if user is None or user.isSuspended:
                    return False
                if user.role == UserRole.STUDENT and not user.onboardingCompleted:
                    return False
                live_role = user.role.value
            finally:
                db.close()
        else:
            live_role = payload.role.value
        await sio.save_session(sid, {"user_id": payload.user_id, "role": live_role})
        return True

    @sio.on("community:join")
    async def on_join(sid: str, community_id: str) -> dict[str, Any]:
        if not isinstance(community_id, str) or not community_id.strip():
            return {"ok": False, "error": "Invalid communityId"}
        session = await sio.get_session(sid)
        user_id = session.get("user_id") if session else None
        role_raw = session.get("role") if session else None
        if not user_id or not role_raw:
            return {"ok": False, "error": "Authentication required"}
        if not _can_join_community(user_id, UserRole(role_raw), community_id.strip()):
            return {"ok": False, "error": "Community membership required"}
        room = f"community:{community_id.strip()}"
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
