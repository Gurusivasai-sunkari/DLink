import React, { useState } from 'react';
import { CheckCircle2, Flame, Plus } from 'lucide-react';
import type {
  CommunityPost,
  ModerationStatus,
  PostCategory,
  PublicAuthor,
  UserProfile,
} from '../types';
import { isAdminRole } from '../features/auth/roleAccess';
import { PostCard } from '../components/PostCard';
import { cn } from '../utils/cn';

type SortTab = 'for_you' | 'latest' | 'trending';
type CategoryFilter = 'all' | PostCategory;

const SORT_TABS: { id: SortTab; label: string }[] = [
  { id: 'for_you', label: 'For You' },
  { id: 'latest', label: 'Latest' },
  { id: 'trending', label: 'Trending' },
];

const CATEGORY_FILTERS: { id: CategoryFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'campus_voice', label: 'Campus Voice' },
  { id: 'opinion', label: 'Opinions' },
  { id: 'confession', label: 'Confessions' },
  { id: 'experience', label: 'Experiences' },
  { id: 'poll', label: 'Polls' },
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
  const [sortTab, setSortTab] = useState<SortTab>('for_you');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [battleVote, setBattleVote] = useState<'left' | 'right' | null>(null);
  const [battleCounts, setBattleCounts] = useState({ left: 84, right: 204 });

  const isAdmin = isAdminRole(user.role);

  const handleBattlePick = (side: 'left' | 'right') => {
    if (battleVote === side) return;
    setBattleCounts((prev) => ({
      left:
        side === 'left'
          ? prev.left + 1
          : battleVote === 'left'
            ? prev.left - 1
            : prev.left,
      right:
        side === 'right'
          ? prev.right + 1
          : battleVote === 'right'
            ? prev.right - 1
            : prev.right,
    }));
    setBattleVote(side);
  };

  const totalBattleVotes = battleCounts.left + battleCounts.right;
  const leftPct = Math.round((battleCounts.left / totalBattleVotes) * 100);
  const rightPct = 100 - leftPct;

  const filteredPosts = posts
    .filter((post) => {
      if (!isAdmin && post.moderationStatus !== 'published') return false;
      if (isAdmin && post.moderationStatus === 'removed') return false;
      if (categoryFilter !== 'all' && post.category !== categoryFilter) return false;
      return true;
    })
    .sort((a, b) => {
      if (sortTab === 'latest') {
        return b.createdAtMs - a.createdAtMs;
      }
      if (sortTab === 'trending') {
        const scoreA = a.likes + a.comments.length * 4 + a.shares * 2;
        const scoreB = b.likes + b.comments.length * 4 + b.shares * 2;
        return scoreB - scoreA;
      }
      const interestScore = (p: CommunityPost) =>
        p.tags.some((t) =>
          user.interests.some(
            (int) =>
              int.toLowerCase().includes(t.toLowerCase()) ||
              t.toLowerCase().includes(int.split(' ')[0].toLowerCase())
          )
        )
          ? 1
          : 0;
      const diff = interestScore(b) - interestScore(a);
      return diff !== 0 ? diff : b.createdAtMs - a.createdAtMs;
    });

  return (
    <div className="space-y-4">
      {/* Minimal Single-Row Post Trigger Card */}
      <button
        type="button"
        onClick={() =>
          onOpenComposer(
            categoryFilter !== 'all' ? { category: categoryFilter } : undefined
          )
        }
        disabled={user.isSuspended}
        className="flex w-full items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 text-left shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:border-slate-300 transition group disabled:opacity-60"
      >
        <div className="flex items-center gap-3 min-w-0">
          <span
            className={cn(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-display text-xs font-bold',
              user.avatarColor
            )}
          >
            {user.initials}
          </span>
          <span className="truncate text-sm text-[#64748B] group-hover:text-[#0F172A] transition-colors">
            Share an update, opinion, or campus voice...
          </span>
        </div>

        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#1E3A8A] px-3.5 py-1.5 text-xs font-semibold text-white group-hover:bg-[#1E40AF] transition">
          <Plus className="h-3.5 w-3.5" strokeWidth={2.2} />
          Post
        </span>
      </button>

      {/* Compact Interactive "This or That" Campus Battle Card */}
      <section
        aria-label="Campus This or That battle"
        className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)]"
      >
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full bg-[#EFF6FF] border border-blue-200/80 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#1E3A8A]">
              <Flame className="h-3 w-3" /> This or That
            </span>
            <h2 className="text-xs font-semibold tracking-tight text-[#0F172A]">
              Which lab slot wins?
            </h2>
          </div>
          <span className="text-[11px] font-medium text-[#64748B]">
            {totalBattleVotes} votes
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => handleBattlePick('left')}
            className={cn(
              'relative overflow-hidden rounded-xl border p-3 text-left transition',
              battleVote === 'left'
                ? 'border-[#1E3A8A] bg-white'
                : 'border-slate-200/80 bg-[#F8FAFC] hover:border-slate-300'
            )}
          >
            <span
              className={cn(
                'absolute inset-y-0 left-0 transition-all duration-500 ease-out',
                battleVote === 'left' ? 'bg-[#1E3A8A]/12' : 'bg-slate-200/50'
              )}
              style={{ width: battleVote ? `${leftPct}%` : '0%' }}
            />
            <div className="relative flex items-center justify-between gap-1.5">
              <span
                className={cn(
                  'text-xs font-semibold tracking-tight',
                  battleVote === 'left' ? 'text-[#1E3A8A]' : 'text-[#0F172A]'
                )}
              >
                8:30 AM Labs
              </span>
              {battleVote === 'left' && (
                <CheckCircle2 className="h-3.5 w-3.5 text-[#1E3A8A] shrink-0" />
              )}
            </div>
            <p className="relative mt-1 font-mono text-[11px] text-[#64748B]">
              {battleVote ? `${leftPct}% (${battleCounts.left})` : 'Tap to vote'}
            </p>
          </button>

          <button
            type="button"
            onClick={() => handleBattlePick('right')}
            className={cn(
              'relative overflow-hidden rounded-xl border p-3 text-left transition',
              battleVote === 'right'
                ? 'border-[#1E3A8A] bg-white'
                : 'border-slate-200/80 bg-[#F8FAFC] hover:border-slate-300'
            )}
          >
            <span
              className={cn(
                'absolute inset-y-0 left-0 transition-all duration-500 ease-out',
                battleVote === 'right' ? 'bg-[#1E3A8A]/12' : 'bg-slate-200/50'
              )}
              style={{ width: battleVote ? `${rightPct}%` : '0%' }}
            />
            <div className="relative flex items-center justify-between gap-1.5">
              <span
                className={cn(
                  'text-xs font-semibold tracking-tight',
                  battleVote === 'right' ? 'text-[#1E3A8A]' : 'text-[#0F172A]'
                )}
              >
                6:00 PM Labs
              </span>
              {battleVote === 'right' && (
                <CheckCircle2 className="h-3.5 w-3.5 text-[#1E3A8A] shrink-0" />
              )}
            </div>
            <p className="relative mt-1 font-mono text-[11px] text-[#64748B]">
              {battleVote ? `${rightPct}% (${battleCounts.right})` : 'Tap to vote'}
            </p>
          </button>
        </div>
      </section>

      {/* Unified Sort Segmented Control & Category Pills */}
      <div className="space-y-2.5">
        <div className="inline-flex rounded-xl border border-slate-200/80 bg-white p-1 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
          {SORT_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSortTab(tab.id)}
              className={cn(
                'rounded-lg px-3.5 py-1.5 text-xs font-semibold tracking-tight transition',
                sortTab === tab.id
                  ? 'bg-[#1E3A8A] text-white'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {CATEGORY_FILTERS.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategoryFilter(cat.id)}
              className={cn(
                'rounded-full border px-3 py-1 text-xs font-medium transition',
                categoryFilter === cat.id
                  ? 'border-[#1E3A8A] bg-[#EFF6FF] text-[#1E3A8A] font-semibold'
                  : 'border-slate-200/80 bg-white text-[#64748B] hover:border-slate-300 hover:text-[#0F172A]'
              )}
            >
              {cat.label}
            </button>
          ))}
        </div>
      </div>

      {/* Unified Home Feed */}
      <div className="space-y-4">
        {filteredPosts.length === 0 ? (
          <div className="rounded-2xl border border-slate-200/80 bg-white p-8 text-center shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
            <p className="text-sm font-semibold tracking-tight text-[#0F172A]">
              No posts in this category yet.
            </p>
            <p className="mt-1 text-xs text-[#64748B]">
              Be the first to start a conversation on campus.
            </p>
          </div>
        ) : (
          filteredPosts.map((post) => (
            <PostCard
              key={post.id}
              post={post}
              currentUserDisplayName={user.displayName}
              defaultAnonymous={user.defaultAnonymous}
              isAdminView={isAdmin}
              onAdminModeratePost={onAdminModeratePost}
              onToggleLike={onToggleLike}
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
