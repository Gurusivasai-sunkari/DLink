import React, { useState } from 'react';
import {
  BarChart3,
  CornerDownLeft,
  Flag,
  MessageSquare,
  MessageSquarePlus,
  Paperclip,
  Search,
  Send,
  Sparkles,
  Users,
  VenetianMask,
} from 'lucide-react';
import type {
  Community,
  CommunityMessage,
  CommunityPost,
  ModerationStatus,
  PostCategory,
  PublicAuthor,
  UserProfile,
} from '../../types';
import { isAdminRole } from '../auth/roleAccess';
import { CATEGORY_LABELS, PostCard } from '../../components/PostCard';
import { AnonymousModeToggle } from '../anonymous-system/IdentityBadge';
import { cn } from '../../utils/cn';

type CommunityViewTab = 'feed' | 'chats';
type FeedFilterTab = 'all' | PostCategory;

interface CampusCommunityPageProps {
  user: UserProfile;
  posts: CommunityPost[];
  communities: Community[];
  messages: CommunityMessage[];
  onToggleJoinCommunity: (communityId: string) => void;
  onSendCommunityMessage: (
    communityId: string,
    text: string,
    isAnonymous: boolean,
    replyTo?: CommunityMessage['replyTo'],
    fileName?: string
  ) => void;
  onReactCommunityMessage: (messageId: string, emoji: string) => void;
  onReportCommunityMessage: (message: CommunityMessage) => void;
  onAdminModeratePost?: (postId: string, status: ModerationStatus) => void;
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
  communities,
  messages,
  onToggleJoinCommunity,
  onSendCommunityMessage,
  onReactCommunityMessage,
  onReportCommunityMessage,
  onAdminModeratePost,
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
  const [viewMode, setViewMode] = useState<CommunityViewTab>('feed');
  const [feedFilter, setFeedFilter] = useState<FeedFilterTab>('all');
  const [localQuery, setLocalQuery] = useState('');
  const [selectedCommId, setSelectedCommId] = useState<string>(
    communities[0]?.id ?? 'comm-cs'
  );
  const [chatText, setChatText] = useState('');
  const [chatAnon, setChatAnon] = useState(user.defaultAnonymous);
  const [replyTarget, setReplyTarget] = useState<CommunityMessage['replyTo'] | undefined>(
    undefined
  );
  const [attachedFile, setAttachedFile] = useState('');

  const isAdmin = isAdminRole(user.role);

  const filteredPosts = posts
    .filter((p) => (isAdmin ? p.moderationStatus !== 'removed' : p.moderationStatus === 'published'))
    .filter((p) => (feedFilter === 'all' ? true : p.category === feedFilter))
    .filter((p) => {
      const q = localQuery.trim().toLowerCase();
      if (!q) return true;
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
    .sort((a, b) => b.createdAtMs - a.createdAtMs);

  const activeCommunity =
    communities.find((c) => c.id === selectedCommId) ?? communities[0];
  const activeMessages = messages.filter(
    (m) =>
      m.communityId === activeCommunity?.id &&
      (isAdmin ? m.moderationStatus !== 'removed' : m.moderationStatus === 'published')
  );

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatText.trim() || !activeCommunity) return;
    onSendCommunityMessage(
      activeCommunity.id,
      chatText.trim(),
      chatAnon,
      replyTarget,
      attachedFile.trim() || undefined
    );
    setChatText('');
    setReplyTarget(undefined);
    setAttachedFile('');
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EFF6FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#1E3A8A] border border-[#BFDBFE]">
              <Users className="h-3.5 w-3.5" /> Communities & Campus Feed
            </span>
            <h1 className="mt-1.5 font-display text-xl sm:text-2xl font-bold text-[#0F172A]">
              Campus Discussions & Group Channels
            </h1>
            <p className="text-xs sm:text-sm text-[#475569] mt-0.5">
              Join department, hostel, club, and interest groups—or post campus-wide voices publicly or anonymously.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onOpenComposer({ category: 'confession', anonymous: true })}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F172A] px-3.5 py-2 text-xs font-semibold text-blue-100 hover:bg-slate-800 transition"
            >
              <VenetianMask className="h-3.5 w-3.5" />
              Confess Anonymously
            </button>
            <button
              type="button"
              onClick={() => onOpenComposer({ category: 'campus_voice' })}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E3A8A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF] transition"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              New Post
            </button>
          </div>
        </div>

        {/* Mode Switcher: Campus Feed vs Group Chats */}
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#F1F5F9] pt-4">
          <button
            type="button"
            onClick={() => setViewMode('feed')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition',
              viewMode === 'feed'
                ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:bg-white'
            )}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Campus Feed
          </button>
          <button
            type="button"
            onClick={() => setViewMode('chats')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition',
              viewMode === 'chats'
                ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:bg-white'
            )}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            Group Channels ({communities.length})
          </button>
        </div>
      </section>

      {viewMode === 'feed' ? (
        <>
          {/* Communities Directory Strip */}
          <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-sm font-bold text-[#0F172A]">
                Campus Communities
              </h2>
              <button
                type="button"
                onClick={() => setViewMode('chats')}
                className="text-xs font-semibold text-[#1E3A8A] hover:underline"
              >
                Open Group Chat →
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {communities.map((comm) => (
                <div
                  key={comm.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-white border border-[#E2E8F0] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[#475569]">
                        {comm.category}
                      </span>
                      <span className="text-[11px] text-[#64748B]">
                        {comm.memberCount} members
                      </span>
                    </div>
                    <p className="mt-1 truncate text-xs font-bold text-[#0F172A]">
                      {comm.name}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleJoinCommunity(comm.id)}
                    className={cn(
                      'shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold transition',
                      comm.isJoined
                        ? 'bg-[#EFF6FF] text-[#1E3A8A] border border-[#BFDBFE]'
                        : 'bg-[#1E3A8A] text-white hover:bg-[#1E40AF]'
                    )}
                  >
                    {comm.isJoined ? 'Joined' : 'Join'}
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* Feed Category Filter + Search */}
          <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4 space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'all' as const, label: 'All Posts' },
                  { id: 'campus_voice' as const, label: 'Campus Voice' },
                  { id: 'opinion' as const, label: 'Opinions' },
                  { id: 'confession' as const, label: 'Confessions' },
                  { id: 'experience' as const, label: 'Experiences' },
                  { id: 'poll' as const, label: 'Polls' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFeedFilter(tab.id)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition',
                    feedFilter === tab.id
                      ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                      : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:bg-white'
                  )}
                >
                  {tab.id === 'poll' && <BarChart3 className="h-3.5 w-3.5" />}
                  {tab.id === 'confession' && <VenetianMask className="h-3.5 w-3.5" />}
                  {tab.label}
                </button>
              ))}
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#64748B]" />
              <input
                type="search"
                value={localQuery}
                onChange={(e) => setLocalQuery(e.target.value)}
                placeholder="Search discussions, tags, or topics..."
                className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] py-2 pl-9 pr-3 text-xs focus:border-[#1E3A8A] focus:bg-white focus:outline-none"
              />
            </div>
          </section>

          {/* Feed Cards */}
          <div className="space-y-4">
            {filteredPosts.length === 0 ? (
              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-8 text-center">
                <p className="text-sm font-semibold text-[#0F172A]">
                  No posts found in {feedFilter === 'all' ? 'this feed' : CATEGORY_LABELS[feedFilter]}.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setFeedFilter('all');
                    setLocalQuery('');
                  }}
                  className="mt-3 rounded-xl bg-[#EFF6FF] px-4 py-2 text-xs font-semibold text-[#1E3A8A]"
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
        </>
      ) : (
        /* GROUP CHANNELS VIEW (Strictly Group Chat Only — No 1:1 DMs) */
        <section className="rounded-2xl border border-[#E2E8F0] bg-white overflow-hidden grid grid-cols-1 md:grid-cols-3">
          {/* Channel List */}
          <div className="border-b md:border-b-0 md:border-r border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-1.5">
            <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              Group Channels Only
            </p>
            {communities.map((comm) => (
              <button
                key={comm.id}
                type="button"
                onClick={() => setSelectedCommId(comm.id)}
                className={cn(
                  'w-full rounded-xl border p-3 text-left transition',
                  activeCommunity?.id === comm.id
                    ? 'border-[#BFDBFE] bg-[#EFF6FF]'
                    : 'border-transparent hover:bg-white'
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#0F172A] truncate">
                    {comm.name}
                  </span>
                  <span className="text-[10px] font-semibold uppercase text-[#64748B]">
                    {comm.category}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-[#64748B] line-clamp-1">
                  {comm.description}
                </p>
              </button>
            ))}
          </div>

          {/* Active Group Chat Thread */}
          <div className="md:col-span-2 flex flex-col justify-between min-h-[420px]">
            {activeCommunity && (
              <>
                <div className="border-b border-[#E2E8F0] px-4 py-3 flex items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-sm font-bold text-[#0F172A]">
                      {activeCommunity.name}
                    </h2>
                    <p className="text-[11px] text-[#64748B]">
                      {activeCommunity.memberCount} members • Public campus group channel
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleJoinCommunity(activeCommunity.id)}
                    className={cn(
                      'rounded-lg px-3 py-1.5 text-xs font-semibold transition',
                      activeCommunity.isJoined
                        ? 'bg-[#EFF6FF] text-[#1E3A8A]'
                        : 'bg-[#1E3A8A] text-white'
                    )}
                  >
                    {activeCommunity.isJoined ? 'Joined' : 'Join Channel'}
                  </button>
                </div>

                <div className="flex-1 space-y-3 overflow-y-auto p-4 max-h-[380px]">
                  {activeMessages.length === 0 ? (
                    <p className="text-center text-xs text-[#64748B] py-10">
                      No messages in this channel yet. Say hello to your peers!
                    </p>
                  ) : (
                    activeMessages.map((msg) => (
                      <div
                        key={msg.id}
                        className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={cn(
                                'flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-bold',
                                msg.isAnonymous
                                  ? 'bg-[#0F172A] text-blue-200'
                                  : msg.author.avatarColor
                              )}
                            >
                              {msg.isAnonymous ? '?' : msg.author.initials}
                            </span>
                            <div>
                              <p className="text-xs font-semibold text-[#0F172A]">
                                {msg.isAnonymous ? 'Anonymous Student' : msg.author.displayName}
                              </p>
                              <p className="text-[10px] text-[#64748B]">{msg.timestamp}</p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setReplyTarget({
                                  id: msg.id,
                                  authorLabel: msg.isAnonymous
                                    ? 'Anonymous Student'
                                    : msg.author.displayName,
                                  text: msg.text.slice(0, 60),
                                })
                              }
                              className="rounded p-1 text-[#64748B] hover:text-[#1E3A8A]"
                              title="Reply"
                            >
                              <CornerDownLeft className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onReportCommunityMessage(msg)}
                              className="rounded p-1 text-[#64748B] hover:text-rose-600"
                              title="Report message"
                            >
                              <Flag className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {msg.replyTo && (
                          <div className="rounded-lg border-l-2 border-[#1E3A8A] bg-white px-2.5 py-1.5 text-[11px] text-[#475569]">
                            <span className="font-semibold text-[#0F172A]">
                              Replying to {msg.replyTo.authorLabel}:
                            </span>{' '}
                            {msg.replyTo.text}
                          </div>
                        )}

                        <p className="text-xs sm:text-sm text-[#0F172A]">{msg.text}</p>

                        {msg.fileName && (
                          <div className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1 text-[11px] font-medium text-[#1E3A8A]">
                            <Paperclip className="h-3 w-3" /> {msg.fileName}
                          </div>
                        )}

                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {['👍', '🔥', '❤️'].map((emoji) => (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() => onReactCommunityMessage(msg.id, emoji)}
                              className="rounded-full border border-[#E2E8F0] bg-white px-2 py-0.5 text-[11px] hover:border-[#1E3A8A]"
                            >
                              {emoji} {msg.reactions[emoji] ?? 0}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <form
                  onSubmit={handleChatSubmit}
                  className="border-t border-[#E2E8F0] p-3 space-y-2 bg-white"
                >
                  <AnonymousModeToggle
                    isAnonymous={chatAnon}
                    onChange={setChatAnon}
                    label="Chat as"
                    compact
                  />
                  {replyTarget && (
                    <div className="flex items-center justify-between rounded-lg bg-[#EFF6FF] px-2.5 py-1 text-[11px] text-[#1E3A8A]">
                      <span>Replying to {replyTarget.authorLabel}</span>
                      <button
                        type="button"
                        onClick={() => setReplyTarget(undefined)}
                        className="font-semibold hover:underline"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={chatText}
                      onChange={(e) => setChatText(e.target.value)}
                      placeholder={`Message ${activeCommunity.name}...`}
                      className="flex-1 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs focus:border-[#1E3A8A] focus:bg-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setAttachedFile('Lecture_Notes_Summary.pdf')}
                      title="Attach sample study file"
                      className="rounded-xl border border-[#E2E8F0] px-2.5 py-2 text-[#475569] hover:bg-slate-50"
                    >
                      <Paperclip className="h-4 w-4" />
                    </button>
                    <button
                      type="submit"
                      disabled={!chatText.trim()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E3A8A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-40"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Send
                    </button>
                  </div>
                  {attachedFile && (
                    <p className="text-[11px] text-[#1E3A8A] font-medium">
                      Attached: {attachedFile}
                    </p>
                  )}
                </form>
              </>
            )}
          </div>
        </section>
      )}
    </div>
  );
};
