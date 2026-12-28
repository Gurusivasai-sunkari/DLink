import { io, type Socket } from 'socket.io-client';
import { getApiBaseUrl } from './api';
import { sessionBoundary } from './sessionBoundary';

export interface RealtimeMessagePayload {
  id: string;
  communityId: string;
  isAnonymous: boolean;
  author: { id: string; displayName: string } | null;
  text: string;
  imageUrl?: string | null;
  fileName?: string | null;
  createdAt: string;
}

export class RealtimeService {
  constructor(private readonly createSocket: typeof io = io) {}

  private socket: Socket | null = null;
  private joinedRooms = new Set<string>();
  private joinAttempts = new Map<string, object>();
  private onRoomDenied?: (id: string) => void;
  private socketOwner?: AbortSignal;
  private stopOnlineListener?: () => void;
  private stopVisibilityListener?: () => void;
  private retryTimer?: number;
  private eventListeners = new Map<string, Set<(payload: any) => void>>();

  subscribe<T = any>(event: string, handler: (payload: T) => void): () => void {
    let set = this.eventListeners.get(event);
    if (!set) {
      set = new Set();
      this.eventListeners.set(event, set);
    }
    set.add(handler);
    return () => {
      const current = this.eventListeners.get(event);
      current?.delete(handler);
      if (current?.size === 0) this.eventListeners.delete(event);
    };
  }

  connect(
    token: string,
    handlers: {
      onMessage: (msg: RealtimeMessagePayload) => void;
      onError?: (message: string, meta?: { isAuthError: boolean }) => void;
      onConnectChange?: (connected: boolean) => void;
      onRoomDenied?: (id: string) => void;
      onServerDisconnect?: () => void;
    }
  ): void {
    const baseUrl = getApiBaseUrl();
    if (!baseUrl || !token) return;

    this.disconnect();

    const sock = this.createSocket(baseUrl, {
      auth: { token },
      transports: ['websocket', 'polling'],
      tryAllTransports: true,
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 15000,
      randomizationFactor: 0.5,
      timeout: 20000,
    });

    this.socket = sock;
    this.socketOwner = sessionBoundary.capture().signal;
    this.onRoomDenied = handlers.onRoomDenied;
    const owner = this.socketOwner;
    const isCurrent = () => !owner.aborted && this.socket === sock;
    let authRejected = false;
    let idleDisconnected = false;

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      const handleOnline = () => {
        if (!isCurrent() || authRejected) return;
        if (!sock.connected && !sock.active) {
          sock.connect();
        }
      };
      window.addEventListener('online', handleOnline);
      this.stopOnlineListener = () => window.removeEventListener('online', handleOnline);
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      const handleVisibility = () => {
        if (document.visibilityState !== 'visible' || !isCurrent() || authRejected) return;
        if (!sock.connected && !sock.active) {
          sock.connect();
        }
      };
      document.addEventListener('visibilitychange', handleVisibility);
      this.stopVisibilityListener = () => document.removeEventListener('visibilitychange', handleVisibility);
    }

    let exhaustedRetryAttempt = 0;
    const clearRetryTimer = () => {
      if (this.retryTimer !== undefined) {
        clearTimeout(this.retryTimer);
        this.retryTimer = undefined;
      }
    };

    sock.on('connect', () => {
      if (!isCurrent()) return;
      idleDisconnected = false;
      exhaustedRetryAttempt = 0;
      clearRetryTimer();
      handlers.onConnectChange?.(true);
      const rooms = Array.from(this.joinedRooms);
      if (rooms.length === 1) {
        this.requestJoin(sock, rooms[0]);
      } else if (rooms.length > 1) {
        this.requestJoinMany(sock, rooms);
      }
    });

    sock.on('session:idle_disconnect', () => {
      if (!isCurrent()) return;
      idleDisconnected = true;
    });

    sock.on('disconnect', (reason) => {
      if (!isCurrent()) return;
      handlers.onConnectChange?.(false);
      // Do not treat intentional server-side idle dormancy disconnect as revocation.
      if (reason === 'io server disconnect' && !idleDisconnected) {
        handlers.onServerDisconnect?.();
      }
    });

    sock.on('connect_error', (err) => {
      if (!isCurrent()) return;
      handlers.onConnectChange?.(false);
      const msg = err?.message || '';
      const isAuthError = /rejected|auth|unauthorized|forbidden|401|403/i.test(msg);
      if (isAuthError) {
        authRejected = true;
        handlers.onError?.(msg || 'Realtime authentication failed', { isAuthError });
      }
    });

    sock.io.on('reconnect_failed', () => {
      if (!isCurrent() || authRejected) return;
      handlers.onConnectChange?.(false);
      handlers.onError?.('Live chat connection is temporarily unavailable.', { isAuthError: false });
      // Bounded post-exhaustion retry with jitter so long backend outages recover
      // automatically without manual refresh while respecting auth rejection/logout.
      if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
        clearRetryTimer();
        exhaustedRetryAttempt = Math.min(exhaustedRetryAttempt + 1, 6);
        const baseMs = Math.min(60000, 15000 * Math.pow(1.5, exhaustedRetryAttempt - 1));
        const jitterMs = Math.floor(Math.random() * 4000);
        this.retryTimer = window.setTimeout(() => {
          this.retryTimer = undefined;
          if (!isCurrent() || authRejected || sock.connected) return;
          sock.connect();
        }, baseMs + jitterMs);
      }
    });

    sock.on('community:message', (payload: RealtimeMessagePayload) => {
      if (isCurrent()) handlers.onMessage(payload);
    });

    sock.onAny((event, payload: unknown) => {
      if (isCurrent()) this.eventListeners.get(event)?.forEach((fn) => fn(payload));
    });
  }

  private requestJoinMany(socket: Socket, ids: string[], attemptNum = 0) {
    const deduped = Array.from(new Set(ids.filter(Boolean)));
    if (deduped.length === 0) return;
    if (deduped.length > 50) {
      for (let i = 0; i < deduped.length; i += 50) {
        this.requestJoinMany(socket, deduped.slice(i, i + 50), attemptNum);
      }
      return;
    }
    const unique = deduped;
    const owner = this.socketOwner;
    const attemptMap = new Map<string, object>();
    for (const id of unique) {
      const token = {};
      attemptMap.set(id, token);
      this.joinAttempts.set(id, token);
    }
    socket.emit(
      'community:join_many',
      unique,
      (resp?: {
        ok: boolean;
        code?: string;
        error?: string;
        results?: Record<string, { ok: boolean; error?: string; code?: string }>;
      }) => {
        if (!owner || owner.aborted || socket !== this.socket) return;
        const transientRetry: string[] = [];
        const results = resp?.results;
        if (!results || typeof results !== 'object') {
          // Older backend without community:join_many support: fall back to single joins.
          for (const id of unique) {
            if (this.joinAttempts.get(id) === attemptMap.get(id) && this.joinedRooms.has(id)) {
              this.requestJoin(socket, id, attemptNum);
            }
          }
          return;
        }
        for (const id of unique) {
          if (this.joinAttempts.get(id) !== attemptMap.get(id)) continue;
          this.joinAttempts.delete(id);
          const entry = results[id];
          if (!entry || entry.ok) continue;
          const code = entry.code || resp?.code || '';
          const msg = entry.error || resp?.error || '';
          if (msg === 'Session disconnected') continue;
          const isTransient =
            code === 'TEMPORARY_BACKEND_FAILURE' ||
            code === 'RETRYABLE_CAPACITY_FAILURE' ||
            /unavailable|temporarily|timeout|capacity/i.test(msg);
          if (isTransient) {
            if (attemptNum < 3 && this.joinedRooms.has(id)) {
              transientRetry.push(id);
            }
          } else {
            this.joinedRooms.delete(id);
            this.onRoomDenied?.(id);
          }
        }
        if (transientRetry.length > 0) {
          const delayMs = 800 * Math.pow(2, attemptNum) + Math.floor(Math.random() * 400);
          setTimeout(() => {
            if (!owner.aborted && socket === this.socket && socket.connected) {
              this.requestJoinMany(socket, transientRetry, attemptNum + 1);
            }
          }, delayMs);
        }
      }
    );
  }

  private requestJoin(socket: Socket, id: string, attemptNum = 0) {
    const attempt = {};
    const owner = this.socketOwner;
    this.joinAttempts.set(id, attempt);
    socket.emit('community:join', id, (result?: { ok: boolean; error?: string; code?: string }) => {
      if (!owner || owner.aborted || socket !== this.socket || this.joinAttempts.get(id) !== attempt) return;
      this.joinAttempts.delete(id);
      if (result?.ok === false && result.error !== 'Session disconnected') {
        const msg = result.error || '';
        const code = result.code || '';
        const isTransient =
          code === 'TEMPORARY_BACKEND_FAILURE' ||
          code === 'RETRYABLE_CAPACITY_FAILURE' ||
          /unavailable|temporarily|timeout|capacity/i.test(msg);
        if (isTransient) {
          // Keep room membership intent on transient infrastructure failures and
          // retry with bounded exponential backoff + jitter.
          if (attemptNum < 3 && this.joinedRooms.has(id)) {
            const delayMs = 800 * Math.pow(2, attemptNum) + Math.floor(Math.random() * 400);
            setTimeout(() => {
              if (!owner.aborted && socket === this.socket && socket.connected && this.joinedRooms.has(id)) {
                this.requestJoin(socket, id, attemptNum + 1);
              }
            }, delayMs);
          }
          return;
        }
        this.joinedRooms.delete(id);
        this.onRoomDenied?.(id);
      }
    });
  }

  joinCommunity(communityId: string): void {
    this.joinedRooms.add(communityId);
    if (this.socket?.connected) this.requestJoin(this.socket, communityId);
  }

  joinCommunities(communityIds: string[]): void {
    const deduped = Array.from(new Set(communityIds.filter(Boolean)));
    if (deduped.length === 0) return;
    const toJoin: string[] = [];
    for (const id of deduped) {
      if (!this.joinedRooms.has(id)) {
        this.joinedRooms.add(id);
        toJoin.push(id);
      } else if (this.socket?.connected) {
        toJoin.push(id);
      }
    }
    if (this.socket?.connected && toJoin.length > 0) {
      if (toJoin.length === 1) {
        this.requestJoin(this.socket, toJoin[0]);
      } else {
        this.requestJoinMany(this.socket, toJoin);
      }
    }
  }

  leaveCommunity(communityId: string): void {
    this.joinAttempts.delete(communityId);
    this.joinedRooms.delete(communityId);
    if (this.socket?.connected) {
      this.socket.emit('community:leave', communityId);
    }
  }

  disconnect(): void {
    this.stopOnlineListener?.();
    this.stopOnlineListener = undefined;
    this.stopVisibilityListener?.();
    this.stopVisibilityListener = undefined;
    if (this.retryTimer !== undefined) {
      clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
    }
    if (this.socket) {
      this.socket.io.off();
      this.socket.offAny();
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
    this.joinedRooms.clear();
    this.joinAttempts.clear();
    this.socketOwner = undefined;
    this.onRoomDenied = undefined;
  }
}

export const realtimeClient = new RealtimeService();
