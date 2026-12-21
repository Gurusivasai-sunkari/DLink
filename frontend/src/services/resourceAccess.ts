import { sessionBoundary } from './sessionBoundary';
import { navigationState } from './navigationState';

export function createResourceAccess() {
  const revoked = new Set<string>();
  let revision = 0;
  const versions = new Map<string, number>();
  function captureVersion(id: string) {
    const { signal } = sessionBoundary.capture();
    const version = versions.get(id);
    return () => !signal.aborted && versions.get(id) === version;
  }
  return {
    revision: () => revision,
    allows(id: string) { return !revoked.has(id); },
    version(id: string) { return versions.get(id) ?? 0; },
    captureVersion,
    capture(id: string) {
      const ownsVersion = captureVersion(id);
      return () => ownsVersion() && !revoked.has(id);
    },
    deny(id: string) {
      revision += 1;
      revoked.add(id);
      versions.set(id, (versions.get(id) ?? 0) + 1);
    },
    allow(id: string, renew = false) {
      if (revoked.delete(id) || renew) {
        revision += 1;
        versions.set(id, (versions.get(id) ?? 0) + 1);
      }
    },
  };
}

export function createLatestRequest() {
  let version = 0;
  return {
    start() {
      const request = ++version;
      const { signal } = sessionBoundary.capture();
      return () => !signal.aborted && request === version;
    },
    invalidate() { version += 1; },
  };
}

export function authorizedPost<T extends { id: string }>(
  postId: string | null, cached: T | undefined, fetched: T | null, deniedId: string | null,
) {
  if (!postId || postId === deniedId) return undefined;
  return cached?.id === postId ? cached : fetched?.id === postId ? fetched : undefined;
}

let roomOwner: AbortSignal | undefined;
let roomAccess = createResourceAccess();
const campusVisibleRooms = new Set<string>();
const roomListeners = new Set<(id: string) => void>();

export function currentRoomAccess() {
  const { signal } = sessionBoundary.capture();
  if (roomOwner !== signal) {
    roomOwner = signal;
    roomAccess = createResourceAccess();
    campusVisibleRooms.clear();
  }
  return roomAccess;
}

export function revokeRoom(id: string, keepCampusPosts = false) {
  navigationState.revoke(id);
  const access = currentRoomAccess();
  const keep = keepCampusPosts && (access.allows(id) || campusVisibleRooms.has(id));
  access.deny(id);
  if (keep) campusVisibleRooms.add(id);
  else campusVisibleRooms.delete(id);
  roomListeners.forEach((listener) => listener(id));
}

export function onRoomRevoked(listener: (id: string) => void) {
  roomListeners.add(listener);
  return () => { roomListeners.delete(listener); };
}

export function roomAllowsPost(id?: string, shared?: boolean) {
  return !id || currentRoomAccess().allows(id) || Boolean(shared && campusVisibleRooms.has(id));
}
