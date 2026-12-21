import { isPrivateMediaAccessPath, revokePrivateMedia } from './api';
import { createResourceAccess } from './resourceAccess';
import { sessionBoundary } from './sessionBoundary';
import { navigationState } from './navigationState';
import type { MediaAttachmentItem, PostComment } from '../types';

let accessOwner: AbortSignal | undefined;
let postAccess = createResourceAccess();
const deletedPosts = new Set<string>();
const listeners = new Set<(id: string) => void>();

export function currentPostAccess() {
  const { signal } = sessionBoundary.capture();
  if (signal !== accessOwner) {
    accessOwner = signal;
    postAccess = createResourceAccess();
    deletedPosts.clear();
  }
  return postAccess;
}

export function revokePost(id: string) {
  navigationState.revoke(id);
  currentPostAccess().deny(id);
  listeners.forEach((listener) => listener(id));
}

export function markPostDeleted(id: string) {
  currentPostAccess();
  deletedPosts.add(id);
  revokePost(id);
}

export function wasPostDeleted(id: string) {
  currentPostAccess();
  return deletedPosts.has(id);
}

export function onPostRevoked(listener: (id: string) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

interface MediaContent {
  imageUrl?: string | null;
  imageUrls?: string[];
  mediaIds?: string[];
  attachments?: MediaAttachmentItem[];
  comments?: PostComment[];
  replies?: PostComment[];
}

export function revokeContentMedia(item: MediaContent) {
  // Only private access paths resolve through the app's signed URL cache.
  const sources = [item.imageUrl, ...item.imageUrls ?? []];
  for (const attachment of item.attachments ?? []) {
    sources.push(attachment.url, attachment.originalUrl, attachment.thumbnailUrl);
  }
  for (const source of sources) {
    const mediaId = source && isPrivateMediaAccessPath(source);
    if (mediaId) revokePrivateMedia(mediaId);
  }
  for (const child of [...item.comments ?? [], ...item.replies ?? []]) revokeContentMedia(child);
}
