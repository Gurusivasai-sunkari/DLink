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

const MAX_BULK_BATCH = 50;
const BULK_ACK_TIMEOUT_MS = 10000;
const HEARTBEAT_INTERVAL_MS = 90000;

export class RealtimeService {
  constructor(private readonly createSocket: typeof io = io) {}

  private socket: Socket | null = null;
  private connectionGen = 0;
  private joinedRooms = new Set<string>();
  private confirmedRooms = new Set<string>();
  private pendingRooms = new Set<string>();
  private joinAttempts = new Map<string, object>();
  private retryTimers = new Set<ReturnType<typeof setTimeout>>();
  private roomRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private bulkQueue: Array<{ ids: string[]; attemptNum: number }> = [];
  private bulkInFlight = false;
  private bulkAckTimer?: ReturnType<typeof setTimeout>;
  private onRoomDenied?: (id: string) => void;
  private socketOwner?: AbortSignal;
  private stopOnlineListener?: () => void;
  private stopVisibilityListener?: () => void;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private heartbeatTimer?: ReturnType<typeof setInterval>;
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

  private clearAllJoinTimers(): void {
    if (this.bulkAckTimer !== undefined) {
      clearTimeout(this.bulkAckTimer);
      this.bulkAckTimer = undefined;
    }
    for (const t of this.retryTimers) {
      clearTimeout(t);
    }
    this.retryTimers.clear();
    for (const t of this.roomRetryTimers.values()) {
      clearTimeout(t);
    }
    this.roomRetryTimers.clear();
    this.bulkQueue = [];
    this.bulkInFlight = false;
  }

  private startHeartbeat(sock: Socket, isCurrent: () => boolean): void {
    this.stopHeartbeat();
    const isVisible = () =>
      typeof document === 'undefined' || document.visibilityState === 'visible';
    // Bounded jitter (±15s around 90s) avoids synchronized heartbeat bursts at 1,000 sockets.
    const jitteredMs = HEARTBEAT_INTERVAL_MS - 15000 + Math.floor(Math.random() * 30000);
    this.heartbeatTimer = setInterval(() => {
      if (!isCurrent() || !sock.connected) return;
      if (!isVisible()) return;
      sock.emit('presence:heartbeat');
    }, jitteredMs);
    if (typeof this.heartbeatTimer === 'object' && this.heartbeatTimer !== null && 'unref' in this.heartbeatTimer) {
      (this.heartbeatTimer as { unref?: () => void }).unref?.();
    }
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== undefined) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = undefined;
    }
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

    const rawTransports = String(
      (typeof globalThis !== 'undefined' && (globalThis as { __DLINK_SOCKET_TRANSPORTS__?: string }).__DLINK_SOCKET_TRANSPORTS__) ||
        ''
    );
    const envTransports = rawTransports
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter((t): t is 'websocket' | 'polling' => t === 'websocket' || t === 'polling');
    // Default to websocket-only for the reviewed two-worker backend (polling SID state
    // is per-worker in-memory and fails without worker-level sticky routing).
    const transports: Array<'websocket' | 'polling'> =
      envTransports.length > 0 ? envTransports : ['websocket'];

    const sock = this.createSocket(baseUrl, {
      auth: { token },
      transports,
      tryAllTransports: transports.length > 1,
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 15000,
      randomizationFactor: 0.5,
      timeout: 20000,
    });

    const gen = ++this.connectionGen;
    this.socket = sock;
    this.socketOwner = sessionBoundary.capture().signal;
    this.onRoomDenied = handlers.onRoomDenied;
    const owner = this.socketOwner;
    const isCurrent = () => !owner.aborted && this.socket === sock && this.connectionGen === gen;
    let authRejected = false;
    let idleDisconnected = false;

    const MAX_EXHAUSTED_RETRY_CYCLES = 3;
    let exhaustedRetryAttempt = 0;
    let retryBudgetExhausted = false;
    let internalExhausted = false;
    const clearRetryTimer = () => {
      if (this.retryTimer !== undefined) {
        clearTimeout(this.retryTimer);
        this.retryTimer = undefined;
      }
    };
    const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;
    const isVisible = () => typeof document === 'undefined' || document.visibilityState === 'visible';
    const triggerRecoveryConnect = () => {
      if (!isCurrent() || authRejected || sock.connected) return;
      // socket.io-client v4 keeps sock.active === true even after Manager emits reconnect_failed;
      // tracking internalExhausted explicitly ensures online/visibility recovery actually reconnects.
      if (!sock.active || internalExhausted) {
        internalExhausted = false;
        exhaustedRetryAttempt = 0;
        retryBudgetExhausted = false;
        clearRetryTimer();
        sock.connect();
      }
    };

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      const handleOnline = () => {
        if (!isCurrent() || authRejected) return;
        triggerRecoveryConnect();
      };
      window.addEventListener('online', handleOnline);
      this.stopOnlineListener = () => window.removeEventListener('online', handleOnline);
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      const handleVisibility = () => {
        if (!isCurrent() || authRejected) return;
        if (document.visibilityState === 'visible') {
          if (!sock.connected && (!sock.active || internalExhausted)) {
            triggerRecoveryConnect();
          } else if (sock.connected) {
            sock.emit('presence:heartbeat');
          }
          this.startHeartbeat(sock, isCurrent);
        } else {
          this.stopHeartbeat();
        }
      };
      document.addEventListener('visibilitychange', handleVisibility);
      this.stopVisibilityListener = () => document.removeEventListener('visibilitychange', handleVisibility);
    }

    const scheduleBoundedRetry = () => {
      if (!isCurrent() || authRejected || sock.connected || retryBudgetExhausted) return;
      if (!isOnline() || !isVisible()) return;
      if (exhaustedRetryAttempt >= MAX_EXHAUSTED_RETRY_CYCLES) {
        retryBudgetExhausted = true;
        return;
      }
      if (typeof window === 'undefined' || typeof window.setTimeout !== 'function') return;
      clearRetryTimer();
      exhaustedRetryAttempt += 1;
      const baseMs = Math.min(60000, 15000 * Math.pow(2, exhaustedRetryAttempt - 1));
      const jitterMs = Math.floor(Math.random() * 2000);
      this.retryTimer = window.setTimeout(() => {
        this.retryTimer = undefined;
        if (!isCurrent() || authRejected || sock.connected || !isOnline() || !isVisible()) return;
        sock.connect();
      }, baseMs + jitterMs);
    };

    sock.on('connect', () => {
      if (!isCurrent()) return;
      idleDisconnected = false;
      internalExhausted = false;
      exhaustedRetryAttempt = 0;
      retryBudgetExhausted = false;
      clearRetryTimer();
      // Fresh socket connection: reset per-connection confirmed/pending state and rejoin once.
      this.confirmedRooms.clear();
      this.pendingRooms.clear();
      this.joinAttempts.clear();
      this.clearAllJoinTimers();
      this.startHeartbeat(sock, isCurrent);
      handlers.onConnectChange?.(true);
      const rooms = Array.from(this.joinedRooms);
      if (rooms.length === 1) {
        this.requestJoin(sock, rooms[0]);
      } else if (rooms.length > 1) {
        this.enqueueBulkJoin(sock, rooms, 0);
      }
    });

    sock.on('session:idle_disconnect', () => {
      if (!isCurrent()) return;
      idleDisconnected = true;
      this.stopHeartbeat();
    });

    sock.on('disconnect', (reason) => {
      if (!isCurrent()) return;
      this.stopHeartbeat();
      this.confirmedRooms.clear();
      this.pendingRooms.clear();
      this.clearAllJoinTimers();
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
      internalExhausted = true;
      handlers.onConnectChange?.(false);
      handlers.onError?.('Live chat connection is temporarily unavailable.', { isAuthError: false });
      scheduleBoundedRetry();
    });

    sock.on('community:message', (payload: RealtimeMessagePayload) => {
      if (isCurrent()) handlers.onMessage(payload);
    });

    sock.onAny((event, payload: unknown) => {
      if (isCurrent()) this.eventListeners.get(event)?.forEach((fn) => fn(payload));
    });
  }

  private enqueueBulkJoin(socket: Socket, ids: string[], attemptNum = 0): void {
    const deduped = Array.from(new Set(ids.filter((id) => Boolean(id) && this.joinedRooms.has(id))));
    if (deduped.length === 0) return;
    for (const id of deduped) {
      this.pendingRooms.add(id);
    }
    for (let i = 0; i < deduped.length; i += MAX_BULK_BATCH) {
      this.bulkQueue.push({ ids: deduped.slice(i, i + MAX_BULK_BATCH), attemptNum });
    }
    this.drainBulkQueue(socket);
  }

  private drainBulkQueue(socket: Socket): void {
    if (this.bulkInFlight) return;
    const owner = this.socketOwner;
    const gen = this.connectionGen;
    if (!owner || owner.aborted || socket !== this.socket || !socket.connected) return;

    while (this.bulkQueue.length > 0) {
      const next = this.bulkQueue.shift()!;
      const activeIds = next.ids.filter((id) => this.joinedRooms.has(id) && !this.confirmedRooms.has(id));
      if (activeIds.length === 0) continue;
      this.sendBulkBatch(socket, activeIds, next.attemptNum, gen);
      return;
    }
  }

  private scheduleBatchRetry(socket: Socket, ids: string[], attemptNum: number, gen: number): void {
    const owner = this.socketOwner;
    if (!owner || owner.aborted || gen !== this.connectionGen) return;
    const eligible = ids.filter((id) => this.joinedRooms.has(id) && !this.confirmedRooms.has(id));
    if (eligible.length === 0) return;
    const delayMs = 800 * Math.pow(2, attemptNum) + Math.floor(Math.random() * 400);
    const attemptTokens = new Map<string, object>();
    for (const id of eligible) {
      const token = this.joinAttempts.get(id) ?? {};
      this.joinAttempts.set(id, token);
      attemptTokens.set(id, token);
    }
    const timer = setTimeout(() => {
      this.retryTimers.delete(timer);
      if (owner.aborted || socket !== this.socket || gen !== this.connectionGen || !socket.connected) {
        return;
      }
      // P09: Fence delayed retries by current attempt token and desired room membership.
      const stillDesired = eligible.filter(
        (id) =>
          this.joinedRooms.has(id) &&
          !this.confirmedRooms.has(id) &&
          this.joinAttempts.get(id) === attemptTokens.get(id)
      );
      if (stillDesired.length > 0) {
        this.enqueueBulkJoin(socket, stillDesired, attemptNum + 1);
      }
    }, delayMs);
    this.retryTimers.add(timer);
  }

  private sendBulkBatch(socket: Socket, unique: string[], attemptNum: number, gen: number): void {
    const owner = this.socketOwner;
    if (!owner || owner.aborted || socket !== this.socket || gen !== this.connectionGen) return;

    this.bulkInFlight = true;
    let settled = false;
    const attemptMap = new Map<string, object>();
    for (const id of unique) {
      const token = {};
      attemptMap.set(id, token);
      this.joinAttempts.set(id, token);
      this.pendingRooms.add(id);
    }

    const finishBatch = () => {
      if (settled) return false;
      settled = true;
      if (this.bulkAckTimer !== undefined) {
        clearTimeout(this.bulkAckTimer);
        this.bulkAckTimer = undefined;
      }
      this.bulkInFlight = false;
      return true;
    };

    // P10: ACK timeout prevents queue deadlock on dropped ACKs without falling back to N single joins.
    this.bulkAckTimer = setTimeout(() => {
      if (!finishBatch()) return;
      if (owner.aborted || socket !== this.socket || gen !== this.connectionGen) return;
      const retryable: string[] = [];
      for (const id of unique) {
        if (this.joinAttempts.get(id) === attemptMap.get(id) && this.joinedRooms.has(id)) {
          if (attemptNum < 3) {
            retryable.push(id);
          } else {
            this.pendingRooms.delete(id);
            this.joinAttempts.delete(id);
          }
        }
      }
      if (retryable.length > 0) {
        this.scheduleBatchRetry(socket, retryable, attemptNum, gen);
      }
      this.drainBulkQueue(socket);
    }, BULK_ACK_TIMEOUT_MS);

    socket.emit(
      'community:join_many',
      unique,
      (resp?: {
        ok: boolean;
        code?: string;
        error?: string;
        results?: Record<string, { ok: boolean; error?: string; code?: string }>;
      }) => {
        if (!finishBatch()) return;
        if (owner.aborted || socket !== this.socket || gen !== this.connectionGen) return;
        const transientRetry: string[] = [];
        const results = resp?.results;
        if (!results || typeof results !== 'object') {
          // Never fan out to N individual requests on malformed/transient overload responses.
          for (const id of unique) {
            if (this.joinAttempts.get(id) === attemptMap.get(id) && this.joinedRooms.has(id)) {
              if (attemptNum < 3) {
                transientRetry.push(id);
              } else {
                this.pendingRooms.delete(id);
                this.joinAttempts.delete(id);
              }
            }
          }
        } else {
          for (const id of unique) {
            if (this.joinAttempts.get(id) !== attemptMap.get(id)) continue;
            this.joinAttempts.delete(id);
            this.pendingRooms.delete(id);
            if (!this.joinedRooms.has(id)) continue;
            const entry = results[id];
            if (!entry) {
              // Missing per-room result is treated as transient, never silently assumed ok.
              if (attemptNum < 3) {
                transientRetry.push(id);
              }
              continue;
            }
            if (entry.ok) {
              this.confirmedRooms.add(id);
              continue;
            }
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
              this.confirmedRooms.delete(id);
              this.onRoomDenied?.(id);
            }
          }
        }
        if (transientRetry.length > 0) {
          this.scheduleBatchRetry(socket, transientRetry, attemptNum, gen);
        }
        this.drainBulkQueue(socket);
      }
    );
  }

  private requestJoin(socket: Socket, id: string, attemptNum = 0) {
    const attempt = {};
    const owner = this.socketOwner;
    const gen = this.connectionGen;
    const existingTimer = this.roomRetryTimers.get(id);
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer);
      this.roomRetryTimers.delete(id);
    }
    this.joinAttempts.set(id, attempt);
    this.pendingRooms.add(id);
    socket.emit('community:join', id, (result?: { ok: boolean; error?: string; code?: string }) => {
      if (
        !owner ||
        owner.aborted ||
        socket !== this.socket ||
        gen !== this.connectionGen ||
        this.joinAttempts.get(id) !== attempt
      ) {
        return;
      }
      this.joinAttempts.delete(id);
      this.pendingRooms.delete(id);
      if (!this.joinedRooms.has(id)) return;
      if (result?.ok !== false) {
        this.confirmedRooms.add(id);
        return;
      }
      if (result.error === 'Session disconnected') return;
      const msg = result.error || '';
      const code = result.code || '';
      const isTransient =
        code === 'TEMPORARY_BACKEND_FAILURE' ||
        code === 'RETRYABLE_CAPACITY_FAILURE' ||
        /unavailable|temporarily|timeout|capacity/i.test(msg);
      if (isTransient) {
        if (attemptNum < 3 && this.joinedRooms.has(id)) {
          const delayMs = 800 * Math.pow(2, attemptNum) + Math.floor(Math.random() * 400);
          const timer = setTimeout(() => {
            this.roomRetryTimers.delete(id);
            if (
              !owner.aborted &&
              socket === this.socket &&
              gen === this.connectionGen &&
              socket.connected &&
              this.joinedRooms.has(id) &&
              !this.confirmedRooms.has(id)
            ) {
              this.requestJoin(socket, id, attemptNum + 1);
            }
          }, delayMs);
          this.roomRetryTimers.set(id, timer);
        }
        return;
      }
      this.joinedRooms.delete(id);
      this.confirmedRooms.delete(id);
      this.onRoomDenied?.(id);
    });
  }

  joinCommunity(communityId: string): void {
    if (!communityId) return;
    this.joinedRooms.add(communityId);
    if (
      this.socket?.connected &&
      !this.confirmedRooms.has(communityId) &&
      !this.pendingRooms.has(communityId)
    ) {
      this.requestJoin(this.socket, communityId);
    }
  }

  joinCommunities(communityIds: string[]): void {
    const deduped = Array.from(new Set(communityIds.filter(Boolean)));
    if (deduped.length === 0) return;
    const toJoin: string[] = [];
    for (const id of deduped) {
      this.joinedRooms.add(id);
      // P11: Only emit joins for rooms not already confirmed or pending on this socket.
      if (!this.confirmedRooms.has(id) && !this.pendingRooms.has(id)) {
        toJoin.push(id);
      }
    }
    if (this.socket?.connected && toJoin.length > 0) {
      if (toJoin.length === 1 && !this.bulkInFlight) {
        this.requestJoin(this.socket, toJoin[0]);
      } else {
        this.enqueueBulkJoin(this.socket, toJoin, 0);
      }
    }
  }

  leaveCommunity(communityId: string): void {
    const roomTimer = this.roomRetryTimers.get(communityId);
    if (roomTimer !== undefined) {
      clearTimeout(roomTimer);
      this.roomRetryTimers.delete(communityId);
    }
    this.joinAttempts.delete(communityId);
    this.joinedRooms.delete(communityId);
    this.confirmedRooms.delete(communityId);
    this.pendingRooms.delete(communityId);
    if (this.socket?.connected) {
      this.socket.emit('community:leave', communityId);
    }
  }

  disconnect(): void {
    this.connectionGen += 1;
    this.stopHeartbeat();
    this.stopOnlineListener?.();
    this.stopOnlineListener = undefined;
    this.stopVisibilityListener?.();
    this.stopVisibilityListener = undefined;
    this.clearAllJoinTimers();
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
    this.confirmedRooms.clear();
    this.pendingRooms.clear();
    this.joinAttempts.clear();
    this.socketOwner = undefined;
    this.onRoomDenied = undefined;
  }
}

export const realtimeClient = new RealtimeService();
