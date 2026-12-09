import { authStorage } from '../features/auth/mockAuth';
import type {
  AppNotification,
  AuditLog,
  CampusEvent,
  Community,
  CommunityMessage,
  ModerationKeyword,
  ModerationReport,
  ModerationStatus,
  OpenMicEntry,
  ReactionType,
  StudyDoubt,
  StudyNote,
  UserAppeal,
  UserProfile,
  UserRole,
} from '../types';

const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

export function isBackendConfigured(): boolean {
  return Boolean(API_BASE);
}

export function getApiBaseUrl(): string {
  return API_BASE;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!API_BASE) {
    throw new Error('Backend API URL is not configured (set VITE_API_URL).');
  }
  const token = authStorage.getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || data.detail || `Request failed (${res.status})`);
  }
  return data as T;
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
  changeAdminPassword(newPassword: string) {
    return request<{ ok: boolean }>('/api/auth/admin/change-password', {
      method: 'POST',
      body: JSON.stringify({ newPassword }),
    });
  },
  getMe() {
    return request<{ user: UserProfile }>('/api/auth/me');
  },

  // Users, Notifications & Appeals
  updateProfile(payload: Partial<UserProfile>) {
    return request<{ user: UserProfile }>('/api/users/me', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },
  getNotifications() {
    return request<{ notifications: AppNotification[] }>('/api/users/notifications');
  },
  markNotificationRead(notificationId: string) {
    return request<{ ok: boolean }>(`/api/users/notifications/${notificationId}/read`, {
      method: 'PATCH',
    });
  },
  markAllNotificationsRead() {
    return request<{ ok: boolean }>('/api/users/notifications/read-all', { method: 'POST' });
  },
  submitAppeal(reason: string) {
    return request<{ appeal: UserAppeal }>('/api/users/appeals', {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  // Posts, Comments, Reactions, Bookmarks & Reports
  listPosts(params?: { page?: number; limit?: number; communityId?: string; filter?: string; category?: string }) {
    const qs = new URLSearchParams();
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.communityId) qs.set('communityId', params.communityId);
    if (params?.filter) qs.set('filter', params.filter);
    if (params?.category) qs.set('category', params.category);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ posts: any[]; page: number; limit: number }>(`/api/posts${suffix}`);
  },
  createPost(payload: {
    communityId?: string;
    category: string;
    isAnonymous: boolean;
    title?: string;
    content: string;
    imageUrls?: string[];
    tags?: string[];
    pollJson?: Record<string, unknown> | null;
  }) {
    return request<{ post: { id: string; moderationStatus: string }; heldForReview: boolean }>('/api/posts', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  editPost(postId: string, payload: { title?: string; content: string }) {
    return request<{ post: { id: string; moderationStatus: string }; heldForReview: boolean }>(
      `/api/posts/${postId}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    );
  },
  deletePost(postId: string) {
    return request<{ ok: boolean }>(`/api/posts/${postId}`, { method: 'DELETE' });
  },
  listMyBookmarks() {
    return request<{ bookmarks: any[] }>('/api/posts/bookmarks/me');
  },
  toggleBookmark(postId: string) {
    return request<{ bookmarked: boolean }>(`/api/posts/${postId}/bookmark`, { method: 'POST' });
  },
  addComment(postId: string, payload: { content: string; isAnonymous: boolean; parentId?: string }) {
    return request<{ comment: any; heldForReview: boolean }>(`/api/posts/${postId}/comments`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  reactPost(postId: string, type: ReactionType) {
    return request<{ ok: boolean; activeType: string | null }>(`/api/posts/${postId}/react`, {
      method: 'POST',
      body: JSON.stringify({ type }),
    });
  },
  reportPost(postId: string, reason: string) {
    return request<{ report: ModerationReport }>(`/api/posts/${postId}/report`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },
  votePoll(postId: string, optionId: string) {
    return request<{ poll: any }>(`/api/posts/${postId}/poll/vote`, {
      method: 'POST',
      body: JSON.stringify({ optionId }),
    });
  },
  toggleCommentLike(postId: string, commentId: string) {
    return request<{ liked: boolean; likes: number }>(
      `/api/posts/${postId}/comments/${commentId}/like`,
      { method: 'POST' }
    );
  },

  // Communities & Chat
  listCommunities() {
    return request<{ communities: Community[] }>('/api/communities');
  },
  createCommunity(payload: {
    name: string;
    description: string;
    category: Community['category'];
    rules?: string[];
  }) {
    return request<{ community: Community }>('/api/communities', {
      method: 'POST',
      body: JSON.stringify({
        ...payload,
        category: payload.category.toUpperCase(),
      }),
    });
  },
  toggleJoinCommunity(communityId: string) {
    return request<{ joined: boolean }>(`/api/communities/${communityId}/join`, { method: 'POST' });
  },
  listCommunityMessages(communityId: string) {
    return request<{ messages: CommunityMessage[] }>(`/api/communities/${communityId}/messages`);
  },
  sendCommunityMessage(
    communityId: string,
    payload: { text: string; isAnonymous: boolean; imageUrl?: string; fileName?: string; replyToId?: string }
  ) {
    return request<{ id: string; heldForReview: boolean }>(`/api/communities/${communityId}/messages`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  reactCommunityMessage(communityId: string, messageId: string, emoji: string) {
    return request<{ reactions: Record<string, number> }>(
      `/api/communities/${communityId}/messages/${messageId}/react`,
      { method: 'POST', body: JSON.stringify({ emoji }) }
    );
  },
  deleteCommunityMessage(communityId: string, messageId: string) {
    return request<{ ok: boolean }>(`/api/communities/${communityId}/messages/${messageId}`, {
      method: 'DELETE',
    });
  },

  // Study Hub
  listDoubts() {
    return request<{ doubts: StudyDoubt[] }>('/api/study/doubts');
  },
  createDoubt(payload: {
    subject: string;
    department: string;
    semester: string;
    category: string;
    title: string;
    details: string;
    isAnonymous: boolean;
  }) {
    return request<{ doubt: StudyDoubt }>('/api/study/doubts', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  addDoubtAnswer(doubtId: string, payload: { content: string; isAnonymous: boolean }) {
    return request<{ answer: any }>(`/api/study/doubts/${doubtId}/answers`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  upvoteDoubtAnswer(doubtId: string, answerId: string) {
    return request<{ upvotes: number }>(`/api/study/doubts/${doubtId}/answers/${answerId}/upvote`, {
      method: 'POST',
    });
  },
  acceptDoubtAnswer(doubtId: string, answerId: string) {
    return request<{ ok: boolean }>(`/api/study/doubts/${doubtId}/answers/${answerId}/accept`, {
      method: 'POST',
    });
  },
  toggleDoubtSolved(doubtId: string) {
    return request<{ id: string; solved: boolean }>(`/api/study/doubts/${doubtId}/solved`, {
      method: 'PATCH',
    });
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
    previewText?: string;
  }) {
    return request<{ note: StudyNote }>('/api/study/notes', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  downloadNote(noteId: string) {
    return request<{ downloads: number }>(`/api/study/notes/${noteId}/download`, { method: 'POST' });
  },
  reportNote(noteId: string, reason: string) {
    return request<{ report: ModerationReport }>(`/api/study/notes/${noteId}/report`, {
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
        authorLabel: string;
        text: string;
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
  listMemes() {
    return request<{ memes: any[] }>('/api/fun-zone/memes');
  },
  createMeme(payload: { tag?: string; caption: string; imageUrl?: string; isAnonymous?: boolean }) {
    return request<{ meme: any; heldForReview: boolean }>('/api/fun-zone/memes', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  reactMeme(memeId: string, type: 'laugh' | 'fire' | 'skull') {
    return request<{ reactions: { laugh: number; fire: number; skull: number }; myReaction: string }>(
      `/api/fun-zone/memes/${memeId}/react`,
      { method: 'POST', body: JSON.stringify({ type }) }
    );
  },
  listBattles() {
    return request<{ battles: any[] }>('/api/fun-zone/battles');
  },
  voteBattle(battleId: string, side: 'left' | 'right') {
    return request<{ battle: any }>(`/api/fun-zone/battles/${battleId}/vote`, {
      method: 'POST',
      body: JSON.stringify({ side }),
    });
  },
  listCreativeEntries() {
    return request<{ entries: any[] }>('/api/fun-zone/creative');
  },
  createCreativeEntry(payload: {
    kind: OpenMicEntry['kind'];
    title: string;
    content: string;
    imageUrl?: string;
    isAnonymous: boolean;
  }) {
    return request<{ entry: any; heldForReview: boolean }>('/api/fun-zone/creative', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  toggleCreativeLike(entryId: string) {
    return request<{ liked: boolean; likes: number }>(`/api/fun-zone/creative/${entryId}/like`, {
      method: 'POST',
    });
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
    return request<{ ok: boolean }>(`/api/events/${eventId}`, { method: 'DELETE' });
  },
  toggleEventInterest(eventId: string) {
    return request<{ interested: boolean }>(`/api/events/${eventId}/interest`, { method: 'POST' });
  },
  toggleEventReminder(eventId: string) {
    return request<{ reminderSet: boolean }>(`/api/events/${eventId}/reminder`, { method: 'POST' });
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
  listStudents(search?: string) {
    const qs = search ? `?q=${encodeURIComponent(search)}` : '';
    return request<{ students: UserProfile[] }>(`/api/admin/students${qs}`);
  },
  changeStudentRole(studentId: string, role: UserRole) {
    return request<{ user: UserProfile }>(`/api/admin/students/${studentId}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role: role.toUpperCase() }),
    });
  },
  toggleSuspendStudent(studentId: string, suspend: boolean) {
    return request<{ user: { id: string; isSuspended: boolean } }>(
      `/api/admin/students/${studentId}/suspend`,
      { method: 'PATCH', body: JSON.stringify({ suspend }) }
    );
  },
  listReports() {
    return request<{ reports: ModerationReport[] }>('/api/admin/reports');
  },
  updateReportStatus(reportId: string, status: 'REVIEWED' | 'RESOLVED' | 'DISMISSED') {
    return request<{ report: ModerationReport }>(`/api/admin/reports/${reportId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },
  getModerationQueue() {
    return request<{ flaggedPosts: any[]; flaggedComments: any[]; flaggedMessages: any[] }>(
      '/api/admin/moderation/queue'
    );
  },
  moderatePost(postId: string, status: ModerationStatus) {
    return request<{ post: { id: string; moderationStatus: string } }>(
      `/api/admin/moderation/posts/${postId}`,
      { method: 'PATCH', body: JSON.stringify({ status: status.toUpperCase() }) }
    );
  },
  listDictionary() {
    return request<{ keywords: ModerationKeyword[] }>('/api/admin/dictionary');
  },
  addKeyword(payload: { word: string; category: string; severity: 'LOW' | 'MEDIUM' | 'HIGH' }) {
    return request<{ keyword: ModerationKeyword }>('/api/admin/dictionary', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  toggleKeyword(keywordId: string, isEnabled: boolean) {
    return request<{ keyword: ModerationKeyword }>(`/api/admin/dictionary/${keywordId}`, {
      method: 'PATCH',
      body: JSON.stringify({ isEnabled }),
    });
  },
  deleteKeyword(keywordId: string) {
    return request<{ ok: boolean }>(`/api/admin/dictionary/${keywordId}`, { method: 'DELETE' });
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
    return request<{ appeal: UserAppeal }>(`/api/admin/appeals/${appealId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },
  listAuditLogs() {
    return request<{ logs: AuditLog[] }>('/api/admin/audit-logs');
  },

  // Media
  requestPresignedUpload(payload: {
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    purpose: 'post_image' | 'chat_attachment' | 'study_note';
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
  async uploadFileDirectToR2(file: File, purpose: 'post_image' | 'chat_attachment' | 'study_note') {
    const presigned = await apiClient.requestPresignedUpload({
      fileName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      purpose,
    });
    const putRes = await fetch(presigned.uploadUrl, {
      method: 'PUT',
      headers: presigned.requiredHeaders,
      body: file,
    });
    if (!putRes.ok) {
      throw new Error(`Direct upload failed (${putRes.status})`);
    }
    return request<{ media: { id: string; publicUrl: string; objectKey: string; variants?: any } }>(
      `/api/media/${presigned.mediaId}/complete`,
      { method: 'POST' }
    );
  },
  deleteMedia(mediaId: string) {
    return request<{ ok: boolean }>(`/api/media/${mediaId}`, { method: 'DELETE' });
  },
};
