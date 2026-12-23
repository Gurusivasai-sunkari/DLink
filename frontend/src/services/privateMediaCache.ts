import { denialStatus, ownerKey, requireCurrentSession, sessionBoundary } from './sessionBoundary';

type Variant = 'original' | 'feed' | 'thumb';
type SignedMedia = { url: string; expiresAt: string | null; expiresInSeconds: number | null; dispose?: () => void };

export function createPrivateMediaCache(
  load: (asset: string, variant: Variant) => Promise<SignedMedia>,
  isAllowedUrl: (url: string) => boolean,
  now = Date.now,
) {
  const entries = new Map<string, { url: string; until: number; dispose?: () => void }>();
  const inFlight = new Map<string, Promise<string>>();
  const listeners = new Set<(asset: string) => void>();
  let owner: AbortSignal | undefined;
  function remove(key: string) { entries.get(key)?.dispose?.(); entries.delete(key); }
  function clear() { for (const key of entries.keys()) remove(key); }

  function invalidate(asset: string, variant?: Variant, denied = false) {
    const session = sessionBoundary.capture();
    const variants: Variant[] = variant ? [variant] : ['original', 'feed', 'thumb'];
    for (const kind of variants) {
      const key = ownerKey(session, JSON.stringify([asset, kind]));
      remove(key);
      inFlight.delete(key);
    }
    if (denied) listeners.forEach((notify) => notify(asset));
  }

  async function resolve(asset: string, variant: Variant): Promise<string> {
    const session = sessionBoundary.capture();
    if (!session.viewer) throw new DOMException('No authenticated media viewer.', 'AbortError');
    if (owner !== session.signal) {
      clear();
      inFlight.clear();
      owner = session.signal;
      owner.addEventListener('abort', () => {
        clear();
        inFlight.clear();
        owner = undefined;
      }, { once: true });
    }
    const key = ownerKey(session, JSON.stringify([asset, variant]));
    const cached = entries.get(key);
    if (cached && cached.until > now()) return cached.url;
    remove(key);
    const pending = inFlight.get(key);
    if (pending) return pending;

    const startedAt = now();
    const request = load(asset, variant).then((result) => {
      try {
        requireCurrentSession(session.signal);
        if (inFlight.get(key) !== request) throw new DOMException('Media request invalidated.', 'AbortError');
        if (!isAllowedUrl(result.url)) throw new Error('Refusing insecure media URL.');
      } catch (error) { result.dispose?.(); throw error; }
      const expiry = result.expiresAt ? Date.parse(result.expiresAt) : NaN;
      const relativeExpiry = result.expiresInSeconds === null ? Infinity : startedAt + result.expiresInSeconds * 1000;
      const endsAt = Math.min(Number.isFinite(expiry) ? expiry : Infinity, relativeExpiry);
      if (endsAt <= now()) { result.dispose?.(); throw new Error('Media URL expired.'); }
      if (Number.isFinite(endsAt)) {
        remove(key);
        entries.set(key, { url: result.url, until: endsAt - 30_000, dispose: result.dispose });
        if (entries.size > 128) remove(entries.keys().next().value!);
      }
      return result.url;
    }).catch((error: unknown) => {
      if (!session.signal.aborted && inFlight.get(key) === request &&
          typeof error === 'object' && error !== null && 'status' in error &&
          typeof error.status === 'number' && denialStatus(error.status)) {
        invalidate(asset, undefined, true);
      }
      throw error;
    }).finally(() => {
      if (inFlight.get(key) === request) inFlight.delete(key);
    });
    inFlight.set(key, request);
    return request;
  }

  return {
    resolve,
    invalidate,
    subscribe(notify: (asset: string) => void) {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
  };
}
