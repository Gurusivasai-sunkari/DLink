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

type FeedFilter = 'for_you' | 'latest' | 'trending' | 'popular' | 'opinions';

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
      <section className="rounded-2xl border border-[#E5E9F0] bg-white p-3.5 sm:p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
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
            className="flex-1 rounded-full border border-[#E5E9F0] bg-[#F7F8FA] px-4 py-2 text-left text-xs sm:text-sm text-[#64748B] hover:border-slate-300 hover:bg-white transition"
          >
            {user.isSuspended
              ? 'Account suspended from posting'
              : `Share something with SRM AP, ${user.displayName.split(' ')[0]}...`}
          </button>
          <button
            type="button"
            onClick={() => onOpenComposer()}
            disabled={user.isSuspended}
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#1B3B82] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#152E66] disabled:opacity-40 transition active:scale-95"
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Post</span>
          </button>
        </div>

        <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-2 border-t border-slate-100">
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
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium text-[#475569] hover:bg-[#F1F4F9] hover:text-[#1B3B82] transition"
              >
                <Icon className="h-3.5 w-3.5 text-[#1B3B82]" />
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
            onClick={() => setFeedFilter(tab.id)}
            className={cn(
              'shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition active:scale-95',
              feedFilter === tab.id
                ? 'border-[#1B3B82] bg-[#1B3B82] text-white shadow-xs'
                : 'border-[#E5E9F0] bg-white text-[#475569] hover:border-slate-300 hover:text-[#0F172A]'
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Campus Feed */}
      <div className="space-y-3.5">
        {visiblePosts.length === 0 ? (
          <div className="rounded-2xl border border-[#E5E9F0] bg-white p-8 text-center">
            <p className="text-sm font-semibold text-[#0F172A]">
              No posts in this feed view yet.
            </p>
            <p className="mt-1 text-xs text-[#64748B]">
              Be the first to start a conversation on SRM AP DLink.
            </p>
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
      </div>
    </div>
  );
};
