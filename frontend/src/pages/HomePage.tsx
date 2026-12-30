import { contentPhase } from '../services/navigationState';
import { PostRemovalItem } from '../components/PostRemovalItem';
import type { ForYouHighlight } from '../types';
import React, { startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { MessageSquareText, Plus, VenetianMask } from 'lucide-react';
import type {
  CommunityPost,
  ModerationStatus,
  PostCategory,
  PublicAuthor,
  ReactionType,
  UserProfile,
} from '../types';
import { isAdminRole } from '../features/auth/roleAccess';
import {
  PostCard,
  playConfessionSound,
  spawnRomanticBurst,
} from '../components/PostCard';
import { HaveFunWidget } from '../components/HaveFunWidget';
import { cn } from '../utils/cn';

export type FeedFilter = 'for_you' | 'latest' | 'opinions' | 'confessions';

const FEED_FILTERS: { id: FeedFilter; label: string }[] = [
  { id: 'for_you', label: 'For You' },
  { id: 'latest', label: 'Latest' },
  { id: 'opinions', label: 'Opinions' },
  { id: 'confessions', label: '💝 Confessions' },
];

interface HomePageProps {
  user: UserProfile;
  posts: CommunityPost[];
  isLoading?: boolean;
  loadError?: string | null;
  onRetry?: () => void;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  feedNotice?: {
    kind: 'session_expired' | 'cursor_invalid' | 'capacity_busy';
    message: string;
    actionLabel: string;
  } | null;
  onFeedNoticeAction?: () => void;
  loadMoreCooldownActive?: boolean;
  activeFilter?: FeedFilter;
  onFilterChange?: (filter: FeedFilter) => void;
  pendingNewPostsCount?: number;
  onShowNewPosts?: () => void;
  activeTag?: string | null;
  onTagClick?: (tag: string) => void;
  onClearTag?: () => void;
  onOpenComposer: (opts?: {
    category?: PostCategory;
    anonymous?: boolean;
    withPoll?: boolean;
  }) => void;
  onAdminModeratePost?: (postId: string, status: ModerationStatus) => void;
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
  onOpenPostDetail?: (postId: string) => void;
  highlights: ForYouHighlight[];
  onNavigateFunZone?: (focus: 'battle' | 'qotd') => void;
}

const HomeFeedTabBar: React.FC<{
  feedFilter: FeedFilter;
  onSelectFilter: (filter: FeedFilter) => void;
  prefersReducedMotion: boolean;
}> = React.memo(({ feedFilter, onSelectFilter, prefersReducedMotion }) => {
  const [uiFilter, setUiFilter] = useState<FeedFilter>(feedFilter);
  const lastExternalRef = useRef<FeedFilter>(feedFilter);
  const pendingTapRef = useRef<FeedFilter | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Partial<Record<FeedFilter, HTMLButtonElement | null>>>({});
  const [pill, setPill] = useState<{ left: number; width: number; ready: boolean; animate: boolean }>({
    left: 0,
    width: 0,
    ready: false,
    animate: false,
  });

  useEffect(() => {
    if (pendingTapRef.current !== null) {
      if (feedFilter === pendingTapRef.current) {
        pendingTapRef.current = null;
        lastExternalRef.current = feedFilter;
      }
      return;
    }
    if (feedFilter !== lastExternalRef.current) {
      lastExternalRef.current = feedFilter;
      setUiFilter(feedFilter);
    }
  }, [feedFilter]);

  const measure = useCallback((target: FeedFilter, shouldAnimate: boolean) => {
    const btn = btnRefs.current[target];
    if (!btn) return;
    const left = btn.offsetLeft;
    const width = btn.offsetWidth;
    setPill((prev) => {
      if (prev.ready && Math.abs(prev.left - left) < 0.5 && Math.abs(prev.width - width) < 0.5) {
        return prev;
      }
      return {
        left,
        width,
        ready: true,
        animate: shouldAnimate && prev.ready && !prefersReducedMotion,
      };
    });
  }, [prefersReducedMotion]);

  useLayoutEffect(() => {
    measure(uiFilter, true);
  }, [uiFilter, measure]);

  useLayoutEffect(() => {
    const listEl = listRef.current;
    if (!listEl || typeof ResizeObserver === 'undefined') return;
    let raf = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => measure(uiFilter, false));
    });
    observer.observe(listEl);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [uiFilter, measure]);

  const isConfessionsActive = uiFilter === 'confessions';

  return (
    <nav
      aria-label="Home feed filters"
      className="sticky top-14 z-20 py-1 bg-[#F5F2EC]"
    >
      <div className="relative flex w-full justify-center">
        <div
          ref={listRef}
          role="tablist"
          aria-label="Home feed filters"
          className="relative flex w-full sm:w-auto items-center justify-between gap-1 rounded-full border border-black/[0.08] bg-[#F5F3EE] p-1"
        >
          <span
            aria-hidden="true"
            style={{
              width: `${pill.width}px`,
              transform: `translate3d(${pill.left}px, 0, 0)`,
              opacity: pill.ready ? 1 : 0,
              boxShadow: isConfessionsActive
                ? '0 8px 24px -4px rgba(255, 62, 108, 0.55)'
                : '0 1px 2px rgba(0, 0, 0, 0.08)',
              transition: pill.animate
                ? 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1), width 260ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 220ms ease'
                : 'none',
            }}
            className="pointer-events-none absolute top-1 bottom-1 left-0 z-0 overflow-hidden rounded-full bg-[#20211F] motion-reduce:transition-none"
          >
            <span
              className="absolute inset-0 rounded-full motion-reduce:transition-none"
              style={{
                background: 'linear-gradient(135deg, #FF3E6C 0%, #FF758F 100%)',
                opacity: isConfessionsActive ? 1 : 0,
                transition: prefersReducedMotion ? 'none' : 'opacity 220ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
            />
          </span>
          {FEED_FILTERS.map((tab) => {
            const active = uiFilter === tab.id;
            const isConfessionsTab = tab.id === 'confessions';
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  btnRefs.current[tab.id] = el;
                }}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={(e) => {
                  if (tab.id !== uiFilter) {
                    pendingTapRef.current = tab.id;
                    setUiFilter(tab.id);
                    onSelectFilter(tab.id);
                  }
                  if (isConfessionsTab) {
                    spawnRomanticBurst(
                      e,
                      ['🌸', '🌺', '🌷', '🌹', '💮', '✨'],
                      22
                    );
                    void playConfessionSound('tab');
                  }
                }}
                className={cn(
                  'relative z-10 flex-auto sm:flex-initial text-center rounded-full px-2.5 sm:px-4 py-1.5 text-[11.5px] sm:text-[13px] font-semibold cursor-pointer whitespace-nowrap',
                  active
                    ? 'text-white'
                    : 'text-[#52525B] hover:text-[#18181B]'
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>
    </nav>
  );
});

export const HomePage: React.FC<HomePageProps> = ({
  user,
  posts,
  isLoading = false,
  loadError = null,
  onRetry,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  feedNotice = null,
  onFeedNoticeAction,
  loadMoreCooldownActive = false,
  activeFilter,
  onFilterChange,
  pendingNewPostsCount = 0,
  onShowNewPosts,
  activeTag,
  onTagClick,
  onClearTag,
  onOpenComposer,
  onAdminModeratePost,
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
  onOpenPostDetail,
  highlights,
  onNavigateFunZone,
}) => {
  const [internalFilter, setInternalFilter] = useState<FeedFilter>(activeFilter ?? 'for_you');
  const feedFilter = activeFilter ?? internalFilter;
  const handleSelectFilter = useCallback((next: FeedFilter) => {
    startTransition(() => {
      setInternalFilter(next);
      onFilterChange?.(next);
    });
  }, [onFilterChange]);
  const isAdmin = isAdminRole(user.role);
  const [fabMenuOpen, setFabMenuOpen] = useState(false);

  const visiblePosts = useMemo(() => {
    const normalizedTag = activeTag ? activeTag.replace(/^#/, '').toLowerCase() : null;
    const filtered = posts.filter((post) => {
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
      if (normalizedTag) {
        if (!post.tags.some((t) => t.replace(/^#/, '').toLowerCase() === normalizedTag)) {
          return false;
        }
      }
      return true;
    });

    // Preserve backend ranking order for "for_you"; keep chronological order for other tabs.
    if (feedFilter === 'for_you') {
      return filtered;
    }
    return filtered.sort(
      (a, b) => b.createdAtMs - a.createdAtMs || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
    );
  }, [posts, isAdmin, feedFilter, activeTag]);

  const phase = contentPhase(visiblePosts.length > 0, isLoading, Boolean(loadError));
  const prefersReducedMotion = useReducedMotion();

  const feedListContent = useMemo(() => (
    <div style={{ contain: 'layout paint' }} className="mx-2 sm:mx-0 space-y-2.5">
      <AnimatePresence initial={false} custom={removingPostIds}>
      {phase === 'error' ? (
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-8 text-center">
          <p className="text-sm font-semibold text-[#0F172A]">
            Could not load campus feed
          </p>
          <p className="mt-1 text-xs text-[#64748B]">
            Please check your connection and try again.
          </p>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#1E293B]"
            >
              Retry
            </button>
          )}
        </div>
      ) : phase === 'loading' ? (
        <div className="space-y-2.5" aria-label="Loading campus feed">
          <div className="h-28 rounded-2xl border border-[#E7E3DC] bg-white shimmer" />
          <div className="h-24 rounded-2xl border border-[#E7E3DC] bg-white shimmer" />
        </div>
      ) : phase === 'empty' ? (
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-8 text-center">
          <p className="text-sm font-semibold text-[#0F172A]">
            No posts in this feed view yet.
          </p>
          <p className="mt-1 text-xs text-[#64748B]">
            Tap the + button to start a conversation on DLink.
          </p>
          <button
            type="button"
            onClick={() => onOpenComposer()}
            disabled={user.isSuspended}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#20211F] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#333532] disabled:opacity-40 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Create Post
          </button>
        </div>
      ) : (
        visiblePosts.map((post) => (
          <PostRemovalItem key={post.id} id={post.id} settling={removingPostIds.size > 0}>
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
              onDeleteComment={onDeleteComment}
              onToggleCommentLike={onToggleCommentLike}
              onReportPost={onReportPost}
              onBlockAuthor={onBlockAuthor}
              onAuthorClick={onAuthorClick}
              onTagClick={onTagClick}
              onOpenDetail={onOpenPostDetail}
              isFeedPreview={true}
              romanticConfessionCard={feedFilter === 'confessions'}
            />
          </PostRemovalItem>
        ))
      )}
      </AnimatePresence>

      {feedNotice && visiblePosts.length > 0 && !isLoading && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-2xl border border-[#E7E3DC] bg-white px-4 py-3 text-center"
        >
          <p className="text-xs font-medium text-[#55544E]">{feedNotice.message}</p>
          {onFeedNoticeAction && (
            <button
              type="button"
              disabled={feedNotice.kind === 'capacity_busy' && loadMoreCooldownActive}
              onClick={onFeedNoticeAction}
              className="mt-2.5 inline-flex items-center gap-1.5 rounded-xl bg-[#20211F] px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-[#333532] disabled:opacity-50 cursor-pointer"
            >
              {feedNotice.actionLabel}
            </button>
          )}
        </div>
      )}

      {hasMore && onLoadMore && !isLoading && !feedNotice && (
        <div className="pt-2 flex justify-center">
          <button
            type="button"
            disabled={isLoadingMore || loadMoreCooldownActive}
            onClick={onLoadMore}
            className="rounded-xl border border-[#E2E8F0] bg-white px-5 py-2.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-50 transition cursor-pointer"
          >
            {isLoadingMore ? 'Loading more...' : 'Load more posts'}
          </button>
        </div>
      )}
    </div>
  ), [
    phase,
    visiblePosts,
    removingPostIds,
    feedFilter,
    user.id,
    user.displayName,
    user.defaultAnonymous,
    user.isSuspended,
    isAdmin,
    hasMore,
    isLoading,
    isLoadingMore,
    onLoadMore,
    feedNotice,
    onFeedNoticeAction,
    loadMoreCooldownActive,
    onRetry,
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
    onDeleteComment,
    onToggleCommentLike,
    onReportPost,
    onBlockAuthor,
    onAuthorClick,
    onTagClick,
    onOpenPostDetail,
  ]);

  return (
    <div className="min-h-[100dvh] space-y-4 pb-20">
      {/* Compact Dark Sliding Pill/Bubble Toggle (4 Focused Tabs) */}
      <HomeFeedTabBar
        feedFilter={feedFilter}
        onSelectFilter={handleSelectFilter}
        prefersReducedMotion={Boolean(prefersReducedMotion)}
      />

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={feedFilter}
          initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0 }}
          transition={{
            duration: prefersReducedMotion ? 0 : 0.16,
            ease: [0.22, 1, 0.36, 1],
          }}
          className="space-y-4 will-change-[transform,opacity]"
        >
          {feedFilter === 'for_you' && (
            <HaveFunWidget highlights={highlights} onNavigateFunZone={onNavigateFunZone} />
          )}

          {activeTag && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[#E7E3DC] bg-white px-3.5 py-2 text-xs">
              <span className="font-medium text-[#20211F]">
                Filtered by <span className="font-bold text-[#526457]">#{activeTag}</span>
              </span>
              {onClearTag && (
                <button
                  type="button"
                  onClick={onClearTag}
                  className="rounded-lg bg-[#F5F2EC] px-2.5 py-1 text-[11px] font-semibold text-[#55544E] hover:bg-[#EDE8DF]"
                >
                  Clear filter
                </button>
              )}
            </div>
          )}

          {pendingNewPostsCount > 0 && onShowNewPosts && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={onShowNewPosts}
                className="rounded-full bg-[#3F4E42] px-4 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-[#323F35] transition cursor-pointer"
              >
                {pendingNewPostsCount} new {pendingNewPostsCount === 1 ? 'post' : 'posts'} available
              </button>
            </div>
          )}

          {/* Clean Campus Feed */}
          {feedListContent}
        </motion.div>
      </AnimatePresence>

      {/* Quick-Action Popover & Floating Action Button (+) */}
      <AnimatePresence>
        {fabMenuOpen && (
          <>
            <div
              className="fixed inset-0 z-20"
              aria-hidden="true"
              onClick={() => setFabMenuOpen(false)}
            />
            <motion.div
              initial={prefersReducedMotion ? false : { opacity: 0, y: 12, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: prefersReducedMotion ? 0 : 8, scale: prefersReducedMotion ? 1 : 0.98 }}
              transition={{ duration: prefersReducedMotion ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }}
              role="menu"
              aria-label="Choose post type"
              className="fixed bottom-36 right-4 lg:bottom-24 lg:right-8 z-30 w-56 rounded-2xl border border-[#E7E3DC] bg-white p-1.5 shadow-[0_14px_34px_-8px_rgba(15,23,42,0.18)]"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setFabMenuOpen(false);
                  onOpenComposer({ category: 'opinion' });
                }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-[#F5F2EC] active:scale-[0.99] cursor-pointer"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#F5F2EC] text-[#20211F]">
                  <MessageSquareText className="h-4 w-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-bold text-[#20211F]">
                    Opinion
                  </span>
                  <span className="block text-[11px] text-[#77766F]">
                    Share a campus take
                  </span>
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setFabMenuOpen(false);
                  onOpenComposer({ category: 'confession', anonymous: true });
                }}
                className="mt-0.5 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-[#F5F2EC] active:scale-[0.99] cursor-pointer"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#20211F] text-white">
                  <VenetianMask className="h-4 w-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-bold text-[#20211F]">
                    Confession
                  </span>
                  <span className="block text-[11px] text-[#77766F]">
                    Post anonymously
                  </span>
                </span>
              </button>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      <button
        type="button"
        onClick={() => setFabMenuOpen((prev) => !prev)}
        disabled={user.isSuspended}
        aria-label="Create new post"
        aria-expanded={fabMenuOpen}
        aria-haspopup="menu"
        title={user.isSuspended ? 'Account suspended from posting' : 'Create new post'}
        className="dlink-compose-fab fixed bottom-20 right-4 lg:bottom-8 lg:right-8 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-[#20211F] text-white shadow-lg hover:bg-[#333532] disabled:opacity-40 cursor-pointer"
      >
        <Plus
          className={cn(
            'h-6 w-6 stroke-[2.4] transition-transform duration-200',
            fabMenuOpen && 'rotate-45'
          )}
        />
      </button>
    </div>
  );
};
