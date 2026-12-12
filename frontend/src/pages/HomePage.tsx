import React, { useMemo, useState } from 'react';
import { Laugh, Plus, Share2, SmilePlus, Trophy } from 'lucide-react';
import type {
  CommunityPost,
  ForYouHighlight,
  ModerationStatus,
  PostCategory,
  PublicAuthor,
  ReactionType,
  UserProfile,
} from '../types';
import { isAdminRole } from '../features/auth/roleAccess';
import { PostCard } from '../components/PostCard';
import { QotdCard } from '../components/QotdCard';
import { ShareSheetModal } from '../components/ShareSheetModal';
import { useLocalStorage } from '../hooks/useLocalStorage';
import { apiClient, isBackendConfigured } from '../services/api';
import { authStorage } from '../features/auth/mockAuth';
import { CAMPUS_REACTIONS, getReactionDef } from '../utils/reactions';
import { sharePost, type SharePayload } from '../utils/share';
import { cn } from '../utils/cn';

export type FeedFilter = 'for_you' | 'latest' | 'opinions' | 'confessions';

const FEED_FILTERS: { id: FeedFilter; label: string }[] = [
  { id: 'for_you', label: 'For You' },
  { id: 'latest', label: 'Latest' },
  { id: 'opinions', label: 'Opinions' },
  { id: 'confessions', label: 'Confessions' },
];

interface FunZoneMemeFeedItem {
  id: string;
  tag: string;
  caption: string;
  imageUrl?: string;
  authorLabel: string;
  reactions: Record<string, number>;
  myReaction?: string;
}

interface HomePageProps {
  user: UserProfile;
  posts: CommunityPost[];
  highlights?: ForYouHighlight[];
  onNavigateToSection?: (section: 'study-hub' | 'fun-zone') => void;
  isLoading?: boolean;
  loadError?: string | null;
  onRetry?: () => void;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  onFilterChange?: (filter: FeedFilter) => void;
  onOpenComposer: (opts?: {
    category?: PostCategory;
    anonymous?: boolean;
    withPoll?: boolean;
  }) => void;
  onAdminModeratePost?: (postId: string, status: ModerationStatus) => void;
  onToggleLike: (postId: string) => void;
  onReactPost: (postId: string, reaction: ReactionType) => void;
  onEditPost: (postId: string, nextTitle: string | undefined, nextContent: string) => void;
  onDeletePost: (postId: string) => void;
  onToggleBookmark: (postId: string) => void;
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
  onReportQotdContent?: (payload: {
    targetType: 'Comment';
    targetId: string;
    targetSnippet: string;
    isAnonymousTarget: boolean;
  }) => void;
  onBlockAuthor: (author: PublicAuthor) => void;
  onAuthorClick: (author: PublicAuthor) => void;
  onOpenPostDetail?: (postId: string) => void;
}

export const HomePage: React.FC<HomePageProps> = ({
  user,
  posts,
  highlights = [],
  onNavigateToSection,
  isLoading = false,
  loadError = null,
  onRetry,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  onFilterChange,
  onOpenComposer,
  onAdminModeratePost,
  onToggleLike,
  onReactPost,
  onEditPost,
  onDeletePost,
  onToggleBookmark,
  onShare,
  onVotePoll,
  onAddComment,
  onAddReply,
  onToggleCommentLike,
  onReportPost,
  onReportQotdContent,
  onBlockAuthor,
  onAuthorClick,
  onOpenPostDetail,
}) => {
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('for_you');
  const [funZoneMemes, setFunZoneMemes] = useLocalStorage<FunZoneMemeFeedItem[]>(
    'dlink_v1_memes',
    []
  );
  const [openMemeTrayId, setOpenMemeTrayId] = useState<string | null>(null);
  const [memeSharePayload, setMemeSharePayload] = useState<SharePayload | null>(null);

  const isAdmin = isAdminRole(user.role);

  const visiblePosts = useMemo(() => {
    return posts
      .filter((post) => {
        if (post.isArchived) return false;
        if (!isAdmin && post.moderationStatus !== 'published') return false;
        if (isAdmin && post.moderationStatus === 'removed') return false;
        // Strictly exclude Study Hub / academic Q&A discussions from Home social feeds
        if (post.category === 'question') return false;

        if (feedFilter === 'opinions') {
          return post.category === 'opinion';
        }
        if (feedFilter === 'confessions') {
          return post.category === 'confession';
        }
        if (feedFilter === 'latest') {
          return post.category !== 'opinion' && post.category !== 'confession';
        }
        return true;
      })
      .sort((a, b) => {
        if (feedFilter === 'for_you') {
          // Preserve backend personalized ranking order
          return 0;
        }
        return b.createdAtMs - a.createdAtMs;
      });
  }, [posts, isAdmin, feedFilter]);

  // Top Campus Memes from Fun Zone only in local demo mode (never mixed with real backend feeds)
  const hasRealBackend = isBackendConfigured() && Boolean(authStorage.getToken());
  const topMemes = useMemo(() => {
    if (hasRealBackend || feedFilter !== 'for_you' || funZoneMemes.length === 0) return [];
    return [...funZoneMemes]
      .sort((a, b) => {
        const sumA = Object.values(a.reactions || {}).reduce((s, v) => s + (v || 0), 0);
        const sumB = Object.values(b.reactions || {}).reduce((s, v) => s + (v || 0), 0);
        return sumB - sumA;
      })
      .slice(0, 2);
  }, [feedFilter, funZoneMemes]);

  const handleReactMemeFromFeed = (memeId: string, type: ReactionType) => {
    setFunZoneMemes((prev) =>
      prev.map((m) => {
        if (m.id !== memeId) return m;
        const nextReactions = { ...(m.reactions || {}) };
        if (m.myReaction === type) {
          nextReactions[type] = Math.max(0, (nextReactions[type] ?? 1) - 1);
          return { ...m, reactions: nextReactions, myReaction: '' };
        }
        if (m.myReaction) {
          nextReactions[m.myReaction] = Math.max(0, (nextReactions[m.myReaction] ?? 1) - 1);
        }
        nextReactions[type] = (nextReactions[type] ?? 0) + 1;
        return { ...m, reactions: nextReactions, myReaction: type };
      })
    );
    setOpenMemeTrayId(null);
    if (
      isBackendConfigured() &&
      authStorage.getToken() &&
      (type === 'laugh' || type === 'fire' || type === 'skull')
    ) {
      apiClient.reactMeme(memeId, type).catch(() => {});
    }
  };

  const handleShareMemeFromFeed = async (meme: FunZoneMemeFeedItem) => {
    const payload: SharePayload = {
      title: meme.tag || 'Campus Meme on DLink',
      text: meme.caption,
      url: `${window.location.origin}/fun-zone?meme=${encodeURIComponent(meme.id)}`,
    };
    const outcome = await sharePost(payload);
    if (outcome === 'fallback') {
      setMemeSharePayload(payload);
    }
  };

  return (
    <div className="space-y-4 pb-20">
      {/* Official Full-Width Underline Tab Bar (4 Focused Tabs) */}
      <nav
        aria-label="Home feed filters"
        className="sticky top-14 z-20 -mx-1 border-b border-[#E7E3DC] bg-[#F5F2EC]/95 px-1 backdrop-blur-md"
      >
        <div className="grid grid-cols-4">
          {FEED_FILTERS.map((tab) => {
            const active = feedFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setFeedFilter(tab.id);
                  onFilterChange?.(tab.id);
                }}
                className={cn(
                  'relative border-b-2 py-3 text-center text-xs sm:text-sm font-semibold transition-colors cursor-pointer',
                  active
                    ? 'border-[#20211F] text-[#20211F]'
                    : 'border-transparent text-[#77766F] hover:text-[#20211F]'
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Collapsible Question of the Day Card */}
      <QotdCard
        user={user}
        onAuthorClick={onAuthorClick}
        onReportQotdContent={onReportQotdContent}
      />

      {/* Campus Feed */}
      <div className="space-y-3.5">
        {loadError && visiblePosts.length === 0 ? (
          <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center">
            <p className="text-sm font-semibold text-[#20211F]">
              Could not load campus feed
            </p>
            <p className="mt-1 text-xs text-[#77766F]">{loadError}</p>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#20211F] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#333532]"
              >
                Retry
              </button>
            )}
          </div>
        ) : isLoading && visiblePosts.length === 0 ? (
          <div className="space-y-3.5" aria-label="Loading campus feed">
            {[1, 2].map((item) => (
              <div
                key={item}
                className="animate-pulse rounded-2xl border border-[#E7E3DC] bg-white p-4"
              >
                <div className="flex items-center gap-3">
                  <div className="h-9 w-9 rounded-full bg-[#EDE8DF]" />
                  <div className="space-y-1.5">
                    <div className="h-3 w-32 rounded bg-[#EDE8DF]" />
                    <div className="h-2.5 w-20 rounded bg-[#F5F2EC]" />
                  </div>
                </div>
                <div className="mt-4 space-y-2">
                  <div className="h-3 w-3/4 rounded bg-[#EDE8DF]" />
                  <div className="h-3 w-full rounded bg-[#F5F2EC]" />
                  <div className="h-3 w-2/3 rounded bg-[#F5F2EC]" />
                </div>
              </div>
            ))}
          </div>
        ) : visiblePosts.length === 0 && topMemes.length === 0 && (feedFilter !== 'for_you' || highlights.length === 0) ? (
          <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center">
            <p className="text-sm font-semibold text-[#20211F]">
              No posts in this feed view yet.
            </p>
            <p className="mt-1 text-xs text-[#77766F]">
              Tap the + button to start a conversation on DLink.
            </p>
            <button
              type="button"
              onClick={() => onOpenComposer()}
              disabled={user.isSuspended}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#20211F] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#333532] disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
              Create Post
            </button>
          </div>
        ) : (
          <>
            {feedFilter === 'for_you' &&
              highlights.length > 0 &&
              highlights.slice(0, 3).map((hl) => (
                <article
                  key={`${hl.sourceType}-${hl.id}`}
                  onClick={() => onNavigateToSection?.(hl.targetSection)}
                  className="cursor-pointer rounded-2xl border border-[#E7E3DC] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-slate-300 transition space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full bg-[#EDF1EE] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#3F4E42]">
                      {hl.targetSection === 'study-hub' ? 'Study Hub' : 'Fun Zone'} • {hl.category}
                    </span>
                    <span className="text-[11px] font-semibold text-[#526457]">
                      Open →
                    </span>
                  </div>
                  <h3 className="font-display text-sm font-bold text-[#20211F]">{hl.title}</h3>
                  <p className="text-xs text-[#55544E] line-clamp-2">{hl.summary}</p>
                </article>
              ))}
            {visiblePosts.map((post, idx) => {
              const memeToInsert =
                feedFilter === 'for_you' && idx === 1 && topMemes[0]
                  ? topMemes[0]
                  : feedFilter === 'for_you' && idx === 3 && topMemes[1]
                    ? topMemes[1]
                    : null;

              return (
                <React.Fragment key={post.id}>
                  <PostCard
                    post={post}
                    currentUserId={user.id}
                    currentUserDisplayName={user.displayName}
                    defaultAnonymous={user.defaultAnonymous}
                    isAdminView={isAdmin}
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
                    onToggleCommentLike={onToggleCommentLike}
                    onReportPost={onReportPost}
                    onBlockAuthor={onBlockAuthor}
                    onAuthorClick={onAuthorClick}
                    onOpenDetail={onOpenPostDetail}
                    isFeedPreview={true}
                  />

                  {memeToInsert && (
                    <article className="rounded-2xl border border-[#E7E3DC] bg-white p-4 shadow-[0_1px_2px_rgba(32,33,31,0.03)] space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-amber-500 to-rose-500 px-2.5 py-0.5 text-[11px] font-bold text-white">
                          <Trophy className="h-3 w-3" />
                          Fun Zone Top Meme
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#77766F]">
                          <Laugh className="h-3.5 w-3.5 text-rose-500" />
                          By {memeToInsert.authorLabel}
                        </span>
                      </div>

                      <div className="rounded-2xl bg-gradient-to-br from-slate-900 via-slate-800 to-zinc-900 p-4 text-white">
                        <span className="inline-flex rounded-full border border-amber-400/30 bg-amber-400/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-300">
                          {memeToInsert.tag}
                        </span>
                        <p className="mt-2 font-display text-sm sm:text-base font-bold leading-snug">
                          {memeToInsert.caption}
                        </p>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <div className="flex flex-wrap items-center gap-1.5 relative">
                          {Object.entries(memeToInsert.reactions || {})
                            .filter(([, count]) => (count ?? 0) > 0)
                            .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
                            .slice(0, 3)
                            .map(([type, count]) => {
                              const def = getReactionDef(type);
                              if (!def) return null;
                              const isMine = memeToInsert.myReaction === type;
                              return (
                                <button
                                  key={type}
                                  type="button"
                                  onClick={() =>
                                    handleReactMemeFromFeed(memeToInsert.id, def.type)
                                  }
                                  className={cn(
                                    'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold transition active:scale-90',
                                    isMine
                                      ? def.activeClass
                                      : 'border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E] hover:bg-[#EDE8DF]'
                                  )}
                                >
                                  <span>{def.emoji}</span>
                                  <span>{count}</span>
                                </button>
                              );
                            })}

                          <div className="relative">
                            <button
                              type="button"
                              onClick={() =>
                                setOpenMemeTrayId((prev) =>
                                  prev === memeToInsert.id ? null : memeToInsert.id
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-full border border-[#E7E3DC] bg-white px-2.5 py-1 text-xs font-semibold text-[#55544E] hover:bg-[#F5F2EC] transition active:scale-95"
                              aria-label="Add emoji reaction"
                            >
                              <SmilePlus className="h-3.5 w-3.5" />
                            </button>

                            {openMemeTrayId === memeToInsert.id && (
                              <div className="absolute bottom-full left-0 mb-1.5 grid grid-cols-3 gap-1 rounded-2xl border border-[#E7E3DC] bg-white p-1.5 shadow-xl z-20 w-32 animate-fade-up">
                                {CAMPUS_REACTIONS.filter(
                                  (r) =>
                                    r.type === 'laugh' ||
                                    r.type === 'fire' ||
                                    r.type === 'skull'
                                ).map((r) => (
                                  <button
                                    key={r.type}
                                    type="button"
                                    title={r.label}
                                    onClick={() =>
                                      handleReactMemeFromFeed(memeToInsert.id, r.type)
                                    }
                                    className={cn(
                                      'flex h-8 w-8 items-center justify-center rounded-xl text-base transition hover:scale-115 hover:bg-[#F5F2EC]',
                                      memeToInsert.myReaction === r.type &&
                                        'bg-[#EDF1EE] ring-1 ring-[#526457]'
                                    )}
                                  >
                                    {r.emoji}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleShareMemeFromFeed(memeToInsert)}
                          className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium text-[#55544E] hover:bg-[#F5F2EC] hover:text-[#20211F] transition active:scale-95"
                          aria-label="Share meme"
                        >
                          <Share2 className="h-4 w-4" />
                          <span className="hidden sm:inline">Share</span>
                        </button>
                      </div>
                    </article>
                  )}
                </React.Fragment>
              );
            })}
          </>
        )}

        {hasMore && onLoadMore && !isLoading && (
          <div className="pt-2 flex justify-center">
            <button
              type="button"
              disabled={isLoadingMore}
              onClick={onLoadMore}
              className="rounded-xl border border-[#E7E3DC] bg-white px-5 py-2.5 text-xs font-semibold text-[#20211F] hover:bg-[#F5F2EC] disabled:opacity-50 transition cursor-pointer"
            >
              {isLoadingMore ? 'Loading more...' : 'Load more posts'}
            </button>
          </div>
        )}
      </div>

      {/* Sleek Floating Action Button (+) */}
      <button
        type="button"
        onClick={() => onOpenComposer()}
        disabled={user.isSuspended}
        aria-label="Create new post"
        title={user.isSuspended ? 'Account suspended from posting' : 'Create new post'}
        className="fixed bottom-20 right-4 lg:bottom-8 lg:right-8 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-[#20211F] text-white shadow-xl hover:bg-[#333532] disabled:opacity-40 transition active:scale-95 cursor-pointer"
      >
        <Plus className="h-6 w-6 stroke-[2.4]" />
      </button>

      <ShareSheetModal
        open={Boolean(memeSharePayload)}
        payload={memeSharePayload}
        onClose={() => setMemeSharePayload(null)}
      />
    </div>
  );
};
