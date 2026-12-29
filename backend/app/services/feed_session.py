"""Bounded, viewer-bound, scope-bound stable recommendation sessions for For You.

Supports BOTH single-worker in-process storage AND multi-worker shared Redis
storage so Worker 1 can create a feed session and Worker 2 can serve page 2+
with zero duplicates, zero skipped candidates, and zero reliance on sticky
worker routing.

Safety guarantees:
- Strictly bounded memory:
  - In-process LRU capped at ``_MAX_SESSIONS`` (2048) × ``_MAX_CANDIDATES`` (200).
  - Redis keys carry explicit ``EX = _SESSION_TTL_SECONDS`` (300s) and store
    only minimal post IDs (never private payloads or anonymous author IDs).
- Viewer-bound: HMAC-signed cursor issued to user A is rejected for user B.
- Scope-bound: cursor for ``for_you`` is rejected for any other filter,
  community, category, or hashtag scope.
- Bind-isolated: keyed by SQLAlchemy bind URL hash so isolated test databases
  never cross-contaminate.
- Permission-safe: every page read still re-applies live SQL moderation,
  archive, membership, and visibility filters.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import os
import secrets
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.integrations.redis_client import get_redis_client
from app.services.feed_cache import bind_cache_key

logger = logging.getLogger(__name__)

_MAX_SESSIONS = 2048
_MAX_CANDIDATES = 200
_MAX_CONTINUATION_OFFSET = 50000
_SESSION_TTL_SECONDS = 300


def _resolve_token_secret() -> bytes:
    """Derive a stable cross-worker HMAC key from JWT_SECRET (or ephemeral in tests)."""
    try:
        raw = get_settings().jwt_secret or ""
        if len(raw) >= 16:
            return hashlib.sha256(f"dlink-feed-cursor:{raw}".encode("utf-8")).digest()
    except Exception:
        pass
    env_fallback = os.environ.get("JWT_SECRET", "")
    if env_fallback:
        return hashlib.sha256(f"dlink-feed-cursor:{env_fallback}".encode("utf-8")).digest()
    return secrets.token_bytes(32)


@dataclass(slots=True)
class FeedSessionSnapshot:
    session_id: str
    bind_key: str
    user_id: str
    scope_key: str
    ordered_post_ids: tuple[str, ...]
    created_at_mono: float


def make_scope_key(
    *,
    filter_norm: str,
    community_id: str | None,
    category: str | None,
    tag_slug: str | None,
) -> str:
    raw = f"{filter_norm}|{community_id or ''}|{category or ''}|{tag_slug or ''}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:20]


def _sign_cursor(session_id: str, user_id: str, scope_key: str, offset: int) -> str:
    secret = _resolve_token_secret()
    payload = f"{session_id}.{scope_key}.{offset}".encode("ascii")
    mac = hmac.new(
        secret,
        payload + b"." + user_id.encode("utf-8"),
        hashlib.sha256,
    ).digest()[:12]
    raw = payload + b"." + base64.urlsafe_b64encode(mac).rstrip(b"=")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _datetime_to_epoch_us(dt: datetime) -> int:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    else:
        dt = dt.astimezone(timezone.utc)
    epoch = datetime(1970, 1, 1, tzinfo=timezone.utc)
    delta = dt - epoch
    return ((delta.days * 86400) + delta.seconds) * 1_000_000 + delta.microseconds


def _epoch_us_to_datetime(us: int) -> datetime:
    from datetime import timedelta
    return datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(microseconds=us)


def encode_keyset_cursor(
    *,
    session_id: str,
    user_id: str,
    scope_key: str,
    offset: int,
    anchor_created_at: datetime,
    anchor_post_id: str,
) -> str | None:
    """Encode an HMAC-signed viewer/scope-bound keyset continuation cursor.

    Survives 5-minute Redis session TTL expiry on deep scroll (page 11+, 500+ posts)
    without re-ranking or falling back to SQL OFFSET.
    """
    if offset < 0 or offset > _MAX_CONTINUATION_OFFSET or not anchor_post_id:
        return None
    secret = _resolve_token_secret()
    ts_us = _datetime_to_epoch_us(anchor_created_at)
    # Encode post_id in urlsafe base64 so arbitrary ID characters (e.g. '.', '-') stay unambiguous.
    pid_b64 = base64.urlsafe_b64encode(anchor_post_id.encode("utf-8")).rstrip(b"=").decode("ascii")
    payload = f"k.{session_id}.{scope_key}.{offset}.{ts_us}.{pid_b64}".encode("ascii")
    mac = hmac.new(
        secret,
        payload + b"." + user_id.encode("utf-8"),
        hashlib.sha256,
    ).digest()[:12]
    raw = payload + b"." + base64.urlsafe_b64encode(mac).rstrip(b"=")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def decode_keyset_cursor(
    cursor: str | None,
    *,
    user_id: str,
    expected_scope_key: str,
) -> tuple[str, int, datetime, str] | None:
    """Validate and decode a signed keyset cursor -> (session_id, offset, anchor_dt, anchor_id)."""
    if not cursor or len(cursor) > 512:
        return None
    try:
        secret = _resolve_token_secret()
        padded = cursor + "=" * (-len(cursor) % 4)
        raw = base64.urlsafe_b64decode(padded.encode("ascii"))
        parts = raw.split(b".")
        if len(parts) != 7 or parts[0] != b"k":
            return None
        prefix_b, session_id_b, scope_b, offset_b, ts_b, pid_b, sig_b = parts
        payload = b".".join((prefix_b, session_id_b, scope_b, offset_b, ts_b, pid_b))
        expected_mac = hmac.new(
            secret,
            payload + b"." + user_id.encode("utf-8"),
            hashlib.sha256,
        ).digest()[:12]
        expected_sig = base64.urlsafe_b64encode(expected_mac).rstrip(b"=")
        if not hmac.compare_digest(sig_b, expected_sig):
            return None
        if scope_b.decode("ascii") != expected_scope_key:
            return None
        offset = int(offset_b.decode("ascii"))
        if offset < 0 or offset > _MAX_CONTINUATION_OFFSET:
            return None
        ts_us = int(ts_b.decode("ascii"))
        pid_padded = pid_b + b"=" * (-len(pid_b) % 4)
        anchor_id = base64.urlsafe_b64decode(pid_padded).decode("utf-8")
        if not anchor_id:
            return None
        return session_id_b.decode("ascii"), offset, _epoch_us_to_datetime(ts_us), anchor_id
    except Exception:
        return None


def decode_cursor(
    cursor: str | None,
    *,
    user_id: str,
    expected_scope_key: str,
) -> tuple[str, int] | None:
    """Validate and decode an opaque viewer-bound, scope-bound cursor."""
    if not cursor or len(cursor) > 512:
        return None
    # Support signed keyset cursors transparently for callers needing only (session_id, offset).
    ks = decode_keyset_cursor(cursor, user_id=user_id, expected_scope_key=expected_scope_key)
    if ks is not None:
        return ks[0], ks[1]
    try:
        secret = _resolve_token_secret()
        padded = cursor + "=" * (-len(cursor) % 4)
        raw = base64.urlsafe_b64decode(padded.encode("ascii"))
        parts = raw.split(b".")
        if len(parts) != 4:
            return None
        session_id_b, scope_b, offset_b, sig_b = parts
        payload = b".".join((session_id_b, scope_b, offset_b))
        expected_mac = hmac.new(
            secret,
            payload + b"." + user_id.encode("utf-8"),
            hashlib.sha256,
        ).digest()[:12]
        expected_sig = base64.urlsafe_b64encode(expected_mac).rstrip(b"=")
        if not hmac.compare_digest(sig_b, expected_sig):
            return None
        if scope_b.decode("ascii") != expected_scope_key:
            return None
        offset = int(offset_b.decode("ascii"))
        if offset < 0 or offset > _MAX_CONTINUATION_OFFSET:
            return None
        return session_id_b.decode("ascii"), offset
    except Exception:
        return None


_HEX24_CHARS = frozenset("0123456789abcdef")


def _encode_session_payload(user_id: str, scope_key: str, ids: tuple[str, ...]) -> str:
    """Lossless compact encoding for Redis feed sessions (R10-02).

    Reduces Redis MEMORY USAGE by ~41% for standard 24-char hex IDs while
    remaining UTF-8 JSON compatible (safe with decode_responses=True) and
    preserving exact fallback for any non-hex24 identifiers.
    """
    if ids and all(len(i) == 24 and all(c in _HEX24_CHARS for c in i) for i in ids):
        raw_bin = b"".join(bytes.fromhex(i) for i in ids)
        return json.dumps(
            {
                "v": 2,
                "u": user_id,
                "s": scope_key,
                "h": base64.urlsafe_b64encode(raw_bin).decode("ascii").rstrip("="),
            },
            separators=(",", ":"),
        )
    return json.dumps({"u": user_id, "s": scope_key, "ids": list(ids)}, separators=(",", ":"))


def _decode_session_payload(raw: str | bytes) -> tuple[str | None, str | None, tuple[str, ...]]:
    data = json.loads(raw)
    u = data.get("u")
    s = data.get("s")
    if data.get("v") == 2 and isinstance(data.get("h"), str):
        b64 = data["h"]
        padded = b64 + "=" * (-len(b64) % 4)
        raw_bin = base64.urlsafe_b64decode(padded.encode("ascii"))
        if len(raw_bin) % 12 != 0:
            raise ValueError("Invalid compact feed session binary length")
        ids = tuple(raw_bin[i : i + 12].hex() for i in range(0, len(raw_bin), 12))
        return u, s, ids
    return u, s, tuple(data.get("ids") or ())


class _FeedSessionStore:
    def __init__(
        self,
        *,
        max_sessions: int = _MAX_SESSIONS,
        ttl_seconds: float = float(_SESSION_TTL_SECONDS),
    ) -> None:
        self._max_sessions = max_sessions
        self._ttl_seconds = ttl_seconds
        self._lock = threading.Lock()
        self._sessions: OrderedDict[str, FeedSessionSnapshot] = OrderedDict()

    def _redis_key(self, bind_key: str, session_id: str) -> str:
        prefix = get_settings().effective_redis_prefix
        return f"{prefix}:fs:{bind_key}:{session_id}"

    def create(
        self,
        db: Session,
        *,
        user_id: str,
        scope_key: str,
        ordered_post_ids: list[str],
    ) -> FeedSessionSnapshot:
        sid = secrets.token_hex(12)
        bkey = bind_cache_key(db)
        now = time.monotonic()
        ids = tuple(ordered_post_ids[:_MAX_CANDIDATES])
        snap = FeedSessionSnapshot(
            session_id=sid,
            bind_key=bkey,
            user_id=user_id,
            scope_key=scope_key,
            ordered_post_ids=ids,
            created_at_mono=now,
        )

        # Prefer shared Redis when enabled so any worker can serve subsequent pages.
        rclient = get_redis_client()
        if rclient is not None:
            try:
                body = _encode_session_payload(user_id, scope_key, ids)
                rclient.set(self._redis_key(bkey, sid), body, ex=_SESSION_TTL_SECONDS)
                return snap
            except Exception as exc:
                logger.warning("Redis feed session write failed (%s); using local fallback", type(exc).__name__)

        with self._lock:
            self._evict_expired_locked(now)
            self._sessions[sid] = snap
            self._sessions.move_to_end(sid)
            while len(self._sessions) > self._max_sessions:
                self._sessions.popitem(last=False)
        return snap

    def get(
        self,
        db: Session,
        *,
        session_id: str,
        user_id: str,
        scope_key: str,
    ) -> FeedSessionSnapshot | None:
        now = time.monotonic()
        bkey = bind_cache_key(db)

        rclient = get_redis_client()
        if rclient is not None:
            try:
                raw = rclient.get(self._redis_key(bkey, session_id))
                if raw is not None:
                    u, s, ids = _decode_session_payload(raw)
                    if u != user_id or s != scope_key:
                        return None
                    return FeedSessionSnapshot(
                        session_id=session_id,
                        bind_key=bkey,
                        user_id=user_id,
                        scope_key=scope_key,
                        ordered_post_ids=ids,
                        created_at_mono=now,
                    )
                return None
            except Exception as exc:
                logger.warning("Redis feed session read failed (%s); checking local fallback", type(exc).__name__)

        with self._lock:
            snap = self._sessions.get(session_id)
            if snap is None:
                return None
            if (now - snap.created_at_mono) >= self._ttl_seconds:
                self._sessions.pop(session_id, None)
                return None
            if snap.bind_key != bkey or snap.user_id != user_id or snap.scope_key != scope_key:
                return None
            self._sessions.move_to_end(session_id)
            return snap

    def next_cursor(
        self,
        snap: FeedSessionSnapshot,
        next_offset: int,
        *,
        allow_continuation: bool = False,
    ) -> str | None:
        # REVIEW-11A (E01): Never generate a cursor offset that decode_cursor() would reject.
        if next_offset < 0 or next_offset > _MAX_CONTINUATION_OFFSET:
            return None
        if next_offset >= len(snap.ordered_post_ids) and not allow_continuation:
            return None
        return _sign_cursor(snap.session_id, snap.user_id, snap.scope_key, next_offset)

    def clear(self) -> None:
        with self._lock:
            self._sessions.clear()

    def stats(self) -> dict[str, int]:
        now = time.monotonic()
        with self._lock:
            self._evict_expired_locked(now)
            return {"activeSessions": len(self._sessions), "maxSessions": self._max_sessions}

    def _evict_expired_locked(self, now: float) -> None:
        expired = [k for k, v in self._sessions.items() if (now - v.created_at_mono) >= self._ttl_seconds]
        for k in expired:
            self._sessions.pop(k, None)


feed_session_store = _FeedSessionStore()
