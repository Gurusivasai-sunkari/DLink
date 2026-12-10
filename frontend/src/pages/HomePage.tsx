import React, { useState } from 'react';
import { BarChart3, HelpCircle, ImagePlus, Plus, VenetianMask } from 'lucide-react';
import type {
  CommunityPost,
  ModerationStatus,
  PostCategory,
  PublicAuthor,
  ReactionType,
  UserProfile,
} from '../types';
import { isAdminRole } from '../features/auth/roleAccess';
import { PostCard } from '../components/PostCard';
import { cn } from '../utils/cn';

export type FeedFilter = 'for_you' | 'latest' | 'trending' | 'popular' | 'opinions';

const FEED_FILTERS: { id: FeedFilter; label: string }[] = [
  { id: 'for_you', label: 'For You' },
  { id: 'latest', label: 'Latest' },
  { id: 'trending', label: 'Trending' },
  { id: 'popular', label: 'Popular' },
  { id: 'opinions', label: 'Opinions' },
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
  onBlockAuthor: (author: PublicAuthor) => void;
  onAuthorClick: (author: PublicAuthor) => void;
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
  onBlockAuthor,
  onAuthorClick,
}) => {
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('for_you');

  const isAdmin = isAdminRole(user.role);

  const visiblePosts = posts
    .filter((post) => {
      if (!isAdmin && post.moderationStatus !== 'published') return false;
      if (isAdmin && post.moderationStatus === 'removed') return false;
      if (feedFilter === 'opinions') {
        return post.category === 'opinion' || post.category === 'confession';
      }
      return true;
    })
    .sort((a, b) => {
      if (feedFilter === 'latest') {
        return b.createdAtMs - a.createdAtMs;
      }
      if (feedFilter === 'popular') {
        return b.likes - a.likes;
      }
      if (feedFilter === 'trending') {
        const scoreA = a.likes + a.comments.length * 4 + a.shares * 2;
        const scoreB = b.likes + b.comments.length * 4 + b.shares * 2;
        return scoreB - scoreA;
      }
      // For You: interest-weighted recency
      const interestBoost = (p: CommunityPost) =>
        p.tags.some((t) =>
          user.interests.some((int) =>
            int.toLowerCase().includes(t.toLowerCase())
          )
        )
          ? 3600_000
          : 0;
      return b.createdAtMs + interestBoost(b) - (a.createdAtMs + interestBoost(a));
    });

  return (
    <div className="space-y-4">
      {/* Compact, High-Utility Composer Trigger */}
      <section className="rounded-2xl border border-[#E7E3DC] bg-white p-3.5 sm:p-4 shadow-[0_1px_2px_rgba(32,33,31,0.03)]">
        <div className="flex items-center gap-3">
          <span
            className={cn(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-display text-xs font-bold',
              user.avatarColor
            )}
          >
            {user.initials}
          </span>
          <button
            type="button"
            onClick={() => onOpenComposer()}
            disabled={user.isSuspended}
            className="flex-1 rounded-full border border-[#E7E3DC] bg-[#F5F2EC] px-4 py-2 text-left text-xs sm:text-sm text-[#77766F] hover:border-[#D4CFC5] hover:bg-white transition cursor-pointer"
          >
            {user.isSuspended
              ? 'Account suspended from posting'
              : `Share something with campus, ${user.displayName.split(' ')[0]}...`}
          </button>
          <button
            type="button"
            onClick={() => onOpenComposer()}
            disabled={user.isSuspended}
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#20211F] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#333532] disabled:opacity-40 transition active:scale-95 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Post</span>
          </button>
        </div>

        <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-2 border-t border-[#EFECE6]">
          {[
            {
              label: 'Photo',
              icon: ImagePlus,
              opts: { category: 'campus_voice' as PostCategory },
            },
            {
              label: 'Poll',
              icon: BarChart3,
              opts: { category: 'poll' as PostCategory, withPoll: true },
            },
            {
              label: 'Question',
              icon: HelpCircle,
              opts: { category: 'question' as PostCategory },
            },
            {
              label: 'Anonymous',
              icon: VenetianMask,
              opts: { category: 'confession' as PostCategory, anonymous: true },
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                type="button"
                disabled={user.isSuspended}
                onClick={() => onOpenComposer(item.opts)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium text-[#55544E] hover:bg-[#F5F2EC] hover:text-[#20211F] transition cursor-pointer"
              >
                <Icon className="h-3.5 w-3.5 text-[#526457]" />
                {item.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Feed Filter Rail: For You | Latest | Trending | Popular | Opinions */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {FEED_FILTERS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              setFeedFilter(tab.id);
              onFilterChange?.(tab.id);
            }}
            className={cn(
              'shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition active:scale-95',
              feedFilter === tab.id
                ? 'border-[#20211F] bg-[#20211F] text-white shadow-xs'
                : 'border-[#E7E3DC] bg-white text-[#55544E] hover:border-[#D4CFC5] hover:text-[#20211F]'
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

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
        ) : visiblePosts.length === 0 ? (
          <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center">
            <p className="text-sm font-semibold text-[#20211F]">
              No posts in this feed view yet.
            </p>
            <p className="mt-1 text-xs text-[#77766F]">
              Be the first to start a conversation on DLink.
            </p>
            <button
              type="button"
              onClick={() => onOpenComposer()}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#20211F] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#333532]"
            >
              <Plus className="h-3.5 w-3.5" />
              Create Post
            </button>
          </div>
        ) : (
          visiblePosts.map((post) => (
            <PostCard
              key={post.id}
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
            />
          ))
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
    </div>
  );
};
