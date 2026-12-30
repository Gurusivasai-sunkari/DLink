import { useViewState } from '../hooks/useNavigationState';
import { useSavedAnchor } from '../hooks/useSavedAnchor';
import { retainProfilePages } from '../services/profilePagination';
import { PostRemovalItem } from '../components/PostRemovalItem';
import { AnimatePresence } from 'framer-motion';
import { createLatestRequest, onRoomRevoked, roomAllowsPost } from '../services/resourceAccess';
import { currentPostAccess, onPostRevoked, revokeContentMedia } from '../services/contentRevocation';
import { createViewerCache, denialStatus } from '../services/sessionBoundary';
import { ownProfilePortalCache, PORTAL_CACHE_TTL_MS } from '../services/portalCache';
import { ApiError } from '../services/api';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Bookmark,
  Check,
  Edit3,
  FileText,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { CommunityPost, ProfileStats, PublicAuthor, UserProfile } from '../types';
import {
  SUPPORTED_BRANCHES,
  SUPPORTED_INTERESTS,
  SUPPORTED_YEARS,
} from '../constants/profile';
import { apiClient } from '../services/api';
import { realtimeClient } from '../services/realtime';
import { PostCard } from '../components/PostCard';
import { Modal } from '../components/Modal';
import GlassSelect from '../components/ui/GlassSelect';
import GlassProfileBar from '../components/ui/GlassProfileBar';
import { AvatarSelector } from '../components/AvatarSelector';
import { UserAvatar } from '../components/UserAvatar';
import { cn } from '../utils/cn';

interface ProfilePageProps {
  user: UserProfile;
  viewingStudent?: PublicAuthor | null;
  isBlocked?: boolean;
  onBackFromPublicProfile?: () => void;
  onBlockAuthor?: (author: PublicAuthor) => void;
  onUnblockAuthor?: (authorId: string) => void;
  onClearViewingStudent: () => void;
  posts: CommunityPost[];
  savedCandidates: CommunityPost[];
  onEnsureSaved?: () => void;
  onPauseSaved?: () => void;
  onRetrySaved?: () => void;
  savedStatus?: string;
  savedError?: string;
  moreSavedError?: string;
  hasMoreSaved?: boolean;
  loadingMoreSaved?: boolean;
  onLoadMoreSaved?: () => void | Promise<void>;
  isBackendAuth?: boolean;
  onUpdateProfile: (next: UserProfile) => void | Promise<boolean>;
  onToggleLike: (postId: string) => void;
  onReactPost?: (postId: string, type: import('../types').ReactionType) => void;
  onOpenPostDetail?: (postId: string) => void;
  onToggleBookmark: (postId: string) => void;
  onToggleArchivePost?: (postId: string) => void;
  onDeletePost?: (postId: string, post?: CommunityPost) => void;
  removingPostIds: ReadonlySet<string>;
  hiddenPostIds: ReadonlySet<string>;
  projectPost: (post: CommunityPost) => CommunityPost;
  resolveProfilePost: (post: CommunityPost) => CommunityPost;
  onProfilePost: (post: CommunityPost) => void;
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
}

type ProfileTab = 'posts' | 'archived' | 'saved';

const PUBLIC_PROFILE_CACHE_TTL_MS = PORTAL_CACHE_TTL_MS;
const publicProfileCache = createViewerCache<
  { profile: PublicAuthor; posts: CommunityPost[]; hasMore: boolean; page?: number; cachedAt: number }
>(48);
const ownProfileCache = ownProfilePortalCache;

export function invalidateOwnProfileCache() {
  ownProfileCache.invalidate();
}

function ownProfileCacheKey(userId: string) {
  return ownProfileCache.key(JSON.stringify(['own', userId]));
}

function profileCacheKey(id: string, role: UserProfile['role']) {
  return publicProfileCache.key(JSON.stringify([role, id, 1, 10]));
}

function mapBackendPost(raw: any): CommunityPost {
  return {
    id: raw.id,
    communityId: raw.communityId ?? undefined,
    communityName: raw.communityName ?? undefined,
    category: raw.category,
    isAnonymous: Boolean(raw.isAnonymous),
    isArchived: Boolean(raw.isArchived),
    isSharedToCampus: Boolean(raw.isSharedToCampus),
    isOwnPost: Boolean(raw.isOwnPost),
    author: !raw.isAnonymous && raw.author
      ? {
          id: raw.author.id,
          name: raw.author.displayName,
          handle: raw.author.handle,
          avatarColor: 'bg-[#3F4E42] text-white',
          avatarId: raw.author.avatarId ?? null,
          initials: (raw.author.displayName || 'DL')
            .split(' ')
            .map((w: string) => w[0])
            .join('')
            .slice(0, 2)
            .toUpperCase(),
          department: raw.author.department || 'CSE',
          year: raw.author.year || '1st Year',
        }
      : undefined,
    title: raw.title ?? undefined,
    content: raw.content,
    imageUrls: raw.imageUrls ?? [],
    tags: raw.tags ?? [],
    poll: raw.poll ?? undefined,
    timestamp: raw.createdAt ? new Date(raw.createdAt).toLocaleDateString() : 'Recently',
    createdAtMs: raw.createdAt ? new Date(raw.createdAt).getTime() : Date.now(),
    likes: Array.isArray(raw.reactions) ? raw.reactions.length : 0,
    shares: 0,
    reactions: raw.reactions ?? [],
    comments: raw.comments ?? [],
    bookmarked: Boolean(raw.bookmarked),
    moderationStatus: (raw.moderationStatus || 'PUBLISHED').toLowerCase(),
    reportedBy: [],
  };
}

export const ProfilePage: React.FC<ProfilePageProps> = ({
  user,
  viewingStudent,
  isBlocked = false,
  onBackFromPublicProfile,
  onBlockAuthor,
  onUnblockAuthor,
  onClearViewingStudent,
  posts,
  savedCandidates,
  onEnsureSaved, onPauseSaved, onRetrySaved, savedStatus, savedError, moreSavedError,
  hasMoreSaved, loadingMoreSaved, onLoadMoreSaved,
  isBackendAuth = false,
  onUpdateProfile,
  onToggleLike,
  onReactPost,
  onOpenPostDetail,
  onToggleBookmark,
  onToggleArchivePost,
  onDeletePost,
  hiddenPostIds, removingPostIds, projectPost, resolveProfilePost, onProfilePost,
  onShare,
  onVotePoll,
  onAddComment,
  onAddReply,
  onDeleteComment,
  onToggleCommentLike,
  onReportPost,
}) => {
  const [tab, setTab] = useViewState<ProfileTab>('profile:' + (viewingStudent?.id ?? user.id) + ':tab', 'posts');
  const [editOpen, setEditOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);

  const [deptInput, setDeptInput] = useState(user.department || 'CSE');
  const [yearInput, setYearInput] = useState(user.year || '1st Year');
  const [avatarInput, setAvatarInput] = useState<string | null>(user.avatarId ?? null);
  const [interestsInput, setInterestsInput] = useState<string[]>(user.interests ?? []);

  const [stats, setStats] = useState<ProfileStats | null>(null);
  const [ownBackendPosts, setOwnBackendPosts] = useState<CommunityPost[] | null>(null);
  const [loadingOwnData, setLoadingOwnData] = useState(false);

  const [publicProfile, setPublicProfile] = useState<PublicAuthor | null>(null);
  const [publicPosts, setPublicPosts] = useState<CommunityPost[] | null>(null);
  const [publicLoading, setPublicLoading] = useState(false);
  const [publicHasMore, setPublicHasMore] = useState(false);
  const [publicPage, setPublicPage] = useState(1);
  const [loadingMorePublic, setLoadingMorePublic] = useState(false);
  const [publicDenied, setPublicDenied] = useState(false);
  const [publicError, setPublicError] = useState<string | null>(null);

  const profileRequest = useRef(createLatestRequest());
  const visibleProfileId = useRef(viewingStudent?.id);
  visibleProfileId.current = viewingStudent?.id;

  const clearDeniedProfile = (key: string) => {
    publicProfileCache.get(key)?.posts.forEach(revokeContentMedia);
    publicPosts?.forEach(revokeContentMedia);
    publicProfileCache.delete(key);
    setPublicDenied(true);
    setPublicProfile(null);
    setPublicPosts([]);
    setPublicHasMore(false);
  };

  const isOwnProfile = !viewingStudent || viewingStudent.id === user.id;

  useEffect(() => {
    const unsub = onPostRevoked((id) => {
      const ev = { id };
      setPublicPosts((prev) => (prev ? prev.filter((p) => p.id !== ev.id) : prev));
      setOwnBackendPosts((prev) => (prev ? prev.filter((p) => p.id !== ev.id) : prev));
      for (const [uid, entry] of publicProfileCache.entries()) {
        if (entry.posts.some((p) => p.id === ev.id)) {
          publicProfileCache.set(uid, {
            ...entry,
            posts: entry.posts.filter((p) => p.id !== ev.id),
          });
        }
      }
      for (const [, entry] of ownProfileCache.entries()) {
        if (entry.posts.some((p) => p.id === ev.id)) {
          ownProfileCache.invalidate((e) => e === entry || e.posts.some((p) => p.id === ev.id));
          break;
        }
      }
    });
    const stopRoomRevocations = onRoomRevoked(() => {
      const keep = (post: CommunityPost) => roomAllowsPost(post.communityId, post.isSharedToCampus);
      setPublicPosts((prev) => prev?.filter(keep) ?? prev);
      setOwnBackendPosts((prev) => prev?.filter(keep) ?? prev);
      for (const [key, entry] of publicProfileCache.entries()) {
        entry.posts.filter((post) => !keep(post)).forEach(revokeContentMedia);
        publicProfileCache.set(key, { ...entry, posts: entry.posts.filter(keep) });
      }
      for (const [, entry] of [...ownProfileCache.entries()]) {
        entry.posts.filter((post) => !keep(post)).forEach(revokeContentMedia);
      }
      ownProfileCache.invalidate();
    });
    const unsubProfile = realtimeClient.subscribe<{
      user: { id: string; displayName?: string; avatarId?: string | null; department?: string; year?: string };
    }>('user:profile_updated', (ev) => {
      const u = ev?.user;
      if (!u?.id) return;
      const patch = (author?: PublicAuthor): PublicAuthor | undefined => {
        if (!author || author.id !== u.id) return author;
        const name = u.displayName ?? author.name;
        return {
          ...author,
          name,
          avatarId: u.avatarId !== undefined ? u.avatarId : author.avatarId,
          department: u.department ?? author.department,
          year: u.year ?? author.year,
          initials: name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase(),
        };
      };
      setPublicProfile((prev) => (prev ? patch(prev) ?? prev : prev));
      setPublicPosts((prev) =>
        prev ? prev.map((p) => (p.isAnonymous ? p : { ...p, author: patch(p.author) })) : prev
      );
      setOwnBackendPosts((prev) =>
        prev ? prev.map((p) => (p.isAnonymous ? p : { ...p, author: patch(p.author) })) : prev
      );
      const key = profileCacheKey(u.id, user.role);
      const cached = publicProfileCache.get(key);
      if (cached) {
        publicProfileCache.set(key, {
          ...cached,
          profile: patch(cached.profile) ?? cached.profile,
          posts: cached.posts.map((p) => (p.isAnonymous ? p : { ...p, author: patch(p.author) })),
        });
      }
    });
    return () => {
      unsub();
      unsubProfile();
      stopRoomRevocations();
    };
  }, [user.role]);

  useLayoutEffect(() => {
    setLoadingMorePublic(false);
    setPublicDenied(false);
    if (isOwnProfile || !viewingStudent) {
      setPublicProfile(null);
      setPublicPosts(null);
      setPublicHasMore(false);
      setPublicPage(1);
      setPublicError(null);
      return;
    }
    if (!isBackendAuth) {
      setPublicProfile(viewingStudent);
      setPublicPosts(null);
      setPublicHasMore(false);
      setPublicPage(1);
      setPublicError(null);
      return;
    }
    const key = profileCacheKey(viewingStudent.id, user.role);
    const cached = publicProfileCache.get(key);
    if (cached && Date.now() - cached.cachedAt < PUBLIC_PROFILE_CACHE_TTL_MS) {
      setPublicProfile(cached.profile);
      setPublicPosts(cached.posts.filter((post) => currentPostAccess().allows(post.id) && roomAllowsPost(post.communityId, post.isSharedToCampus)));
      setPublicHasMore(cached.hasMore);
      setPublicPage(cached.page ?? 1);
      setPublicError(null);
      setPublicLoading(false);
      return () => profileRequest.current.invalidate();
    }
    const ownsRequest = profileRequest.current.start();
    const isCurrent = () => ownsRequest() && visibleProfileId.current === viewingStudent.id;
    setPublicProfile(cached?.profile ?? viewingStudent);
    setPublicPosts(cached?.posts.filter((post) => currentPostAccess().allows(post.id) && roomAllowsPost(post.communityId, post.isSharedToCampus)) ?? null);
    setPublicHasMore(cached?.hasMore ?? false);
    setPublicPage(cached?.page ?? 1);
    setPublicLoading(!cached);
    setPublicError(null);
    apiClient
      .getPublicStudentProfile(viewingStudent.id, { page: 1, limit: 10 }, { scope: user.role })
      .then((res) => {
        if (!isCurrent()) return;
        const p = res.profile;
        const nextProfile: PublicAuthor = {
          id: p.id,
          name: p.displayName,
          handle: p.handle,
          avatarColor: 'bg-[#3F4E42] text-white',
          avatarId: p.avatarId ?? null,
          initials: (p.displayName || 'DL')
            .split(' ')
            .map((w) => w[0])
            .join('')
            .slice(0, 2)
            .toUpperCase(),
          department: p.department || '',
          year: p.year || '',
        };
        const mappedPosts = (res.posts || []).map(mapBackendPost).filter((post) => currentPostAccess().allows(post.id) && roomAllowsPost(post.communityId, post.isSharedToCampus));
        const retained = cached && (cached.page ?? 1) > 1;
        const nextPosts = retained ? [...mappedPosts, ...cached.posts.filter((post) => !mappedPosts.some((fresh) => fresh.id === post.id) && currentPostAccess().allows(post.id) && roomAllowsPost(post.communityId, post.isSharedToCampus))] : mappedPosts;
        const hasMore = retained ? cached.hasMore : Boolean(res.hasMore);
        setPublicProfile(nextProfile);
        setPublicPosts(nextPosts);
        setPublicHasMore(hasMore);
        publicProfileCache.set(key, {
          profile: nextProfile,
          ...retainProfilePages(nextPosts, cached?.page ?? 1, hasMore),
          cachedAt: Date.now(),
        });
      })
      .catch((err) => {
        if (!isCurrent()) return;
        if (err instanceof ApiError && denialStatus(err.status)) clearDeniedProfile(key);
        setPublicError(
          err instanceof Error ? err.message : 'This student profile is unavailable.'
        );
      })
      .finally(() => {
        if (isCurrent()) setPublicLoading(false);
      });
    return () => {
      profileRequest.current.invalidate();
    };
  }, [isOwnProfile, viewingStudent?.id, isBackendAuth, user.role]);

  const handleLoadMorePublicPosts = () => {
    if (!viewingStudent || !isBackendAuth || loadingMorePublic || !publicHasMore) return;
    const ownsRequest = profileRequest.current.start();
    const isCurrent = () => ownsRequest() && visibleProfileId.current === viewingStudent.id;
    const key = profileCacheKey(viewingStudent.id, user.role);
    const nextPage = publicPage + 1;
    setLoadingMorePublic(true);
    apiClient
      .getPublicStudentProfile(viewingStudent.id, { page: nextPage, limit: 10 }, { scope: user.role })
      .then((res) => {
        if (!isCurrent()) return;
        const extra = (res.posts || []).map(mapBackendPost).filter((post) => currentPostAccess().allows(post.id) && roomAllowsPost(post.communityId, post.isSharedToCampus));
        setPublicPosts((prev) => {
          const base = prev || [];
          const existingIds = new Set(base.map((p) => p.id));
          const next = [...base, ...extra.filter((p) => !existingIds.has(p.id))];
          const cached = publicProfileCache.get(key);
          if (cached) publicProfileCache.set(key, { ...cached, ...retainProfilePages(next, nextPage, Boolean(res.hasMore)), cachedAt: Date.now() });
          return next;
        });
        setPublicPage(nextPage);
        setPublicHasMore(Boolean(res.hasMore));
      })
      .catch((err: unknown) => {
        if (!isCurrent() || !(err instanceof ApiError) || !denialStatus(err.status)) return;
        clearDeniedProfile(key);
        setPublicError(err.message);
      })
      .finally(() => { if (isCurrent()) setLoadingMorePublic(false); });
  };

  useEffect(() => {
    setDeptInput(user.department || 'CSE');
    setYearInput(user.year || '1st Year');
    setAvatarInput(user.avatarId ?? null);
    setInterestsInput(user.interests ?? []);
  }, [user]);

  const [ownPostsPage, setOwnPostsPage] = useState(1);
  const [ownPostsHasMore, setOwnPostsHasMore] = useState(false);
  const [loadingMoreOwnPosts, setLoadingMoreOwnPosts] = useState(false);

  useEffect(() => {
    if (!isOwnProfile || !isBackendAuth) return;
    const key = ownProfileCacheKey(user.id);
    const cached = ownProfileCache.get(key);
    if (cached && Date.now() - cached.cachedAt < PUBLIC_PROFILE_CACHE_TTL_MS) {
      if (cached.stats) setStats(cached.stats);
      setOwnBackendPosts(cached.posts.filter((post) => currentPostAccess().allows(post.id) && roomAllowsPost(post.communityId, post.isSharedToCampus)));
      setOwnPostsHasMore(cached.hasMore);
      setOwnPostsPage(cached.page);
      setLoadingOwnData(false);
      return;
    }
    let cancelled = false;
    const reqGen = ownProfileCache.captureGeneration();
    setLoadingOwnData(true);
    setOwnPostsPage(1);
    Promise.all([
      apiClient.getMyProfileStats({ scope: user.id }).catch(() => null),
      apiClient.getMyProfilePosts({ page: 1, limit: 20 }, { scope: user.id }).catch(() => null),
    ])
      .then(([statsRes, postsRes]) => {
        if (cancelled) return;
        const nextStats = statsRes?.stats ?? null;
        if (nextStats) setStats(nextStats);
        if (postsRes?.posts) {
          const filtered = postsRes.posts.map(mapBackendPost).filter((post) => currentPostAccess().allows(post.id) && roomAllowsPost(post.communityId, post.isSharedToCampus));
          const hasMore = Boolean(postsRes.hasMore);
          setOwnBackendPosts(filtered);
          setOwnPostsHasMore(hasMore);
          ownProfileCache.setIfCurrent(key, {
            stats: nextStats,
            posts: filtered,
            hasMore,
            page: 1,
            cachedAt: Date.now(),
          }, reqGen);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingOwnData(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOwnProfile, isBackendAuth, user.id]);

  const loadMoreOwnPosts = async () => {
    if (!isOwnProfile || !isBackendAuth || !ownPostsHasMore || loadingMoreOwnPosts) return;
    setLoadingMoreOwnPosts(true);
    try {
      const nextPage = ownPostsPage + 1;
      const postsRes = await apiClient.getMyProfilePosts({ page: nextPage, limit: 20 });
      if (postsRes?.posts) {
        const mapped = postsRes.posts
          .map(mapBackendPost)
          .filter((post) => currentPostAccess().allows(post.id) && roomAllowsPost(post.communityId, post.isSharedToCampus));
        setOwnBackendPosts((prev) => {
          const base = prev ?? [];
          const seen = new Set(base.map((p) => p.id));
          return [...base, ...mapped.filter((p) => !seen.has(p.id))];
        });
        setOwnPostsPage(nextPage);
        setOwnPostsHasMore(Boolean(postsRes.hasMore));
      }
    } catch {
      // Keep already-loaded posts intact on transient failure.
    } finally {
      setLoadingMoreOwnPosts(false);
    }
  };

  const ownAllPosts = useMemo(() => {
    if (isOwnProfile && isBackendAuth && ownBackendPosts) {
      return ownBackendPosts;
    }
    return posts.filter(
      (p) => p.realAuthorId === user.id || p.author?.id === user.id || Boolean(p.isOwnPost)
    );
  }, [isOwnProfile, isBackendAuth, ownBackendPosts, posts, user.id]);

  const allActiveProfilePosts = useMemo(() => {
    if (isOwnProfile) {
      return ownAllPosts.filter((p) => !p.isArchived);
    }
    if (isBackendAuth && publicPosts !== null) {
      return publicPosts;
    }
    return posts.filter(
      (p) => !p.isAnonymous && !p.isArchived && p.author?.id === viewingStudent?.id
    );
  }, [isOwnProfile, ownAllPosts, isBackendAuth, publicPosts, posts, viewingStudent?.id]);

  const allArchivedPosts = useMemo(
    () => (isOwnProfile ? ownAllPosts.filter((p) => Boolean(p.isArchived)) : []),
    [isOwnProfile, ownAllPosts]
  );
  const presentProfilePost = (post: CommunityPost) => projectPost(resolveProfilePost(post));
  const profilePostVisible = (post: CommunityPost) => !hiddenPostIds.has(post.id) &&
    currentPostAccess().allows(post.id) && roomAllowsPost(post.communityId, post.isSharedToCampus);
  const activeProfilePosts = allActiveProfilePosts.filter(profilePostVisible).map(presentProfilePost);
  const archivedPosts = allArchivedPosts.filter(profilePostVisible).map(presentProfilePost);



  const savedPosts = useMemo(
    () => savedCandidates.filter((p) => p.bookmarked && !p.isArchived),
    [savedCandidates]
  );
  const captureSavedAnchor = useSavedAnchor(savedPosts.map(post => 'post:' + post.id));
  useEffect(() => {
    if (!isOwnProfile || tab !== 'saved') return;
    onEnsureSaved?.();
    return onPauseSaved;
  }, [isOwnProfile, tab, onEnsureSaved, onPauseSaved]);

  const displayStats: ProfileStats = useMemo(() => {
    if (stats && isBackendAuth) return stats;
    return {
      myPostsCount: ownAllPosts.length,
      archivedCount: archivedPosts.length,
      savedCount: savedPosts.length,
    };
  }, [stats, isBackendAuth, ownAllPosts.length, archivedPosts.length, savedPosts.length]);

  const showFirstTimeSetup =
    isOwnProfile &&
    (setupOpen ||
      (!user.profileSetupState &&
        !user.avatarId &&
        (user.interests?.length ?? 0) === 0));

  const toggleInterestChip = (interest: string) => {
    setInterestsInput((prev) =>
      prev.includes(interest) ? prev.filter((i) => i !== interest) : [...prev, interest]
    );
  };

  const handleSaveProfile = async (e: React.FormEvent, markCompleted = false) => {
    e.preventDefault();
    if (isSaving) return;
    setIsSaving(true);
    try {
      const ok = await Promise.resolve(
        onUpdateProfile({
          ...user,
          department: deptInput || user.department,
          year: yearInput || user.year,
          avatarId: avatarInput,
          interests: interestsInput,
          profileSetupState: markCompleted ? 'completed' : user.profileSetupState ?? 'completed',
        })
      );
      if (ok !== false) {
        setEditOpen(false);
        setSetupOpen(false);
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleSkipSetup = () => {
    onUpdateProfile({
      ...user,
      profileSetupState: 'skipped',
    });
    setSetupOpen(false);
  };

  const resolvedPublic = publicProfile || viewingStudent;
  const displayName = isOwnProfile ? user.displayName : resolvedPublic!.name;
  const displayHandle = isOwnProfile ? user.handle : resolvedPublic!.handle;
  const displayInitials = isOwnProfile ? user.initials : resolvedPublic!.initials;
  const displayAvatarColor = isOwnProfile ? user.avatarColor : resolvedPublic!.avatarColor;
  const displayAvatarId = isOwnProfile ? user.avatarId : resolvedPublic!.avatarId;
  const displayDept = isOwnProfile ? user.department : resolvedPublic!.department;
  const displayYear = isOwnProfile ? user.year : resolvedPublic!.year;

  return (
    <div className="space-y-4 pb-6 overflow-x-hidden">
      {/* Public Student Profile View */}
      {!isOwnProfile ? (
        <>
          <GlassProfileBar
            userName={publicDenied ? 'Student' : displayName}
            isBlocked={isBlocked}
            onBack={() =>
              onBackFromPublicProfile ? onBackFromPublicProfile() : onClearViewingStudent()
            }
            onBlock={() => {
              if (!resolvedPublic || publicDenied) return;
              if (isBlocked) {
                onUnblockAuthor?.(resolvedPublic.id);
              } else {
                onBlockAuthor?.(resolvedPublic);
              }
            }}
          />

          {publicError ? (
            <div className="rounded-2xl border border-[#E2DFD7] bg-white p-6 text-center text-xs text-[#71717A]">
              {publicError}
            </div>
          ) : publicLoading ? (
            <div className="rounded-2xl border border-[#E2DFD7] bg-white p-6 text-center text-xs text-[#71717A]">
              Loading public posts...
            </div>
          ) : activeProfilePosts.length === 0 ? (
            <div className="rounded-2xl border border-[#E2DFD7] bg-white p-6 text-center text-xs text-[#71717A]">
              No public posts yet.
            </div>
          ) : (
            <div className="space-y-3">
              {activeProfilePosts.map((post) => (
                <PostCard
                  key={post.id}
                  post={post}
                  currentUserId={user.id}
                  currentUserDisplayName={user.displayName}
                  defaultAnonymous={user.defaultAnonymous}
                  onToggleLike={(...args) => { onProfilePost(post); return onToggleLike(...args); }}
                  onReactPost={(...args) => { onProfilePost(post); return onReactPost?.(...args); }}
                  onOpenDetail={onOpenPostDetail}
                  isFeedPreview={true}
                  onToggleBookmark={(...args) => { onProfilePost(post); return onToggleBookmark(...args); }}
                  onShare={onShare}
                  onVotePoll={onVotePoll}
                  onAddComment={(...args) => { onProfilePost(post); return onAddComment(...args); }}
                  onAddReply={(...args) => { onProfilePost(post); return onAddReply(...args); }}
                  onDeleteComment={onDeleteComment}
                  onToggleCommentLike={(...args) => { onProfilePost(post); return onToggleCommentLike(...args); }}
                  onReportPost={onReportPost}
                />
              ))}
              {publicHasMore && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    disabled={loadingMorePublic}
                    onClick={handleLoadMorePublicPosts}
                    className="rounded-xl border border-[#E2DFD7] bg-white px-4 py-2 text-xs font-semibold text-[#20211F] hover:bg-[#FAF9F6] disabled:opacity-50 cursor-pointer"
                  >
                    {loadingMorePublic ? 'Loading...' : 'Load more posts'}
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      ) : (
        <>
          {/* Minimal Mobile-First Profile Header (Own Profile) */}
      <section className="rounded-2xl border border-[#E2DFD7] bg-white p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <UserAvatar
              avatarId={displayAvatarId}
              initials={displayInitials}
              avatarColor={displayAvatarColor}
              size="lg"
            />
            <div className="min-w-0">
              <h1 className="font-display text-lg sm:text-xl font-bold text-[#18181B] truncate">
                {displayName}
              </h1>
              <p className="text-xs text-[#71717A] truncate">{displayHandle}</p>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-[#374151]">
                <span className="rounded-full bg-[#F3F1EC] px-2.5 py-0.5">{displayDept}</span>
                <span className="rounded-full bg-[#F3F1EC] px-2.5 py-0.5">{displayYear}</span>
              </div>
            </div>
          </div>

          {isOwnProfile && (
            <button
              type="button"
              onClick={() => setEditOpen(true)}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-black/[0.10] bg-[#FAF9F6] px-3 text-xs font-semibold text-[#18181B] hover:bg-[#F3F1EC] transition-colors cursor-pointer"
            >
              <Edit3 className="h-3.5 w-3.5" />
              <span>Edit</span>
            </button>
          )}
        </div>

        {/* Resume skipped setup link */}
        {isOwnProfile && user.profileSetupState === 'skipped' && !showFirstTimeSetup && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-dashed border-[#D4CFC5] bg-[#FAF9F6] px-3 py-2">
            <span className="text-xs text-[#55544E]">
              Finish choosing your avatar & feed interests.
            </span>
            <button
              type="button"
              onClick={() => setSetupOpen(true)}
              className="shrink-0 text-xs font-semibold text-[#3F4E42] hover:underline cursor-pointer"
            >
              Complete setup
            </button>
          </div>
        )}

        {/* Compact Interests Summary (Own Profile) */}
        {isOwnProfile && (
          <div className="mt-3.5 border-t border-black/[0.06] pt-3">
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-[#71717A]">
                Feed Interests
              </span>
              <button
                type="button"
                onClick={() => setEditOpen(true)}
                className="text-[11px] font-semibold text-[#3F4E42] hover:underline cursor-pointer"
              >
                Edit Interests
              </button>
            </div>
            {user.interests.length === 0 ? (
              <p className="text-xs text-[#71717A]">
                No interests selected yet. Add topics to tune your For You feed.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {user.interests.map((interest) => (
                  <span
                    key={interest}
                    className="rounded-full bg-[#3F4E42]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#18181B]"
                  >
                    {interest}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Private Account Statistics (Owner Only) */}
        {isOwnProfile && (
          <div className="mt-3.5 grid grid-cols-3 gap-2 border-t border-black/[0.06] pt-3">
            <button
              type="button"
              onClick={() => setTab('posts')}
              className={cn(
                'rounded-xl px-2.5 py-2 text-left transition-colors cursor-pointer',
                tab === 'posts' ? 'bg-[#3F4E42]/10' : 'bg-[#FAF9F6] hover:bg-[#F3F1EC]'
              )}
            >
              <p className="font-display text-base font-bold text-[#18181B]">
                {displayStats.myPostsCount}
              </p>
              <p className="text-[11px] font-medium text-[#71717A]">My Posts</p>
            </button>
            <button
              type="button"
              onClick={() => setTab('archived')}
              className={cn(
                'rounded-xl px-2.5 py-2 text-left transition-colors cursor-pointer',
                tab === 'archived' ? 'bg-[#3F4E42]/10' : 'bg-[#FAF9F6] hover:bg-[#F3F1EC]'
              )}
            >
              <p className="font-display text-base font-bold text-[#18181B]">
                {displayStats.archivedCount}
              </p>
              <p className="text-[11px] font-medium text-[#71717A]">Archived</p>
            </button>
            <button
              type="button"
              onClick={() => setTab('saved')}
              className={cn(
                'rounded-xl px-2.5 py-2 text-left transition-colors cursor-pointer',
                tab === 'saved' ? 'bg-[#3F4E42]/10' : 'bg-[#FAF9F6] hover:bg-[#F3F1EC]'
              )}
            >
              <p className="font-display text-base font-bold text-[#18181B]">
                {displayStats.savedCount}
              </p>
              <p className="text-[11px] font-medium text-[#71717A]">Saved</p>
            </button>
          </div>
        )}
      </section>

      {/* First-Time Compact Profile Setup */}
      {showFirstTimeSetup && (
        <section className="rounded-2xl border border-[#3F4E42]/25 bg-white p-4 sm:p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-bold text-[#18181B] flex items-center gap-1.5">
                <Sparkles className="h-4 w-4 text-[#3F4E42]" />
                Set up your DLink profile
              </h2>
              <p className="text-xs text-[#71717A] mt-0.5">
                Pick your branch, year, avatar, and feed topics.
              </p>
            </div>
          </div>

          <form onSubmit={(e) => handleSaveProfile(e, true)} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <GlassSelect
                size="md"
                label="Branch"
                className="w-full"
                value={deptInput}
                onValueChange={setDeptInput}
                options={SUPPORTED_BRANCHES.map((b) => ({ value: b, label: b }))}
              />
              <GlassSelect
                size="md"
                label="Academic Year"
                className="w-full"
                value={yearInput}
                onValueChange={setYearInput}
                options={SUPPORTED_YEARS.map((y) => ({ value: y, label: y }))}
              />
            </div>

            <div>
              <span className="mb-2 block text-[11px] font-semibold tracking-wide text-[#71717A]">
                Choose Avatar
              </span>
              <AvatarSelector
                value={avatarInput}
                onChange={setAvatarInput}
                initials={user.initials}
                avatarColor={user.avatarColor}
              />
            </div>

            <div>
              <span className="mb-2 block text-[11px] font-semibold tracking-wide text-[#71717A]">
                Interests ({interestsInput.length} selected)
              </span>
              <div className="flex flex-wrap gap-1.5">
                {SUPPORTED_INTERESTS.map((interest) => {
                  const active = interestsInput.includes(interest);
                  return (
                    <button
                      key={interest}
                      type="button"
                      onClick={() => toggleInterestChip(interest)}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium transition cursor-pointer',
                        active
                          ? 'border-[#3F4E42] bg-[#3F4E42] text-white'
                          : 'border-black/[0.10] bg-[#FAF9F6] text-[#374151] hover:bg-[#F3F1EC]'
                      )}
                    >
                      {active && <Check className="h-3 w-3" />}
                      {interest}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={handleSkipSetup}
                className="h-9 rounded-full px-3.5 text-xs font-semibold text-[#71717A] hover:text-[#18181B] cursor-pointer"
              >
                Skip for now
              </button>
              <button
                type="submit"
                className="h-9 rounded-full bg-[#3F4E42] px-4 text-xs font-semibold text-white hover:bg-[#323F35] cursor-pointer"
              >
                Save Profile
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Profile Tabs (My Posts | Archived | Saved) */}
      {isOwnProfile && (
        <div
          role="tablist"
          aria-label="Profile sections"
          className="flex items-center gap-1.5 border-b border-black/[0.08] pb-2"
        >
          {(
            [
              { id: 'posts' as const, label: 'My Posts', icon: FileText },
              { id: 'archived' as const, label: 'Archived', icon: Archive },
              { id: 'saved' as const, label: 'Saved', icon: Bookmark },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(t.id)}
                className={cn(
                  'inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-colors cursor-pointer',
                  active
                    ? 'bg-[#3F4E42]/12 text-[#18181B]'
                    : 'text-[#71717A] hover:bg-black/[0.04] hover:text-[#18181B]'
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Tab Content */}
      {tab === 'posts' && (
        <div className="space-y-3">
          <AnimatePresence initial={false} custom={removingPostIds}>
          {loadingOwnData && ownBackendPosts === null && activeProfilePosts.length === 0 ? (
            <div className="rounded-2xl border border-[#E2DFD7] bg-white p-6 text-center text-xs text-[#71717A]">
              Loading posts...
            </div>
          ) : activeProfilePosts.length === 0 ? (
            <div className="rounded-2xl border border-[#E2DFD7] bg-white p-6 text-center text-xs text-[#71717A]">
              No posts yet.
            </div>
          ) : (
            activeProfilePosts.map((post) => (
              <PostRemovalItem key={post.id} id={post.id} settling={removingPostIds.size > 0} className="space-y-1.5">
                <PostCard
                  post={post}
                  currentUserId={user.id}
                  currentUserDisplayName={user.displayName}
                  defaultAnonymous={user.defaultAnonymous}
                  onToggleLike={(...args) => { onProfilePost(post); return onToggleLike(...args); }}
                  onReactPost={(...args) => { onProfilePost(post); return onReactPost?.(...args); }}
                  onOpenDetail={onOpenPostDetail}
                  isFeedPreview={true}
                  onToggleBookmark={(...args) => { onProfilePost(post); return onToggleBookmark(...args); }}
                  onShare={onShare}
                  onVotePoll={onVotePoll}
                  onAddComment={(...args) => { onProfilePost(post); return onAddComment(...args); }}
                  onAddReply={(...args) => { onProfilePost(post); return onAddReply(...args); }}
                  onDeleteComment={onDeleteComment}
                  onToggleCommentLike={(...args) => { onProfilePost(post); return onToggleCommentLike(...args); }}
                  onReportPost={onReportPost}
                />
                {isOwnProfile && (
                  <div className="flex justify-end gap-2 px-1">
                    {onToggleArchivePost && (
                      <button
                        type="button"
                        onClick={() => onToggleArchivePost(post.id)}
                        className="inline-flex items-center gap-1 rounded-full border border-black/[0.08] bg-white px-2.5 py-1 text-[11px] font-medium text-[#55544E] hover:text-[#18181B] cursor-pointer"
                      >
                        <Archive className="h-3 w-3" /> Archive
                      </button>
                    )}
                    {onDeletePost && (
                      <button
                        type="button"
                        onClick={() => onDeletePost(post.id, post)}
                        className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" /> Delete
                      </button>
                    )}
                  </div>
                )}
              </PostRemovalItem>
            ))
          )}
          </AnimatePresence>
          {isOwnProfile && isBackendAuth && ownPostsHasMore && (
            <div className="pt-2 flex justify-center">
              <button
                type="button"
                disabled={loadingMoreOwnPosts}
                onClick={loadMoreOwnPosts}
                className="rounded-full border border-[#E2DFD7] bg-white px-4 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F4F3EF] disabled:opacity-50 cursor-pointer"
              >
                {loadingMoreOwnPosts ? 'Loading...' : 'Load more posts'}
              </button>
            </div>
          )}
        </div>
      )}

      {isOwnProfile && tab === 'archived' && (
        <div className="space-y-3">
          <AnimatePresence initial={false} custom={removingPostIds}>
          {archivedPosts.length === 0 ? (
            <div className="rounded-2xl border border-[#E2DFD7] bg-white p-6 text-center text-xs text-[#71717A]">
              No archived posts.
            </div>
          ) : (
            archivedPosts.map((post) => (
              <PostRemovalItem key={post.id} id={post.id} settling={removingPostIds.size > 0} className="space-y-1.5">
                <PostCard
                  post={post}
                  currentUserId={user.id}
                  currentUserDisplayName={user.displayName}
                  defaultAnonymous={user.defaultAnonymous}
                  onToggleLike={(...args) => { onProfilePost(post); return onToggleLike(...args); }}
                  onReactPost={(...args) => { onProfilePost(post); return onReactPost?.(...args); }}
                  onOpenDetail={onOpenPostDetail}
                  isFeedPreview={true}
                  onToggleBookmark={(...args) => { onProfilePost(post); return onToggleBookmark(...args); }}
                  onShare={onShare}
                  onVotePoll={onVotePoll}
                  onAddComment={(...args) => { onProfilePost(post); return onAddComment(...args); }}
                  onAddReply={(...args) => { onProfilePost(post); return onAddReply(...args); }}
                  onDeleteComment={onDeleteComment}
                  onToggleCommentLike={(...args) => { onProfilePost(post); return onToggleCommentLike(...args); }}
                  onReportPost={onReportPost}
                />
                <div className="flex justify-end gap-2 px-1">
                  {onToggleArchivePost && (
                    <button
                      type="button"
                      onClick={() => onToggleArchivePost(post.id)}
                      className="inline-flex items-center gap-1 rounded-full border border-black/[0.08] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#3F4E42] hover:bg-[#FAF9F6] cursor-pointer"
                    >
                      <ArchiveRestore className="h-3 w-3" /> Restore
                    </button>
                  )}
                  {onDeletePost && (
                    <button
                      type="button"
                      onClick={() => onDeletePost(post.id, post)}
                      className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" /> Delete
                    </button>
                  )}
                </div>
              </PostRemovalItem>
            ))
          )}
          </AnimatePresence>
        </div>
      )}

      {isOwnProfile && tab === 'saved' && (
        <div className="space-y-3">
          <AnimatePresence initial={false}>
          {savedPosts.length === 0 && !hasMoreSaved ? (
            <div className="rounded-2xl border border-[#E2DFD7] bg-white p-6 text-center text-xs text-[#71717A]">
              {savedStatus === 'idle' || savedStatus === 'loading' ? 'Loading saved items...' : savedError || 'No saved posts.'}
              {savedError && <button type="button" className="mt-2 min-h-10 rounded-lg px-3 font-semibold text-[#69415F] hover:underline" onClick={onRetrySaved}>Try again</button>}
            </div>
          ) : (
            savedPosts.map((post) => (
              <PostRemovalItem key={post.id} id={post.id} settling={removingPostIds.size > 0}>
              <PostCard
                post={post}
                currentUserId={user.id}
                currentUserDisplayName={user.displayName}
                defaultAnonymous={user.defaultAnonymous}
                onToggleLike={(...args) => { onProfilePost(post); return onToggleLike(...args); }}
                onReactPost={(...args) => { onProfilePost(post); return onReactPost?.(...args); }}
                onOpenDetail={onOpenPostDetail}
                isFeedPreview={true}
                onToggleBookmark={(...args) => { onProfilePost(post); return onToggleBookmark(...args); }}
                onShare={onShare}
                onVotePoll={onVotePoll}
                onAddComment={(...args) => { onProfilePost(post); return onAddComment(...args); }}
                onAddReply={(...args) => { onProfilePost(post); return onAddReply(...args); }}
                onDeleteComment={onDeleteComment}
                onToggleCommentLike={(...args) => { onProfilePost(post); return onToggleCommentLike(...args); }}
                onReportPost={onReportPost}
              />
              </PostRemovalItem>
            ))
          )}
          </AnimatePresence>
          {moreSavedError && <p role="alert" className="text-center text-xs text-[#9F3A38]">{moreSavedError}</p>}
          {hasMoreSaved && onLoadMoreSaved && <div className="pt-2 flex justify-center">
            <button type="button" disabled={loadingMoreSaved}
              onClick={() => { captureSavedAnchor(); void onLoadMoreSaved(); }}
              className="rounded-xl border border-[#E2E8F0] bg-white px-5 py-2.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-50 transition cursor-pointer">
              {loadingMoreSaved ? 'Loading more...' : 'Load more posts'}
            </button>
          </div>}
        </div>
      )}

      {/* Compact Edit Profile Modal */}
      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="Edit Profile"
        subtitle="Update your branch, academic year, avatar, and feed interests."
      >
        <form onSubmit={(e) => handleSaveProfile(e, true)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <GlassSelect
              size="md"
              label="Branch"
              className="w-full"
              value={deptInput}
              onValueChange={setDeptInput}
              options={SUPPORTED_BRANCHES.map((b) => ({ value: b, label: b }))}
            />
            <GlassSelect
              size="md"
              label="Academic Year"
              className="w-full"
              value={yearInput}
              onValueChange={setYearInput}
              options={SUPPORTED_YEARS.map((y) => ({ value: y, label: y }))}
            />
          </div>

          <div>
            <span className="mb-2 block text-[11px] font-semibold tracking-wide text-[#71717A]">
              Avatar
            </span>
            <AvatarSelector
              value={avatarInput}
              onChange={setAvatarInput}
              initials={user.initials}
              avatarColor={user.avatarColor}
            />
          </div>

          <div>
            <span className="mb-2 block text-[11px] font-semibold tracking-wide text-[#71717A]">
              Feed Interests
            </span>
            <div className="flex flex-wrap gap-1.5">
              {SUPPORTED_INTERESTS.map((interest) => {
                const active = interestsInput.includes(interest);
                return (
                  <button
                    key={interest}
                    type="button"
                    onClick={() => toggleInterestChip(interest)}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium transition cursor-pointer',
                      active
                        ? 'border-[#3F4E42] bg-[#3F4E42] text-white'
                        : 'border-black/[0.10] bg-[#FAF9F6] text-[#374151] hover:bg-[#F3F1EC]'
                    )}
                  >
                    {active && <Check className="h-3 w-3" />}
                    {interest}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setEditOpen(false)}
              className="h-9 rounded-full border border-black/[0.10] px-4 text-xs font-semibold text-[#18181B] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="h-9 rounded-full bg-[#3F4E42] px-4 text-xs font-semibold text-white hover:bg-[#323F35] disabled:opacity-50 cursor-pointer"
            >
              {isSaving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </Modal>
        </>
      )}
    </div>
  );
};
