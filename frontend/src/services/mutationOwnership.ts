import { ApiError } from './api';
import { denialStatus, sessionBoundary } from './sessionBoundary';
import type { AppNotification, CommunityPost, PostComment, ReactionType } from '../types';

export function createMutationLocks() {
  const active = new Map<string, symbol>();
  let owner: AbortSignal | undefined;
  const bind = () => {
    const session = sessionBoundary.capture();
    if (owner !== session.signal) {
      active.clear();
      owner = session.signal;
    }
    return session;
  };
  return {
    begin(key: string, allowed = () => true) {
      const session = bind();
      if (active.has(key) || active.size >= 128 || !allowed()) return;
      const id = Symbol(key);
      active.set(key, id);
      return {
        owns: () => {
          const current = sessionBoundary.capture();
          return !session.signal.aborted && session.viewer === current.viewer &&
            session.generation === current.generation && active.get(key) === id && allowed();
        },
        release: () => {
          if (active.get(key) === id) active.delete(key);
        },
      };
    },
    has: (key: string) => { bind(); return active.has(key); },
    invalidate: (key: string) => { bind(); active.delete(key); },
  };
}

export function ambiguousMutation(error: unknown) {
  return !(error instanceof ApiError) || error.status === 0 || error.status === 408 ||
    error.status >= 500;
}

export async function deleteWithReconciliation(
  owns: () => boolean,
  remove: () => Promise<unknown>,
  read: () => Promise<CommunityPost>,
) {
  try {
    await remove();
    return owns() ? { kind: 'deleted' } as const : { kind: 'stale' } as const;
  } catch (error) {
    if (!owns() || (error instanceof ApiError && error.status === 401)) return { kind: 'stale' } as const;
    if (error instanceof ApiError && denialStatus(error.status)) return { kind: 'unavailable', error } as const;
    if (!ambiguousMutation(error)) return { kind: 'restore', error } as const;
    try {
      const post = await read();
      return owns() ? { kind: 'restore', error, post } as const : { kind: 'stale' } as const;
    } catch (readError) {
      if (!owns() || (readError instanceof ApiError && readError.status === 401)) return { kind: 'stale' } as const;
      return readError instanceof ApiError && denialStatus(readError.status)
        ? { kind: 'unavailable', error } as const : { kind: 'unknown', error } as const;
    }
  }
}

export function retainAtPosition<T extends { id: string }>(
  items: T[], item: T, index: number, before?: string, after?: string,
) {
  if (items.some(({ id }) => id === item.id)) return items;
  const nextIndex = after ? items.findIndex(({ id }) => id === after) : -1;
  const previousIndex = before ? items.findIndex(({ id }) => id === before) : -1;
  const position = nextIndex >= 0 ? nextIndex : previousIndex >= 0 ? previousIndex + 1 : index;
  return [...items.slice(0, position), item, ...items.slice(position)];
}

export function insertConfirmed<T extends { id: string }>(items: T[], item: T, prepend = false) {
  return items.some(({ id }) => id === item.id) ? items : prepend ? [item, ...items] : [...items, item];
}

export function updateComment(comments: PostComment[], id: string, patch: (comment: PostComment) => PostComment): PostComment[] {
  return comments.map((comment) => comment.id === id ? patch(comment) : comment.replies?.length
    ? { ...comment, replies: updateComment(comment.replies, id, patch) } : comment);
}

export function findComment(comments: PostComment[], id: string): PostComment | undefined {
  for (const comment of comments) {
    if (comment.id === id) return comment;
    const nested = comment.replies && findComment(comment.replies, id);
    if (nested) return nested;
  }
}

export function withoutReplies(post: CommunityPost, ids?: ReadonlySet<string>) {
  if (!ids?.size) return post;
  const prune = (items: PostComment[]): PostComment[] => {
    let changed = false;
    const next: PostComment[] = [];
    for (const item of items) {
      if (ids.has(item.id)) { changed = true; continue; }
      const replies = item.replies?.length ? prune(item.replies) : item.replies;
      changed ||= replies !== item.replies;
      next.push(replies === item.replies ? item : { ...item, replies });
    }
    return changed ? next : items;
  };
  const comments = prune(post.comments);
  return comments === post.comments ? post : { ...post, comments };
}

// Keep the live tree as the rollback source. Concurrent refreshes and sibling
// mutations can update it while only the selected subtree is hidden.
export function createReplyDeletions() {
  let owner = sessionBoundary.capture().signal;
  const byPost = new Map<string, Set<string>>();
  function hidden(postId: string) {
    const current = sessionBoundary.capture().signal;
    if (owner !== current) {
      owner = current;
      byPost.clear();
    }
    return byPost.get(postId);
  }
  function hide(postId: string, id: string) {
    const ids = hidden(postId) ?? new Set<string>();
    ids.add(id);
    byPost.set(postId, ids);
  }
  return {
    hide,
    project: (post: CommunityPost) => withoutReplies(post, hidden(post.id)),
    has: (postId: string, id: string) => hidden(postId)?.has(id),
    reveal(postId: string, id: string) {
      const ids = hidden(postId);
      ids?.delete(id);
      if (!ids?.size) byPost.delete(postId);
    },
  };
}

export async function settleReplyDeletion(
  id: string, owns: () => boolean, remove: () => Promise<unknown>, read: () => Promise<CommunityPost>,
  reveal: () => void, discard: () => void,
) {
  const result = await deleteWithReconciliation(owns, remove, read);
  if (!owns() || result.kind === 'stale') return;
  if (result.kind === 'restore' && (!result.post || findComment(result.post.comments, id))) {
    reveal();
  } else {
    discard();

  }
  return result;
}

export function insertConfirmedComment(comments: PostComment[], comment: PostComment, parentId?: string) {
  if (findComment(comments, comment.id)) {
    return comment.isOwnComment
      ? updateComment(comments, comment.id, (existing) => ({
        ...existing, isOwnComment: true, author: comment.isAnonymous ? undefined : existing.author ?? comment.author,
        replyToAuthor: existing.replyToAuthor ?? comment.replyToAuthor,
      }))
      : comments;
  }
  return parentId ? updateComment(comments, parentId, (parent) => ({
    ...parent, replies: [...parent.replies ?? [], comment],
  })) : [...comments, comment];
}

export function withReaction(post: CommunityPost, reaction: ReactionType | null): CommunityPost {
  const previous = post.myReaction ?? null;
  if (previous === reaction) return post;
  const reactions = { ...post.reactions };
  if (previous) reactions[previous] = Math.max(0, (reactions[previous] ?? 1) - 1);
  if (reaction) reactions[reaction] = (reactions[reaction] ?? 0) + 1;
  return {
    ...post, reactions, myReaction: reaction, likedByMe: Boolean(reaction),
    likes: Math.max(0, post.likes + Number(Boolean(reaction)) - Number(Boolean(previous))),
  };
}

// Each click updates the desired state synchronously. Only one toggle is sent at
// a time, and the next request is derived from the last confirmed server state.
export function createToggleIntents<Key, Value>() {
  const active = new Map<Key, { desired: Value }>();
  return {
    keys: () => active.keys(),
    has: (key: Key) => active.has(key),
    desired: (key: Key) => active.get(key)?.desired,
    change(key: Key, next: (value: Value) => Value, options: {
      current: Value;
      owns: () => boolean;
      paint: (value: Value) => void;
      send: (confirmed: Value, desired: Value) => Promise<Value>;
      reconcile?: () => Promise<Value>;
      confirmed?: (value: Value) => void;
      failed: (error: unknown) => void;
    }) {
      const existing = active.get(key);
      if (existing) {
        existing.desired = next(existing.desired);
        options.paint(existing.desired);
        return;
      }
      if (active.size >= 128 || !options.owns()) return;
      const operation = { desired: next(options.current) };
      active.set(key, operation);
      const owns = () => active.get(key) === operation && options.owns();
      options.paint(operation.desired);
      return (async () => {
        let confirmed = options.current;
        try {
          while (owns() && confirmed !== operation.desired) {
            const sent = operation.desired;
            try {
              confirmed = await options.send(confirmed, sent);
            } catch (error) {
              if (!owns()) return;
              // An explicit rejection leaves the prior server state intact.
              // A different queued choice still belongs to the user.
              if (error instanceof ApiError && [400, 409, 422, 429].includes(error.status) &&
                  operation.desired !== sent) continue;
              throw error;
            }
            if (!owns()) return;
            if (operation.desired === sent) operation.desired = confirmed;
            options.paint(operation.desired);
          }
          if (owns()) options.confirmed?.(confirmed);
        } catch (error) {
          if (!owns()) return;
          if (options.reconcile && ambiguousMutation(error)) {
            try { confirmed = await options.reconcile(); } catch { /* No safe retry of a toggle. */ }
          }
          if (owns()) {
            options.paint(confirmed);
            options.failed(error);
          }
        } finally {
          if (active.get(key) === operation) active.delete(key);
        }
      })();
    },
  };
}

export function clearSubmittedDraft<T>(current: T, submitted: T, empty: T): T {
  return Object.is(current, submitted) ? empty : current;
}

export async function runOwnedSubmission<T>(
  locks: ReturnType<typeof createMutationLocks>, key: string, write: () => Promise<T>,
  reportError: (error: unknown) => void, allowed?: () => boolean,
) {
  const op = locks.begin(key, allowed);
  if (!op) return;
  try {
    const value = await write();
    if (op.owns()) return { value };
  } catch (error) {
    if (op.owns()) reportError(error);
  } finally {
    op.release();
  }
}

export function projectInbox(
  notifications: AppNotification[], pending: ReadonlySet<string>,
  confirmed: { has(id: string): boolean }, cleared: { has(id: string): boolean },
) {
  return notifications.filter((item) => !cleared.has(item.id))
    .map((item) => !item.read && (pending.has(item.id) || confirmed.has(item.id))
      ? { ...item, read: true } : item);
}

function setBoundedFlag(map: Map<string, true>, id: string, limit = 512): void {
  if (!map.has(id) && map.size >= limit) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(id, true);
}

/** Apply remote notification:read identifiers idempotently without touching newer notifications. */
export function applyRemoteNotificationRead(
  notifications: AppNotification[],
  ids: readonly string[],
  confirmed: Map<string, true>,
): AppNotification[] {
  if (!ids.length) return notifications;
  for (const id of ids) setBoundedFlag(confirmed, id, 512);
  const readSet = new Set(ids);
  return notifications.map((item) => (readSet.has(item.id) && !item.read ? { ...item, read: true } : item));
}

/** Apply remote notification:deleted identifiers idempotently so stale fetches cannot resurrect them. */
export function applyRemoteNotificationDelete(
  notifications: AppNotification[],
  ids: readonly string[],
  cleared: Map<string, true>,
): AppNotification[] {
  if (!ids.length) return notifications;
  for (const id of ids) setBoundedFlag(cleared, id, 512);
  const deletedSet = new Set(ids);
  return notifications.filter((item) => !deletedSet.has(item.id));
}

export function validPostReply(parentId: string | undefined, mediaIds?: string[], attachments?: readonly unknown[]) {
  return !parentId || Math.max(mediaIds?.length ?? 0, attachments?.length ?? 0) <= 1;
}

export function visibleMutationPosts<T extends { id: string }>(
  items: T[], hidden: ReadonlySet<string>, authorized: (item: T) => boolean,
) {
  return items.filter((item) => !hidden.has(item.id) && authorized(item));
}
