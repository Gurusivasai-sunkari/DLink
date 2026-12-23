import { ApiError } from './api';
import { sessionBoundary } from './sessionBoundary';
import type { CommunityPost } from '../types';

export interface BookmarkState {
  postId: string;
  bookmarked: boolean;
  available: boolean;
  eligible?: boolean;
  bookmarkId?: string | null;
  bookmarkedAt?: string | null;
}
export interface BookmarkConfirmation {
  bookmarked: boolean;
  bookmarkId?: string | null;
  bookmarkedAt?: string | null;
  eventId?: string;
}
export interface SavedPageResult { items: CommunityPost[]; nextCursor: string | null; hasMore: boolean }
export interface SavedSnapshot {
  posts: CommunityPost[];
  status: 'idle' | 'loading' | 'ready' | 'error' | 'denied' | 'expired';
  refreshing: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  nextCursor: string | null;
  error?: string;
  moreError?: string;
  revision: number;
}
type Dependencies = {
  page: (cursor: string | undefined, signal: AbortSignal) => Promise<SavedPageResult>;
  resolve: (ids: string[], signal: AbortSignal) => Promise<{ items: CommunityPost[]; states: BookmarkState[] }>;
  states: (ids: string[], signal: AbortSignal) => Promise<BookmarkState[]>;
  allowed: (post: CommunityPost) => boolean;
  unavailable: (id: string, post?: CommunityPost) => void;
  bookmarkChanged?: (state: BookmarkState) => void;
  hasExternalPost?: (id: string) => boolean;
  invalidateReads?: () => void;
  maximum?: number;
};
const empty = (): SavedSnapshot => ({ posts: [], status: 'idle', refreshing: false,
  loadingMore: false, hasMore: false, nextCursor: null, revision: 0 });

export function withSavedCommentTotals(before: CommunityPost, next: CommunityPost): CommunityPost {
  if (before === next || before.commentCount === undefined || next.commentCount !== before.commentCount ||
      before.comments === next.comments) return next;
  const count = (comments: CommunityPost['comments']): number => comments.reduce((sum, comment) =>
    sum + (comment.moderationStatus === 'published' ? 1 + count(comment.replies ?? []) : 0), 0);
  const previous = count(before.comments), current = count(next.comments);
  const rootDelta = next.comments.filter(c => c.moderationStatus === 'published').length -
    before.comments.filter(c => c.moderationStatus === 'published').length;
  return { ...next, commentCount: Math.max(current, before.commentCount + current - previous),
    replyCount: before.replyCount === undefined ? undefined : Math.max(0, before.replyCount + current - previous - rootDelta) };
}

/** One session-owned collection; transport, live access rules and UI remain in existing owners. */
export function createSavedPosts(deps: Dependencies) {
  const maximum = Math.max(100, Math.min(deps.maximum ?? 1000, 1000));
  const entries = new Map<string, CommunityPost>();
  const edits = new Map<string, { sequence: number; post?: CommunityPost }>();
  const pending = new Set<string>();
  const denied = new Set<string>();
  const listeners = new Set<() => void>();
  const seenEvents = new Set<string>();
  const queued = new Set<string>();
  const forced = new Map<string, number>();
  const hints = new Map<string, Set<string>>();
  let state = empty();
  let owner: AbortSignal | undefined;
  let sequence = 0;
  let generation = 0;
  let active = false;
  let dirty = false;
  let initial: Promise<void> | undefined;
  let additional: Promise<void> | undefined;
  let additionalAbort: AbortController | undefined;
  let eventWork: Promise<void> | undefined;

  function reset(notify = true) {
    generation++; sequence++;
    additionalAbort?.abort(); additionalAbort = undefined;
    entries.clear(); edits.clear(); pending.clear(); denied.clear(); seenEvents.clear(); queued.clear(); hints.clear(); forced.clear();
    initial = additional = eventWork = undefined;
    active = false; dirty = false; state = empty();
    if (notify) listeners.forEach(fn => fn());
  }
  function bind() {
    const session = sessionBoundary.capture();
    if (owner !== session.signal) {
      if (owner) reset(false);
      owner = session.signal;
      const signal = owner;
      signal.addEventListener('abort', () => { if (owner === signal) reset(); }, { once: true });
    }
    return session;
  }
  function own(signal: AbortSignal, version = generation) {
    return !signal.aborted && owner === signal && version === generation;
  }
  function remember(event?: string) {
    if (!event) return;
    seenEvents.add(event);
    if (seenEvents.size > 256) seenEvents.delete(seenEvents.values().next().value!);
    for (const values of hints.values()) values.delete(event);
  }
  function order(posts: CommunityPost[]) {
    return posts.sort((a, b) => {
      const difference = Date.parse(b.bookmarkedAt ?? '') - Date.parse(a.bookmarkedAt ?? '');
      return (Number.isFinite(difference) ? difference : 0) || (b.bookmarkId ?? b.id).localeCompare(a.bookmarkId ?? a.id);
    });
  }
  function emit(patch: Partial<SavedSnapshot> = {}, olderWindow = false) {
    let posts = order([...entries.values()].filter(p => p.bookmarked && !denied.has(p.id) && deps.allowed(p)));
    if (posts.length > maximum) {
      const window = olderWindow ? posts.slice(-maximum) : posts.slice(0, maximum);
      const kept = new Set(window.map(post => post.id));
      // A rolling window retains the older pages being traversed and the forward cursor.
      for (const [id] of entries) if (!kept.has(id) && !pending.has(id)) entries.delete(id);
      posts = posts.filter(post => kept.has(post.id) || pending.has(post.id));
    }
    while (edits.size > maximum * 2 && !initial && !additional) {
      const key = edits.keys().next().value!;
      if (pending.has(key)) break;
      edits.delete(key);
    }
    state = { ...state, ...patch, posts, revision: state.revision + 1 };
    listeners.forEach(fn => fn());
  }
  function touch(id: string, post?: CommunityPost) {
    edits.delete(id); edits.set(id, { sequence: ++sequence, post });
  }
  function merge(post: CommunityPost, started: number) {
    if (denied.has(post.id) || !deps.allowed(post)) return;
    const changed = edits.get(post.id);
    if (changed && changed.sequence > started) {
      if (entries.has(post.id)) return;
      if (changed.post?.bookmarked) entries.set(post.id, changed.post);
      return;
    }
    if (pending.has(post.id)) return;
    const current = entries.get(post.id);
    // Preserve object identity when refresh returns identical bounded data.
    entries.set(post.id, current && JSON.stringify(current) === JSON.stringify(post) ? current : post);
    deps.bookmarkChanged?.({ postId: post.id, bookmarked: Boolean(post.bookmarked), available: true,
      bookmarkId: post.bookmarkId, bookmarkedAt: post.bookmarkedAt });
  }
  function deny(id: string) {
    const post = entries.get(id);
    denied.add(id);
    if (denied.size > maximum * 2) denied.delete(denied.values().next().value!);
    entries.delete(id); touch(id);
    return post;
  }
  function acceptStates(values: BookmarkState[], started: number) {
    for (const value of values) {
      if ((edits.get(value.postId)?.sequence ?? 0) > started || pending.has(value.postId)) continue;
      if (!value.available) {
        const post = deny(value.postId);
        deps.unavailable(value.postId, post);
      } else if (!value.bookmarked || value.eligible === false) {
        entries.delete(value.postId); touch(value.postId);
      } else {
        const post = entries.get(value.postId);
        if (post) entries.set(value.postId, { ...post, bookmarked: true,
          bookmarkId: value.bookmarkId ?? post.bookmarkId, bookmarkedAt: value.bookmarkedAt ?? post.bookmarkedAt });
      }
      deps.bookmarkChanged?.(value);
    }
  }
  function failure(error: unknown, more = false) {
    const status = error instanceof ApiError ? error.status : 0;
    const message = error instanceof Error ? error.message : 'Saved posts could not be loaded.';
    if (status === 401 || status === 403) {
      for (const post of entries.values()) deps.unavailable(post.id, post);
      entries.clear();
      emit({ status: status === 401 ? 'expired' : 'denied', refreshing: false, loadingMore: false,
        nextCursor: null, hasMore: false, error: message });
    } else if (more) emit({ loadingMore: false, moreError: message });
    else emit({ status: state.posts.length ? 'ready' : 'error', refreshing: false, error: message });
  }
  async function refresh(resetContinuation = false) {
    const session = bind();
    if (initial) return initial;
    const version = ++generation;
    additionalAbort?.abort(); additionalAbort = undefined; additional = undefined;
    deps.invalidateReads?.();
    const started = sequence;
    const previous = [...entries.values()].filter(post => post.bookmarked);
    const oldCursor = state.nextCursor, oldMore = state.hasMore;
    emit({ status: state.posts.length ? 'ready' : 'loading', refreshing: Boolean(state.posts.length),
      loadingMore: false, error: undefined, moreError: undefined });
    const work: Promise<void> = Promise.resolve().then(async () => {
      try {
        const page = await deps.page(undefined, session.signal);
        if (!own(session.signal, version)) return;
        if (page.hasMore && !page.nextCursor) throw new Error('Saved pagination did not provide a continuation. Refresh to continue.');
        const ids = new Set(page.items.map(post => post.id));
        const overlap = previous.some(post => ids.has(post.id));
        page.items.forEach(post => merge(post, started));
        // Revalidate only previously loaded rows, in bounded batches; never walk unseen history.
        const retained = previous.filter(post => !ids.has(post.id)).map(post => post.id);
        for (let offset = 0; offset < retained.length; offset += 50) {
          const result = await deps.resolve(retained.slice(offset, offset + 50), session.signal);
          if (!own(session.signal, version)) return;
          result.items.forEach(post => merge(post, started));
          acceptStates(result.states, started);
        }
        if (!own(session.signal, version)) return;
        dirty = false;
        emit({ status: 'ready', refreshing: false,
          nextCursor: !resetContinuation && overlap && previous.length > page.items.length ? oldCursor : page.nextCursor,
          hasMore: !resetContinuation && overlap && previous.length > page.items.length ? oldMore : page.hasMore });
      } catch (error) {
        if (own(session.signal, version)) failure(error);
      } finally {
        if (initial === work) initial = undefined;
      }
    });
    initial = work;
    return work;
  }
  async function loadMore() {
    const session = bind();
    if (initial) return initial;
    if (additional) return additional;
    if (!state.hasMore || !state.nextCursor || state.status !== 'ready') return;
    const version = generation, started = sequence, cursor = state.nextCursor;
    const controller = new AbortController(); additionalAbort = controller;
    const signal = AbortSignal.any([session.signal, controller.signal]);
    emit({ loadingMore: true, moreError: undefined });
    const work: Promise<void> = Promise.resolve().then(async () => {
      try {
        const result = await deps.page(cursor, signal);
        if (!own(session.signal, version) || signal.aborted) return;
        if (result.hasMore && (!result.nextCursor || result.nextCursor === cursor)) throw new Error('Saved pagination did not advance. Refresh to continue.');
        result.items.forEach(post => merge(post, started));
        emit({ loadingMore: false, nextCursor: result.nextCursor, hasMore: result.hasMore }, true);
      } catch (error) {
        if (own(session.signal, version) && !signal.aborted) {
          if (error instanceof ApiError && error.code === 'INVALID_BOOKMARK_CURSOR') await refresh(true);
          else failure(error, true);
        }
      } finally { if (additional === work) additional = undefined; }
    });
    additional = work;
    return work;
  }
  function scheduleEvents() {
    if (eventWork || !queued.size) return eventWork;
    const session = bind();
    const work = Promise.resolve().then(async () => {
      while ((initial || additional) && !session.signal.aborted) await (initial ?? additional);
      if (!own(session.signal)) return;
      const version = generation;
      const ids = [...queued].slice(0, 1000); ids.forEach(id => queued.delete(id));
      const forcedAtStart = new Map(ids.filter(id => forced.has(id)).map(id => [id, forced.get(id)!]));
      const started = sequence;
      try {
        const stateIds = ids.filter(id => !forcedAtStart.has(id));
        const values = stateIds.length ? await deps.states(stateIds, session.signal) : [];
        if (!own(session.signal, version)) {
          if (own(session.signal)) ids.forEach(id => queued.add(id));
          return;
        }
        acceptStates(values, started);
        const hydrationBoundary = sequence;
        const hydrate = [...new Set([...forcedAtStart.keys(), ...values.filter(value => value.available && value.eligible !== false && value.bookmarked && !entries.has(value.postId) &&
          !pending.has(value.postId) && active).map(value => value.postId)])];
        for (let offset = 0; offset < hydrate.length; offset += 50) {
          const result = await deps.resolve(hydrate.slice(offset, offset + 50), session.signal);
          if (!own(session.signal, version)) return;
          result.items.forEach(post => merge(post, hydrationBoundary));
          acceptStates(result.states, started);
        }
        for (const [id, token] of forcedAtStart) {
          if (forced.get(id) === token) forced.delete(id); else queued.add(id);
        }
        if (own(session.signal, version)) emit();
      } catch { if (own(session.signal)) dirty = true; }
    }).finally(() => {
      if (eventWork === work) eventWork = undefined;
      if (queued.size && own(session.signal)) scheduleEvents();
    });
    eventWork = work;
    return work;
  }
  bind();
  return {
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    snapshot() { bind(); return state; },
    get(id: string) { bind(); return entries.get(id); },
    async ensure() {
      bind(); active = true;
      if (state.status === 'idle' || dirty) return refresh();
      return initial;
    },
    pause() { active = false; },
    refresh, loadMore,
    stale() { bind(); dirty = true; },
    reconnect() { bind(); dirty = true; if (active && state.status !== 'idle') return refresh(); },
    update(id: string, patch: (post: CommunityPost) => CommunityPost, seed?: CommunityPost) {
      bind();
      const post = entries.get(id) ?? seed;
      if (!post || (state.status === 'idle' && !pending.has(id))) return;
      const next = patch(post);
      if (next === post) return;
      if (entries.has(id)) entries.set(id, next);
      touch(id, next); emit();
    },
    updateAll(patch: (post: CommunityPost) => CommunityPost) {
      bind(); let changed = false;
      for (const [id, post] of entries) { const next = patch(post); if (next !== post) {
        entries.set(id, next); touch(id, next); changed = true;
      } }
      if (changed) emit();
    },
    intent(id: string, bookmarked: boolean, seed?: CommunityPost) {
      bind(); pending.add(id);
      const post = entries.get(id) ?? seed;
      const next = post ? { ...post, bookmarked,
        bookmarkedAt: post.bookmarkedAt ?? new Date().toISOString(), bookmarkId: post.bookmarkId ?? id } : undefined;
      if (next && !denied.has(id) && deps.allowed(next)) entries.set(id, next);
      touch(id, next); emit();
    },
    acknowledge(eventId?: string) { bind(); remember(eventId); },
    settle(id: string, bookmarked: boolean, metadata?: BookmarkConfirmation) {
      bind(); pending.delete(id); remember(metadata?.eventId);
      const post = entries.get(id);
      if (post && bookmarked) {
        const next = { ...post, bookmarked, bookmarkId: metadata?.bookmarkId ?? post.bookmarkId,
          bookmarkedAt: metadata?.bookmarkedAt ?? post.bookmarkedAt };
        entries.set(id, next); touch(id, next);
      } else if (!bookmarked) { entries.delete(id); touch(id); }
      const delayed = hints.get(id); hints.delete(id);
      if (delayed?.size) { queued.add(id); void scheduleEvents(); }
      emit();
    },
    remote(event: { postId?: string; bookmarked?: boolean; eventId?: string }) {
      bind();
      if (!event?.postId || (event.eventId && seenEvents.has(event.eventId))) return;
      if (pending.has(event.postId)) {
        const values = hints.get(event.postId) ?? new Set<string>();
        values.add(event.eventId ?? 'unversioned');
        if (values.size > 256) values.delete(values.values().next().value!);
        hints.set(event.postId, values); return;
      }
      remember(event.eventId);
      if (!active && !deps.hasExternalPost?.(event.postId)) { dirty = true; return; }
      queued.add(event.postId); return scheduleEvents();
    },
    rehydrate(id: string, eventId?: string) {
      bind();
      if (!entries.has(id) || (eventId && seenEvents.has('data:' + eventId))) return;
      remember(eventId ? 'data:' + eventId : undefined);
      if (!active) { dirty = true; return; }
      forced.set(id, ++sequence); queued.add(id); return scheduleEvents();
    },
    deny(id: string) { bind(); deny(id); emit(); },
    prune() {
      bind(); let changed = false;
      for (const [id, post] of entries) if (!deps.allowed(post)) {
        deny(id); deps.unavailable(id, post); changed = true;
      }
      if (changed) emit();
    },
    dispose() { reset(); listeners.clear(); },
    size() { return entries.size; },
  };
}
