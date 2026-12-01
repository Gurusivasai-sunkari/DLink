import React, { useState } from 'react';
import {
  BarChart3,
  BookOpenCheck,
  Compass,
  PenSquare,
  Search,
  Sparkles,
  Users,
  VenetianMask,
} from 'lucide-react';
import type {
  CommunityPost,
  NavSection,
  PostCategory,
  PublicAuthor,
  UserProfile,
} from '../types';
import { PostCard } from '../components/PostCard';
import { cn } from '../utils/cn';

interface HomePageProps {
  user: UserProfile;
  posts: CommunityPost[];
  onOpenComposer: (opts?: {
    category?: PostCategory;
    anonymous?: boolean;
    withPoll?: boolean;
  }) => void;
  onNavigate: (section: NavSection, subTab?: string) => void;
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

export const HomePage: React.FC<HomePageProps> = ({
  user,
  posts,
  onOpenComposer,
  onNavigate,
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
  const [feedMode, setFeedMode] = useState<'all' | 'for-you' | 'anonymous'>('all');

  const filteredPosts = posts.filter((post) => {
    if (feedMode === 'anonymous') return post.isAnonymous;
    if (feedMode === 'for-you') {
      return (
        post.category === 'Achievements' ||
        post.category === 'Campus Life' ||
        post.category === 'Questions' ||
        post.tags.some((t) =>
          user.interests.some((int) =>
            int.toLowerCase().includes(t.toLowerCase()) ||
            t.toLowerCase().includes(int.split(' ')[0].toLowerCase())
          )
        )
      );
    }
    return true;
  });

  const quickActions = [
    {
      label: 'Create Post',
      icon: PenSquare,
      accent: 'bg-indigo-50 text-indigo-700 border-indigo-200',
      onClick: () => onOpenComposer({ category: 'Campus Life' }),
    },
    {
      label: 'Ask a Doubt',
      icon: BookOpenCheck,
      accent: 'bg-sky-50 text-sky-700 border-sky-200',
      onClick: () => onNavigate('study-hub', 'doubts'),
    },
    {
      label: 'Create Poll',
      icon: BarChart3,
      accent: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      onClick: () => onOpenComposer({ category: 'Campus Life', withPoll: true }),
    },
    {
      label: 'Confess Anonymously',
      icon: VenetianMask,
      accent: 'bg-violet-50 text-violet-700 border-violet-200',
      onClick: () => onOpenComposer({ category: 'Confessions', anonymous: true }),
    },
    {
      label: 'Find a Team',
      icon: Users,
      accent: 'bg-amber-50 text-amber-700 border-amber-200',
      onClick: () => onNavigate('utilities', 'team'),
    },
    {
      label: 'Lost & Found',
      icon: Search,
      accent: 'bg-rose-50 text-rose-700 border-rose-200',
      onClick: () => onNavigate('utilities', 'lost-found'),
    },
  ];

  return (
    <div className="space-y-5">
      {/* Welcome Banner */}
      <section className="relative overflow-hidden rounded-2xl border border-[#E4E4EA] bg-white p-5 sm:p-6">
        <div className="absolute right-0 top-0 h-32 w-48 bg-gradient-to-bl from-indigo-100/60 via-violet-50/40 to-transparent pointer-events-none" />
        <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            {user.defaultAnonymous ? (
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-slate-900 text-indigo-200 shadow-xs">
                <VenetianMask className="h-6 w-6" />
              </div>
            ) : (
              <div
                className={cn(
                  'flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl font-display text-base font-bold shadow-xs',
                  user.avatarColor
                )}
              >
                {user.initials}
              </div>
            )}
            <div>
              <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#17171B]">
                Hey, welcome back, {user.name.split(' ')[0]} 👋
              </h1>
              <p className="text-sm text-[#525260] mt-0.5">
                Your campus is buzzing today.{' '}
                <span className="font-medium text-indigo-600">
                  {user.defaultAnonymous
                    ? 'Posting in Anonymous Mode by default.'
                    : 'Ready to connect, share, or study.'}
                </span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onOpenComposer()}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 transition"
          >
            <Sparkles className="h-4 w-4" />
            Create Post
          </button>
        </div>

        {/* Quick Actions Grid */}
        <div className="relative mt-5 grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          {quickActions.map((qa) => {
            const Icon = qa.icon;
            return (
              <button
                key={qa.label}
                type="button"
                onClick={qa.onClick}
                className="flex items-center gap-2.5 rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3 py-2.5 text-left hover:border-indigo-300 hover:bg-white transition group"
              >
                <span
                  className={cn(
                    'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border',
                    qa.accent
                  )}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <span className="text-xs font-semibold text-[#17171B] group-hover:text-indigo-700 transition">
                  {qa.label}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Feed Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 rounded-xl border border-[#E4E4EA] bg-white p-1">
          {[
            { id: 'all' as const, label: 'Campus Pulse' },
            { id: 'for-you' as const, label: 'Personalized Feed' },
            { id: 'anonymous' as const, label: 'Anonymous Voices' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFeedMode(tab.id)}
              className={cn(
                'rounded-lg px-3 py-1.5 text-xs font-semibold transition',
                feedMode === tab.id
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-[#525260] hover:text-[#17171B]'
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => onNavigate('community')}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:underline"
        >
          <Compass className="h-3.5 w-3.5" />
          Explore Campus Community
        </button>
      </div>

      {/* Main Activity Feed */}
      <div className="space-y-4">
        {filteredPosts.length === 0 ? (
          <div className="rounded-2xl border border-[#E4E4EA] bg-white p-8 text-center">
            <p className="text-sm font-semibold text-[#17171B]">
              No posts match this feed filter yet.
            </p>
            <p className="mt-1 text-xs text-[#7E7E8F]">
              Customize your interests in Settings or switch back to Campus Pulse.
            </p>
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
