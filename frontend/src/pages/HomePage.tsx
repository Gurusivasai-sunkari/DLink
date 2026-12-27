import { contentPhase } from '../services/navigationState';
import { PostRemovalItem } from '../components/PostRemovalItem';
import type { ForYouHighlight } from '../types';
import React, { startTransition, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
import { useSharedNavVisible } from '../layouts/AppLayout';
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

export const HomePage: React.FC<HomePageProps> = ({
  user,
  posts,
  isLoading = false,
  loadError = null,
  onRetry,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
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
  const [uiFilter, setUiFilter] = useState<FeedFilter>(activeFilter ?? 'for_you');
  const [isIndicatorReady, setIsIndicatorReady] = useState(false);
  const feedFilter = activeFilter ?? internalFilter;
  const lastActiveFilterRef = useRef<FeedFilter | undefined>(activeFilter);
  const pendingTapRef = useRef<FeedFilter | null>(null);

  useEffect(() => {
    if (!activeFilter) return;
    if (pendingTapRef.current !== null) {
      if (activeFilter === pendingTapRef.current) {
        pendingTapRef.current = null;
        lastActiveFilterRef.current = activeFilter;
      }
      return;
    }
    if (activeFilter !== lastActiveFilterRef.current) {
      lastActiveFilterRef.current = activeFilter;
      setUiFilter(activeFilter);
    }
  }, [activeFilter]);
  const isAdmin = isAdminRole(user.role);
  const isNavVisible = useSharedNavVisible();
  const [fabMenuOpen, setFabMenuOpen] = useState(false);

  const visiblePosts = useMemo(() => {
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
      if (activeTag) {
        const target = activeTag.replace(/^#/, '').toLowerCase();
        if (!post.tags.some((t) => t.replace(/^#/, '').toLowerCase() === target)) {
          return false;
        }
      }
      return true;
    });

    // Preserve backend ranking order for "for_you"; keep chronological order for other tabs.
    if (feedFilter === 'for_you') {
      return filtered;
    }
    return [...filtered].sort((a, b) => b.createdAtMs - a.createdAtMs);
  }, [posts, isAdmin, feedFilter, activeTag]);

  const phase = contentPhase(visiblePosts.length > 0, isLoading, Boolean(loadError));
  const prefersReducedMotion = useReducedMotion();
  const tablistRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [tabMetrics, setTabMetrics] = useState<Record<string, { x: number; width: number }>>({});

  useLayoutEffect(() => {
    const listEl = tablistRef.current;
    if (!listEl) return;

    let rafId = 0;
    let readyRafId = 0;
    const measureAllTabs = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const next: Record<string, { x: number; width: number }> = {};
        for (const tab of FEED_FILTERS) {
          const el = tabRefs.current[tab.id];
          if (el) {
            next[tab.id] = { x: el.offsetLeft, width: el.offsetWidth };
          }
        }
        setTabMetrics(next);
        if (!isIndicatorReady) {
          readyRafId = requestAnimationFrame(() => setIsIndicatorReady(true));
        }
      });
    };

    measureAllTabs();
    if (typeof ResizeObserver === 'undefined') {
      return () => {
        cancelAnimationFrame(rafId);
        cancelAnimationFrame(readyRafId);
      };
    }
    const observer = new ResizeObserver(measureAllTabs);
    observer.observe(listEl);
    return () => {
      cancelAnimationFrame(rafId);
      cancelAnimationFrame(readyRafId);
      observer.disconnect();
    };
  }, []);

  const activeBox = tabMetrics[uiFilter];
  const isConfessionsActive = uiFilter === 'confessions';

  const feedListContent = useMemo(() => (
    <div className="mx-2 sm:mx-0 space-y-2.5">
      <AnimatePresence key={feedFilter} initial={false} custom={removingPostIds}>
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
        <div className="space-y-3.5" aria-label="Loading campus feed">
          {[1, 2].map((item) => (
            <div
              key={item}
              className="animate-pulse rounded-2xl border border-[#E2E8F0] bg-white p-4"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-full bg-[#E2E8F0]" />
                <div className="space-y-1.5">
                  <div className="h-3 w-32 rounded bg-[#E2E8F0]" />
                  <div className="h-2.5 w-20 rounded bg-[#F1F5F9]" />
                </div>
              </div>
              <div className="mt-4 space-y-2">
                <div className="h-3 w-3/4 rounded bg-[#E2E8F0]" />
                <div className="h-3 w-full rounded bg-[#F1F5F9]" />
                <div className="h-3 w-2/3 rounded bg-[#F1F5F9]" />
              </div>
            </div>
          ))}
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

      {hasMore && onLoadMore && !isLoading && (
        <div className="pt-2 flex justify-center">
          <button
            type="button"
            disabled={isLoadingMore}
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
    <div className="space-y-4 pb-20">
      {/* Compact Dark Sliding Pill/Bubble Toggle (4 Focused Tabs) */}
      <nav
        aria-label="Home feed filters"
        className={cn(
          'sticky top-14 z-20 py-1 will-change-transform transition-transform duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
          isNavVisible ? 'translate-y-0' : '-translate-y-14'
        )}
      >
        <div className="relative flex w-full justify-center">
          <div
            ref={tablistRef}
            role="tablist"
            aria-label="Home feed filters"
            className="relative flex w-full sm:w-auto items-center justify-between gap-1 rounded-full border border-black/[0.08] bg-[#F5F3EE] p-1"
          >
            <span
              aria-hidden="true"
              data-animate={isIndicatorReady && !prefersReducedMotion ? 'true' : 'false'}
              style={{
                width: activeBox ? `${activeBox.width}px` : '0px',
                transform: activeBox
                  ? `translate3d(${activeBox.x}px, 0, 0)`
                  : 'translate3d(0, 0, 0)',
                opacity: activeBox ? 1 : 0,
                backgroundColor: isConfessionsActive ? '#FF3E6C' : '#20211F',
                boxShadow: isConfessionsActive
                  ? '0 8px 24px -4px rgba(255, 62, 108, 0.55)'
                  : '0 1px 2px rgba(0, 0, 0, 0.08)',
              }}
              className="pointer-events-none absolute top-1 bottom-1 left-0 overflow-hidden rounded-full will-change-[transform,width] data-[animate=true]:transition-[transform,width,background-color,box-shadow] data-[animate=true]:duration-[180ms] data-[animate=true]:ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
            >
              <span
                className={cn(
                  'absolute inset-0 rounded-full transition-opacity duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
                  isConfessionsActive ? 'opacity-100' : 'opacity-0'
                )}
                style={{
                  background: 'linear-gradient(135deg, #FF3E6C 0%, #FF758F 100%)',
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
                    tabRefs.current[tab.id] = el;
                  }}
                  role="tab"
                  type="button"
                  aria-selected={active}
                  onClick={(e) => {
                    if (tab.id !== uiFilter) {
                      pendingTapRef.current = tab.id;
                      setUiFilter(tab.id);
                      setInternalFilter(tab.id);
                      startTransition(() => {
                        onFilterChange?.(tab.id);
                      });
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
                    'relative z-10 flex-auto sm:flex-initial text-center rounded-full px-2.5 sm:px-4 py-1.5 text-[11.5px] sm:text-[13px] font-semibold transition-colors duration-[180ms] cursor-pointer whitespace-nowrap motion-reduce:transition-none',
                    active
                      ? 'text-white'
                      : 'text-[#52525B] hover:text-[#18181B]'
                  )}
                >
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </nav>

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
