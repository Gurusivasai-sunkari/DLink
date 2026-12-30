import { useViewState } from '../hooks/useNavigationState';
import { PostRemovalItem } from '../components/PostRemovalItem';
import { isCancelledRead } from '../services/inFlightReads';
import { revokeContentMedia } from '../services/contentRevocation';
import { createLatestRequest, currentRoomAccess, onRoomRevoked } from '../services/resourceAccess';
import { ApiError } from '../services/api';
import { denialStatus } from '../services/sessionBoundary';
import { communityDetailPortalCache } from '../services/portalCache';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  ArrowLeft,
  Compass,
  Megaphone,
  MessageCircle,
  Plus,
  Users,
} from 'lucide-react';
import type {
  Community,
  CommunityMessage,
  CommunityPost,
  ModerationStatus,
  PostCategory,
  PublicAuthor,
  ReactionType,
  UserProfile,
} from '../types';
import { isAdminRole, isModeratorRole } from '../features/auth/roleAccess';
import { PostCard } from '../components/PostCard';
import { apiClient, isBackendConfigured } from '../services/api';
import { mapBackendPost } from '../services/mappers';
import { authStorage } from '../features/auth/mockAuth';
import BouncingDotTabs from '../components/ui/BouncingDotTabs';
import CommunityGlideToolbar from '../components/ui/CommunityGlideToolbar';
import { GooeyLeaveConfirm } from '../components/ui/GooeyLeaveConfirm';
import { CommunityChatView } from '../components/chat/CommunityChatView';
import { CommunityAvatar } from '../components/chat/CommunityAvatar';
import { cn } from '../utils/cn';

type MainSegment = 'communities' | 'chats';
type DirectoryFilter = 'department' | 'hostel' | 'club' | 'interest';
type DetailTab = 'posts' | 'announcements' | 'about' | 'members';

const communityDetailCache = communityDetailPortalCache;

export function invalidateCommunityDetailCache(communityId?: string) {
  communityDetailCache.invalidate((entry) => !communityId || entry.community.id === communityId);
}

const communityDetailKey = (id: string, role: UserProfile['role'], version: number) =>
  communityDetailCache.key(JSON.stringify([role, id, version]));

const EXPLORE_PILLS: { id: DirectoryFilter; label: string }[] = [
  { id: 'department', label: 'Departments' },
  { id: 'hostel', label: 'Hostels' },
  { id: 'club', label: 'Clubs' },
  { id: 'interest', label: 'Interests' },
];

const CATEGORY_TAG_LABEL: Record<Community['category'], string> = {
  department: 'Department',
  hostel: 'Hostel',
  club: 'Club',
  interest: 'Interest',
};

interface CommunitiesPageProps {
  user: UserProfile;
  searchQuery?: string;
  posts: CommunityPost[];
  communities: Community[];
  messages: CommunityMessage[];
  isLoading?: boolean;
  loadError?: string | null;
  unreadByCommunity?: Record<string, number>;
  activeChatId?: string | null;
  activeDetailId?: string | null;
  activeSegment?: MainSegment;
  onMarkChatRead?: (communityId: string) => void;
  onActiveChatChange?: (communityId: string | null) => void;
  onActiveDetailChange?: (communityId: string | null) => void;
  onActiveSegmentChange?: (segment: MainSegment) => void;
  onCommunityDenied?: (communityId: string) => void;
  onLoadCommunityMessages?: (communityId: string) => Promise<void>;
  onToggleJoinCommunity: (communityId: string) => void;
  onJoinCommunity?: (communityId: string) => void;
  onLeaveCommunity?: (communityId: string) => Promise<void> | void;
  onCreateCommunity: (comm: Community) => void;
  onSendCommunityMessage: (
    communityId: string,
    text: string,
    isAnonymous: boolean,
    replyTo?: CommunityMessage['replyTo'],
    fileName?: string,
    imageUrl?: string,
    mediaIds?: string[],
    attachments?: import('../types').MediaAttachmentItem[]
  ) => void;
  onReactCommunityMessage: (messageId: string, emoji: string) => void;
  onReportCommunityMessage: (message: CommunityMessage) => void;
  onDeleteCommunityMessage?: (messageId: string) => void;
  onAdminModeratePost?: (postId: string, status: ModerationStatus) => void;
  onOpenComposer: (opts?: {
    category?: PostCategory;
    anonymous?: boolean;
    withPoll?: boolean;
    communityId?: string;
    communityName?: string;
  }) => void;
  onToggleLike: (postId: string) => void;
  onReactPost: (postId: string, reaction: ReactionType) => void;
  onEditPost: (postId: string, nextTitle: string | undefined, nextContent: string) => void;
  removingPostIds: ReadonlySet<string>;
  onDeletePost: (postId: string) => void;
  onToggleBookmark: (postId: string) => void;
  onShare: (postId: string) => void;
  onVotePoll: (postId: string, optionId: string) => void;
  onAddComment: (
    postId: string,
    content: string,
    isAnonymous: boolean,
    mediaIds?: string[],
    attachments?: import('../types').MediaAttachmentItem[]
  ) => void | Promise<boolean>;
  onAddReply: (
    postId: string,
    parentCommentId: string,
    content: string,
    isAnonymous: boolean,
    replyToAuthor?: string,
    mediaIds?: string[],
    attachments?: import('../types').MediaAttachmentItem[]
  ) => void | Promise<boolean>;
  onDeleteComment?: (postId: string, commentId: string) => void;
  onToggleCommentLike: (postId: string, commentId: string) => void;
  onReportPost: (post: CommunityPost) => void;
  onBlockAuthor: (author: PublicAuthor) => void;
  onAuthorClick: (author: PublicAuthor) => void;
}

export const CommunitiesPage: React.FC<CommunitiesPageProps> = ({
  user,
  searchQuery = '',
  posts,
  communities,
  messages,
  isLoading = false,
  loadError = null,
  unreadByCommunity = {},
  activeChatId: controlledChatId,
  activeDetailId: controlledDetailId,
  activeSegment: controlledSegment,
  onMarkChatRead,
  onActiveChatChange,
  onActiveDetailChange,
  onActiveSegmentChange,
  onLoadCommunityMessages,
  onCommunityDenied,
  onToggleJoinCommunity,
  onJoinCommunity,
  onLeaveCommunity,
  onSendCommunityMessage,
  onReactCommunityMessage,
  onReportCommunityMessage,
  onDeleteCommunityMessage,
  onAdminModeratePost,
  onOpenComposer,
  onToggleLike,
  onReactPost,
  onEditPost,
  onDeletePost,
  removingPostIds,
  onToggleBookmark,
  onShare,
  onVotePoll,
  onAddComment,
  onAddReply,
  onDeleteComment,
  onToggleCommentLike,
  onReportPost,
  onBlockAuthor,
  onAuthorClick,
}) => {
  const [internalSegment, setInternalSegment] = useState<MainSegment>(() => {
    if (controlledSegment) return controlledSegment;
    try {
      const saved = sessionStorage.getItem('dlink_communities_segment');
      return saved === 'chats' ? 'chats' : 'communities';
    } catch {
      return 'communities';
    }
  });
  const segment = controlledSegment ?? internalSegment;
  const setSegment = useCallback(
    (next: MainSegment) => {
      setInternalSegment(next);
      onActiveSegmentChange?.(next);
      try {
        sessionStorage.setItem('dlink_communities_segment', next);
      } catch {
        // ignore storage errors
      }
    },
    [onActiveSegmentChange]
  );
  const [showExplore, setShowExplore] = useViewState('communities:directory:explore', false);
  const [exploreCategory, setExploreCategory] = useViewState<DirectoryFilter>('communities:directory:category', 'department');

  const [internalDetailId, setInternalDetailId] = useState<string | null>(null);
  const activeCommunityId =
    controlledDetailId !== undefined ? controlledDetailId : internalDetailId;
  const setActiveCommunityId = useCallback(
    (nextId: string | null) => {
      if (controlledDetailId === undefined) {
        setInternalDetailId(nextId);
      }
      onActiveDetailChange?.(nextId);
    },
    [controlledDetailId, onActiveDetailChange]
  );
  const [internalChatId, setInternalChatId] = useState<string | null>(null);
  const activeChatId =
    controlledChatId !== undefined ? controlledChatId : internalChatId;
  const savedScrollYRef = useRef<number>(0);
  const prevChatIdRef = useRef<string | null>(null);
  const loadedChatIdsRef = useRef<Set<string>>(new Set());
  const inFlightChatIdsRef = useRef(new Map<string, object>());
  const [detailTab, setDetailTab] = useViewState<DetailTab>('communities:' + (activeCommunityId ?? 'directory') + ':tab', 'posts');
  const [detailData, setDetailData] = useState<Community | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [loadingChatId, setLoadingChatId] = useState<string | null>(null);
  const [chatLoadError, setChatLoadError] = useState<string | null>(null);
  const prefersReducedMotion = useReducedMotion();

  const isStaff = isAdminRole(user.role) || isModeratorRole(user.role);

  const setActiveChat = useCallback(
    (nextId: string | null) => {
      if (controlledChatId === undefined) {
        setInternalChatId(nextId);
      }
      onActiveChatChange?.(nextId);
    },
    [controlledChatId, onActiveChatChange]
  );

  useEffect(() => {
    let frame = 0;
    if (prevChatIdRef.current && !activeChatId) {
      const targetY = savedScrollYRef.current;
      frame = requestAnimationFrame(() => {
        if (!visibleChatId.current) window.scrollTo({ top: targetY, behavior: 'auto' });
      });
    }
    prevChatIdRef.current = activeChatId;
    return () => cancelAnimationFrame(frame);
  }, [activeChatId]);

  const visibleChatId = useRef(activeChatId);
  visibleChatId.current = activeChatId;

  // Single authoritative loader for activeChatId (initial open, deep-link, or retry)
  const loadChatHistory = useCallback(
    (communityId: string) => {
      if (!onLoadCommunityMessages || !currentRoomAccess().allows(communityId)) return;
      if (loadedChatIdsRef.current.has(communityId) || inFlightChatIdsRef.current.has(communityId)) {
        return;
      }
      const ownsRoom = currentRoomAccess().capture(communityId);
      const attempt = {};
      inFlightChatIdsRef.current.set(communityId, attempt);
      setChatLoadError(null);
      setLoadingChatId(communityId);
      Promise.resolve(onLoadCommunityMessages(communityId))
        .then(() => {
          if (ownsRoom()) loadedChatIdsRef.current.add(communityId);
        })
        .catch((err) => {
          if (!ownsRoom() || isCancelledRead(err) || visibleChatId.current !== communityId) return;
          setChatLoadError(
            err instanceof Error ? err.message : 'Unable to load chat messages.'
          );
        })
        .finally(() => {
          if (inFlightChatIdsRef.current.get(communityId) !== attempt) return;
          inFlightChatIdsRef.current.delete(communityId);
          setLoadingChatId((cur) => (cur === communityId ? null : cur));
        });
    },
    [onLoadCommunityMessages]
  );

  useEffect(() => {
    if (!activeChatId) return;
    onMarkChatRead?.(activeChatId);
    loadChatHistory(activeChatId);
  }, [activeChatId, loadChatHistory, onMarkChatRead]);

  const detailDataRef = useRef(detailData);
  detailDataRef.current = detailData;
  useEffect(() => onRoomRevoked((id) => {
    loadedChatIdsRef.current.delete(id);
    inFlightChatIdsRef.current.delete(id);
    for (const [k, entry] of communityDetailCache.entries()) {
      if (entry.community.id === id) communityDetailCache.delete(k);
    }
    setLoadingChatId((current) => current === id ? null : current);
    const detail = detailDataRef.current;
    if (detail?.id === id) {
      const snapshot = detail as Community & { posts?: unknown[]; announcements?: unknown[] };
      for (const raw of [...snapshot.posts ?? [], ...snapshot.announcements ?? []]) {
        revokeContentMedia(mapBackendPost(raw, user.id));
      }
      setDetailData(null);
    }
  }), [user.id]);

  const [detailRetry, setDetailRetry] = useState(0);
  const deniedDetail = useRef<{ id: string; version: number } | null>(null);
  const detailPermissionVersion = activeCommunityId ? currentRoomAccess().version(activeCommunityId) : 0;
  const detailRequest = useRef(createLatestRequest());
  const currentDetailId = useRef(activeCommunityId);
  currentDetailId.current = activeCommunityId;
  useEffect(() => {
    if (!activeCommunityId || !isBackendConfigured() || !authStorage.getToken()) return;
    if (deniedDetail.current?.id === activeCommunityId &&
        deniedDetail.current.version === detailPermissionVersion) return;
    const cacheKey = communityDetailKey(activeCommunityId, user.role, detailPermissionVersion);
    const cached = detailRetry === 0 ? communityDetailCache.get(cacheKey) : undefined;
    if (cached &&
        cached.version === detailPermissionVersion &&
        (currentRoomAccess().allows(activeCommunityId) || cached.community.visibility !== 'PRIVATE')) {
      setDetailError(null);
      setDetailData(cached.community);
      return;
    }
    const ownsRequest = detailRequest.current.start();
    const access = currentRoomAccess();
    const ownsPermission = access.captureVersion(activeCommunityId);
    const cacheGen = communityDetailCache.captureGeneration();
    const isCurrent = () => ownsRequest() && currentDetailId.current === activeCommunityId;
    setDetailError(null);
    apiClient.getCommunity(activeCommunityId, { scope: user.role })
      .then((res) => {
        if (isCurrent() && ownsPermission() && (access.allows(activeCommunityId) || res.community.visibility !== 'PRIVATE')) {
          communityDetailCache.setIfCurrent(cacheKey, {
            community: res.community,
            version: detailPermissionVersion,
            cachedAt: Date.now(),
          }, cacheGen);
          setDetailData(res.community);
        }
      })
      .catch((error: unknown) => {
        if (!isCurrent() || !ownsPermission() || isCancelledRead(error)) return;
        if (error instanceof ApiError && denialStatus(error.status)) {
          setDetailData(null);
          onCommunityDenied?.(activeCommunityId);
          // Revocation updates the resource version. It is not a reason to retry a denial.
          deniedDetail.current = { id: activeCommunityId, version: access.version(activeCommunityId) };
        }
        setDetailError(error instanceof Error ? error.message : 'Unable to load community details.');
      });
    return () => detailRequest.current.invalidate();
  }, [activeCommunityId, detailPermissionVersion, detailRetry, onCommunityDenied, user.role]);

  const joinedCommunities = useMemo(
    () =>
      communities
        .filter((c) => c.isJoined)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [communities]
  );

  const totalUnread = useMemo(
    () =>
      joinedCommunities.reduce(
        (sum, c) => sum + (unreadByCommunity[c.id] ?? 0),
        0
      ),
    [joinedCommunities, unreadByCommunity]
  );

  const openCommunityDetail = useCallback(
    (comm: Community) => {
      if (comm.id === activeCommunityId) {
        if (detailError) {
          deniedDetail.current = null;
          setDetailRetry((current) => current + 1);
        }
        return;
      }
      if (activeChatId) {
        setActiveChat(null);
      }
      deniedDetail.current = null;
      setActiveCommunityId(comm.id);
      setDetailTab('posts');
      setDetailError(null);
      setDetailData(null);
    },
    [activeChatId, activeCommunityId, detailError, setActiveChat, setActiveCommunityId]
  );

  const openDedicatedChat = useCallback(
    (communityId: string) => {
      if (!activeChatId) {
        savedScrollYRef.current = window.scrollY;
      }
      setActiveCommunityId(null);
      setActiveChat(communityId);
      setSegment('chats');
      setChatLoadError(null);
      onMarkChatRead?.(communityId);
      if (activeChatId === communityId) {
        loadChatHistory(communityId);
      }
    },
    [activeChatId, loadChatHistory, onMarkChatRead, setActiveChat]
  );

  const handleJoinAction = (comm: Community) => {
    if (comm.membershipStatus === 'PENDING' || comm.isJoined) return;
    if (onJoinCommunity) {
      onJoinCommunity(comm.id);
    } else {
      onToggleJoinCommunity(comm.id);
    }
  };

  // Dedicated Chat View
  const activeChatCommunity = activeChatId
    ? communities.find((c) => c.id === activeChatId) ?? null
    : null;

  if (activeChatCommunity && currentRoomAccess().allows(activeChatCommunity.id) && (activeChatCommunity.isJoined || isStaff)) {
    const visibleAllMessages = messages.filter((m) => {
      if (isStaff) return m.moderationStatus !== 'removed';
      return m.moderationStatus === 'published' && m.reportedBy.length < 2;
    });
    const chatMessages = visibleAllMessages.filter(
      (m) => m.communityId === activeChatCommunity.id
    );

    return (
      <CommunityChatView
        community={activeChatCommunity}
        joinedCommunities={joinedCommunities}
        messages={chatMessages}
        allMessages={visibleAllMessages}
        unreadByCommunity={unreadByCommunity}
        loadingMessages={loadingChatId === activeChatCommunity.id}
        loadError={chatLoadError}
        user={user}
        isStaff={isStaff}
        onBack={() => setActiveChat(null)}
        onSwitchCommunity={(nextId) => openDedicatedChat(nextId)}
        onToggleJoinCommunity={onToggleJoinCommunity}
        onSendMessage={onSendCommunityMessage}
        onReactMessage={onReactCommunityMessage}
        onReportMessage={onReportCommunityMessage}
        onDeleteMessage={onDeleteCommunityMessage}
      />
    );
  }

  // Dedicated Community Details View (Posts, Announcements, About, Members — NO embedded chat)
  const baseActiveCommunity = activeCommunityId
    ? communities.find((c) => c.id === activeCommunityId) ?? null
    : null;
  const activeCommunity =
    detailData && baseActiveCommunity && detailData.id === baseActiveCommunity.id
      ? { ...baseActiveCommunity, ...detailData }
      : baseActiveCommunity;

  if (activeCommunity && (activeCommunity.visibility !== 'PRIVATE' ||
      (currentRoomAccess().allows(activeCommunity.id) && (activeCommunity.isJoined || isStaff)))) {
    const hasBackend = isBackendConfigured() && Boolean(authStorage.getToken());
    const backendDetailPosts: CommunityPost[] =
      hasBackend && detailData && detailData.id === activeCommunity.id
        ? [
            ...(((detailData as any).posts ?? []) as any[]),
            ...(((detailData as any).announcements ?? []) as any[]),
          ].map((raw) => mapBackendPost(raw, user.id))
        : [];

    const fallbackLocalPosts = posts.filter((p) => p.communityId === activeCommunity.id);
    const mergedById = new Map<string, CommunityPost>();
    for (const p of hasBackend ? backendDetailPosts : fallbackLocalPosts) {
      mergedById.set(p.id, p);
    }
    if (hasBackend) {
      for (const p of fallbackLocalPosts) {
        if (!mergedById.has(p.id)) mergedById.set(p.id, p);
      }
    }

    const allCommunityPosts = Array.from(mergedById.values())
      .filter((p) => !p.isArchived)
      .filter((p) =>
        isStaff ? p.moderationStatus !== 'removed' : p.moderationStatus === 'published'
      )
      .sort((a, b) => b.createdAtMs - a.createdAtMs);

    const communityPosts = allCommunityPosts.filter((p) => !p.isAnnouncement);
    const announcementPosts = allCommunityPosts.filter((p) => p.isAnnouncement);

    return (
      <div className="space-y-4">
        <section className="overflow-hidden rounded-2xl border border-[#E7E3DC] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div
            className={cn(
              'relative h-24 sm:h-28 bg-gradient-to-r',
              activeCommunity.coverGradient || 'from-[#526457] to-[#3B82F6]'
            )}
          >
            <div className="absolute top-4 left-4 z-20 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveCommunityId(null)}
                className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full bg-white/95 text-[#20211F] shadow-xs hover:bg-white transition cursor-pointer"
                aria-label="Back to Communities"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>

              {activeCommunity.isJoined && (
                <button
                  type="button"
                  onClick={() => openDedicatedChat(activeCommunity.id)}
                  aria-label="Open community chat"
                  className="inline-flex h-[38px] shrink-0 items-center gap-1.5 rounded-full bg-white/95 px-3 text-xs font-semibold text-[#18181B] shadow-xs hover:bg-white transition cursor-pointer whitespace-nowrap"
                >
                  <MessageCircle className="h-3.5 w-3.5 shrink-0 text-[#3F4E42]" />
                  <span>Open Chat</span>
                  {(unreadByCommunity[activeCommunity.id] ?? 0) > 0 && (
                    <span className="rounded-full bg-[#3F4E42] px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                      {unreadByCommunity[activeCommunity.id]}
                    </span>
                  )}
                </button>
              )}
            </div>

            <div className="absolute top-4 right-4 z-20 flex items-center gap-2">

              {activeCommunity.isJoined ? (
                <GooeyLeaveConfirm
                  communityName={activeCommunity.name}
                  size={38}
                  expandMs={480}
                  collapseMs={420}
                  pillColor="#FFFFFF"
                  topColor="#FFFFFF"
                  edgeColor="rgba(24,24,27,0.12)"
                  accent="#DC2626"
                  cancelColor="#18181B"
                  cancelHoverColor="#ECE9E2"
                  confirmText="Leave"
                  cancelText="Cancel"
                  onConfirmLeave={async () => {
                    if (onLeaveCommunity) {
                      await onLeaveCommunity(activeCommunity.id);
                    } else {
                      onToggleJoinCommunity(activeCommunity.id);
                    }
                  }}
                />
              ) : activeCommunity.membershipStatus === 'PENDING' ? (
                <span className="rounded-full bg-amber-100 px-4 py-1.5 text-xs font-semibold text-amber-800 shadow-xs">
                  Request Pending
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => handleJoinAction(activeCommunity)}
                  className="rounded-full bg-slate-900/90 px-4 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-slate-900 transition cursor-pointer"
                >
                  {activeCommunity.visibility === 'PRIVATE' ? 'Request to Join' : 'Join Community'}
                </button>
              )}
            </div>
          </div>

          <div className="p-4 sm:p-5">
            <div className="flex flex-wrap items-center gap-2.5">
              <CommunityAvatar community={activeCommunity} size="sm" />
              <span className="rounded-full bg-[#EDF1EE] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#526457]">
                {CATEGORY_TAG_LABEL[activeCommunity.category]}
              </span>
              <span className="text-xs font-medium text-[#77766F]">
                {activeCommunity.memberCount} members
              </span>
            </div>
            <h1 className="mt-1.5 font-display text-lg sm:text-xl font-bold text-[#20211F]">
              {activeCommunity.name}
            </h1>
            <p className="mt-1 text-xs sm:text-sm text-[#55544E] leading-relaxed">
              {activeCommunity.description}
            </p>

            {detailError && (
              <div className="mt-3 rounded-xl border border-[#E6C7BE] bg-[#FDF5F3] px-3.5 py-2.5 text-xs text-[#9E4735]">
                {detailError}
              </div>
            )}

            <div className="mt-4 border-t border-slate-100 pt-3">
              <CommunityGlideToolbar
                activeId={detailTab}
                onSelect={setDetailTab}
                items={[
                  { id: 'posts', label: `Posts (${communityPosts.length})` },
                  {
                    id: 'announcements',
                    label: `Announcements (${announcementPosts.length})`,
                    badge: announcementPosts.length > 0,
                  },
                  { id: 'about', label: 'About' },
                  { id: 'members', label: `Members (${activeCommunity.memberCount})` },
                ]}
              />
            </div>
          </div>
        </section>

        {detailTab === 'posts' && (
          <div className="space-y-3.5">
            <button
              type="button"
              onClick={() =>
                onOpenComposer({
                  category: 'campus_voice',
                  communityId: activeCommunity.id,
                  communityName: activeCommunity.name,
                })
              }
              disabled={user.isSuspended}
              className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[#E7E3DC] bg-white p-3.5 text-left hover:border-slate-300 transition"
            >
              <span className="text-xs sm:text-sm text-[#77766F]">
                Post in {activeCommunity.name}...
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#526457] px-3 py-1.5 text-xs font-semibold text-white">
                <Plus className="h-3.5 w-3.5" /> Post
              </span>
            </button>

            <AnimatePresence initial={false} custom={removingPostIds}>
            {communityPosts.length === 0 ? (
              <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center">
                <p className="text-sm font-semibold text-[#20211F]">
                  {isLoading ? 'Loading posts...' : loadError ? 'Unable to load posts.' : <>No posts in {activeCommunity.name} yet.</>}
                </p>
                <p className="mt-1 text-xs text-[#77766F]">
                  Start a discussion or open Chats to message members.
                </p>
              </div>
            ) : (
              communityPosts.map((post) => (
                <PostRemovalItem key={post.id} id={post.id} settling={removingPostIds.size > 0}>
                <PostCard
                  post={post}
                  currentUserId={user.id}
                  currentUserDisplayName={user.displayName}
                  defaultAnonymous={user.defaultAnonymous}
                  isAdminView={isStaff}
                  onAdminModeratePost={onAdminModeratePost}
                  onToggleLike={onToggleLike}
                  onReactPost={onReactPost}
                  onEditPost={onEditPost}
                  onDeletePost={onDeletePost}
                  onToggleBookmark={onToggleBookmark}
                  onShare={onShare}
                  onVotePoll={onVotePoll}
                  onAddComment={onAddComment}
                  onAddReply={onAddReply}
                  onDeleteComment={onDeleteComment}
                  onToggleCommentLike={onToggleCommentLike}
                  onReportPost={onReportPost}
                  onBlockAuthor={onBlockAuthor}
                  onAuthorClick={onAuthorClick}
                />
                </PostRemovalItem>
              ))
            )}
            </AnimatePresence>
          </div>
        )}

        {detailTab === 'announcements' && (
          <div className="space-y-3">
            {announcementPosts.length === 0 ? (
              <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center">
                <Megaphone className="mx-auto h-6 w-6 text-[#77766F] mb-2" />
                <p className="text-sm font-semibold text-[#20211F]">
                  No community announcements yet.
                </p>
                <p className="mt-1 text-xs text-[#77766F]">
                  Pinned notices from community moderators will appear here.
                </p>
              </div>
            ) : (
              announcementPosts.map((post) => (
                <PostCard
                  key={post.id}
                  post={post}
                  currentUserId={user.id}
                  currentUserDisplayName={user.displayName}
                  defaultAnonymous={user.defaultAnonymous}
                  onToggleLike={onToggleLike}
                  onReactPost={onReactPost}
                  onToggleBookmark={onToggleBookmark}
                  onShare={onShare}
                  onVotePoll={onVotePoll}
                  onAddComment={onAddComment}
                  onAddReply={onAddReply}
                  onDeleteComment={onDeleteComment}
                  onToggleCommentLike={onToggleCommentLike}
                  onReportPost={onReportPost}
                />
              ))
            )}
          </div>
        )}

        {detailTab === 'about' && (
          <div className="rounded-2xl border border-[#E7E3DC] bg-white p-5 space-y-4">
            {activeCommunity.purpose && (
              <div>
                <h2 className="font-display text-sm font-bold text-[#20211F]">Purpose</h2>
                <p className="mt-1 text-xs text-[#55544E] leading-relaxed">
                  {activeCommunity.purpose}
                </p>
              </div>
            )}
            <div>
              <h2 className="font-display text-sm font-bold text-[#20211F]">
                Community Guidelines
              </h2>
              <ul className="mt-2 list-disc pl-5 space-y-1.5 text-xs text-[#55544E]">
                {(activeCommunity.rules ?? ['Be respectful to all SRM AP peers.']).map(
                  (rule, idx) => (
                    <li key={idx}>{rule}</li>
                  )
                )}
              </ul>
            </div>
            {(activeCommunity.managers ?? []).length > 0 && (
              <div className="border-t border-slate-100 pt-3">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#77766F] mb-2">
                  Community Managers
                </p>
                <div className="flex flex-wrap gap-2">
                  {(activeCommunity.managers ?? []).map((mgr) => (
                    <span
                      key={mgr.id}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#F5F2EC] px-3 py-1 text-xs font-medium text-[#20211F]"
                    >
                      {mgr.displayName || mgr.name}
                      <span className="text-[10px] text-[#526457] font-semibold">
                        ({mgr.role === 'COMMUNITY_OWNER' ? 'Owner' : 'Moderator'})
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}
            <div className="border-t border-slate-100 pt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#77766F]">
              <span>
                Category: {CATEGORY_TAG_LABEL[activeCommunity.category]} •{' '}
                {activeCommunity.visibility === 'PRIVATE' ? 'Private' : 'Public'}
              </span>
              <span>{activeCommunity.memberCount} SRM AP members</span>
            </div>
          </div>
        )}

        {detailTab === 'members' && (
          <div className="rounded-2xl border border-[#E7E3DC] bg-white p-5 space-y-3">
            <h2 className="font-display text-sm font-bold text-[#20211F]">
              Community Members ({(activeCommunity.members ?? []).length || activeCommunity.memberCount})
            </h2>
            {(activeCommunity.members ?? []).length === 0 ? (
              <p className="text-xs text-[#77766F]">No member profiles available yet.</p>
            ) : (
              <div className="space-y-2">
                {(activeCommunity.members ?? []).map((m) => {
                  const display = m.displayName || m.name || 'Student';
                  const initials = m.initials || display.slice(0, 2).toUpperCase();
                  return (
                    <div
                      key={m.id}
                      className="flex items-center justify-between rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-3"
                    >
                      <div className="flex items-center gap-2.5">
                        <span
                          className={cn(
                            'flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold bg-[#3F4E42] text-white',
                            m.avatarColor
                          )}
                        >
                          {initials}
                        </span>
                        <div>
                          <p className="text-xs font-bold text-[#20211F]">{display}</p>
                          <p className="text-[11px] text-[#77766F]">
                            {m.department} • {m.year}
                          </p>
                        </div>
                      </div>
                      <span
                        className={cn(
                          'rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase',
                          m.role === 'COMMUNITY_OWNER' || m.role === 'COMMUNITY_MODERATOR' || m.role === 'moderator'
                            ? 'bg-[#EDF1EE] text-[#526457]'
                            : 'bg-slate-200/70 text-[#55544E]'
                        )}
                      >
                        {m.role.replace('COMMUNITY_', '').toLowerCase()}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // Search filter helper
  const q = searchQuery.trim().toLowerCase();
  const matchesQuery = (c: Community) =>
    !q ||
    c.name.toLowerCase().includes(q) ||
    c.description.toLowerCase().includes(q) ||
    c.category.toLowerCase().includes(q) ||
    CATEGORY_TAG_LABEL[c.category].toLowerCase().includes(q);

  const visibleJoined = joinedCommunities.filter(matchesQuery);
  const exploreList = communities
    .filter((c) => c.category === exploreCategory)
    .filter(matchesQuery)
    .sort((a, b) => b.memberCount - a.memberCount || a.name.localeCompare(b.name));

  // Build unified Chats conversation list sorted by latest message
  const conversations = joinedCommunities
    .filter(matchesQuery)
    .map((comm) => {
      const commMsgs = messages.filter((m) => {
        if (m.communityId !== comm.id) return false;
        if (isStaff) return m.moderationStatus !== 'removed';
        return m.moderationStatus === 'published' && m.reportedBy.length < 2;
      });
      const lastMsg = commMsgs[commMsgs.length - 1];
      const unread = unreadByCommunity[comm.id] ?? 0;
      return {
        community: comm,
        lastMsg,
        lastTimeMs: lastMsg?.createdAtMs ?? 0,
        unread,
      };
    })
    .sort((a, b) => {
      if (b.lastTimeMs !== a.lastTimeMs) return b.lastTimeMs - a.lastTimeMs;
      return a.community.name.localeCompare(b.community.name);
    });

  const renderJoinedCard = (comm: Community) => {
    const unread = unreadByCommunity[comm.id] ?? 0;
    return (
      <button
        key={comm.id}
        data-scroll-anchor={'community:' + comm.id}
        type="button"
        onClick={() => openCommunityDetail(comm)}
        className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[#E7E3DC] bg-white px-4 py-3 text-left shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-slate-300 cursor-pointer"
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <CommunityAvatar community={comm} size="md" />
          <h3 className="truncate font-display text-sm sm:text-[15px] font-bold text-[#18181B]">
            {comm.name}
          </h3>
        </div>
        {unread > 0 && (
          <span className="shrink-0 rounded-full bg-[#3F4E42] px-2 py-0.5 text-[10px] font-bold text-white">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
    );
  };

  const renderExploreCard = (comm: Community) => (
    <div
      key={comm.id}
        data-scroll-anchor={'community:' + comm.id}
      onClick={() => openCommunityDetail(comm)}
      className="cursor-pointer rounded-2xl border border-[#E7E3DC] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-slate-300 transition flex items-start justify-between gap-3.5"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-[#EDF1EE] px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#526457]">
            {CATEGORY_TAG_LABEL[comm.category]}
          </span>
          {comm.visibility === 'PRIVATE' && (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
              Private
            </span>
          )}
          <span className="inline-flex items-center gap-1 text-xs text-[#77766F]">
            <Users className="h-3.5 w-3.5" />
            {comm.memberCount}
          </span>
        </div>
        <h3 className="mt-1.5 font-display text-sm sm:text-base font-bold text-[#20211F]">
          {comm.name}
        </h3>
        <p className="mt-1 text-xs text-[#55544E] line-clamp-2">{comm.description}</p>
      </div>
      <div className="flex shrink-0 items-center" onClick={(e) => e.stopPropagation()}>
        {comm.isJoined ? (
          <span className="rounded-full border border-[#D4DDD7] bg-[#EDF1EE] px-3 py-1.5 text-xs font-semibold text-[#3F4E42]">
            Joined
          </span>
        ) : comm.membershipStatus === 'PENDING' ? (
          <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-700">
            Pending
          </span>
        ) : (
          <button
            type="button"
            onClick={() => handleJoinAction(comm)}
            className="rounded-full bg-[#3F4E42] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#324035] transition cursor-pointer"
          >
            Join
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-4 overflow-x-hidden">
      {/* Top Segmented Switcher: Communities | Chats */}
      <div className="flex items-center justify-between gap-2 px-1">
        <div
          role="tablist"
          aria-label="Communities and Chats"
          className="relative inline-flex rounded-full border border-black/[0.08] bg-[#F5F3EE] p-1"
        >
          {(['communities', 'chats'] as MainSegment[]).map((tab) => {
            const active = segment === tab;
            return (
              <button
                key={tab}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => {
                  setSegment(tab);
                  if (tab === 'chats') setShowExplore(false);
                }}
                className={cn(
                  'relative inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs sm:text-[13px] font-semibold cursor-pointer',
                  active ? 'text-white' : 'text-[#52525B] hover:text-[#18181B]'
                )}
              >
                {active && (
                  <motion.span
                    layoutId="communities-main-segment"
                    transition={
                      prefersReducedMotion
                        ? { duration: 0 }
                        : { type: 'spring', stiffness: 460, damping: 34 }
                    }
                    className="absolute inset-0 z-0 rounded-full bg-[#3F4E42]"
                  />
                )}
                <span className="relative z-10">{tab === 'communities' ? 'Communities' : 'Chats'}</span>
                {tab === 'chats' && totalUnread > 0 && (
                  <span
                    className={cn(
                      'relative z-10 rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none',
                      active
                        ? 'bg-white/20 text-white'
                        : 'bg-[#3F4E42] text-white'
                    )}
                  >
                    {totalUnread > 99 ? '99+' : totalUnread}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {segment === 'communities' && (
          <button
            type="button"
            onClick={() => setShowExplore((v) => !v)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition cursor-pointer',
              showExplore
                ? 'border-[#3F4E42] bg-[#EDF1EE] text-[#3F4E42]'
                : 'border-black/[0.08] bg-white text-[#52525B] hover:text-[#18181B]'
            )}
          >
            <Compass className="h-3.5 w-3.5" />
            <span>{showExplore ? 'My Joined' : 'Discover'}</span>
          </button>
        )}
      </div>

      <AnimatePresence mode="wait" initial={false}>
        {segment === 'communities' ? (
          <motion.div
            key={showExplore ? 'explore-view' : 'communities-view'}
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="space-y-3"
          >
            {showExplore ? (
              <>
                <div className="min-w-0 overflow-x-auto no-scrollbar px-2">
                  <div className="min-w-[340px]">
                    <BouncingDotTabs
                      labels={EXPLORE_PILLS.map((p) => p.label)}
                      activeIndex={Math.max(
                        0,
                        EXPLORE_PILLS.findIndex((p) => p.id === exploreCategory)
                      )}
                      onChange={(idx) => {
                        const chosen = EXPLORE_PILLS[idx];
                        if (chosen) setExploreCategory(chosen.id);
                      }}
                      background="transparent"
                      activeColor="#18181B"
                      inactiveColor="#71717A"
                      dotColor="#3F4E42"
                      size={8}
                      arc={30}
                    />
                  </div>
                </div>
                {exploreList.length > 0 ? (
                  <div className="space-y-2.5">{exploreList.map(renderExploreCard)}</div>
                ) : (
                  <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center">
                    <p className="text-sm font-semibold text-[#20211F]">
                      No communities in this category yet.
                    </p>
                  </div>
                )}
              </>
            ) : isLoading && joinedCommunities.length === 0 ? (
              <div className="space-y-2.5" aria-label="Loading communities">
                <div className="h-20 rounded-2xl border border-[#E7E3DC] bg-white shimmer" />
                <div className="h-16 rounded-2xl border border-[#E7E3DC] bg-white shimmer" />
              </div>
            ) : loadError && joinedCommunities.length === 0 ? null : visibleJoined.length > 0 ? (
              <section className="space-y-2.5">
                <h2 className="px-1 text-xs font-bold uppercase tracking-wider text-[#77766F]">
                  Joined ({visibleJoined.length})
                </h2>
                <div className="space-y-2.5">{visibleJoined.map(renderJoinedCard)}</div>
              </section>
            ) : joinedCommunities.length === 0 ? (
              <div className="rounded-2xl border border-[#E7E3DC] bg-[#FAF9F6] p-4 space-y-2">
                <p className="font-display text-sm font-bold text-[#18181B]">
                  Find your campus communities
                </p>
                <p className="text-xs leading-relaxed text-[#52525B]">
                  Explore departments, hostels, clubs and interests in Discover. Join the communities that matter to you.
                </p>
                <button
                  type="button"
                  onClick={() => setShowExplore(true)}
                  className="inline-flex items-center gap-1 pt-0.5 text-xs font-semibold text-[#3F4E42] hover:underline cursor-pointer"
                >
                  <span>Explore Discover →</span>
                </button>
              </div>
            ) : (
              <div className="rounded-2xl border border-[#E7E3DC] bg-white p-6 text-center">
                <p className="text-xs font-medium text-[#71717A]">
                  No joined communities match your search.
                </p>
              </div>
            )}
          </motion.div>
        ) : (
          <motion.div
            key="chats-view"
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="space-y-2.5"
          >
            {conversations.length === 0 ? (
              <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center space-y-3">
                <MessageCircle className="mx-auto h-7 w-7 text-[#77766F]" />
                <p className="text-sm font-semibold text-[#20211F]">
                  No community chats yet
                </p>
                <p className="text-xs text-[#77766F]">
                  Join a community to start chatting with your campus peers.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSegment('communities');
                    setShowExplore(true);
                  }}
                  className="rounded-full bg-[#3F4E42] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#324035] transition cursor-pointer"
                >
                  Discover Communities
                </button>
              </div>
            ) : (
              conversations.map(({ community, lastMsg, unread }) => {
                const previewAuthor = lastMsg
                  ? lastMsg.isAnonymous || !lastMsg.author
                    ? 'Anonymous'
                    : lastMsg.author.id === user.id
                      ? 'You'
                      : lastMsg.author.displayName
                  : null;
                const previewText = lastMsg
                  ? `${previewAuthor}: ${lastMsg.text}`
                  : null;

                return (
                  <button
                    key={community.id}
                    type="button"
                    onClick={() => openDedicatedChat(community.id)}
                    className="flex w-full items-center gap-3 rounded-2xl border border-[#E7E3DC] bg-white px-4 py-3 text-left shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-slate-300 cursor-pointer"
                  >
                    <CommunityAvatar
                      community={community}
                      size="md"
                      layoutId={
                        prefersReducedMotion ? undefined : `chat-avatar-${community.id}`
                      }
                    />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <motion.h3
                          layoutId={
                            prefersReducedMotion ? undefined : `chat-title-${community.id}`
                          }
                          className="truncate font-display text-sm sm:text-[15px] font-bold text-[#18181B]"
                        >
                          {community.name}
                        </motion.h3>
                        {lastMsg && (
                          <span className="shrink-0 text-[11px] text-[#71717A]">
                            {lastMsg.timestamp}
                          </span>
                        )}
                      </div>

                      {(previewText || unread > 0) && (
                        <div className="mt-0.5 flex items-center justify-between gap-2">
                          <p
                            className={cn(
                              'truncate text-xs',
                              unread > 0
                                ? 'font-semibold text-[#18181B]'
                                : 'text-[#71717A]'
                            )}
                          >
                            {previewText ?? ''}
                          </p>
                          {unread > 0 && (
                            <span className="shrink-0 rounded-full bg-[#3F4E42] px-2 py-0.5 text-[10px] font-bold text-white">
                              {unread > 99 ? '99+' : unread}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
