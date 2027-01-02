import { createInFlightReads, type ReadOptions } from './inFlightReads';
import { currentRoomAccess, onRoomRevoked } from './resourceAccess';
import { requireCurrentSession, sessionBoundary } from './sessionBoundary';
import { createPrivateMediaCache } from './privateMediaCache';
import {
  COMPLETION_DEADLINE_MS,
  MAX_COMPLETION_RETRIES,
  isRetryableImageCompletionError,
  parseRetryAfterMs,
  sharedImageCompletionScheduler,
  sleepWithAbort,
} from './uploadScheduler';
import { authStorage } from '../features/auth/mockAuth';
import type { BookmarkConfirmation, BookmarkState } from './savedPosts';
import type {
  AppNotification,
  AuditLog,
  CampusEvent,
  Community,
  CommunityMember,
  CommunityMessage,
  DisplayNameRequest,
  ForYouHighlight,
  GovernanceOverview,
  ModerationKeyword,
  ModerationReport,
  ModerationStatus,
  OpenMicEntry,
  PinkSlip,
  PlatformAnnouncement,
  ReactionType,
  StaffAccount,
  StudyDoubt,
  StudyNote,
  UserAppeal,
  UserProfile,
  UserRole,
} from '../types';

const LOCAL_HOSTS = ['localhost', '127.0.0.1'];

/** HTTPS only, except for local development hosts. */
function isSecureUrl(value: string): boolean {
  try {
    const url = new URL(value, window.location.origin);
    return (
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && LOCAL_HOSTS.includes(url.hostname))
    );
  } catch {
    return false;
  }
}

const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

export function isBackendConfigured(): boolean {
  return Boolean(API_BASE);
}

export function getApiBaseUrl(): string {
  return API_BASE;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  retryAfter?: string | null;
  mediaId?: string;
  mediaReusable?: boolean;
  constructor(
    message: string,
    status: number,
    options?: {
      code?: string;
      retryAfter?: string | null;
      mediaId?: string;
      mediaReusable?: boolean;
    }
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = options?.code;
    this.retryAfter = options?.retryAfter ?? null;
    this.mediaId = options?.mediaId;
    this.mediaReusable = options?.mediaReusable;
  }
}

let unauthorizedHandler: (() => void) | null = null;

/** Register the app's logout routine. It runs when the server rejects the session token. */
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

// A 401 from these means bad credentials, not necessarily an expired session.
const NO_AUTO_LOGOUT = [
  '/api/auth/google',
  '/api/auth/admin/login',
  '/api/auth/admin/change-password',
];

const DEFAULT_REQUEST_TIMEOUT_MS = (() => {
  const raw = Number(import.meta.env.VITE_API_TIMEOUT_MS);
  return Number.isFinite(raw) && raw >= 3000 ? raw : 20000;
})();

async function request<T>(path: string, init: RequestInit & { responseType?: 'blob' } = {}): Promise<T> {
  if (!API_BASE) {
    throw new Error('Backend API URL is not configured (set VITE_API_URL).');
  }
  if (!isSecureUrl(API_BASE)) {
    throw new Error('VITE_API_URL must use HTTPS.');
  }
  const token = authStorage.getToken();
  const session = sessionBoundary.capture();
  const assertOwner = () => {
    requireCurrentSession(session.signal);
    if (token !== authStorage.getToken()) throw new DOMException('Credentials changed.', 'AbortError');
    if (init.signal?.aborted) throw new DOMException('Request cancelled.', 'AbortError');
  };
  const timeout = new AbortController();
  const timeoutId = window.setTimeout(() => timeout.abort(), DEFAULT_REQUEST_TIMEOUT_MS);
  // Explicit logout has already been submitted for this token. Let it reach
  // the server even though its result can no longer update the old session.
  const isLogout = path === '/api/auth/logout';
  const signal = AbortSignal.any([
    timeout.signal, ...(isLogout ? [] : [session.signal]), ...(init.signal ? [init.signal] : []),
  ]);
  let res: Response;
  let data;
  try {
    assertOwner();
    const { responseType, ...transportInit } = init;
    res = await fetch(`${API_BASE}${path}`, {
      ...transportInit,
      signal,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init.headers || {}),
      },
    });
    data = res.ok && responseType === 'blob' ? await res.blob() : await res.json().catch((error: unknown) => {
      if (signal.aborted) throw error;
      return {};
    });
    assertOwner();
    if (timeout.signal.aborted) throw new DOMException('Timed out.', 'AbortError');
  } catch (err) {
    assertOwner();
    if (timeout.signal.aborted) {
      throw new ApiError('Request timed out. Please try again.', 408);
    }
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError(
      `Cannot reach the DLink server (${API_BASE}). Make sure it is running.`,
      0
    );
  } finally {
    window.clearTimeout(timeoutId);
  }
  if (!res.ok) {
    // Ignore stale requests that were sent with an older token.
    if (
      res.status === 401 &&
      token &&
      token === authStorage.getToken() &&
      !NO_AUTO_LOGOUT.includes(path)
    ) {
      unauthorizedHandler?.();
      requireCurrentSession(session.signal);
    }
    // FastAPI validation errors return `detail` as an array.
    const detail = Array.isArray(data.detail)
      ? data.detail
          .map((d: { msg?: string }) =>
            typeof d.msg === 'string' ? d.msg.replace(/^Value error,\s*/i, '') : ''
          )
          .filter(Boolean)
          .join('; ')
      : data.detail;
    const message =
      data.error && data.error !== 'Invalid request payload.'
        ? data.error
        : detail || data.error;
    const errorCode = res.headers?.get?.('X-DLink-Error-Code') || undefined;
    const retryAfter = res.headers?.get?.('Retry-After') ?? null;
    throw new ApiError(
      typeof message === 'string' && message ? message : `Request failed (${res.status})`,
      res.status,
      { code: errorCode, retryAfter }
    );
  }
  return data as T;
}

const sharedReads = createInFlightReads<unknown>();

export type SharedReadOptions = ReadOptions & { scope?: string };
function sharedGet<T>(path: string, options: SharedReadOptions = {}): Promise<T> {
  const key = JSON.stringify([path, options.scope ?? null, currentRoomAccess().revision()]);
  // Each opted-in route owns its response type; keys include the full URI.
  return sharedReads.read(key, (signal) => request<T>(path, { signal }), options) as Promise<T>;
}

export function invalidateCommunityDetails(id: string) {
  sharedReads.invalidate('community-detail:' + id);
}
onRoomRevoked(invalidateCommunityDetails);

export function invalidateFeedReads(generation: number) {
  sharedReads.invalidate('feed:' + generation);
}
export function invalidateSavedReads() { sharedReads.invalidate('saved-bookmarks'); }

export function normalizeUploadMimeType(fileName: string, rawType: string | undefined): string {
  const clean = (rawType || '').trim().toLowerCase();
  if (clean && clean !== 'application/octet-stream') return clean;
  const ext = fileName.includes('.') ? (fileName.split('.').pop()?.toLowerCase() || '') : '';
  if (ext === 'heic') return 'image/heic';
  if (ext === 'heif') return 'image/heif';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  return clean;
}

export const apiClient = {
  // Auth & Onboarding
  googleSignIn(idToken: string) {
    return request<{ token: string; onboardingCompleted: boolean; user: UserProfile }>(
      '/api/auth/google',
      {
        method: 'POST',
        body: JSON.stringify({ idToken }),
      }
    );
  },
  getPolicies() {
    return request<{
      version: string;
      officialAffiliation: string;
      terms: string[];
      guidelines: string[];
    }>('/api/auth/policies');
  },
  completeOnboarding(payload: {
    collegeEmail: string;
    registrationNumber: string;
    officialName: string;
    displayName: string;
    dateOfBirth: string;
    termsAccepted: boolean;
    termsVersion?: string;
  }) {
    return request<{ ok: boolean; user: UserProfile }>('/api/auth/onboarding', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  adminLogin(registrationNumber: string, password: string) {
    return request<{
      token: string;
      mustChangePassword?: boolean;
      user: UserProfile;
    }>('/api/auth/admin/login', {
      method: 'POST',
      body: JSON.stringify({ registrationNumber, password }),
    });
  },
  async changeAdminPassword(payload: { currentPassword: string; newPassword: string }) {
    try {
      const res = await request<{ ok: boolean; token?: string }>('/api/auth/admin/change-password', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (res.token) {
        authStorage.setSession(res.token);
      }
      return res;
    } catch (err) {
      // Wrong password or dead session? getMe() logs out only if the session is dead.
      if (err instanceof ApiError && err.status === 401) {
        await apiClient.getMe().catch(() => {});
      }
      throw err;
    }
  },
  getMe() {
    return request<{ user: UserProfile }>('/api/auth/me');
  },
  logout() {
    return request<{ ok: boolean }>('/api/auth/logout', { method: 'POST', keepalive: true });
  },

  // Users, Notifications & Appeals
  updateProfile(payload: Partial<UserProfile>) {
    return request<{ user: UserProfile }>('/api/users/me', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },
  getMyProfileStats(options?: SharedReadOptions) {
    return sharedGet<{ stats: { myPostsCount: number; archivedCount: number; savedCount: number } }>(
      '/api/users/me/stats',
      { ...options, group: 'own-profile' }
    );
  },
  getMyProfilePosts(params?: { page?: number; limit?: number }, options?: SharedReadOptions) {
    const qs = new URLSearchParams();
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return sharedGet<{ posts: any[]; page?: number; limit?: number; total?: number; hasMore?: boolean }>(
      `/api/users/me/posts${suffix}`,
      { ...options, group: 'own-profile' }
    );
  },
  toggleArchivePost(postId: string) {
    return request<{ id: string; isArchived: boolean }>(
      `/api/posts/${encodeURIComponent(postId)}/archive`,
      { method: 'PATCH' }
    );
  },
  getNotifications(options?: SharedReadOptions) {
    return sharedGet<{ notifications: AppNotification[] }>('/api/users/notifications', options);
  },
  markNotificationRead(notificationId: string) {
    return request<{ ok: boolean; notificationIds?: string[] }>(
      `/api/users/notifications/${encodeURIComponent(notificationId)}/read`,
      { method: 'PATCH' }
    );
  },
  markAllNotificationsRead() {
    return request<{ ok: boolean; notificationIds?: string[] }>('/api/users/notifications/read-all', {
      method: 'POST',
    });
  },
  deleteNotification(id: string) {
    return request<{ ok: boolean; notificationIds?: string[] }>(
      `/api/users/notifications/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  },
  clearNotifications() {
    return request<{ ok: boolean; notificationIds?: string[] }>('/api/users/notifications', {
      method: 'DELETE',
    });
  },
  submitAppeal(
    reason: string,
    targetType?: 'POST_REMOVAL' | 'COMMENT_REMOVAL' | 'PINK_SLIP' | 'ACCOUNT_SUSPENSION',
    targetId?: string
  ) {
    return request<{ appeal: any }>('/api/users/appeals', {
      method: 'POST',
      body: JSON.stringify(
        targetType && targetId ? { reason, targetType, targetId } : { reason }
      ),
    });
  },
  getEligibleAppeals() {
    return request<{
      eligibleActions: Array<{
        targetType: 'POST_REMOVAL' | 'COMMENT_REMOVAL' | 'PINK_SLIP' | 'ACCOUNT_SUSPENSION';
        targetId: string;
        title: string;
        detail: string;
        createdAt: string;
        hasPendingAppeal: boolean;
      }>;
      appeals: Array<{
        id: string;
        targetType?: 'POST_REMOVAL' | 'COMMENT_REMOVAL' | 'PINK_SLIP' | 'ACCOUNT_SUSPENSION' | null;
        targetId?: string | null;
        reason: string;
        status: string;
        decisionReason?: string | null;
        reviewedAt?: string | null;
        createdAt: string;
      }>;
    }>('/api/users/appeals/eligible');
  },
  searchPublicStudents(q: string, signal?: AbortSignal) {
    return request<{
      students: Array<{
        id: string;
        displayName: string;
        handle: string;
        department: string;
        year: string;
        avatarId?: string | null;
      }>;
    }>(`/api/users/search?q=${encodeURIComponent(q)}`, { signal });
  },
  getPublicStudentProfile(userId: string, params?: { page?: number; limit?: number }, options?: SharedReadOptions) {
    const qs = new URLSearchParams();
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return sharedGet<{
      profile: {
        id: string;
        displayName: string;
        handle: string;
        department: string;
        year: string;
        avatarId?: string | null;
        discoverable: boolean;
      };
      posts: any[];
      page?: number;
      limit?: number;
      hasMore?: boolean;
    }>(`/api/users/${encodeURIComponent(userId)}/public${suffix}`, options);
  },

  // Posts, Comments, Reactions, Bookmarks & Reports
  listPosts(params?: { page?: number; limit?: number; communityId?: string; filter?: string; category?: string; tag?: string; cursor?: string; compact?: boolean }, options?: SharedReadOptions) {
    const qs = new URLSearchParams();
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.communityId) qs.set('communityId', params.communityId);
    if (params?.filter) qs.set('filter', params.filter);
    if (params?.category) qs.set('category', params.category);
    if (params?.tag) qs.set('tag', params.tag);
    if (params?.cursor) qs.set('cursor', params.cursor);
    if (params?.compact) qs.set('compact', 'true');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return sharedGet<{ posts: any[]; highlights?: ForYouHighlight[]; page: number; limit: number; hasMore?: boolean; cursor?: string; feedSessionId?: string; responseVersion?: number }>(`/api/posts${suffix}`, options?.scope ? { ...options, group: 'feed:' + options.scope } : options);
  },
  listOfficialHashtags() {
    return request<{ hashtags: Array<{ id: string; slug: string; displayName: string; isOfficial: boolean; status: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED' }> }>(
      '/api/posts/hashtags/official'
    );
  },
  getPost(postId: string, signal?: AbortSignal, options?: { recordView?: boolean; commentLimit?: number; replyLimit?: number }) {
    const qs = new URLSearchParams();
    if (options?.recordView === false) qs.set('recordView', 'false');
    if (options?.commentLimit !== undefined) qs.set('commentLimit', String(options.commentLimit));
    if (options?.replyLimit !== undefined) qs.set('replyLimit', String(options.replyLimit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ post: any }>(`/api/posts/${encodeURIComponent(postId)}${suffix}`, { signal });
  },
  getPostState(postId: string, signal?: AbortSignal) {
    return request<{
      id: string;
      likes: number;
      reactions: Record<string, number>;
      myReaction: ReactionType | null;
      likedByMe: boolean;
      commentCount: number;
      bookmarked: boolean;
      isArchived: boolean;
      moderationStatus: string;
    }>(`/api/posts/${encodeURIComponent(postId)}/state`, { signal });
  },
  getCommentState(postId: string, commentId: string, signal?: AbortSignal) {
    return request<{
      exists: boolean;
      id: string;
      postId: string;
      parentId: string | null;
      isAnonymous: boolean;
      isOwnComment: boolean;
      likes: number;
      likedByMe: boolean;
      moderationStatus: string;
    }>(`/api/posts/${encodeURIComponent(postId)}/comments/${encodeURIComponent(commentId)}/state`, { signal });
  },
  listPostComments(postId: string, params?: { limit?: number; replyLimit?: number; cursor?: string | null; parentId?: string | null }, signal?: AbortSignal) {
    const qs = new URLSearchParams();
    if (params?.limit !== undefined) qs.set('limit', String(params.limit));
    if (params?.replyLimit !== undefined) qs.set('replyLimit', String(params.replyLimit));
    if (params?.cursor) qs.set('cursor', params.cursor);
    if (params?.parentId) qs.set('parentId', params.parentId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{
      comments?: any[];
      replies?: any[];
      commentCount?: number;
      topLevelCommentCount?: number;
      replyCount?: number;
      hasMoreComments?: boolean;
      nextCommentCursor?: string | null;
      hasMoreReplies?: boolean;
      nextReplyCursor?: string | null;
      parentId?: string;
    }>(`/api/posts/${encodeURIComponent(postId)}/comments${suffix}`, { signal });
  },
  createPost(payload: {
    communityId?: string;
    category: string;
    isAnonymous: boolean;
    isSharedToCampus?: boolean;
    confessionTargetName?: string;
    title?: string;
    content: string;
    imageUrls?: string[];
    mediaIds?: string[];
    tags?: string[];
    pollJson?: Record<string, unknown> | null;
    clientSubmissionId?: string;
  }) {
    return request<{ post: { id: string; moderationStatus: string; isSharedToCampus?: boolean; confessionTargetName?: string | null; tags?: string[] }; heldForReview: boolean }>('/api/posts', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  editPost(postId: string, payload: { title?: string; content: string; isSharedToCampus?: boolean }) {
    return request<{ post: { id: string; moderationStatus: string; isSharedToCampus?: boolean }; heldForReview: boolean }>(
      `/api/posts/${encodeURIComponent(postId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    );
  },
  deletePost(postId: string) {
    return request<{ ok: boolean }>(`/api/posts/${encodeURIComponent(postId)}`, { method: 'DELETE' });
  },
  listMyBookmarks() {
    return request<{ bookmarks: any[] }>('/api/posts/bookmarks/me');
  },
  listSavedPosts(params: { cursor?: string; limit?: number } = {}, options: SharedReadOptions = {}) {
    const qs = new URLSearchParams({ pagination: 'cursor', limit: String(params.limit ?? 20) });
    if (params.cursor !== undefined) qs.set('cursor', params.cursor);
    return sharedGet<{ items: any[]; nextCursor: string | null; hasMore: boolean }>(
      `/api/posts/bookmarks/me?${qs}`, { ...options, group: 'saved-bookmarks' });
  },
  getBookmarkStates(postIds: string[], signal?: AbortSignal) {
    return request<{ items: BookmarkState[] }>('/api/posts/bookmarks/me/states', {
      method: 'POST', body: JSON.stringify({ postIds }), signal,
    });
  },
  resolveSavedPosts(postIds: string[], signal?: AbortSignal) {
    return request<{ items: any[]; states: BookmarkState[] }>('/api/posts/bookmarks/me/resolve', {
      method: 'POST', body: JSON.stringify({ postIds }), signal,
    });
  },
  getBookmarkState(postId: string, options: SharedReadOptions = {}) {
    return sharedGet<BookmarkState>(`/api/posts/bookmarks/me/state?postId=${encodeURIComponent(postId)}`, options);
  },
  toggleBookmark(postId: string) {
    return request<BookmarkConfirmation>(`/api/posts/${encodeURIComponent(postId)}/bookmark`, { method: 'POST' });
  },
  addComment(postId: string, payload: { content: string; isAnonymous: boolean; parentId?: string; mediaIds?: string[] }) {
    return request<{ comment: any; heldForReview: boolean }>(`/api/posts/${encodeURIComponent(postId)}/comments`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  deleteComment(postId: string, commentId: string) {
    return request<{ ok: boolean }>(
      `/api/posts/${encodeURIComponent(postId)}/comments/${encodeURIComponent(commentId)}`,
      { method: 'DELETE' }
    );
  },
  getPostReactions(postId: string) {
    return request<{
      total: number;
      reactors: Array<{
        userId: string;
        type: ReactionType;
        displayName: string;
        department?: string;
        year?: string;
        avatarId: string | null;
        createdAt: string | null;
      }>;
    }>(`/api/posts/${encodeURIComponent(postId)}/reactions`);
  },
  reactPost(postId: string, type: ReactionType) {
    return request<{ reacted: ReactionType | null; reactions: Partial<Record<ReactionType, number>>; likes: number }>(`/api/posts/${encodeURIComponent(postId)}/react`, {
      method: 'POST',
      body: JSON.stringify({ type }),
    });
  },
  reportPost(postId: string, reason: string) {
    return request<{ report: ModerationReport }>(`/api/posts/${encodeURIComponent(postId)}/report`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },
  votePoll(postId: string, optionId: string) {
    return request<{ poll: any }>(`/api/posts/${encodeURIComponent(postId)}/poll/vote`, {
      method: 'POST',
      body: JSON.stringify({ optionId }),
    });
  },
  toggleCommentLike(postId: string, commentId: string) {
    return request<{ liked: boolean; likes: number }>(
      `/api/posts/${encodeURIComponent(postId)}/comments/${encodeURIComponent(commentId)}/like`,
      { method: 'POST' }
    );
  },

  // Communities & Chat
  listCommunities(params?: { category?: string; joinedOnly?: boolean; includeInactive?: boolean }, options?: SharedReadOptions) {
    const qs = new URLSearchParams();
    if (params?.category) qs.set('category', params.category);
    if (params?.joinedOnly) qs.set('joinedOnly', 'true');
    if (params?.includeInactive) qs.set('includeInactive', 'true');
    return sharedGet<{ communities: Community[] }>(`/api/communities${qs.toString() ? `?${qs.toString()}` : ''}`, options);
  },
  getCommunity(communityId: string, options: SharedReadOptions = {}) {
    return sharedGet<{ community: Community }>(`/api/communities/${encodeURIComponent(communityId)}`, {
      ...options,
      group: 'community-detail:' + communityId,
      scope: JSON.stringify([options.scope, currentRoomAccess().version(communityId)]),
    });
  },
  createCommunity(payload: {
    name: string;
    description: string;
    category: Community['category'];
    visibility: 'PUBLIC' | 'PRIVATE';
    purpose: string;
    rules: string[];
    department?: string;
    hostel?: string;
    clubType?: string;
    interestTags?: string[];
    logoUrl?: string;
    coverUrl?: string;
    isActive?: boolean;
  }) {
    return request<{ community: Community }>('/api/communities', {
      method: 'POST',
      body: JSON.stringify({
        ...payload,
        category: payload.category.toUpperCase(),
      }),
    });
  },
  updateCommunity(
    communityId: string,
    payload: {
      name?: string;
      description?: string;
      category?: Community['category'];
      visibility?: 'PUBLIC' | 'PRIVATE';
      purpose?: string;
      rules?: string[];
      department?: string;
      hostel?: string;
      clubType?: string;
      interestTags?: string[];
      logoUrl?: string;
      coverUrl?: string;
      isActive?: boolean;
      isArchived?: boolean;
    }
  ) {
    return request<{ community: Community }>(`/api/communities/${encodeURIComponent(communityId)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        ...payload,
        ...(payload.category ? { category: payload.category.toUpperCase() } : {}),
      }),
    });
  },
  joinCommunity(communityId: string) {
    return request<{ joined: boolean; membershipStatus: 'JOINED' | 'PENDING' }>(
      `/api/communities/${encodeURIComponent(communityId)}/join`,
      { method: 'POST' }
    );
  },
  leaveCommunity(communityId: string) {
    return request<{ joined: boolean; membershipStatus: 'NOT_JOINED' }>(
      `/api/communities/${encodeURIComponent(communityId)}/leave`,
      { method: 'POST' }
    );
  },
  toggleJoinCommunity(communityId: string) {
    return request<{ joined: boolean; membershipStatus?: string }>(
      `/api/communities/${encodeURIComponent(communityId)}/join`,
      { method: 'POST' }
    );
  },
  createCommunityAnnouncement(communityId: string, payload: { title: string; content: string }) {
    return request<{ announcement: { id: string; title: string; content: string; createdAt: string } }>(
      `/api/communities/${encodeURIComponent(communityId)}/announcements`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },
  listCommunityMembers(communityId: string) {
    return request<{ members: CommunityMember[] }>(
      `/api/communities/${encodeURIComponent(communityId)}/members`
    );
  },
  updateCommunityMember(
    communityId: string,
    userId: string,
    payload: { role?: 'COMMUNITY_OWNER' | 'COMMUNITY_MODERATOR' | 'MEMBER'; status?: 'JOINED' | 'PENDING' }
  ) {
    return request<{ ok: boolean; role: string; status: string }>(
      `/api/communities/${encodeURIComponent(communityId)}/members/${encodeURIComponent(userId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    );
  },
  removeCommunityMember(communityId: string, userId: string) {
    return request<{ ok: boolean }>(
      `/api/communities/${encodeURIComponent(communityId)}/members/${encodeURIComponent(userId)}`,
      { method: 'DELETE' }
    );
  },
  listCommunityMessages(communityId: string, signal?: AbortSignal) {
    return request<{ messages: CommunityMessage[] }>(`/api/communities/${encodeURIComponent(communityId)}/messages`, { signal });
  },
  sendCommunityMessage(
    communityId: string,
    payload: {
      text: string;
      isAnonymous: boolean;
      imageUrl?: string;
      mediaIds?: string[];
      fileName?: string;
      replyToId?: string;
      clientMessageId?: string;
    }
  ) {
    return request<{
      id: string;
      isOwnMessage?: boolean;
      attachments?: any[];
      heldForReview: boolean;
      deduplicated?: boolean;
    }>(`/api/communities/${encodeURIComponent(communityId)}/messages`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  reactCommunityMessage(communityId: string, messageId: string, emoji: string) {
    return request<{ reactions: Record<string, number>; reactionRevision?: number }>(
      `/api/communities/${encodeURIComponent(communityId)}/messages/${encodeURIComponent(messageId)}/react`,
      { method: 'POST', body: JSON.stringify({ emoji }) }
    );
  },
  deleteCommunityMessage(communityId: string, messageId: string) {
    return request<{ ok: boolean }>(`/api/communities/${encodeURIComponent(communityId)}/messages/${encodeURIComponent(messageId)}`, {
      method: 'DELETE',
    });
  },

  // Study Hub
  listDoubts() {
    return request<{ doubts: StudyDoubt[] }>('/api/study/doubts');
  },
  listExperiences(params: { category?: string; q?: string; limit?: number; beforeCreatedAt?: string; beforeId?: string } = {}) {
    const q = new URLSearchParams();
    if (params.category && params.category !== 'All') q.set('category', params.category);
    if (params.q && params.q.trim()) q.set('q', params.q.trim());
    if (params.limit) q.set('limit', String(params.limit));
    if (params.beforeCreatedAt) q.set('beforeCreatedAt', params.beforeCreatedAt);
    if (params.beforeId) q.set('beforeId', params.beforeId);
    const qs = q.toString();
    return request<{
      experiences: Array<{
        id: string;
        category: string;
        title: string;
        topic: string;
        content: string;
        isAnonymous: boolean;
        isOwn: boolean;
        likes: number;
        liked: boolean;
        replyCount: number;
        moderationStatus: string;
        createdAt: string;
        updatedAt: string;
        author: { id: string; displayName: string; avatarId?: string | null; department?: string | null; year?: string | null } | null;
      }>;
      hasMore: boolean;
      nextCursor: { beforeCreatedAt: string; beforeId: string } | null;
    }>(`/api/study/experiences${qs ? `?${qs}` : ''}`);
  },
  getExperience(id: string) {
    return request<{ experience: any }>(`/api/study/experiences/${encodeURIComponent(id)}`);
  },
  async checkExperienceVisibility(ids: string[]) {
    // V05 / B02: Chunk into bounded 250-ID batches and report exact checkedIds + failedBatches
    // so a failed middle batch is never treated as proof that its items were deleted.
    const unique = Array.from(new Set(ids.map((x) => x.trim()).filter(Boolean)));
    if (unique.length === 0) {
      return {
        visibleIds: [] as string[],
        removedIds: [] as string[],
        checkedIds: [] as string[],
        failedBatches: 0,
        replyCounts: {} as Record<string, number>,
      };
    }
    const visibleIds: string[] = [];
    const removedIds: string[] = [];
    const checkedIds: string[] = [];
    let failedBatches = 0;
    const replyCounts: Record<string, number> = {};
    for (let i = 0; i < unique.length; i += 250) {
      const batch = unique.slice(i, i + 250);
      try {
        const res = await request<{
          visibleIds: string[];
          removedIds: string[];
          replyCounts: Record<string, number>;
        }>('/api/study/experiences/visibility', {
          method: 'POST',
          body: JSON.stringify({ ids: batch }),
        });
        checkedIds.push(...batch);
        if (Array.isArray(res.visibleIds)) visibleIds.push(...res.visibleIds);
        if (Array.isArray(res.removedIds)) removedIds.push(...res.removedIds);
        if (res.replyCounts) Object.assign(replyCounts, res.replyCounts);
      } catch {
        failedBatches += 1;
      }
    }
    return { visibleIds, removedIds, checkedIds, failedBatches, replyCounts };
  },
  createExperience(payload: { category: string; title: string; topic?: string; content: string; isAnonymous?: boolean }) {
    return request<{ experience: any; pendingReview?: boolean; status?: string; message?: string }>('/api/study/experiences', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  deleteExperience(id: string) {
    return request<{ deleted: boolean; id: string }>(`/api/study/experiences/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },
  toggleExperienceLike(id: string) {
    return request<{ id: string; liked: boolean; likes: number }>(`/api/study/experiences/${encodeURIComponent(id)}/like`, {
      method: 'POST',
    });
  },
  listExperienceReplies(id: string, params: { limit?: number; afterCreatedAt?: string; afterId?: string } = {}) {
    const q = new URLSearchParams();
    if (params.limit) q.set('limit', String(params.limit));
    if (params.afterCreatedAt) q.set('afterCreatedAt', params.afterCreatedAt);
    if (params.afterId) q.set('afterId', params.afterId);
    const qs = q.toString();
    return request<{
      replies: Array<any>;
      hasMore?: boolean;
      nextCursor?: { afterCreatedAt: string; afterId: string } | null;
      totalCount?: number;
    }>(`/api/study/experiences/${encodeURIComponent(id)}/replies${qs ? `?${qs}` : ''}`);
  },
  createExperienceReply(id: string, payload: { content: string; isAnonymous?: boolean }) {
    return request<{ reply: any; pendingReview?: boolean; status?: string; message?: string }>(`/api/study/experiences/${encodeURIComponent(id)}/replies`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  deleteExperienceReply(experienceId: string, replyId: string) {
    return request<{ deleted: boolean; id: string; wasPublished?: boolean }>(
      `/api/study/experiences/${encodeURIComponent(experienceId)}/replies/${encodeURIComponent(replyId)}`,
      { method: 'DELETE' }
    );
  },
  createDoubt(payload: {
    subject: string;
    department: string;
    semester: string;
    category: string;
    title: string;
    details: string;
    isAnonymous: boolean;
    mediaIds?: string[];
  }) {
    return request<{ doubt: StudyDoubt }>('/api/study/doubts', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  addDoubtAnswer(doubtId: string, payload: { content: string; isAnonymous: boolean; mediaIds?: string[] }) {
    return request<{ answer: any }>(`/api/study/doubts/${encodeURIComponent(doubtId)}/answers`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  upvoteDoubtAnswer(doubtId: string, answerId: string) {
    return request<{ answer: { id: string; upvotes: number } }>(`/api/study/doubts/${encodeURIComponent(doubtId)}/answers/${encodeURIComponent(answerId)}/upvote`, {
      method: 'POST',
    });
  },
  acceptDoubtAnswer(doubtId: string, answerId: string) {
    return request<{ ok: boolean }>(`/api/study/doubts/${encodeURIComponent(doubtId)}/answers/${encodeURIComponent(answerId)}/accept`, {
      method: 'POST',
    });
  },
  toggleDoubtSolved(doubtId: string) {
    return request<{ id: string; solved: boolean }>(`/api/study/doubts/${encodeURIComponent(doubtId)}/solved`, {
      method: 'PATCH',
    });
  },
  deleteDoubt(doubtId: string) {
    return request<{ ok: boolean }>(`/api/study/doubts/${encodeURIComponent(doubtId)}`, {
      method: 'DELETE',
    });
  },
  deleteDoubtAnswer(doubtId: string, answerId: string) {
    return request<{ ok: boolean }>(
      `/api/study/doubts/${encodeURIComponent(doubtId)}/answers/${encodeURIComponent(answerId)}`,
      { method: 'DELETE' }
    );
  },
  listNotes() {
    return request<{ notes: StudyNote[] }>('/api/study/notes');
  },
  createNote(payload: {
    title: string;
    subject: string;
    department: string;
    semester: string;
    description: string;
    fileType: 'PDF' | 'MD' | 'Deck';
    fileUrl?: string;
    mediaIds?: string[];
    previewText?: string;
  }) {
    return request<{ note: StudyNote }>('/api/study/notes', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  downloadNote(noteId: string) {
    return request<{ downloads: number; fileUrl?: string | null }>(`/api/study/notes/${encodeURIComponent(noteId)}/download`, { method: 'POST' });
  },
  reportNote(noteId: string, reason: string) {
    return request<{ report: ModerationReport }>(`/api/study/notes/${encodeURIComponent(noteId)}/report`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  // Fun Zone
  getQotd() {
    return request<{
      question: { id: string; prompt: string };
      responseCount: number;
      responses: Array<{
        id: string;
        isAnonymous: boolean;
        isOwn?: boolean;
        authorLabel: string;
        text: string;
        reactions?: { like: number; fire: number; laugh: number };
        myReaction?: '' | 'like' | 'fire' | 'laugh';
        replyCount?: number;
        repliesHasMore?: boolean;
        replies?: any[];
        createdAt: string;
      }>;
    }>('/api/fun-zone/qotd');
  },
  submitQotdResponse(text: string, isAnonymous: boolean) {
    return request<{ response: any; heldForReview: boolean }>('/api/fun-zone/qotd/responses', {
      method: 'POST',
      body: JSON.stringify({ text, isAnonymous }),
    });
  },
  deleteQotdResponse(responseId: string) {
    return request<{ ok: boolean }>(
      `/api/fun-zone/qotd/responses/${encodeURIComponent(responseId)}`,
      { method: 'DELETE' }
    );
  },
  reactQotdResponse(responseId: string, type: 'like' | 'fire' | 'laugh') {
    return request<{ reactions: { like: number; fire: number; laugh: number }; myReaction: '' | 'like' | 'fire' | 'laugh' }>(
      `/api/fun-zone/qotd/responses/${encodeURIComponent(responseId)}/react`,
      { method: 'POST', body: JSON.stringify({ type }) }
    );
  },
  getQotdResponseReactionState(responseId: string) {
    return request<{ reactions: { like: number; fire: number; laugh: number }; myReaction: '' | 'like' | 'fire' | 'laugh' }>(
      `/api/fun-zone/qotd/responses/${encodeURIComponent(responseId)}/reaction-state`
    );
  },
  createQotdReply(responseId: string, payload: { text: string; isAnonymous?: boolean; parentReplyId?: string | null }) {
    return request<{ reply: any; heldForReview?: boolean }>(
      `/api/fun-zone/qotd/responses/${encodeURIComponent(responseId)}/replies`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },
  listQotdReplies(responseId: string, params: { limit?: number; afterCreatedAt?: string; afterId?: string } = {}) {
    const q = new URLSearchParams();
    if (params.limit) q.set('limit', String(params.limit));
    if (params.afterCreatedAt) q.set('afterCreatedAt', params.afterCreatedAt);
    if (params.afterId) q.set('afterId', params.afterId);
    const qs = q.toString();
    return request<{ replies: any[]; hasMore: boolean; nextCursor: { afterCreatedAt: string; afterId: string } | null; totalCount: number }>(
      `/api/fun-zone/qotd/responses/${encodeURIComponent(responseId)}/replies${qs ? `?${qs}` : ''}`
    );
  },
  reactQotdReply(replyId: string, type: 'like' | 'fire' | 'laugh') {
    return request<{ reactions: { like: number; fire: number; laugh: number }; myReaction: '' | 'like' | 'fire' | 'laugh' }>(
      `/api/fun-zone/qotd/replies/${encodeURIComponent(replyId)}/react`,
      { method: 'POST', body: JSON.stringify({ type }) }
    );
  },
  getQotdReplyReactionState(replyId: string) {
    return request<{ reactions: { like: number; fire: number; laugh: number }; myReaction: '' | 'like' | 'fire' | 'laugh' }>(
      `/api/fun-zone/qotd/replies/${encodeURIComponent(replyId)}/reaction-state`
    );
  },
  async checkQotdReplyVisibility(questionId: string, replyIds: string[]) {
    const unique = Array.from(new Set(replyIds.map((x) => x.trim()).filter(Boolean)));
    if (!questionId || unique.length === 0) {
      return {
        checkedIds: [] as string[],
        visibleIds: [] as string[],
        removedIds: [] as string[],
        failedBatches: 0,
        replyCounts: {} as Record<string, number>,
      };
    }
    const checkedIds: string[] = [];
    const visibleIds: string[] = [];
    const removedIds: string[] = [];
    const replyCounts: Record<string, number> = {};
    let failedBatches = 0;
    for (let i = 0; i < unique.length; i += 250) {
      const batch = unique.slice(i, i + 250);
      try {
        const res = await request<{
          checkedIds: string[];
          visibleIds: string[];
          removedIds: string[];
          replyCounts: Record<string, number>;
        }>('/api/fun-zone/qotd/replies/visibility', {
          method: 'POST',
          body: JSON.stringify({ questionId, replyIds: batch }),
        });
        checkedIds.push(...(Array.isArray(res.checkedIds) ? res.checkedIds : batch));
        if (Array.isArray(res.visibleIds)) visibleIds.push(...res.visibleIds);
        if (Array.isArray(res.removedIds)) removedIds.push(...res.removedIds);
        if (res.replyCounts) Object.assign(replyCounts, res.replyCounts);
      } catch {
        failedBatches += 1;
      }
    }
    return { checkedIds, visibleIds, removedIds, failedBatches, replyCounts };
  },
  deleteQotdReply(replyId: string) {
    return request<{ ok: boolean; wasPublished?: boolean }>(
      `/api/fun-zone/qotd/replies/${encodeURIComponent(replyId)}`,
      { method: 'DELETE' }
    );
  },
  suggestQotd(payload: { prompt: string; isAnonymous: boolean }) {
    return request<{ question: { id: string; prompt: string; isActive: boolean; createdAt: string } }>(
      '/api/fun-zone/qotd/suggest',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },
  listMemes(options?: SharedReadOptions) {
    return sharedGet<{ memes: any[] }>('/api/fun-zone/memes', options);
  },
  createMeme(payload: { tag?: string; caption: string; imageUrl?: string; mediaIds?: string[]; isAnonymous?: boolean }) {
    return request<{ meme: any; heldForReview: boolean }>('/api/fun-zone/memes', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  reactMeme(memeId: string, type: 'laugh' | 'fire' | 'skull') {
    return request<{ reactions: { laugh: number; fire: number; skull: number }; myReaction: string }>(
      `/api/fun-zone/memes/${encodeURIComponent(memeId)}/react`,
      { method: 'POST', body: JSON.stringify({ type }) }
    );
  },
  listBattles() {
    return request<{ battles: any[] }>('/api/fun-zone/battles');
  },
  suggestBattle(payload: { title: string; leftLabel: string; rightLabel: string; isAnonymous: boolean }) {
    return request<{ battle: any }>('/api/fun-zone/battles/suggest', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  voteBattle(battleId: string, side: 'left' | 'right') {
    return request<{ battle: any }>(`/api/fun-zone/battles/${encodeURIComponent(battleId)}/vote`, {
      method: 'POST',
      body: JSON.stringify({ side }),
    });
  },
  listCreativeEntries(options?: SharedReadOptions) {
    return sharedGet<{ entries: any[] }>('/api/fun-zone/creative', options);
  },
  createCreativeEntry(payload: {
    kind: OpenMicEntry['kind'];
    title: string;
    content: string;
    imageUrl?: string;
    mediaIds?: string[];
    isAnonymous: boolean;
  }) {
    return request<{ entry: any; heldForReview: boolean }>('/api/fun-zone/creative', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  toggleCreativeLike(entryId: string) {
    return request<{ liked: boolean; likes: number; reactions?: { laugh: number; fire: number; skull: number }; myReaction?: string }>(`/api/fun-zone/creative/${encodeURIComponent(entryId)}/like`, {
      method: 'POST',
    });
  },
  reactCreativeEntry(entryId: string, type: 'laugh' | 'fire' | 'skull') {
    return request<{ reactions: { laugh: number; fire: number; skull: number }; myReaction: '' | 'laugh' | 'fire' | 'skull' }>(
      `/api/fun-zone/creative/${encodeURIComponent(entryId)}/react`,
      { method: 'POST', body: JSON.stringify({ type }) }
    );
  },
  getCreativeReactionState(entryId: string) {
    return request<{
      reactions: { laugh: number; fire: number; skull: number };
      myReaction: '' | 'laugh' | 'fire' | 'skull';
      likes: number;
      likedByMe: boolean;
    }>(`/api/fun-zone/creative/${encodeURIComponent(entryId)}/reaction-state`);
  },

  // Events
  listEvents() {
    return request<{ events: CampusEvent[] }>('/api/events');
  },
  createEvent(payload: {
    title: string;
    description: string;
    date: string;
    time: string;
    venue: string;
    category: string;
  }) {
    return request<{ event: CampusEvent }>('/api/events', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  deleteEvent(eventId: string) {
    return request<{ ok: boolean }>(`/api/events/${encodeURIComponent(eventId)}`, { method: 'DELETE' });
  },
  toggleEventInterest(eventId: string) {
    return request<{ interested: boolean }>(`/api/events/${encodeURIComponent(eventId)}/interest`, { method: 'POST' });
  },
  toggleEventReminder(eventId: string) {
    return request<{ reminderSet: boolean }>(`/api/events/${encodeURIComponent(eventId)}/reminder`, { method: 'POST' });
  },

  // Admin & Moderation
  getAdminOverview() {
    return request<{
      totalUsers: number;
      activePosts: number;
      pendingReports: number;
      flaggedPosts: number;
      suspendedUsers: number;
    }>('/api/admin/overview');
  },
  listStudents(search?: string, options?: { page?: number; pageSize?: number }) {
    const qs = new URLSearchParams();
    if (search) qs.set('q', search);
    if (options?.page) qs.set('page', String(options.page));
    if (options?.pageSize) qs.set('pageSize', String(options.pageSize));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ students: UserProfile[]; total?: number; page?: number; pageSize?: number; hasMore?: boolean }>(`/api/admin/students${suffix}`);
  },
  changeStudentRole(studentId: string, role: UserRole, reason?: string, temporaryPassword?: string) {
    return request<{ user: UserProfile }>(`/api/admin/students/${encodeURIComponent(studentId)}/role`, {
      method: 'PATCH',
      body: JSON.stringify({
        role: role.toUpperCase(),
        ...(reason ? { reason } : {}),
        ...(temporaryPassword ? { temporaryPassword } : {}),
      }),
    });
  },
  toggleSuspendStudent(studentId: string, suspend: boolean, reason?: string) {
    return request<{ user: { id: string; isSuspended: boolean } }>(
      `/api/admin/students/${encodeURIComponent(studentId)}/suspend`,
      { method: 'PATCH', body: JSON.stringify({ suspend, ...(reason ? { reason } : {}) }) }
    );
  },
  listReports(params?: {
    q?: string;
    status?: string;
    targetType?: string;
    severity?: string;
    communityId?: string;
    dateFrom?: string;
    dateTo?: string;
    hasPinkSlips?: boolean;
    page?: number;
    pageSize?: number;
  }) {
    const search = new URLSearchParams();
    if (params?.q) search.set('q', params.q);
    if (params?.status && params.status !== 'ALL') search.set('status', params.status);
    if (params?.targetType && params.targetType !== 'ALL') search.set('targetType', params.targetType);
    if (params?.severity && params.severity !== 'ALL') search.set('severity', params.severity);
    if (params?.communityId && params.communityId !== 'ALL') search.set('communityId', params.communityId);
    if (params?.dateFrom) search.set('dateFrom', params.dateFrom);
    if (params?.dateTo) search.set('dateTo', params.dateTo);
    if (typeof params?.hasPinkSlips === 'boolean') search.set('hasPinkSlips', String(params.hasPinkSlips));
    if (params?.page) search.set('page', String(params.page));
    if (params?.pageSize) search.set('pageSize', String(params.pageSize));
    const qs = search.toString();
    return request<{ total: number; page: number; pageSize: number; reports: ModerationReport[] }>(
      `/api/admin/reports${qs ? `?${qs}` : ''}`
    );
  },
  moderateReport(
    reportId: string,
    action: 'DISMISS' | 'DELETE_CONTENT' | 'DELETE_AND_PINK_SLIP' | 'ISSUE_PINK_SLIP',
    reason?: string
  ) {
    return request<{
      report: { id: string; status: string; resolutionAction?: string | null; resolutionReason?: string | null };
      contentDeleted: boolean;
      pinkSlip: PinkSlip | null;
      escalatedToSuperAdmin: boolean;
    }>(`/api/admin/reports/${encodeURIComponent(reportId)}/moderate`, {
      method: 'POST',
      body: JSON.stringify({ action, ...(reason ? { reason } : {}) }),
    });
  },
  createReport(
    targetType: 'Post' | 'Comment' | 'CommunityMessage' | 'User' | 'Resource' | 'StudyExperience' | 'StudyExperienceReply' | 'StudyDoubt' | 'DoubtAnswer' | 'DailyQuestionResponse' | 'DailyQuestionReply',
    targetId: string,
    reason: string,
    severity: 'LOW' | 'MEDIUM' | 'HIGH' = 'MEDIUM'
  ) {
    return request<{ report: { id: string; status: string } }>('/api/reports', {
      method: 'POST',
      body: JSON.stringify({ targetType, targetId, reason, severity }),
    });
  },
  updateReportStatus(
    reportId: string,
    status: 'REVIEWED' | 'RESOLVED' | 'ESCALATED' | 'DISMISSED',
    reason?: string,
    action?: string
  ) {
    return request<{ report: ModerationReport }>(`/api/admin/reports/${encodeURIComponent(reportId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, ...(reason ? { reason } : {}), ...(action ? { action } : {}) }),
    });
  },
  overrideReport(reportId: string, status: 'REVIEWED' | 'RESOLVED' | 'DISMISSED', reason: string) {
    return request<{ report: { id: string; status: string } }>(
      `/api/admin/reports/${encodeURIComponent(reportId)}/override`,
      { method: 'POST', body: JSON.stringify({ status, reason }) }
    );
  },
  restorePost(postId: string, reason: string) {
    return request<{ post: { id: string; moderationStatus: string } }>(
      `/api/admin/posts/${encodeURIComponent(postId)}/restore`,
      { method: 'PATCH', body: JSON.stringify({ reason }) }
    );
  },
  adminRemoveComment(commentId: string, reason: string) {
    return request<{ ok: boolean }>(
      `/api/admin/comments/${encodeURIComponent(commentId)}?reason=${encodeURIComponent(reason)}`,
      { method: 'DELETE' }
    );
  },
  getGovernanceOverview() {
    return request<GovernanceOverview>('/api/admin/governance/overview');
  },
  listStaffAccounts() {
    return request<{ staff: StaffAccount[] }>('/api/admin/staff');
  },
  listPinkSlips() {
    return request<{ pinkSlips: PinkSlip[] }>('/api/admin/pink-slips');
  },
  issuePinkSlip(userId: string, slipNumber: 1 | 2 | 3, reason: string, reportId?: string) {
    return request<{ pinkSlip: PinkSlip; escalatedToSuperAdmin?: boolean }>('/api/admin/pink-slips', {
      method: 'POST',
      body: JSON.stringify({ userId, slipNumber, reason, ...(reportId ? { reportId } : {}) }),
    });
  },
  listEnforcementStudents(params?: {
    q?: string;
    filter?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    pageSize?: number;
  }) {
    const search = new URLSearchParams();
    if (params?.q) search.set('q', params.q);
    if (params?.filter && params.filter !== 'ALL') search.set('filter', params.filter);
    if (params?.dateFrom) search.set('dateFrom', params.dateFrom);
    if (params?.dateTo) search.set('dateTo', params.dateTo);
    if (params?.page) search.set('page', String(params.page));
    if (params?.pageSize) search.set('pageSize', String(params.pageSize));
    const qs = search.toString();
    return request<{
      total: number;
      page: number;
      pageSize: number;
      highPriorityCount: number;
      students: import('../types').EnforcementStudent[];
    }>(`/api/admin/enforcement/students${qs ? `?${qs}` : ''}`);
  },
  reversePinkSlip(slipId: string, reason: string) {
    return request<{ ok: boolean }>(`/api/admin/pink-slips/${encodeURIComponent(slipId)}/reverse`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },
  listAdminDisplayNameRequests(status?: string) {
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    return request<{ requests: DisplayNameRequest[] }>(`/api/admin/display-name-requests${qs}`);
  },
  reviewDisplayNameRequest(reqId: string, status: 'APPROVED' | 'REJECTED', decisionReason: string) {
    return request<{ request: DisplayNameRequest }>(
      `/api/admin/display-name-requests/${encodeURIComponent(reqId)}`,
      { method: 'PATCH', body: JSON.stringify({ status, decisionReason }) }
    );
  },
  listMyDisplayNameRequests() {
    return request<{ requests: DisplayNameRequest[] }>('/api/users/display-name-requests');
  },
  submitDisplayNameRequest(requestedName: string, reason: string) {
    return request<{ request: DisplayNameRequest }>('/api/users/display-name-requests', {
      method: 'POST',
      body: JSON.stringify({ requestedName, reason }),
    });
  },
  listAnnouncements() {
    return request<{ announcements: PlatformAnnouncement[] }>('/api/admin/announcements');
  },
  createAnnouncement(payload: {
    title: string;
    content: string;
    communityId?: string;
    status?: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  }) {
    return request<{ announcement: PlatformAnnouncement }>('/api/admin/announcements', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  updateAnnouncement(
    annId: string,
    payload: { title?: string; content?: string; status?: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED' }
  ) {
    return request<{ announcement: PlatformAnnouncement }>(`/api/admin/announcements/${encodeURIComponent(annId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },
  getGovernanceSettings() {
    return request<{ settings: Record<string, unknown> }>('/api/admin/governance/settings');
  },
  updateGovernanceSettings(settings: Record<string, unknown>) {
    return request<{ ok: boolean }>('/api/admin/governance/settings', {
      method: 'PATCH',
      body: JSON.stringify({ settings }),
    });
  },
  listAdminHashtags(officialOnly = false) {
    const suffix = officialOnly ? '?officialOnly=true' : '';
    return request<{ hashtags: Array<{ id: string; slug: string; displayName: string; isOfficial: boolean; status: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED'; usageCount: number; createdAt: string; updatedAt: string }> }>(
      `/api/admin/hashtags${suffix}`
    );
  },
  createOfficialHashtag(displayName: string) {
    return request<{ hashtag: { id: string; slug: string; displayName: string; isOfficial: boolean; status: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED'; usageCount: number; createdAt: string; updatedAt: string } }>(
      '/api/admin/hashtags',
      {
        method: 'POST',
        body: JSON.stringify({ displayName }),
      }
    );
  },
  updateOfficialHashtag(
    hashtagId: string,
    payload: { displayName?: string; status?: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED' }
  ) {
    return request<{ hashtag: { id: string; slug: string; displayName: string; isOfficial: boolean; status: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED'; usageCount: number; createdAt: string; updatedAt: string } }>(
      `/api/admin/hashtags/${encodeURIComponent(hashtagId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },
  getModerationQueue() {
    return request<{ flaggedPosts: any[]; flaggedComments: any[]; flaggedMessages: any[] }>(
      '/api/admin/moderation/queue'
    );
  },
  listMlModerationLogs(params?: {
    status?: 'pending' | 'approved' | 'removed_strike' | 'all';
    minScore?: number;
    source?: 'trie' | 'ml' | 'hybrid' | 'all';
    limit?: number;
  }) {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (typeof params?.minScore === 'number' && params.minScore > 0) {
      qs.set('minScore', String(params.minScore));
    }
    if (params?.source && params.source !== 'all') qs.set('source', params.source);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{
      logs: Array<{
        id: string;
        contentId: string;
        contentType: 'post' | 'comment';
        authorId: string;
        authorName: string;
        authorHandle: string | null;
        rawText: string;
        mlScore: number;
        source: 'trie' | 'ml' | 'hybrid';
        matchedTerms: string[];
        adminDecision: 'pending' | 'approved' | 'removed_strike';
        finalLabel: number | null;
        reviewedBy: string | null;
        reviewedByName: string | null;
        reviewedAt: string | null;
        createdAt: string;
        authorRejectionCount: number;
        authorRejectedHistory: Array<{
          id: string;
          contentId: string;
          contentType: string;
          rawText: string;
          mlScore: number;
          source: string;
          reviewedBy: string | null;
          reviewedByName: string | null;
          reviewedAt: string | null;
        }>;
      }>;
    }>(`/api/admin/moderation/ml-logs${suffix}`);
  },
  decideMlModerationLog(
    logId: string,
    payload: { decision: 'approved' | 'removed_strike'; reason?: string }
  ) {
    return request<{
      log: {
        id: string;
        contentId: string;
        contentType: string;
        adminDecision: string;
        finalLabel: number | null;
        reviewedBy: string | null;
        reviewedAt: string | null;
      };
      contentRemoved: boolean;
    }>(`/api/admin/moderation/ml-logs/${encodeURIComponent(logId)}/decision`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  moderatePost(postId: string, status: ModerationStatus) {
    return request<{ post: { id: string; moderationStatus: string } }>(
      `/api/admin/moderation/posts/${encodeURIComponent(postId)}`,
      { method: 'PATCH', body: JSON.stringify({ status: status.toUpperCase() }) }
    );
  },
  listDictionary() {
    return request<{ keywords: ModerationKeyword[] }>('/api/admin/dictionary');
  },
  addKeyword(payload: {
    word: string;
    category: string;
    severity: 'LOW' | 'MEDIUM' | 'HIGH';
    language?: 'en' | 'te' | 'hi';
    classification?: 'SEVERE_ABUSE' | 'TARGETED_HARASSMENT' | 'MILD_PROFANITY';
  }) {
    return request<{ keyword: ModerationKeyword }>('/api/admin/dictionary', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  toggleKeyword(keywordId: string, isEnabled: boolean) {
    return request<{ keyword: ModerationKeyword }>(`/api/admin/dictionary/${encodeURIComponent(keywordId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ isEnabled }),
    });
  },
  deleteKeyword(keywordId: string) {
    return request<{ ok: boolean }>(`/api/admin/dictionary/${encodeURIComponent(keywordId)}`, { method: 'DELETE' });
  },
  bulkImportKeywords(words: string[], category = 'other', severity: 'LOW' | 'MEDIUM' | 'HIGH' = 'MEDIUM') {
    return request<{ added: number }>('/api/admin/dictionary/bulk', {
      method: 'POST',
      body: JSON.stringify({ words, category, severity }),
    });
  },
  listAppeals() {
    return request<{ appeals: UserAppeal[] }>('/api/admin/appeals');
  },
  resolveAppeal(appealId: string, status: 'Approved' | 'Rejected') {
    return request<{ appeal: UserAppeal }>(`/api/admin/appeals/${encodeURIComponent(appealId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },
  listAuditLogs() {
    return request<{ logs: AuditLog[] }>('/api/admin/audit-logs');
  },

  // Fun Zone Queue (Super Admin / Admin)
  getFunZoneQueue() {
    return request<{
      qotds: Array<{
        id: string;
        prompt: string;
        isActive: boolean;
        status: 'pending' | 'scheduled' | 'live' | 'past';
        scheduledAt: string | null;
        wentLiveAt: string | null;
        endedAt: string | null;
        responseCount: number;
        createdAt: string;
      }>;
      battles: Array<{
        id: string;
        title: string;
        leftLabel: string;
        rightLabel: string;
        isActive: boolean;
        status: 'pending' | 'scheduled' | 'live' | 'past';
        scheduledAt: string | null;
        wentLiveAt: string | null;
        endedAt: string | null;
        leftVotes: number;
        rightVotes: number;
        totalVotes: number;
        createdAt: string;
      }>;
    }>('/api/admin/fun-zone/queue');
  },
  activateFunZoneQotd(questionId: string) {
    return request<{
      question: {
        id: string;
        prompt: string;
        isActive: boolean;
        status: string;
        wentLiveAt: string | null;
        createdAt: string;
      };
    }>(`/api/admin/fun-zone/qotd/${encodeURIComponent(questionId)}/activate`, {
      method: 'POST',
    });
  },
  scheduleFunZoneQotd(questionId: string, scheduledAt: string) {
    return request<{
      question: { id: string; status: string; isActive: boolean; scheduledAt: string | null };
    }>(`/api/admin/fun-zone/qotd/${encodeURIComponent(questionId)}/schedule`, {
      method: 'POST',
      body: JSON.stringify({ scheduledAt }),
    });
  },
  deleteFunZoneQotd(questionId: string) {
    return request<{ ok: boolean }>(
      `/api/admin/fun-zone/qotd/${encodeURIComponent(questionId)}`,
      { method: 'DELETE' }
    );
  },
  activateFunZoneBattle(battleId: string) {
    return request<{
      battle: {
        id: string;
        title: string;
        leftLabel: string;
        rightLabel: string;
        isActive: boolean;
        status: string;
        wentLiveAt: string | null;
        createdAt: string;
      };
    }>(`/api/admin/fun-zone/battles/${encodeURIComponent(battleId)}/activate`, {
      method: 'POST',
    });
  },
  scheduleFunZoneBattle(battleId: string, scheduledAt: string) {
    return request<{
      battle: { id: string; status: string; isActive: boolean; scheduledAt: string | null };
    }>(`/api/admin/fun-zone/battles/${encodeURIComponent(battleId)}/schedule`, {
      method: 'POST',
      body: JSON.stringify({ scheduledAt }),
    });
  },
  deleteFunZoneBattle(battleId: string) {
    return request<{ ok: boolean }>(
      `/api/admin/fun-zone/battles/${encodeURIComponent(battleId)}`,
      { method: 'DELETE' }
    );
  },

  // Media
  requestPresignedUpload(payload: {
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    purpose:
      | 'post_image'
      | 'reply_image'
      | 'chat_attachment'
      | 'study_note'
      | 'fun_zone'
      | 'campus_shot';
  }) {
    return request<{
      mediaId: string;
      uploadUrl: string;
      objectKey: string;
      expiresAt: string;
      requiredHeaders: Record<string, string>;
    }>('/api/media/presign', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  async uploadFileDirectToR2(
    file: File,
    purpose:
      | 'post_image'
      | 'reply_image'
      | 'chat_attachment'
      | 'study_note'
      | 'fun_zone'
      | 'campus_shot',
    options?: {
      onProgress?: (percent: number) => void;
      signal?: AbortSignal;
      maxRetries?: number;
      existingMediaId?: string;
    }
  ) {
    const session = sessionBoundary.capture();
    const signal = AbortSignal.any([session.signal, ...(options?.signal ? [options.signal] : [])]);
    const maxRetries = Math.min(Math.max(options?.maxRetries ?? 1, 0), 2);
    const throwIfAborted = () => {
      if (signal?.aborted) {
        throw new DOMException('Upload cancelled.', 'AbortError');
      }
    };

    const normalizedMime = normalizeUploadMimeType(file.name, file.type);
    const isImageUpload = normalizedMime.startsWith('image/');

    const putToR2 = (
      uploadUrl: string,
      requiredHeaders: Record<string, string>
    ): Promise<{ status: number; bodyText: string }> =>
      new Promise((resolve, reject) => {
        throwIfAborted();
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', uploadUrl, true);
        xhr.withCredentials = false; // equivalent to fetch credentials: 'omit'
        let hasContentType = false;
        for (const [k, v] of Object.entries(requiredHeaders)) {
          if (k.toLowerCase() === 'content-type') hasContentType = true;
          xhr.setRequestHeader(k, v);
        }
        if (!hasContentType && normalizedMime) {
          xhr.setRequestHeader('Content-Type', normalizedMime);
        }

        const onAbort = () => xhr.abort();
        signal?.addEventListener('abort', onAbort, { once: true });
        const cleanup = () => signal?.removeEventListener('abort', onAbort);

        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            options?.onProgress?.(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
          }
        };
        xhr.onload = () => {
          cleanup();
          resolve({ status: xhr.status, bodyText: xhr.responseText || '' });
        };
        xhr.onerror = () => {
          cleanup();
          reject(
            new ApiError(
              'Upload blocked by storage CORS or network error. Check your connection and R2 CORS policy for this origin.',
              0
            )
          );
        };
        xhr.onabort = () => {
          cleanup();
          reject(new DOMException('Upload cancelled.', 'AbortError'));
        };
        xhr.send(file);
      });

    let presigned: Awaited<ReturnType<typeof apiClient.requestPresignedUpload>> | null =
      options?.existingMediaId
        ? {
            mediaId: options.existingMediaId,
            uploadUrl: '',
            objectKey: '',
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
            requiredHeaders: {},
          }
        : null;
    let reusingExisting = Boolean(options?.existingMediaId);
    let lastError: unknown;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      throwIfAborted();

      if (!presigned) {
        reusingExisting = false;
        try {
          presigned = await apiClient.requestPresignedUpload({
            fileName: file.name,
            mimeType: normalizedMime,
            sizeBytes: file.size,
            purpose,
          });
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') throw err;
          const msg = err instanceof Error ? err.message : 'Unable to prepare upload.';
          throw new ApiError(
            `Upload preparation failed: ${msg}`,
            err instanceof ApiError ? err.status : 0
          );
        }
        throwIfAborted();
        if (!isSecureUrl(presigned.uploadUrl)) {
          throw new ApiError('Refusing to upload to an insecure URL.', 400);
        }
      }

      if (!reusingExisting) {
        const expiresMs = Date.parse(presigned.expiresAt);
        if (Number.isFinite(expiresMs) && Date.now() >= expiresMs - 2000) {
          const expiredId = presigned.mediaId;
          presigned = null;
          void apiClient.deleteMedia(expiredId).catch(() => {});
          lastError = new ApiError('Upload URL expired before upload could start.', 410);
          if (attempt < maxRetries) continue;
          throw lastError;
        }
      }

      try {
        if (!reusingExisting) {
          const putRes = await putToR2(presigned.uploadUrl, presigned.requiredHeaders);
          throwIfAborted();
          if (putRes.status < 200 || putRes.status >= 300) {
            const isExpired =
              putRes.status === 403 && /expired/i.test(putRes.bodyText);
            if (isExpired) {
              const expiredId = presigned.mediaId;
              presigned = null;
              void apiClient.deleteMedia(expiredId).catch(() => {});
              lastError = new ApiError('Upload URL expired. Please retry.', 410);
              if (attempt < maxRetries) continue;
              throw lastError;
            }
            // Never auto-retry permanent 4xx errors; only retry 5xx.
            const err = new ApiError(
              `Storage rejected upload (HTTP ${putRes.status}).`,
              putRes.status
            );
            if (putRes.status >= 500 && attempt < maxRetries) {
              lastError = err;
              await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
              continue;
            }
            throw err;
          }
        }
        options?.onProgress?.(100);

        const runComplete = () =>
          request<{
            media: {
              id: string;
              publicUrl: string | null;
              accessUrl?: string | null;
              objectKey: string;
              variants?: any;
            };
          }>(`/api/media/${encodeURIComponent(presigned!.mediaId)}/complete`, {
            method: 'POST',
            signal,
          });

        const completionDeadline = Date.now() + COMPLETION_DEADLINE_MS;
        for (let compAttempt = 0; ; compAttempt++) {
          throwIfAborted();
          try {
            return isImageUpload
              ? await sharedImageCompletionScheduler.schedule(runComplete, signal)
              : await runComplete();
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') throw err;
            if (
              isImageUpload &&
              isRetryableImageCompletionError(err) &&
              compAttempt < MAX_COMPLETION_RETRIES
            ) {
              const waitMs = parseRetryAfterMs(
                err instanceof ApiError ? err.retryAfter : null,
                compAttempt
              );
              if (Date.now() + waitMs <= completionDeadline) {
                await sleepWithAbort(waitMs, signal);
                continue;
              }
            }
            if (
              err instanceof ApiError &&
              (err.status === 410 || (reusingExisting && err.status === 404)) &&
              attempt < maxRetries
            ) {
              const expiredId = presigned.mediaId;
              presigned = null;
              reusingExisting = false;
              void apiClient.deleteMedia(expiredId).catch(() => {});
              lastError = err;
              break;
            }
            const errStatus = err instanceof ApiError ? err.status : 0;
            const mediaReusable =
              errStatus === 0 || errStatus === 408 || errStatus === 429 || errStatus >= 500;
            const msg = err instanceof Error ? err.message : 'Upload verification failed.';
            throw new ApiError(
              `Upload verification failed: ${msg}`,
              errStatus,
              err instanceof ApiError
                ? {
                    code: err.code,
                    retryAfter: err.retryAfter,
                    mediaId: mediaReusable ? presigned.mediaId : undefined,
                    mediaReusable,
                  }
                : { mediaId: mediaReusable ? presigned.mediaId : undefined, mediaReusable }
            );
          }
        }
        if (!presigned) continue;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
        // Retry transient network/CORS=0 failures only if presigned URL is still valid.
        if (err instanceof ApiError && err.status === 0 && attempt < maxRetries) {
          lastError = err;
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          continue;
        }
        throw err;
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new ApiError('Upload failed after retry.', 0);
  },
  async getMediaAccessUrl(mediaId: string, variant: 'original' | 'feed' | 'thumb' = 'original') {
    const scoped = scopedMediaPath(mediaId);
    if (scoped) return opaqueMedia(scoped, variant);
    const qs = variant !== 'original' ? `?variant=${encodeURIComponent(variant)}` : '';
    const response = await request<{ url: string; expiresInSeconds: number | null; expiresAt: string | null }>(
      `/api/media/${encodeURIComponent(mediaId)}/access${qs}`
    );
    if (protectedPostMedia(response.url)) return opaqueMedia(response.url, variant);
    return response;
  },
  deleteMedia(mediaId: string) {
    privateMedia.invalidate(mediaId);
    return request<{ ok: boolean }>(`/api/media/${encodeURIComponent(mediaId)}`, { method: 'DELETE' });
  },
};

const ownedMediaBlobs = new Set<string>();
function protectedPostMedia(src: string) {
  return (
    /^\/api\/posts\/[^/?#]+\/(media|legacy-media)\/[^/?#]+\/access(?:\?|$)/.test(src) ||
    /^\/api\/fun-zone\/(memes|creative)\/[^/?#]+\/media\/[^/?#]+\/access(?:\?|$)/.test(src)
  );
}
function scopedMediaPath(asset: string): string | undefined {
  const parts = asset.split('|');
  if (parts.length === 4 && parts[0] === 'post-media' && ['media', 'legacy-media'].includes(parts[2])) {
    return `/api/posts/${encodeURIComponent(parts[1])}/${parts[2]}/${encodeURIComponent(parts[3])}/access`;
  }
  if (parts.length === 4 && parts[0] === 'fun-zone-media' && ['memes', 'creative'].includes(parts[1])) {
    return `/api/fun-zone/${parts[1]}/${encodeURIComponent(parts[2])}/media/${encodeURIComponent(parts[3])}/access`;
  }
  return;
}
async function opaqueMedia(path: string, variant: 'original' | 'feed' | 'thumb') {
  const owner = sessionBoundary.capture();
  const uri = path.split('?')[0] + '?variant=' + variant;
  const content = await request<Blob>(uri, { responseType: 'blob' });
  requireCurrentSession(owner.signal);
  const url = URL.createObjectURL(content);
  ownedMediaBlobs.add(url);
  return { url, expiresInSeconds: 60, expiresAt: null,
    dispose: () => { ownedMediaBlobs.delete(url); URL.revokeObjectURL(url); } };
}
const privateMedia = createPrivateMediaCache((id, variant) => apiClient.getMediaAccessUrl(id, variant),
  value => isSecureUrl(value) || ownedMediaBlobs.has(value));

export const subscribePrivateMediaDenial = privateMedia.subscribe;
export const revokePrivateMedia = (asset: string) => {
  privateMedia.invalidate(asset, undefined, true);
  const parts = asset.split('|');
  if (parts.length === 4 && parts[0] === 'post-media' && parts[2] === 'media') privateMedia.invalidate(parts[3], undefined, true);
};

export function isPrivateMediaAccessPath(src: string): string | null {
  const scoped = src.match(/^\/api\/posts\/([^/?#]+)\/(media|legacy-media)\/([^/?#]+)\/access(?:\?|$)/);
  if (scoped) {
    try { return ['post-media', decodeURIComponent(scoped[1]), scoped[2], decodeURIComponent(scoped[3])].join('|'); }
    catch { return null; }
  }
  const fz = src.match(/^\/api\/fun-zone\/(memes|creative)\/([^/?#]+)\/media\/([^/?#]+)\/access(?:\?|$)/);
  if (fz) {
    try { return ['fun-zone-media', fz[1], decodeURIComponent(fz[2]), decodeURIComponent(fz[3])].join('|'); }
    catch { return null; }
  }
  const match = src.match(/^\/api\/media\/([^/?#]+)\/access/);
  return match ? decodeURIComponent(match[1]) : null;
}

export function invalidatePrivateMediaCache(src: string, variant: 'original' | 'feed' | 'thumb' = 'original'): void {
  const mediaId = isPrivateMediaAccessPath(src);
  if (!mediaId) return;
  privateMedia.invalidate(mediaId, variant);
}

export async function resolvePrivateMediaUrl(
  src: string,
  variant: 'original' | 'feed' | 'thumb' = 'original'
): Promise<string> {
  if (!src) return '';
  const mediaId = isPrivateMediaAccessPath(src);
  if (!mediaId) return src;

  return privateMedia.resolve(mediaId, variant);
}
