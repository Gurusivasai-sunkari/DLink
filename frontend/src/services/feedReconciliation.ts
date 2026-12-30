import type { CommunityPost, ForYouHighlight, PostComment } from '../types';
import { sessionBoundary } from './sessionBoundary';

export const feedPageSize = 20;
export interface FeedScope { filter: string; tag: string | null }

export const normalizeFeedTag = (tag: string | null) => tag?.trim().replace(/^#/, '').trim().toLowerCase() || null;

export function matchesFeedScope(post: CommunityPost, feed: FeedScope): boolean {
  if (post.isArchived || post.moderationStatus === 'removed') return false;
  if (post.category === 'question') return false;
  if (feed.filter === 'opinions' && post.category !== 'opinion') return false;
  if (feed.filter === 'confessions' && post.category !== 'confession') return false;
  const targetTag = normalizeFeedTag(feed.tag);
  if (targetTag) {
    const tags = Array.isArray(post.tags) ? post.tags : [];
    if (!tags.some((t) => normalizeFeedTag(t) === targetTag)) return false;
  }
  return true;
}

export function queueIncomingFeedPost(
  live: CommunityPost[],
  pending: CommunityPost[],
  incoming: CommunityPost,
  feed: FeedScope,
  allowed: (post: CommunityPost) => boolean,
): CommunityPost[] {
  if (!allowed(incoming) || !matchesFeedScope(incoming, feed)) return pending;
  if (live.some((p) => p.id === incoming.id)) return pending;
  if (pending.some((p) => p.id === incoming.id)) return pending;
  return [incoming, ...pending];
}

export function flushPendingFeedPosts(
  live: CommunityPost[],
  pending: CommunityPost[],
  feed: FeedScope,
  allowed: (post: CommunityPost) => boolean,
): { nextPosts: CommunityPost[]; remainingPending: CommunityPost[] } {
  if (pending.length === 0) return { nextPosts: live, remainingPending: pending };
  const existing = new Set(live.map((p) => p.id));
  const fresh: CommunityPost[] = [];
  const seenFresh = new Set<string>();
  const remainingPending: CommunityPost[] = [];
  for (const post of pending) {
    if (!allowed(post)) continue;
    if (!matchesFeedScope(post, feed)) {
      remainingPending.push(post);
      continue;
    }
    if (existing.has(post.id) || seenFresh.has(post.id)) continue;
    seenFresh.add(post.id);
    fresh.push(post);
  }
  if (fresh.length === 0) {
    return {
      nextPosts: live,
      remainingPending: remainingPending.length === pending.length ? pending : remainingPending,
    };
  }
  const combined = [...fresh, ...live];
  if (feed.filter !== 'for_you') {
    combined.sort((a, b) =>
      b.createdAtMs - a.createdAtMs || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  }
  return { nextPosts: combined, remainingPending };
}
export const feedKey = (feed: FeedScope) => JSON.stringify([feed.filter, feed.tag, feedPageSize]);
export const feedReadArgs = (feed: FeedScope, page: number, cursor?: string | null) => ({
  filter: feed.filter,
  tag: feed.tag ?? undefined,
  page,
  limit: feedPageSize,
  compact: true,
  ...(cursor ? { cursor } : {}),
});

export function ownFeedRequest(sequence: { current: number }, generation = sequence.current) {
  const { signal } = sessionBoundary.capture();
  return () => !signal.aborted && sequence.current === generation;
}

export interface FeedBoundary {
  first: string[];
  confirmed: string[];
  page: number;
  hasMore: boolean;
}
export const emptyFeedBoundary: FeedBoundary = { first: [], confirmed: [], page: 0, hasMore: false };

export function feedBoundary(
  previous: FeedBoundary,
  page: number,
  ids: string[],
  full: boolean,
  slots = ids,
  options: { preserveContinuation?: boolean } = {},
): FeedBoundary {
  if (page !== 1) return {
    ...previous, page, hasMore: full, confirmed: [...new Set([...previous.confirmed, ...ids])],
  };
  if (previous.page > 1 && (options.preserveContinuation || (
    previous.first.length === slots.length &&
    previous.first.every((id, i) => id === slots[i])))) return previous;
  return { first: slots, confirmed: ids, page: 1, hasMore: full };
}

export function wireFeedPage(
  posts: Array<{ id: string }>, highlights: ForYouHighlight[] = [],
) {
  const ids = posts.map((post) => post.id);
  const slots = [...ids];
  for (const highlight of [...highlights].sort((a, b) => (a.slotIndex ?? 0) - (b.slotIndex ?? 0))) {
    slots.splice(highlight.slotIndex ?? slots.length, 0, 'highlight:' + highlight.sourceType + ':' + highlight.id);
  }
  return { ids, slots, full: posts.length + highlights.length >= feedPageSize };
}

function hasPendingComment(comments: PostComment[]): boolean {
  return comments.some((comment) => /^(c|r)-\d+$/.test(comment.id) || hasPendingComment(comment.replies ?? []));
}

const reactionFields = new Set<keyof CommunityPost>(['likes', 'myReaction', 'likedByMe', 'reactions']);

function preserveCommentLikes(
  postId: string, incoming: PostComment[], live: PostComment[], pending: ReadonlySet<string>,
): PostComment[] {
  const current = new Map(live.map((comment) => [comment.id, comment]));
  return incoming.map((comment) => {
    const previous = current.get(comment.id);
    if (!previous) return comment;
    return {
      ...comment,
      ...(pending.has(JSON.stringify([postId, comment.id])) ? {
        likedByMe: previous.likedByMe, likes: previous.likes,
      } : {}),
      ...(comment.replies?.length ? {
        replies: preserveCommentLikes(postId, comment.replies, previous.replies ?? [], pending),
      } : {}),
    };
  });
}

export function reconcileFeedPosts(
  live: CommunityPost[], incoming: CommunityPost[], baseline: ReadonlyMap<string, CommunityPost>,
  order: string[], allowed: (post: CommunityPost) => boolean,
  options: {
    keepOrder?: boolean; chronological?: boolean;
    pendingReactions?: ReadonlySet<string>; pendingCommentLikes?: ReadonlySet<string>;
  } = {},
): CommunityPost[] {
  const liveById = new Map(live.filter(allowed).map((post) => [post.id, post]));
  const nextById = new Map(liveById);
  for (const fresh of incoming) {
    if (!allowed(fresh)) continue;
    const current = liveById.get(fresh.id);
    const before = baseline.get(fresh.id);
    if (!current && before) continue; // Removed while this request was running.
    if (!current) {
      nextById.set(fresh.id, fresh);
      continue;
    }
    if (!before) continue; // Added locally while this request was running.
    const merged = { ...fresh };
    for (const key of Object.keys(current) as Array<keyof CommunityPost>) {
      const reactionPending = reactionFields.has(key) && options.pendingReactions?.has(current.id);
      const commentPending = key === 'comments' && hasPendingComment(current.comments ?? []);
      if (reactionPending || commentPending || !Object.is(current[key], before[key])) {
        Object.assign(merged, { [key]: current[key] });
      }
    }
    if (merged.comments === fresh.comments && options.pendingCommentLikes?.size) {
      merged.comments = preserveCommentLikes(current.id, fresh.comments ?? [], current.comments ?? [],
        options.pendingCommentLikes);
    }
    const keys = Object.keys(merged) as Array<keyof CommunityPost>;
    const same = keys.length === Object.keys(current).length && keys.every((key) => {
      const before = current[key];
      const after = merged[key];
      return Object.is(before, after) || (Array.isArray(before) && Array.isArray(after) &&
        before.length === after.length && before.every((item, i) => Object.is(item, after[i])));
    });
    nextById.set(fresh.id, same ? current : merged);
  }
  const ids = new Set(options.keepOrder ? liveById.keys() : [...order, ...liveById.keys()]);
  const result = [...ids].flatMap((id) => {
    const post = nextById.get(id);
    return post ? [post] : [];
  });
  if (options.chronological) result.sort((a, b) =>
    b.createdAtMs - a.createdAtMs || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  return result.length === live.length && result.every((item, i) => item === live[i]) ? live : result;
}

export function mergeChatHistory<T extends { id: string; communityId: string; moderationStatus?: string }>(
  previous: T[], room: string, server: T[], presentAtStart: ReadonlySet<string>,
) {
  const existing = previous.filter((message) => message.communityId === room);
  const others = previous.filter((message) => message.communityId !== room);
  const currentIds = new Set(existing.filter((message) => message.moderationStatus !== 'removed').map((message) => message.id));
  const removed = new Set(existing.filter((message) => message.moderationStatus === 'removed').map((message) => message.id));
  const merged = new Map<string, T>();
  for (const message of server) {
    if (message.communityId === room && !removed.has(message.id) &&
        (!presentAtStart.has(message.id) || currentIds.has(message.id))) {
      merged.set(message.id, message);
    }
  }
  for (const message of existing) {
    if (removed.has(message.id)) continue;
    if (message.id.startsWith('msg-tmp-') || !presentAtStart.has(message.id)) {
      if (!merged.has(message.id)) merged.set(message.id, message);
    }
  }
  const optimistic = [...merged.values()].filter((message) => message.id.startsWith('msg-tmp-'));
  const confirmed = [...merged.values()].filter((message) => !message.id.startsWith('msg-tmp-'));
  const remaining = Math.max(0, 300 - optimistic.length);
  return [...others, ...(remaining ? confirmed.slice(-remaining) : []), ...optimistic];
}

export function mergeRecoveryRecords<T extends { id: string }>(
  current: T[], server: T[], baseline: ReadonlyMap<string, T>,
): T[] {
  const live = new Map(current.map((item) => [item.id, item]));
  const received = new Set(server.map((item) => item.id));
  return [
    ...current.filter((item) => !baseline.has(item.id) && !received.has(item.id)),
    ...server.flatMap((item) => {
      const before = baseline.get(item.id);
      const now = live.get(item.id);
      if (before && !now) return []; // Cleared after the read began.
      return [now && now !== before ? now : item];
    }),
  ];
}

export function claimFeedPage(slot: { current: { generation: number } | null }, generation: number) {
  if (slot.current?.generation === generation) return null;
  const owner = { generation };
  slot.current = owner;
  return {
    isCurrent: () => slot.current === owner,
    release() {
      if (slot.current !== owner) return false;
      slot.current = null;
      return true;
    },
  };
}
