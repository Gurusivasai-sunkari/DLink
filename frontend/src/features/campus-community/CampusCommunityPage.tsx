import React, { useState } from 'react';
import {
  BarChart3,
  BookMarked,
  Flame,
  MessageSquarePlus,
  Search,
  Sparkles,
  TrendingUp,
  VenetianMask,
} from 'lucide-react';
import type {
  CommunityPost,
  PostCategory,
  PublicAuthor,
  UserProfile,
} from '../../types';
import { PostCard } from '../../components/PostCard';
import { cn } from '../../utils/cn';

type CommunityTab =
  | 'all'
  | 'latest'
  | 'trending'
  | 'popular'
  | 'confessions'
  | 'opinions'
  | 'stories'
  | 'polls';

const CLUBS = [
  'Coding',
  'Sports',
  'Gaming',
  'Music',
  'Photography',
  'Entrepreneurship',
  'Cultural',
];

const CATEGORIES: Array<'All' | PostCategory> = [
  'All',
  'General',
  'Campus Life',
  'Opinions',
  'Confessions',
  'Questions',
  'Events',
  'Achievements',
  'Random Talks',
  'Campus Stories',
];

interface CampusCommunityPageProps {
  user: UserProfile;
  posts: CommunityPost[];
  joinedClubs: string[];
  onToggleClub: (club: string) => void;
  onOpenComposer: (opts?: {
    category?: PostCategory;
    anonymous?: boolean;
    withPoll?: boolean;
  }) => void;
  onToggleLike: (postId: string) => void;
  onToggleBookmark: (postId: string) => void;
  onShare: (postId: string) => void;
  onVotePoll: (postId: string, optionId: string) => void;
  onAddComment: (postId: string, content: string, isAnonymous: boolean) => void;
  onAddReply: (postId: string, commentId: string, content: string, isAnonymous: boolean) => void;
  onToggleCommentLike: (postId: string, commentId: string) => void;
  onReportPost: (post: CommunityPost) => void;
  onBlockAuthor: (author: PublicAuthor) => void;
  onAuthorClick: (author: PublicAuthor) => void;
}

export const CampusCommunityPage: React.FC<CampusCommunityPageProps> = ({
  user,
  posts,
  joinedClubs,
  onToggleClub,
  onOpenComposer,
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
  const [activeTab, setActiveTab] = useState<CommunityTab>('all');
  const [categoryFilter, setCategoryFilter] = useState<'All' | PostCategory>('All');
  const [localQuery, setLocalQuery] = useState('');

  const filteredPosts = posts
    .filter((p) => {
      if (activeTab === 'confessions') return p.category === 'Confessions';
      if (activeTab === 'opinions') return p.category === 'Opinions' || p.isHotTake;
      if (activeTab === 'stories') return p.category === 'Campus Stories';
      if (activeTab === 'polls') return Boolean(p.poll);
      return true;
    })
    .filter((p) => (categoryFilter === 'All' ? true : p.category === categoryFilter))
    .filter((p) => {
      const q = localQuery.trim().toLowerCase();
      if (!q) return true;
      // Never search anonymous posts by real author identity
      const authorMatch =
        !p.isAnonymous &&
        p.author &&
        (p.author.name.toLowerCase().includes(q) ||
          p.author.handle.toLowerCase().includes(q));
      return (
        p.content.toLowerCase().includes(q) ||
        (p.title?.toLowerCase().includes(q) ?? false) ||
        p.tags.some((t) => t.toLowerCase().includes(q)) ||
        Boolean(authorMatch)
      );
    })
    .sort((a, b) => {
      if (activeTab === 'latest') return b.createdAtMs - a.createdAtMs;
      if (activeTab === 'popular') return b.likes - a.likes;
      if (activeTab === 'trending') {
        const scoreA = a.likes + a.comments.length * 4 + a.shares * 2;
        const scoreB = b.likes + b.comments.length * 4 + b.shares * 2;
        return scoreB - scoreA;
      }
      return b.createdAtMs - a.createdAtMs;
    });

  return (
    <div className="space-y-5">
      {/* Header */}
      <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 border border-indigo-100">
              Pillar 01 • Campus Community
            </span>
            <h1 className="mt-1.5 font-display text-xl sm:text-2xl font-bold text-[#17171B]">
              The Heart of Campus Conversations
            </h1>
            <p className="text-xs sm:text-sm text-[#525260] mt-0.5">
              Discuss campus life, run polls, share stories, or post anonymously when you want honest expression.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onOpenComposer({ category: 'Confessions', anonymous: true })}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-indigo-200 hover:bg-slate-800 transition"
            >
              <VenetianMask className="h-3.5 w-3.5" />
              Confess Anonymously
            </button>
            <button
              type="button"
              onClick={() => onOpenComposer({ category: 'Questions' })}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 transition"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              Ask the Campus
            </button>
          </div>
        </div>

        {/* Dedicated Confessions Callout */}
        {activeTab === 'confessions' && (
          <div className="mt-4 rounded-xl border border-violet-200 bg-gradient-to-r from-slate-900 to-indigo-950 p-4 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-200">
                <VenetianMask className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-bold">Anonymous Confessions Space</p>
                <p className="text-xs text-slate-300 mt-0.5">
                  No names, handles, departments, or public profile links are ever attached. Respectful campus guidelines apply.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onOpenComposer({ category: 'Confessions', anonymous: true })}
              className="shrink-0 rounded-xl bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 hover:bg-indigo-50 transition"
            >
              Write Confession
            </button>
          </div>
        )}

        {/* Primary Community Tabs */}
        <div className="mt-4 flex flex-wrap gap-1.5">
          {[
            { id: 'all' as const, label: 'All Posts', icon: Sparkles },
            { id: 'latest' as const, label: 'Latest', icon: TrendingUp },
            { id: 'trending' as const, label: 'Trending', icon: Flame },
            { id: 'popular' as const, label: 'Popular', icon: TrendingUp },
            { id: 'confessions' as const, label: 'Confessions', icon: VenetianMask },
            { id: 'opinions' as const, label: 'Opinions', icon: MessageSquarePlus },
            { id: 'stories' as const, label: 'Stories', icon: BookMarked },
            { id: 'polls' as const, label: 'Polls', icon: BarChart3 },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  'inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition',
                  activeTab === tab.id
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : 'border-[#E4E4EA] bg-[#F9F9FB] text-[#525260] hover:border-indigo-200 hover:bg-white'
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Search & Category Filter */}
        <div className="mt-3 flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#7E7E8F]" />
            <input
              type="search"
              value={localQuery}
              onChange={(e) => setLocalQuery(e.target.value)}
              placeholder="Search discussions, tags, or topics..."
              className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] py-2 pl-9 pr-3 text-xs focus:border-indigo-400 focus:bg-white focus:outline-none"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'All' | PostCategory)}
            className="rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3 py-2 text-xs font-medium text-[#17171B] focus:border-indigo-400 focus:outline-none"
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                Category: {c}
              </option>
            ))}
          </select>
        </div>
      </section>

      {/* Club & Interest Communities */}
      <section className="rounded-2xl border border-[#E4E4EA] bg-white p-4">
        <div className="flex items-center justify-between mb-2.5">
          <h2 className="font-display text-sm font-bold text-[#17171B]">
            Clubs & Interest Communities
          </h2>
          <span className="text-[11px] text-[#7E7E8F]">
            {joinedClubs.length} joined
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {CLUBS.map((club) => {
            const joined = joinedClubs.includes(club);
            return (
              <button
                key={club}
                type="button"
                onClick={() => onToggleClub(club)}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-semibold transition',
                  joined
                    ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                    : 'border-[#E4E4EA] bg-[#F9F9FB] text-[#525260] hover:border-indigo-300'
                )}
              >
                {joined ? `✓ ${club}` : `+ ${club}`}
              </button>
            );
          })}
        </div>
      </section>

      {/* Posts Feed */}
      <div className="space-y-4">
        {filteredPosts.length === 0 ? (
          <div className="rounded-2xl border border-[#E4E4EA] bg-white p-8 text-center">
            <p className="text-sm font-semibold text-[#17171B]">
              No community posts match your current filters.
            </p>
            <button
              type="button"
              onClick={() => {
                setActiveTab('all');
                setCategoryFilter('All');
                setLocalQuery('');
              }}
              className="mt-3 rounded-xl bg-indigo-50 px-4 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          filteredPosts.map((post) => (
            <PostCard
              key={post.id}
              post={post}
              defaultAnonymous={user.defaultAnonymous}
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
