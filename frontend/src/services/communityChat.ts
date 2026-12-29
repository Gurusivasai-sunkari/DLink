export const MAX_ROOM_MESSAGES = 300;

export interface ChatAckPayload {
  id: string;
  isOwnMessage?: boolean;
  attachments?: any[];
  heldForReview?: boolean;
  deduplicated?: boolean;
}

export function applyIncomingChatMessage<
  T extends { id: string; communityId: string; isOwnMessage?: boolean }
>(prev: T[], incoming: T, roomLimit = MAX_ROOM_MESSAGES): T[] {
  if (prev.some((m) => m.id === incoming.id)) return prev;
  // Never match foreign Socket.IO arrivals against pending optimistic items by text
  // or anonymity; ownership is reconciled only via the sender-private HTTP ACK.
  const next = [...prev, incoming];
  const roomMessages = next.filter((m) => m.communityId === incoming.communityId);
  if (roomMessages.length <= roomLimit) return next;

  const settledRoom = roomMessages.filter((m) => !m.id.startsWith('msg-tmp-'));
  const pendingRoom = roomMessages.filter((m) => m.id.startsWith('msg-tmp-'));
  const keepSettled = Math.max(0, roomLimit - pendingRoom.length);
  const dropCount = Math.max(0, settledRoom.length - keepSettled);
  if (dropCount === 0) return next;

  const dropIds = new Set(settledRoom.slice(0, dropCount).map((m) => m.id));
  return next.filter((m) => !dropIds.has(m.id));
}

export function reconcileSentChatAck<
  T extends {
    id: string;
    isOwnMessage?: boolean;
    attachments?: any[];
    moderationStatus?: string;
    timestamp?: string;
  }
>(prev: T[], tempId: string, res: ChatAckPayload): T[] {
  const moderationStatus = res.heldForReview ? 'pending_review' : 'published';
  const timestamp = res.heldForReview ? 'Pending review' : 'Just now';
  const hasServerRow = prev.some((m) => m.id === res.id);
  if (hasServerRow) {
    return prev
      .filter((m) => m.id !== tempId)
      .map((m) =>
        m.id === res.id
          ? {
              ...m,
              isOwnMessage: true,
              attachments: res.attachments ?? m.attachments,
              moderationStatus: res.heldForReview ? 'pending_review' : m.moderationStatus,
              timestamp: res.heldForReview ? 'Pending review' : m.timestamp,
            }
          : m
      );
  }
  return prev.map((m) =>
    m.id === tempId
      ? {
          ...m,
          id: res.id,
          isOwnMessage: true,
          attachments: res.attachments ?? m.attachments,
          moderationStatus,
          timestamp,
        }
      : m
  );
}

export function clearDeletedChatMessage<
  T extends { id: string; moderationStatus?: string; replyTo?: { id: string } }
>(prev: T[], deletedMessageId: string): T[] {
  return prev.map((m) => {
    if (m.id === deletedMessageId) {
      return { ...m, moderationStatus: 'removed' };
    }
    if (m.replyTo?.id === deletedMessageId) {
      return { ...m, replyTo: undefined };
    }
    return m;
  });
}

export function mergeChatReactionCounts(
  current: Record<string, number> | undefined,
  incoming: Record<string, number>,
  currentRevision?: number,
  incomingRevision?: number
): { reactions: Record<string, number>; reactionRevision: number } | null {
  if (
    typeof currentRevision === 'number' &&
    typeof incomingRevision === 'number' &&
    incomingRevision < currentRevision
  ) {
    return null;
  }

  const merged: Record<string, number> = {};
  const keys = new Set([...Object.keys(current ?? {}), ...Object.keys(incoming)]);
  let mergedTotal = 0;
  for (const key of keys) {
    const prevVal = Number(current?.[key] ?? 0);
    const nextVal = Number(incoming[key] ?? 0);
    const safeVal = Math.max(
      Number.isFinite(prevVal) ? prevVal : 0,
      Number.isFinite(nextVal) ? nextVal : 0
    );
    if (safeVal > 0) {
      merged[key] = safeVal;
      mergedTotal += safeVal;
    }
  }
  const reactionRevision = Math.max(
    typeof currentRevision === 'number' ? currentRevision : 0,
    typeof incomingRevision === 'number' ? incomingRevision : 0,
    mergedTotal
  );
  return { reactions: merged, reactionRevision };
}
