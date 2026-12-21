import { isPrivateMediaAccessPath, subscribePrivateMediaDenial } from '../../services/api';
import { currentPostAccess, onPostRevoked } from '../../services/contentRevocation';
import { currentRoomAccess, onRoomRevoked, roomAllowsPost } from '../../services/resourceAccess';
import { sessionBoundary } from '../../services/sessionBoundary';
import { fitImage, intersect, slideIndex, thumbnailFor, type Box, type Size } from './imageViewerGeometry';

export type Thumbnail = { url: string; natural: Size; image: Box; clip: Box };
export type ViewerImage = {
  id: string;
  preview: string;
  original: string;
  width?: number | null;
  height?: number | null;
  thumbnail: () => Thumbnail | undefined;
};
export type ViewerSource = {
  postId?: string; roomId?: string; shared?: boolean; commentId?: string; messageId?: string;
  studyId?: string; answerId?: string;
};
export type ViewerRequest = {
  id: number;
  images: ViewerImage[];
  initialIndex: number;
  origin?: Thumbnail;
  trigger: HTMLElement;
  keyboard: boolean;
  owns: () => boolean;
  authorized: () => boolean;
  sameSession: () => boolean;
  href: string;
};

const historyField = 'dlinkImageViewer';
type HistoryState = Record<string, unknown> | null;

export function createViewerHistory(transport: {
  href: () => string; state: () => HistoryState;
  push: (state: HistoryState) => void; replace: (state: HistoryState) => void; back: () => void;
  defer?: (work: () => void) => () => void;
}) {
  let owned: { id: number; href: string; previous: HistoryState } | undefined;
  let returning: string | undefined;
  let cancelFallback: (() => void) | undefined;
  return {
    busy: () => returning !== undefined,
    open(id: number) {
      const previous = transport.state();
      try {
        transport.push({ ...previous, [historyField]: id });
        owned = { id, href: transport.href(), previous };
      } catch { /* A viewer can still work if the browser refuses history entries. */ }
    },
    close(takeBack = true) {
      const owner = owned;
      owned = undefined;
      if (!owner || owner.href !== transport.href() || transport.state()?.[historyField] !== owner.id) return;
      if (takeBack) {
        returning = owner.href;
        const release = () => {
          returning = undefined;
          if (transport.href() === owner.href && transport.state()?.[historyField] === owner.id)
            transport.replace(owner.previous);
        };
        cancelFallback = transport.defer?.(release);
        try { transport.back(); }
        catch { cancelFallback?.(); release(); }
      } else {
        transport.replace(owner.previous);
      }
    },
    pop() {
      const current = transport.href();
      const consumed = current === returning || (current === owned?.href && transport.state()?.[historyField] !== owned.id);
      cancelFallback?.();
      cancelFallback = undefined;
      returning = undefined;
      owned = undefined;
      if (transport.state()?.[historyField] !== undefined) {
        const state = { ...transport.state() };
        delete state[historyField];
        transport.replace(state);
      }
      return consumed;
    },
  };
}

const history = createViewerHistory({
  href: () => window.location.href,
  state: () => window.history.state,
  push: (state) => window.history.pushState(state, '', window.location.href),
  replace: (state) => window.history.replaceState(state, '', window.location.href),
  back: () => window.history.back(),
  defer: (work) => {
    const timer = globalThis.setTimeout(work, 750);
    return () => globalThis.clearTimeout(timer);
  },
});

export function captureImageAccess(source: ViewerSource = {}) {
  const session = sessionBoundary.capture();
  const post = source.postId ? currentPostAccess().capture(source.postId) : () => true;
  const room = source.roomId ? currentRoomAccess().captureVersion(source.roomId) : () => true;
  const sameSession = () => !session.signal.aborted && session.viewer === sessionBoundary.capture().viewer;
  return {
    signal: session.signal,
    sameSession,
    owns: () => sameSession() && post() && room() && roomAllowsPost(source.roomId, source.shared),
  };
}

type ViewerSnapshot = { request: ViewerRequest; closing: boolean } | null;
let active: ViewerSnapshot = null;
let source: ViewerSource | undefined;
let dispose: (() => void) | undefined;
let disallowRestore: (() => void) | undefined;
let sequence = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

function clear() {
  dispose?.();
  dispose = undefined;
  disallowRestore = undefined;
  source = undefined;
  active = null;
  emit();
}

function forceClose(takeBack: boolean) {
  if (!active) return;
  disallowRestore?.();
  clear();
  history.close(takeBack);
}

export const imageViewer = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  snapshot: () => active,
  open(images: ViewerImage[], initialIndex: number, trigger: HTMLElement, keyboard: boolean, scope?: ViewerSource) {
    if (!images.length || active || history.busy()) return;
    const access = captureImageAccess(scope);
    if (!access.owns()) return;
    const id = ++sequence;
    let revoked = false;
    disallowRestore = () => { revoked = true; };
    const authorized = () => !revoked && access.owns();
    initialIndex = slideIndex(initialIndex, images.length);
    source = scope;
    active = {
      request: {
        id, images, initialIndex, origin: thumbnailFor(images, initialIndex),
        trigger, keyboard, authorized, sameSession: access.sameSession,
        owns: () => active?.request.id === id && authorized(),
        href: window.location.href,
      },
      closing: false,
    };
    const onAbort = () => forceClose(false);
    access.signal.addEventListener('abort', onAbort, { once: true });
    const assets = new Set(images.flatMap(({ preview, original }) =>
      [isPrivateMediaAccessPath(preview), isPrivateMediaAccessPath(original)].filter(Boolean)));
    const stopMedia = subscribePrivateMediaDenial((asset) => {
      if (assets.has(asset)) forceClose(true);
    });
    const stopPost = onPostRevoked((postId) => {
      if (scope?.postId === postId) forceClose(true);
    });
    const stopRoom = onRoomRevoked((roomId) => {
      if (scope?.roomId === roomId && !access.owns()) forceClose(true);
    });
    dispose = () => {
      access.signal.removeEventListener('abort', onAbort);
      stopMedia();
      stopPost();
      stopRoom();
    };
    history.open(id);
    emit();
  },
  close(id: number) {
    if (active?.request.id !== id || active.closing) return;
    active = { request: active.request, closing: true };
    emit();
    history.close();
  },
  finish(id: number) {
    if (active?.request.id === id && active.closing) clear();
  },
  postDeletionPending(postId: string) {
    if (source?.postId === postId) forceClose(true);
  },
  revokedItem(kind: 'commentId' | 'messageId', id: string) {
    if (source?.[kind] === id) forceClose(true);
  },
  checkStudyAccess(doubts: readonly { id: string; answers: readonly { id: string }[] }[]) {
    if (!source?.studyId) return;
    const doubt = doubts.find(({ id }) => id === source?.studyId);
    const answerId = source.answerId;
    if (!doubt || (answerId && !doubt.answers.some(({ id }) => id === answerId))) forceClose(true);
  },
  pop() {
    const sameScreen = history.pop();
    if (active) {
      if (!sameScreen) clear();
      else if (!active.closing) {
        active = { request: active.request, closing: true };
        emit();
      }
    }
    return sameScreen;
  },
  routeChanged() {
    if (active && active.request.href !== window.location.href) forceClose(false);
  },
};

export function showViewerDialog(dialog: HTMLDialogElement, trigger: HTMLElement) {
  // Native dialogs remember the focused element. Use a temporary target so
  // only our authorization-aware cleanup can return focus to the thumbnail.
  const anchor = document.createElement('span');
  anchor.tabIndex = -1;
  anchor.style.cssText = 'position:fixed;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none';
  const parent = trigger.closest('dialog[open]') ?? document.body;
  parent.append(anchor);
  anchor.focus({ preventScroll: true });
  try {
    dialog.showModal();
  } finally {
    anchor.remove();
  }
}

export function restoreViewerFocus(request: Pick<ViewerRequest, 'href' | 'authorized' | 'trigger'>) {
  if (request.href !== window.location.href || !request.authorized() || !request.trigger.isConnected ||
      request.trigger.closest('[inert]') || !request.trigger.getClientRects().length) return;
  request.trigger.focus({ preventScroll: true });
}

export function captureThumbnail(image?: HTMLImageElement | null): Thumbnail | undefined {
  if (!image?.isConnected || !image.currentSrc || !image.naturalWidth || !image.naturalHeight) return;
  const frame = image.getBoundingClientRect();
  const natural = { width: image.naturalWidth, height: image.naturalHeight };
  const fit = getComputedStyle(image).objectFit;
  const painted = fit === 'cover' || fit === 'contain' ? fitImage(natural, frame, fit) : frame;
  let clip = intersect(painted, frame);
  for (let parent = image.parentElement; clip && parent && parent !== document.body; parent = parent.parentElement) {
    if (getComputedStyle(parent).overflow !== 'visible') clip = intersect(clip, parent.getBoundingClientRect());
  }
  if (clip) clip = intersect(clip, { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight });
  if (clip) return { url: image.currentSrc, natural, image: painted, clip };
}

export function lockViewerScroll(restorePosition: () => boolean) {
  const start = { x: window.scrollX, y: window.scrollY };
  const html = document.documentElement;
  const previous = ['overflow-y', 'scrollbar-gutter'].map((property) => [property,
    html.style.getPropertyValue(property), html.style.getPropertyPriority(property)] as const);
  if (window.innerWidth > html.clientWidth && !getComputedStyle(html).getPropertyValue('scrollbar-gutter').includes('stable'))
    html.style.setProperty('scrollbar-gutter', 'stable');
  html.style.setProperty('overflow-y', 'hidden');
  return () => {
    for (const [property, value, priority] of previous) {
      if (value) html.style.setProperty(property, value, priority);
      else html.style.removeProperty(property);
    }
    if (restorePosition() && (window.scrollX !== start.x || window.scrollY !== start.y)) {
      window.scrollTo({ left: start.x, top: start.y, behavior: 'instant' });
    }
  };
}
