import React, { useEffect, useMemo, useState } from 'react';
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
  SUPPORTED_AVATAR_IDS,
  SUPPORTED_BRANCHES,
  SUPPORTED_INTERESTS,
  SUPPORTED_YEARS,
} from '../constants/profile';
import { apiClient } from '../services/api';
import { PostCard } from '../components/PostCard';
import { Modal } from '../components/Modal';
import GlassSelect from '../components/ui/GlassSelect';
import GlassProfileBar from '../components/ui/GlassProfileBar';
import { PresetAvatar } from '../components/ui/PresetAvatar';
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
  isBackendAuth?: boolean;
  onUpdateProfile: (next: UserProfile) => void;
  onToggleLike: (postId: string) => void;
  onToggleBookmark: (postId: string) => void;
  onToggleArchivePost?: (postId: string) => void;
  onDeletePost?: (postId: string) => void;
  onShare: (postId: string) => void;
  onVotePoll: (postId: string, optionId: string) => void;
  onAddComment: (postId: string, content: string, isAnonymous: boolean) => void;
  onAddReply: (
    postId: string,
    parentCommentId: string,
    content: string,
    isAnonymous: boolean,
    replyToAuthor?: string
  ) => void;
  onToggleCommentLike: (postId: string, commentId: string) => void;
  onReportPost: (post: CommunityPost) => void;
}

type ProfileTab = 'posts' | 'archived' | 'saved';

function mapBackendPost(raw: any): CommunityPost {
  return {
    id: raw.id,
    communityId: raw.communityId ?? undefined,
    communityName: raw.communityName ?? undefined,
    category: raw.category,
    isAnonymous: Boolean(raw.isAnonymous),
    isArchived: Boolean(raw.isArchived),
    isOwnPost: Boolean(raw.isOwnPost),
    author: raw.author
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
  isBackendAuth = false,
  onUpdateProfile,
  onToggleLike,
  onToggleBookmark,
  onToggleArchivePost,
  onDeletePost,
  onShare,
  onVotePoll,
  onAddComment,
  onAddReply,
  onToggleCommentLike,
  onReportPost,
}) => {
  const [tab, setTab] = useState<ProfileTab>('posts');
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
  const [publicError, setPublicError] = useState<string | null>(null);

  const isOwnProfile = !viewingStudent || viewingStudent.id === user.id;

  useEffect(() => {
    if (isOwnProfile || !viewingStudent) {
      setPublicProfile(null);
      setPublicPosts(null);
      setPublicError(null);
      return;
    }
    if (!isBackendAuth) {
      setPublicProfile(viewingStudent);
      setPublicPosts(null);
      setPublicError(null);
      return;
    }
    let cancelled = false;
    setPublicLoading(true);
    setPublicError(null);
    apiClient
      .getPublicStudentProfile(viewingStudent.id)
      .then((res) => {
        if (cancelled) return;
        const p = res.profile;
        setPublicProfile({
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
        });
        setPublicPosts((res.posts || []).map(mapBackendPost));
      })
      .catch((err) => {
        if (cancelled) return;
        setPublicError(
          err instanceof Error ? err.message : 'This student profile is unavailable.'
        );
      })
      .finally(() => {
        if (!cancelled) setPublicLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOwnProfile, viewingStudent?.id, isBackendAuth]);

  useEffect(() => {
    setDeptInput(user.department || 'CSE');
    setYearInput(user.year || '1st Year');
    setAvatarInput(user.avatarId ?? null);
    setInterestsInput(user.interests ?? []);
  }, [user]);

  useEffect(() => {
    if (!isOwnProfile || !isBackendAuth) return;
    let cancelled = false;
    setLoadingOwnData(true);
    Promise.all([
      apiClient.getMyProfileStats().catch(() => null),
      apiClient.getMyProfilePosts().catch(() => null),
    ])
      .then(([statsRes, postsRes]) => {
        if (cancelled) return;
        if (statsRes?.stats) setStats(statsRes.stats);
        if (postsRes?.posts) setOwnBackendPosts(postsRes.posts.map(mapBackendPost));
      })
      .finally(() => {
        if (!cancelled) setLoadingOwnData(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOwnProfile, isBackendAuth, posts.length]);

  const ownAllPosts = useMemo(() => {
    if (isOwnProfile && isBackendAuth && ownBackendPosts) {
      return ownBackendPosts;
    }
    return posts.filter(
      (p) => p.realAuthorId === user.id || p.author?.id === user.id || Boolean(p.isOwnPost)
    );
  }, [isOwnProfile, isBackendAuth, ownBackendPosts, posts, user.id]);

  const activeProfilePosts = useMemo(() => {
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

  const archivedPosts = useMemo(
    () => (isOwnProfile ? ownAllPosts.filter((p) => Boolean(p.isArchived)) : []),
    [isOwnProfile, ownAllPosts]
  );

  const savedPosts = useMemo(
    () => posts.filter((p) => p.bookmarked && !p.isArchived),
    [posts]
  );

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

  const handleSaveProfile = (e: React.FormEvent, markCompleted = false) => {
    e.preventDefault();
    if (isSaving) return;
    setIsSaving(true);
    try {
      onUpdateProfile({
        ...user,
        department: deptInput || user.department,
        year: yearInput || user.year,
        avatarId: avatarInput,
        interests: interestsInput,
        profileSetupState: markCompleted ? 'completed' : user.profileSetupState ?? 'completed',
      });
      setEditOpen(false);
      setSetupOpen(false);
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
            userName={publicLoading ? 'Loading...' : displayName}
            isBlocked={isBlocked}
            onBack={() =>
              onBackFromPublicProfile ? onBackFromPublicProfile() : onClearViewingStudent()
            }
            onBlock={() => {
              if (!resolvedPublic) return;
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
                  onToggleLike={onToggleLike}
                  onToggleBookmark={onToggleBookmark}
                  onShare={onShare}
                  onVotePoll={onVotePoll}
                  onAddComment={onAddComment}
                  onAddReply={onAddReply}
                  onToggleCommentLike={onToggleCommentLike}
                  onReportPost={onReportPost}
                />
              ))}
            </div>
          )}
        </>
      ) : (
        <>
          {/* Minimal Mobile-First Profile Header (Own Profile) */}
      <section className="rounded-2xl border border-[#E2DFD7] bg-white p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <PresetAvatar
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
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setAvatarInput(null)}
                  className={cn(
                    'relative rounded-2xl p-0.5 transition cursor-pointer',
                    avatarInput === null ? 'ring-2 ring-[#3F4E42]' : 'opacity-80 hover:opacity-100'
                  )}
                  aria-label="Use initials avatar"
                >
                  <PresetAvatar
                    avatarId={null}
                    initials={user.initials}
                    avatarColor={user.avatarColor}
                    size="sm"
                  />
                </button>
                {SUPPORTED_AVATAR_IDS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setAvatarInput(id)}
                    className={cn(
                      'relative rounded-full p-0.5 transition cursor-pointer',
                      avatarInput === id ? 'ring-2 ring-[#3F4E42]' : 'opacity-80 hover:opacity-100'
                    )}
                    aria-label={`Select ${id}`}
                  >
                    <PresetAvatar avatarId={id} initials={user.initials} size="sm" />
                  </button>
                ))}
              </div>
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
          {loadingOwnData && ownBackendPosts === null ? (
            <div className="rounded-2xl border border-[#E2DFD7] bg-white p-6 text-center text-xs text-[#71717A]">
              Loading posts...
            </div>
          ) : activeProfilePosts.length === 0 ? (
            <div className="rounded-2xl border border-[#E2DFD7] bg-white p-6 text-center text-xs text-[#71717A]">
              No posts yet.
            </div>
          ) : (
            activeProfilePosts.map((post) => (
              <div key={post.id} className="space-y-1.5">
                <PostCard
                  post={post}
                  currentUserId={user.id}
                  currentUserDisplayName={user.displayName}
                  defaultAnonymous={user.defaultAnonymous}
                  onToggleLike={onToggleLike}
                  onToggleBookmark={onToggleBookmark}
                  onShare={onShare}
                  onVotePoll={onVotePoll}
                  onAddComment={onAddComment}
                  onAddReply={onAddReply}
                  onToggleCommentLike={onToggleCommentLike}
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
                        onClick={() => onDeletePost(post.id)}
                        className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" /> Delete
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {isOwnProfile && tab === 'archived' && (
        <div className="space-y-3">
          {archivedPosts.length === 0 ? (
            <div className="rounded-2xl border border-[#E2DFD7] bg-white p-6 text-center text-xs text-[#71717A]">
              No archived posts.
            </div>
          ) : (
            archivedPosts.map((post) => (
              <div key={post.id} className="space-y-1.5">
                <PostCard
                  post={post}
                  currentUserId={user.id}
                  currentUserDisplayName={user.displayName}
                  defaultAnonymous={user.defaultAnonymous}
                  onToggleLike={onToggleLike}
                  onToggleBookmark={onToggleBookmark}
                  onShare={onShare}
                  onVotePoll={onVotePoll}
                  onAddComment={onAddComment}
                  onAddReply={onAddReply}
                  onToggleCommentLike={onToggleCommentLike}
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
                      onClick={() => onDeletePost(post.id)}
                      className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" /> Delete
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {isOwnProfile && tab === 'saved' && (
        <div className="space-y-3">
          {savedPosts.length === 0 ? (
            <div className="rounded-2xl border border-[#E2DFD7] bg-white p-6 text-center text-xs text-[#71717A]">
              No saved posts.
            </div>
          ) : (
            savedPosts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                currentUserId={user.id}
                currentUserDisplayName={user.displayName}
                defaultAnonymous={user.defaultAnonymous}
                onToggleLike={onToggleLike}
                onToggleBookmark={onToggleBookmark}
                onShare={onShare}
                onVotePoll={onVotePoll}
                onAddComment={onAddComment}
                onAddReply={onAddReply}
                onToggleCommentLike={onToggleCommentLike}
                onReportPost={onReportPost}
              />
            ))
          )}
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
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setAvatarInput(null)}
                className={cn(
                  'rounded-2xl p-0.5 transition cursor-pointer',
                  avatarInput === null ? 'ring-2 ring-[#3F4E42]' : 'opacity-80 hover:opacity-100'
                )}
                aria-label="Use initials avatar"
              >
                <PresetAvatar
                  avatarId={null}
                  initials={user.initials}
                  avatarColor={user.avatarColor}
                  size="sm"
                />
              </button>
              {SUPPORTED_AVATAR_IDS.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setAvatarInput(id)}
                  className={cn(
                    'rounded-full p-0.5 transition cursor-pointer',
                    avatarInput === id ? 'ring-2 ring-[#3F4E42]' : 'opacity-80 hover:opacity-100'
                  )}
                  aria-label={`Select ${id}`}
                >
                  <PresetAvatar avatarId={id} initials={user.initials} size="sm" />
                </button>
              ))}
            </div>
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
