import { io, type Socket } from 'socket.io-client';
import { getApiBaseUrl } from './api';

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

class RealtimeService {
  private socket: Socket | null = null;
  private joinedRooms = new Set<string>();
  private eventListeners = new Map<string, Set<(payload: any) => void>>();

  subscribe<T = any>(event: string, handler: (payload: T) => void): () => void {
    let set = this.eventListeners.get(event);
    if (!set) {
      set = new Set();
      this.eventListeners.set(event, set);
    }
    set.add(handler);
    if (this.socket) {
      this.socket.on(event, handler);
    }
    return () => {
      const current = this.eventListeners.get(event);
      current?.delete(handler);
      if (this.socket) {
        this.socket.off(event, handler);
      }
    };
  }

  connect(
    token: string,
    handlers: {
      onMessage: (msg: RealtimeMessagePayload) => void;
      onError?: (message: string, meta?: { isAuthError: boolean }) => void;
      onConnectChange?: (connected: boolean) => void;
    }
  ): void {
    const baseUrl = getApiBaseUrl();
    if (!baseUrl || !token) return;

    this.disconnect();

    const sock = io(baseUrl, {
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

    sock.on('connect', () => {
      handlers.onConnectChange?.(true);
      this.joinedRooms.forEach((communityId) => {
        sock.emit('community:join', communityId);
      });
    });

    sock.on('disconnect', () => {
      handlers.onConnectChange?.(false);
    });

    sock.on('connect_error', (err) => {
      handlers.onConnectChange?.(false);
      const msg = err?.message || '';
      const isAuthError = /rejected|auth|unauthorized|forbidden|401|403/i.test(msg);
      if (isAuthError) {
        handlers.onError?.(msg || 'Realtime authentication failed', { isAuthError: true });
      }
    });

    sock.io.on('reconnect_failed', () => {
      handlers.onConnectChange?.(false);
      handlers.onError?.('Live chat connection is temporarily unavailable.', {
        isAuthError: false,
      });
    });

    sock.on('community:message', (payload: RealtimeMessagePayload) => {
      handlers.onMessage(payload);
    });

    this.eventListeners.forEach((listeners, event) => {
      listeners.forEach((fn) => {
        sock.on(event, fn);
      });
    });

    this.socket = sock;
  }

  joinCommunity(communityId: string): void {
    this.joinedRooms.add(communityId);
    if (this.socket?.connected) {
      this.socket.emit('community:join', communityId);
    }
  }

  leaveCommunity(communityId: string): void {
    this.joinedRooms.delete(communityId);
    if (this.socket?.connected) {
      this.socket.emit('community:leave', communityId);
    }
  }

  disconnect(): void {
    if (this.socket) {
      this.socket.io.off();
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
    this.joinedRooms.clear();
  }
}

export const realtimeClient = new RealtimeService();
