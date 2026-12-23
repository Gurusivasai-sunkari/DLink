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

    sock.on('connect', () => {
      if (!isCurrent()) return;
      handlers.onConnectChange?.(true);
      this.joinedRooms.forEach((communityId) => this.requestJoin(sock, communityId));
    });

    sock.on('disconnect', (reason) => {
      if (!isCurrent()) return;
      handlers.onConnectChange?.(false);
      if (reason === 'io server disconnect') handlers.onServerDisconnect?.();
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
      if (!isCurrent()) return;
      handlers.onConnectChange?.(false);
      handlers.onError?.('Live chat connection is temporarily unavailable.', { isAuthError: false });
    });

    sock.on('community:message', (payload: RealtimeMessagePayload) => {
      if (isCurrent()) handlers.onMessage(payload);
    });

    sock.onAny((event, payload: unknown) => {
      if (isCurrent()) this.eventListeners.get(event)?.forEach((fn) => fn(payload));
    });
  }

  private requestJoin(socket: Socket, id: string) {
    const attempt = {};
    const owner = this.socketOwner;
    this.joinAttempts.set(id, attempt);
    socket.emit('community:join', id, (result?: { ok: boolean; error?: string }) => {
      if (!owner || owner.aborted || socket !== this.socket || this.joinAttempts.get(id) !== attempt) return;
      this.joinAttempts.delete(id);
      if (result?.ok === false && result.error !== 'Session disconnected') {
        this.joinedRooms.delete(id);
        this.onRoomDenied?.(id);
      }
    });
  }

  joinCommunity(communityId: string): void {
    this.joinedRooms.add(communityId);
    if (this.socket?.connected) this.requestJoin(this.socket, communityId);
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
