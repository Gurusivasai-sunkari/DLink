import React, { useState } from 'react';
import {
  ArrowLeft,
  CornerDownLeft,
  FileText,
  Flag,
  ImagePlus,
  MessageSquare,
  MoreVertical,
  Paperclip,
  Plus,
  Search,
  Send,
  Users,
} from 'lucide-react';
import type {
  Community,
  CommunityMessage,
  CommunityPost,
  ModerationStatus,
  PostCategory,
  PublicAuthor,
  UserProfile,
} from '../types';
import { isAdminRole } from '../features/auth/roleAccess';
import { PostCard } from '../components/PostCard';
import { IdentitySelectorPill } from '../features/anonymous-system/IdentityBadge';
import { cn } from '../utils/cn';

type DirectoryFilter = 'all' | Community['category'];
type DetailTab = 'posts' | 'chat';

const DIRECTORY_PILLS: { id: DirectoryFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'department', label: 'Departments' },
  { id: 'hostel', label: 'Hostels' },
  { id: 'club', label: 'Clubs' },
  { id: 'interest', label: 'Interests' },
];

const CATEGORY_TAG_LABEL: Record<Community['category'], string> = {
  department: 'Department',
  hostel: 'Hostel',
  club: 'Club',
  interest: 'Interest',
};

const QUICK_EMOJIS = ['👍', '🔥', '❤️', '😂'];

interface CommunitiesPageProps {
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
    fileName?: string,
    imageUrl?: string
  ) => void;
  onReactCommunityMessage: (messageId: string, emoji: string) => void;
  onReportCommunityMessage: (message: CommunityMessage) => void;
  onAdminModeratePost?: (postId: string, status: ModerationStatus) => void;
  onOpenComposer: (opts?: {
    category?: PostCategory;
    anonymous?: boolean;
    withPoll?: boolean;
    communityId?: string;
    communityName?: string;
  }) => void;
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

export const CommunitiesPage: React.FC<CommunitiesPageProps> = ({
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
  const [dirFilter, setDirFilter] = useState<DirectoryFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCommunityId, setActiveCommunityId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('posts');

  // Group chat composer state
  const [chatText, setChatText] = useState('');
  const [chatAnon, setChatAnon] = useState(user.defaultAnonymous);
  const [replyTarget, setReplyTarget] = useState<CommunityMessage['replyTo'] | undefined>(
    undefined
  );
  const [attachedFile, setAttachedFile] = useState('');
  const [attachedImage, setAttachedImage] = useState('');
  const [openMenuMsgId, setOpenMenuMsgId] = useState<string | null>(null);

  const isAdmin = isAdminRole(user.role);

  const activeCommunity = activeCommunityId
    ? communities.find((c) => c.id === activeCommunityId) ?? null
    : null;

  const filteredDirectory = communities
    .filter((c) => (dirFilter === 'all' ? true : c.category === dirFilter))
    .filter((c) => {
      const q = searchQuery.trim().toLowerCase();
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q)
      );
    });

  // Detail view: Community Posts & Group Chat
  if (activeCommunity) {
    const communityPosts = posts
      .filter((p) => p.communityId === activeCommunity.id)
      .filter((p) =>
        isAdmin ? p.moderationStatus !== 'removed' : p.moderationStatus === 'published'
      )
      .sort((a, b) => b.createdAtMs - a.createdAtMs);

    // Auto-hide messages with >= 2 reports or non-published status for regular students
    const communityMessages = messages.filter((m) => {
      if (m.communityId !== activeCommunity.id) return false;
      if (isAdmin) return m.moderationStatus !== 'removed';
      return m.moderationStatus === 'published' && m.reportedBy.length < 2;
    });

    const handleSendChat = (e: React.FormEvent) => {
      e.preventDefault();
      if (!chatText.trim() && !attachedFile && !attachedImage) return;
      onSendCommunityMessage(
        activeCommunity.id,
        chatText.trim() || (attachedFile ? `Shared ${attachedFile}` : 'Shared an image'),
        chatAnon,
        replyTarget,
        attachedFile || undefined,
        attachedImage || undefined
      );
      setChatText('');
      setReplyTarget(undefined);
      setAttachedFile('');
      setAttachedImage('');
    };

    return (
      <div className="space-y-4">
        {/* Sticky Sub-Header */}
        <div className="sticky top-14 z-20 -mx-4 border-b border-slate-200/80 bg-white/90 backdrop-blur-md px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => {
                  setActiveCommunityId(null);
                  setOpenMenuMsgId(null);
                }}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-200/80 bg-white text-[#475569] hover:text-[#0F172A] transition"
                aria-label="Back to Communities"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                <h1 className="truncate font-display text-sm sm:text-base font-bold tracking-tight text-[#0F172A]">
                  {activeCommunity.name}
                </h1>
                <p className="text-[11px] text-[#64748B]">
                  {CATEGORY_TAG_LABEL[activeCommunity.category]} •{' '}
                  {activeCommunity.memberCount} members
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onToggleJoinCommunity(activeCommunity.id)}
              className={cn(
                'shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition',
                activeCommunity.isJoined
                  ? 'border border-blue-200 bg-[#EFF6FF] text-[#1E3A8A]'
                  : 'bg-[#1E3A8A] text-white hover:bg-[#1E40AF]'
              )}
            >
              {activeCommunity.isJoined ? 'Joined' : 'Join'}
            </button>
          </div>

          {/* Two Clean Tabs: Posts & Group Chat */}
          <div className="mt-3 grid grid-cols-2 gap-1.5 rounded-xl border border-slate-200/80 bg-[#F8FAFC] p-1">
            <button
              type="button"
              onClick={() => setDetailTab('posts')}
              className={cn(
                'rounded-lg py-1.5 text-xs font-semibold transition',
                detailTab === 'posts'
                  ? 'bg-white text-[#1E3A8A] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              )}
            >
              Posts ({communityPosts.length})
            </button>
            <button
              type="button"
              onClick={() => setDetailTab('chat')}
              className={cn(
                'inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition',
                detailTab === 'chat'
                  ? 'bg-white text-[#1E3A8A] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              )}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Group Chat ({communityMessages.length})
            </button>
          </div>
        </div>

        {/* Community Posts Tab */}
        {detailTab === 'posts' && (
          <div className="space-y-4">
            <button
              type="button"
              onClick={() =>
                onOpenComposer({
                  category: 'campus_voice',
                  communityId: activeCommunity.id,
                  communityName: activeCommunity.name,
                })
              }
              disabled={user.isSuspended}
              className="flex w-full items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 text-left shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:border-slate-300 transition group"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span
                  className={cn(
                    'flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-display text-[11px] font-bold',
                    user.avatarColor
                  )}
                >
                  {user.initials}
                </span>
                <span className="truncate text-xs sm:text-sm text-[#64748B] group-hover:text-[#0F172A]">
                  Post in {activeCommunity.name}...
                </span>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#1E3A8A] px-3 py-1.5 text-xs font-semibold text-white">
                <Plus className="h-3.5 w-3.5" /> Post
              </span>
            </button>

            {communityPosts.length === 0 ? (
              <div className="rounded-2xl border border-slate-200/80 bg-white p-8 text-center shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
                <p className="text-sm font-semibold text-[#0F172A]">
                  No posts in {activeCommunity.name} yet.
                </p>
                <p className="mt-1 text-xs text-[#64748B]">
                  Start a discussion or switch to Group Chat to message members live.
                </p>
              </div>
            ) : (
              communityPosts.map((post) => (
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
        )}

        {/* Group Chat Tab (Strictly Group Messaging — No 1:1 DMs) */}
        {detailTab === 'chat' && (
          <div className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-hidden flex flex-col">
            <div className="border-b border-slate-100 bg-[#F8FAFC] px-4 py-2.5 flex items-center justify-between text-[11px] text-[#64748B]">
              <span>Group Channel • Public & anonymous campus peers</span>
              <span className="font-medium text-[#1E3A8A]">No 1:1 DMs</span>
            </div>

            {/* Messages Stream */}
            <div className="space-y-3 p-4 max-h-[58vh] overflow-y-auto">
              {communityMessages.length === 0 ? (
                <p className="py-10 text-center text-xs text-[#64748B]">
                  No group messages yet. Say hello to {activeCommunity.name}!
                </p>
              ) : (
                communityMessages.map((msg) => {
                  const isMine = msg.author.id === user.id && !msg.isAnonymous;
                  const alreadyReported = msg.reportedBy.includes(user.id);

                  return (
                    <div
                      key={msg.id}
                      className={cn(
                        'flex gap-2.5',
                        isMine ? 'flex-row-reverse' : 'flex-row'
                      )}
                    >
                      <span
                        className={cn(
                          'flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-bold mt-0.5',
                          msg.isAnonymous
                            ? 'bg-slate-900 text-blue-100'
                            : msg.author.avatarColor
                        )}
                      >
                        {msg.isAnonymous ? '?' : msg.author.initials}
                      </span>

                      <div
                        className={cn(
                          'max-w-[82%] rounded-2xl border p-3 space-y-2',
                          isMine
                            ? 'border-blue-200/80 bg-[#EFF6FF]/75'
                            : 'border-slate-200/80 bg-[#F8FAFC]'
                        )}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="truncate text-xs font-semibold text-[#0F172A]">
                              {msg.isAnonymous ? 'Anonymous Student' : msg.author.displayName}
                            </span>
                            <span className="text-[10px] text-[#64748B] shrink-0">
                              {msg.timestamp}
                            </span>
                          </div>

                          <div className="flex items-center gap-0.5 relative shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setReplyTarget({
                                  id: msg.id,
                                  authorLabel: msg.isAnonymous
                                    ? 'Anonymous Student'
                                    : msg.author.displayName,
                                  text: msg.text.slice(0, 70),
                                })
                              }
                              className="rounded-lg p-1 text-[#64748B] hover:bg-white hover:text-[#1E3A8A] transition"
                              title="Reply to message"
                              aria-label="Reply to message"
                            >
                              <CornerDownLeft className="h-3.5 w-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                setOpenMenuMsgId(openMenuMsgId === msg.id ? null : msg.id)
                              }
                              className="rounded-lg p-1 text-[#64748B] hover:bg-white hover:text-[#0F172A] transition"
                              title="Message options"
                              aria-label="Message options"
                            >
                              <MoreVertical className="h-3.5 w-3.5" />
                            </button>

                            {openMenuMsgId === msg.id && (
                              <div
                                className="absolute right-0 top-7 w-40 rounded-xl border border-slate-200/80 bg-white p-1 shadow-lg z-20"
                                onMouseLeave={() => setOpenMenuMsgId(null)}
                              >
                                <button
                                  type="button"
                                  disabled={alreadyReported}
                                  onClick={() => {
                                    setOpenMenuMsgId(null);
                                    onReportCommunityMessage(msg);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                  <Flag className="h-3.5 w-3.5" />
                                  {alreadyReported ? 'Reported' : 'Report Message'}
                                </button>
                              </div>
                            )}
                          </div>
                        </div>

                        {msg.replyTo && (
                          <div className="rounded-xl border-l-2 border-[#1E3A8A] bg-white px-2.5 py-1.5 text-[11px] text-[#475569]">
                            <span className="font-semibold text-[#0F172A]">
                              {msg.replyTo.authorLabel}:
                            </span>{' '}
                            {msg.replyTo.text}
                          </div>
                        )}

                        <p className="text-xs sm:text-sm leading-relaxed text-[#0F172A]">
                          {msg.text}
                        </p>

                        {msg.imageUrl && (
                          <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
                            <img
                              src={msg.imageUrl}
                              alt="Chat attachment"
                              className="max-h-48 w-full object-cover"
                            />
                          </div>
                        )}

                        {msg.fileName && (
                          <div className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-white px-3 py-2 text-xs">
                            <FileText className="h-4 w-4 text-[#1E3A8A] shrink-0" />
                            <span className="truncate font-medium text-[#0F172A]">
                              {msg.fileName}
                            </span>
                          </div>
                        )}

                        {/* Quick Emoji Reaction Pills */}
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {QUICK_EMOJIS.map((emoji) => {
                            const count = msg.reactions[emoji] ?? 0;
                            return (
                              <button
                                key={emoji}
                                type="button"
                                onClick={() => onReactCommunityMessage(msg.id, emoji)}
                                className={cn(
                                  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] transition',
                                  count > 0
                                    ? 'border-blue-200 bg-white font-semibold text-[#1E3A8A]'
                                    : 'border-slate-200/80 bg-white/70 text-[#64748B] hover:border-slate-300'
                                )}
                              >
                                <span>{emoji}</span>
                                {count > 0 && <span>{count}</span>}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Chat Composer */}
            <form
              onSubmit={handleSendChat}
              className="border-t border-slate-200/80 bg-white p-3.5 space-y-2.5"
            >
              {replyTarget && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-blue-200/80 bg-[#EFF6FF] px-3 py-1.5 text-[11px] text-[#1E3A8A]">
                  <span className="truncate">
                    Replying to <strong>{replyTarget.authorLabel}</strong>: {replyTarget.text}
                  </span>
                  <button
                    type="button"
                    onClick={() => setReplyTarget(undefined)}
                    className="font-semibold hover:underline shrink-0"
                  >
                    Cancel
                  </button>
                </div>
              )}

              {(attachedFile || attachedImage) && (
                <div className="flex flex-wrap gap-2 text-[11px]">
                  {attachedFile && (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-[#F8FAFC] px-2.5 py-1 font-medium text-[#0F172A]">
                      <Paperclip className="h-3 w-3 text-[#1E3A8A]" />
                      {attachedFile}
                      <button
                        type="button"
                        onClick={() => setAttachedFile('')}
                        className="text-rose-600 font-bold ml-1"
                      >
                        ×
                      </button>
                    </span>
                  )}
                  {attachedImage && (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-[#F8FAFC] px-2.5 py-1 font-medium text-[#0F172A]">
                      <ImagePlus className="h-3 w-3 text-[#1E3A8A]" />
                      Campus photo attached
                      <button
                        type="button"
                        onClick={() => setAttachedImage('')}
                        className="text-rose-600 font-bold ml-1"
                      >
                        ×
                      </button>
                    </span>
                  )}
                </div>
              )}

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={chatText}
                  onChange={(e) => setChatText(e.target.value)}
                  placeholder={`Message ${activeCommunity.name}...`}
                  className="flex-1 rounded-xl border border-slate-200/80 bg-[#F8FAFC] px-3.5 py-2 text-xs text-[#0F172A] placeholder:text-[#64748B] focus:border-[#1E3A8A] focus:bg-white focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() =>
                    setAttachedImage(
                      'https://images.unsplash.com/photo-1522202176988-66273c2fd55f?auto=format&fit=crop&w=900&q=80'
                    )
                  }
                  className="rounded-xl border border-slate-200/80 p-2 text-[#64748B] hover:bg-slate-50 hover:text-[#1E3A8A]"
                  title="Attach campus photo"
                >
                  <ImagePlus className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setAttachedFile('Semester_Study_Schedule.pdf')}
                  className="rounded-xl border border-slate-200/80 p-2 text-[#64748B] hover:bg-slate-50 hover:text-[#1E3A8A]"
                  title="Attach study file"
                >
                  <Paperclip className="h-4 w-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <IdentitySelectorPill
                  displayName={user.displayName}
                  isAnonymous={chatAnon}
                  onChange={setChatAnon}
                />
                <button
                  type="submit"
                  disabled={!chatText.trim() && !attachedFile && !attachedImage}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#1E3A8A] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-40 transition"
                >
                  <Send className="h-3.5 w-3.5" />
                  Send
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    );
  }

  // Community Directory View
  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-3.5">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight text-[#0F172A]">
            Campus Communities
          </h1>
          <p className="text-xs text-[#64748B] mt-0.5">
            Departments, hostels, clubs, and shared interests—tap any community to view posts or group chat.
          </p>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#64748B]" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search communities..."
            className="w-full rounded-xl border border-slate-200/80 bg-[#F8FAFC] py-2 pl-10 pr-3.5 text-xs text-[#0F172A] placeholder:text-[#64748B] focus:border-[#1E3A8A] focus:bg-white focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          {DIRECTORY_PILLS.map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setDirFilter(pill.id)}
              className={cn(
                'rounded-full border px-3 py-1 text-xs font-medium transition',
                dirFilter === pill.id
                  ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                  : 'border-slate-200/80 bg-[#F8FAFC] text-[#64748B] hover:text-[#0F172A]'
              )}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </section>

      <div className="space-y-3">
        {filteredDirectory.length === 0 ? (
          <div className="rounded-2xl border border-slate-200/80 bg-white p-8 text-center shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
            <p className="text-sm font-semibold text-[#0F172A]">
              No matching communities found.
            </p>
          </div>
        ) : (
          filteredDirectory.map((comm) => (
            <div
              key={comm.id}
              onClick={() => {
                setActiveCommunityId(comm.id);
                setDetailTab('posts');
              }}
              className="cursor-pointer rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:border-slate-300 transition flex items-start justify-between gap-4"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-[#EFF6FF] border border-blue-200/80 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#1E3A8A]">
                    {CATEGORY_TAG_LABEL[comm.category]}
                  </span>
                  <span className="inline-flex items-center gap-1 text-xs text-[#64748B]">
                    <Users className="h-3.5 w-3.5" />
                    {comm.memberCount} members
                  </span>
                </div>
                <h2 className="mt-2 font-display text-base font-bold tracking-tight text-[#0F172A]">
                  {comm.name}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[#64748B]">
                  {comm.description}
                </p>
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleJoinCommunity(comm.id);
                }}
                className={cn(
                  'shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition',
                  comm.isJoined
                    ? 'border border-blue-200 bg-[#EFF6FF] text-[#1E3A8A]'
                    : 'bg-[#1E3A8A] text-white hover:bg-[#1E40AF]'
                )}
              >
                {comm.isJoined ? 'Joined' : 'Join'}
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
