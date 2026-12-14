import React, { useState } from 'react';
import {
  ArrowLeft,
  CornerDownLeft,
  FileText,
  Flag,
  ImagePlus,
  Info,
  Megaphone,
  MessageSquare,
  MoreVertical,
  Paperclip,
  Plus,
  Send,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type {
  Community,
  CommunityMessage,
  CommunityPost,
  ModerationStatus,
  PostCategory,
  PublicAuthor,
  ReactionType,
  UserProfile,
} from '../types';
import { isAdminRole } from '../features/auth/roleAccess';
import { PostCard } from '../components/PostCard';
import { apiClient, isBackendConfigured } from '../services/api';
import { authStorage } from '../features/auth/mockAuth';
import { IdentitySelectorPill } from '../features/anonymous-system/IdentityBadge';
import BouncingDotTabs from '../components/ui/BouncingDotTabs';
import { GooeyLeaveConfirm } from '../components/ui/GooeyLeaveConfirm';
import { cn } from '../utils/cn';

type DirectoryFilter = 'joined' | Community['category'];
type DetailTab = 'posts' | 'announcements' | 'chat' | 'about' | 'members';

const DIRECTORY_PILLS: { id: DirectoryFilter; label: string }[] = [
  { id: 'joined', label: 'Joined' },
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
  searchQuery?: string;
  posts: CommunityPost[];
  communities: Community[];
  messages: CommunityMessage[];
  onToggleJoinCommunity: (communityId: string) => void;
  onJoinCommunity?: (communityId: string) => void;
  onLeaveCommunity?: (communityId: string) => Promise<void> | void;
  onCreateCommunity: (comm: Community) => void;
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
  onDeleteCommunityMessage?: (messageId: string) => void;
  onAdminModeratePost?: (postId: string, status: ModerationStatus) => void;
  onOpenComposer: (opts?: {
    category?: PostCategory;
    anonymous?: boolean;
    withPoll?: boolean;
    communityId?: string;
    communityName?: string;
  }) => void;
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

export const CommunitiesPage: React.FC<CommunitiesPageProps> = ({
  user,
  searchQuery = '',
  posts,
  communities,
  messages,
  onToggleJoinCommunity,
  onJoinCommunity,
  onLeaveCommunity,
  onSendCommunityMessage,
  onReactCommunityMessage,
  onReportCommunityMessage,
  onDeleteCommunityMessage,
  onAdminModeratePost,
  onOpenComposer,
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
  const [dirFilter, setDirFilter] = useState<DirectoryFilter>('joined');
  const [activeCommunityId, setActiveCommunityId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('posts');
  const [detailData, setDetailData] = useState<Community | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Group chat composer state
  const [chatText, setChatText] = useState('');
  const [chatAnon, setChatAnon] = useState(user.defaultAnonymous);
  const [replyTarget, setReplyTarget] = useState<CommunityMessage['replyTo'] | undefined>(
    undefined
  );
  const [attachedFile, setAttachedFile] = useState('');
  const [attachedImage, setAttachedImage] = useState('');
  const [chatUploadError, setChatUploadError] = useState<string | null>(null);
  const [openMenuMsgId, setOpenMenuMsgId] = useState<string | null>(null);

  const isStaff = isAdminRole(user.role);

  const baseActiveCommunity = activeCommunityId
    ? communities.find((c) => c.id === activeCommunityId) ?? null
    : null;
  const activeCommunity =
    detailData && baseActiveCommunity && detailData.id === baseActiveCommunity.id
      ? { ...baseActiveCommunity, ...detailData }
      : baseActiveCommunity;

  const openCommunityDetail = (comm: Community) => {
    setActiveCommunityId(comm.id);
    setDetailTab('posts');
    setDetailError(null);
    setDetailData(null);
    if (isBackendConfigured() && authStorage.getToken()) {
      apiClient
        .getCommunity(comm.id)
        .then((res) => setDetailData(res.community))
        .catch((err) => {
          setDetailError(
            err instanceof Error ? err.message : 'Unable to load community details.'
          );
        });
    }
  };

  const handleJoinAction = (comm: Community) => {
    if (comm.membershipStatus === 'PENDING' || comm.isJoined) return;
    if (onJoinCommunity) {
      onJoinCommunity(comm.id);
    } else {
      onToggleJoinCommunity(comm.id);
    }
  };

  const filteredDirectory = communities
    .filter((c) => {
      if (dirFilter === 'joined') return c.isJoined;
      return c.category === dirFilter;
    })
    .filter((c) => {
      const q = searchQuery.trim().toLowerCase();
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q) ||
        CATEGORY_TAG_LABEL[c.category].toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      if (dirFilter === 'joined') return a.name.localeCompare(b.name);
      if (b.memberCount !== a.memberCount) return b.memberCount - a.memberCount;
      return a.name.localeCompare(b.name);
    });

  // Dedicated Community Page View
  if (activeCommunity) {
    const communityPosts = posts
      .filter((p) => p.communityId === activeCommunity.id)
      .filter((p) =>
        isStaff ? p.moderationStatus !== 'removed' : p.moderationStatus === 'published'
      )
      .sort((a, b) => b.createdAtMs - a.createdAtMs);

    const announcementPosts = communityPosts.filter((p) => p.isAnnouncement);

    const communityMessages = messages.filter((m) => {
      if (m.communityId !== activeCommunity.id) return false;
      if (isStaff) return m.moderationStatus !== 'removed';
      return m.moderationStatus === 'published' && m.reportedBy.length < 2;
    });

    const handleChatImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      setChatUploadError(null);
      if (isBackendConfigured() && authStorage.getToken()) {
        try {
          const res = await apiClient.uploadFileDirectToR2(file, 'chat_attachment');
          setAttachedImage(res.media.variants?.feedUrl || res.media.publicUrl || '');
        } catch (err) {
          setChatUploadError(
            err instanceof Error
              ? err.message
              : 'Image upload failed. Please wait a moment and try again.'
          );
        }
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') setAttachedImage(reader.result);
      };
      reader.readAsDataURL(file);
    };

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
        {/* Community Cover & Identity */}
        <section className="overflow-hidden rounded-2xl border border-[#E7E3DC] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div
            className={cn(
              'relative h-24 sm:h-28 bg-gradient-to-r',
              activeCommunity.coverGradient || 'from-[#526457] to-[#3B82F6]'
            )}
          >
            <button
              type="button"
              onClick={() => {
                setActiveCommunityId(null);
                setOpenMenuMsgId(null);
              }}
              className="absolute top-4 left-4 z-20 flex h-[38px] w-[38px] items-center justify-center rounded-full bg-white/95 text-[#20211F] shadow-xs hover:bg-white transition cursor-pointer"
              aria-label="Back to Communities"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>

            <div className="absolute top-3.5 right-4 z-20 flex items-center justify-end">
              {activeCommunity.isJoined ? (
                <GooeyLeaveConfirm
                  communityName={activeCommunity.name}
                  size={38}
                  expandMs={480}
                  collapseMs={420}
                  pillColor="#FFFFFF"
                  topColor="#FFFFFF"
                  edgeColor="rgba(24,24,27,0.12)"
                  accent="#DC2626"
                  cancelColor="#18181B"
                  cancelHoverColor="#ECE9E2"
                  confirmText="Leave"
                  cancelText="Cancel"
                  onConfirmLeave={async () => {
                    if (onLeaveCommunity) {
                      await onLeaveCommunity(activeCommunity.id);
                    } else {
                      onToggleJoinCommunity(activeCommunity.id);
                    }
                  }}
                />
              ) : activeCommunity.membershipStatus === 'PENDING' ? (
                <span className="rounded-full bg-amber-100 px-4 py-1.5 text-xs font-semibold text-amber-800 shadow-xs">
                  Request Pending
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => handleJoinAction(activeCommunity)}
                  className="rounded-full bg-slate-900/90 px-4 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-slate-900 transition cursor-pointer"
                >
                  {activeCommunity.visibility === 'PRIVATE' ? 'Request to Join' : 'Join Community'}
                </button>
              )}
            </div>
          </div>

          <div className="p-4 sm:p-5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-[#EDF1EE] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#526457]">
                {CATEGORY_TAG_LABEL[activeCommunity.category]}
              </span>
              <span className="text-xs font-medium text-[#77766F]">
                {activeCommunity.memberCount} members
              </span>
            </div>
            <h1 className="mt-1.5 font-display text-lg sm:text-xl font-bold text-[#20211F]">
              {activeCommunity.name}
            </h1>
            <p className="mt-1 text-xs sm:text-sm text-[#55544E] leading-relaxed">
              {activeCommunity.description}
            </p>

            {detailError && (
              <div className="mt-3 rounded-xl border border-[#E6C7BE] bg-[#FDF5F3] px-3.5 py-2.5 text-xs text-[#9E4735]">
                {detailError}
              </div>
            )}

            {/* Community Tabs */}
            <div className="mt-4 flex gap-1.5 overflow-x-auto no-scrollbar border-t border-slate-100 pt-3">
              {[
                { id: 'posts' as const, label: `Posts (${communityPosts.length})`, icon: Users },
                {
                  id: 'announcements' as const,
                  label: `Announcements (${announcementPosts.length})`,
                  icon: Megaphone,
                },
                { id: 'chat' as const, label: `Chat (${communityMessages.length})`, icon: MessageSquare },
                { id: 'about' as const, label: 'About', icon: Info },
                { id: 'members' as const, label: 'Members', icon: ShieldCheck },
              ].map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setDetailTab(t.id)}
                    className={cn(
                      'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition',
                      detailTab === t.id
                        ? 'border-[#526457] bg-[#526457] text-white'
                        : 'border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E] hover:text-[#20211F]'
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {t.label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Posts Tab */}
        {detailTab === 'posts' && (
          <div className="space-y-3.5">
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
              className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[#E7E3DC] bg-white p-3.5 text-left hover:border-slate-300 transition"
            >
              <span className="text-xs sm:text-sm text-[#77766F]">
                Post in {activeCommunity.name}...
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#526457] px-3 py-1.5 text-xs font-semibold text-white">
                <Plus className="h-3.5 w-3.5" /> Post
              </span>
            </button>

            {communityPosts.length === 0 ? (
              <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center">
                <p className="text-sm font-semibold text-[#20211F]">
                  No posts in {activeCommunity.name} yet.
                </p>
                <p className="mt-1 text-xs text-[#77766F]">
                  Start a discussion or jump into Group Chat!
                </p>
              </div>
            ) : (
              communityPosts.map((post) => (
                <PostCard
                  key={post.id}
                  post={post}
                  currentUserId={user.id}
                  currentUserDisplayName={user.displayName}
                  defaultAnonymous={user.defaultAnonymous}
                  isAdminView={isStaff}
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
        )}

        {/* Announcements Tab */}
        {detailTab === 'announcements' && (
          <div className="space-y-3">
            {announcementPosts.length === 0 ? (
              <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center">
                <Megaphone className="mx-auto h-6 w-6 text-[#77766F] mb-2" />
                <p className="text-sm font-semibold text-[#20211F]">
                  No community announcements yet.
                </p>
                <p className="mt-1 text-xs text-[#77766F]">
                  Pinned notices from community moderators will appear here.
                </p>
              </div>
            ) : (
              announcementPosts.map((post) => (
                <PostCard
                  key={post.id}
                  post={post}
                  currentUserId={user.id}
                  currentUserDisplayName={user.displayName}
                  defaultAnonymous={user.defaultAnonymous}
                  onToggleLike={onToggleLike}
                  onReactPost={onReactPost}
                  onToggleBookmark={onToggleBookmark}
                  onShare={onShare}
                  onVotePoll={onVotePoll}
                  onAddComment={onAddComment}
                  onAddReply={onAddReply}
                  onToggleCommentLike={onToggleCommentLike}
                  onReportPost={onReportPost}
                />
              ))
            )}
          </div>
        )}

        {/* Group Chat Tab */}
        {detailTab === 'chat' && (
          <div className="rounded-2xl border border-[#E7E3DC] bg-white overflow-hidden flex flex-col">
            <div className="border-b border-slate-100 bg-[#F5F2EC] px-4 py-2.5 flex items-center justify-between text-[11px] text-[#77766F]">
              <span>Group Channel • Public & anonymous peers</span>
              <span className="font-semibold text-[#526457]">Live Group Chat</span>
            </div>

            <div className="space-y-3 p-4 max-h-[55vh] overflow-y-auto">
              {communityMessages.length === 0 ? (
                <p className="py-10 text-center text-xs text-[#77766F]">
                  No messages yet. Say hello to {activeCommunity.name}!
                </p>
              ) : (
                communityMessages.map((msg) => {
                  const isMine = msg.author?.id === user.id && !msg.isAnonymous;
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
                          msg.isAnonymous || !msg.author
                            ? 'bg-slate-900 text-blue-100'
                            : msg.author.avatarColor
                        )}
                      >
                        {msg.isAnonymous || !msg.author ? '?' : msg.author.initials}
                      </span>

                      <div
                        className={cn(
                          'max-w-[82%] rounded-2xl border p-3 space-y-2',
                          isMine
                            ? 'border-blue-200/80 bg-[#EDF1EE]'
                            : 'border-[#E7E3DC] bg-[#F5F2EC]'
                        )}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="truncate text-xs font-semibold text-[#20211F]">
                              {msg.isAnonymous || !msg.author
                                ? 'Anonymous Student'
                                : msg.author.displayName}
                            </span>
                            <span className="text-[10px] text-[#77766F] shrink-0">
                              {msg.timestamp}
                            </span>
                          </div>

                          <div className="flex items-center gap-0.5 relative shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setReplyTarget({
                                  id: msg.id,
                                  authorLabel:
                                    msg.isAnonymous || !msg.author
                                      ? 'Anonymous Student'
                                      : msg.author.displayName,
                                  text: msg.text.slice(0, 70),
                                })
                              }
                              className="rounded-lg p-1 text-[#77766F] hover:bg-white hover:text-[#526457] transition"
                              aria-label="Reply to message"
                            >
                              <CornerDownLeft className="h-3.5 w-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                setOpenMenuMsgId(openMenuMsgId === msg.id ? null : msg.id)
                              }
                              className="rounded-lg p-1 text-[#77766F] hover:bg-white hover:text-[#20211F] transition"
                              aria-label="Message options"
                            >
                              <MoreVertical className="h-3.5 w-3.5" />
                            </button>

                            {openMenuMsgId === msg.id && (
                              <div
                                className="absolute right-0 top-7 w-44 rounded-xl border border-[#E7E3DC] bg-white p-1 shadow-lg z-20"
                                onMouseLeave={() => setOpenMenuMsgId(null)}
                              >
                                <button
                                  type="button"
                                  disabled={alreadyReported}
                                  onClick={() => {
                                    setOpenMenuMsgId(null);
                                    onReportCommunityMessage(msg);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                                >
                                  <Flag className="h-3.5 w-3.5" />
                                  {alreadyReported ? 'Reported' : 'Report Message'}
                                </button>
                                {isStaff && onDeleteCommunityMessage && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenMenuMsgId(null);
                                      onDeleteCommunityMessage(msg.id);
                                    }}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                                  >
                                    Remove (Moderator)
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        {msg.replyTo && (
                          <div className="rounded-xl border-l-2 border-[#526457] bg-white px-2.5 py-1.5 text-[11px] text-[#55544E]">
                            <span className="font-semibold text-[#20211F]">
                              {msg.replyTo.authorLabel}:
                            </span>{' '}
                            {msg.replyTo.text}
                          </div>
                        )}

                        <p className="text-xs sm:text-sm leading-relaxed text-[#20211F]">
                          {msg.text}
                        </p>

                        {msg.imageUrl && (
                          <img
                            src={msg.imageUrl}
                            alt="Chat attachment"
                            className="max-h-48 w-full rounded-xl object-cover border border-[#E7E3DC]"
                          />
                        )}

                        {msg.fileName && (
                          <div className="flex items-center gap-2 rounded-xl border border-[#E7E3DC] bg-white px-3 py-2 text-xs">
                            <FileText className="h-4 w-4 text-[#526457] shrink-0" />
                            <span className="truncate font-medium text-[#20211F]">
                              {msg.fileName}
                            </span>
                          </div>
                        )}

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
                                    ? 'border-blue-200 bg-white font-semibold text-[#526457]'
                                    : 'border-[#E7E3DC] bg-white/70 text-[#77766F] hover:border-slate-300'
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

            {!activeCommunity.isJoined ? (
              <div className="border-t border-[#E7E3DC] bg-[#F5F2EC] p-4 flex flex-col sm:flex-row items-center justify-between gap-3">
                <p className="text-xs text-[#55544E]">
                  Join <strong>{activeCommunity.name}</strong> to participate in group chat.
                </p>
                <button
                  type="button"
                  onClick={() => onToggleJoinCommunity(activeCommunity.id)}
                  className="shrink-0 rounded-xl bg-[#526457] px-4 py-2 text-xs font-semibold text-white hover:bg-[#435348]"
                >
                  Join Community
                </button>
              </div>
            ) : (
              <form
                onSubmit={handleSendChat}
                className="border-t border-[#E7E3DC] bg-white p-3.5 space-y-2.5"
              >
              {replyTarget && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-blue-200 bg-[#EDF1EE] px-3 py-1.5 text-[11px] text-[#526457]">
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

              {chatUploadError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-[11px] text-rose-700">
                  {chatUploadError}
                </div>
              )}

              {(attachedFile || attachedImage) && (
                <div className="flex flex-wrap gap-2 text-[11px]">
                  {attachedFile && (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E7E3DC] bg-[#F5F2EC] px-2.5 py-1 font-medium">
                      <Paperclip className="h-3 w-3 text-[#526457]" />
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
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E7E3DC] bg-[#F5F2EC] px-2.5 py-1 font-medium">
                      <ImagePlus className="h-3 w-3 text-[#526457]" />
                      Image attached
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
                  className="flex-1 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-2 text-xs text-[#20211F] placeholder:text-[#77766F] focus:border-[#526457] focus:bg-white focus:outline-none"
                />
                <label
                  className="cursor-pointer rounded-xl border border-[#E7E3DC] p-2 text-[#77766F] hover:bg-slate-50 hover:text-[#526457]"
                  title="Attach image"
                >
                  <ImagePlus className="h-4 w-4" />
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleChatImageUpload}
                    className="hidden"
                  />
                </label>
                <label
                  className="cursor-pointer rounded-xl border border-[#E7E3DC] p-2 text-[#77766F] hover:bg-slate-50 hover:text-[#526457]"
                  title="Attach file"
                >
                  <Paperclip className="h-4 w-4" />
                  <input
                    type="file"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) setAttachedFile(f.name);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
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
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#526457] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#435348] disabled:opacity-40 transition"
                >
                  <Send className="h-3.5 w-3.5" />
                  Send
                </button>
              </div>
            </form>
            )}
          </div>
        )}

        {/* About Tab */}
        {detailTab === 'about' && (
          <div className="rounded-2xl border border-[#E7E3DC] bg-white p-5 space-y-4">
            {activeCommunity.purpose && (
              <div>
                <h2 className="font-display text-sm font-bold text-[#20211F]">Purpose</h2>
                <p className="mt-1 text-xs text-[#55544E] leading-relaxed">
                  {activeCommunity.purpose}
                </p>
              </div>
            )}
            <div>
              <h2 className="font-display text-sm font-bold text-[#20211F]">
                Community Guidelines
              </h2>
              <ul className="mt-2 list-disc pl-5 space-y-1.5 text-xs text-[#55544E]">
                {(activeCommunity.rules ?? ['Be respectful to all SRM AP peers.']).map(
                  (rule, idx) => (
                    <li key={idx}>{rule}</li>
                  )
                )}
              </ul>
            </div>
            {(activeCommunity.managers ?? []).length > 0 && (
              <div className="border-t border-slate-100 pt-3">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#77766F] mb-2">
                  Community Managers
                </p>
                <div className="flex flex-wrap gap-2">
                  {(activeCommunity.managers ?? []).map((mgr) => (
                    <span
                      key={mgr.id}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#F5F2EC] px-3 py-1 text-xs font-medium text-[#20211F]"
                    >
                      {mgr.displayName || mgr.name}
                      <span className="text-[10px] text-[#526457] font-semibold">
                        ({mgr.role === 'COMMUNITY_OWNER' ? 'Owner' : 'Moderator'})
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}
            <div className="border-t border-slate-100 pt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#77766F]">
              <span>
                Category: {CATEGORY_TAG_LABEL[activeCommunity.category]} •{' '}
                {activeCommunity.visibility === 'PRIVATE' ? 'Private' : 'Public'}
              </span>
              <span>{activeCommunity.memberCount} SRM AP members</span>
            </div>
          </div>
        )}

        {/* Members & Moderators Tab */}
        {detailTab === 'members' && (
          <div className="rounded-2xl border border-[#E7E3DC] bg-white p-5 space-y-3">
            <h2 className="font-display text-sm font-bold text-[#20211F]">
              Community Members ({(activeCommunity.members ?? []).length || activeCommunity.memberCount})
            </h2>
            {(activeCommunity.members ?? []).length === 0 ? (
              <p className="text-xs text-[#77766F]">No member profiles available yet.</p>
            ) : (
              <div className="space-y-2">
                {(activeCommunity.members ?? []).map((m) => {
                  const display = m.displayName || m.name || 'Student';
                  const initials = m.initials || display.slice(0, 2).toUpperCase();
                  return (
                    <div
                      key={m.id}
                      className="flex items-center justify-between rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-3"
                    >
                      <div className="flex items-center gap-2.5">
                        <span
                          className={cn(
                            'flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold bg-[#3F4E42] text-white',
                            m.avatarColor
                          )}
                        >
                          {initials}
                        </span>
                        <div>
                          <p className="text-xs font-bold text-[#20211F]">{display}</p>
                          <p className="text-[11px] text-[#77766F]">
                            {m.department} • {m.year}
                          </p>
                        </div>
                      </div>
                      <span
                        className={cn(
                          'rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase',
                          m.role === 'COMMUNITY_OWNER' || m.role === 'COMMUNITY_MODERATOR' || m.role === 'moderator'
                            ? 'bg-[#EDF1EE] text-[#526457]'
                            : 'bg-slate-200/70 text-[#55544E]'
                        )}
                      >
                        {m.role.replace('COMMUNITY_', '').toLowerCase()}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  const renderCommunityCard = (comm: Community) => (
    <div
      key={comm.id}
      onClick={() => openCommunityDetail(comm)}
      className="cursor-pointer rounded-2xl border border-[#E7E3DC] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-slate-300 transition flex items-start justify-between gap-3.5"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-[#EDF1EE] px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#526457]">
            {CATEGORY_TAG_LABEL[comm.category]}
          </span>
          {comm.visibility === 'PRIVATE' && (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
              Private
            </span>
          )}
          <span className="inline-flex items-center gap-1 text-xs text-[#77766F]">
            <Users className="h-3.5 w-3.5" />
            {comm.memberCount}
          </span>
        </div>
        <h3 className="mt-1.5 font-display text-sm sm:text-base font-bold text-[#20211F]">
          {comm.name}
        </h3>
        <p className="mt-1 text-xs text-[#55544E] line-clamp-2">{comm.description}</p>
      </div>

      <div
        className="flex shrink-0 items-center"
        onClick={(e) => e.stopPropagation()}
      >
        {comm.isJoined ? (
          <span className="rounded-full border border-[#D4DDD7] bg-[#EDF1EE] px-3 py-1.5 text-xs font-semibold text-[#3F4E42]">
            Joined
          </span>
        ) : comm.membershipStatus === 'PENDING' ? (
          <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-700">
            Request Pending
          </span>
        ) : (
          <button
            type="button"
            onClick={() => handleJoinAction(comm)}
            className="rounded-full bg-[#3F4E42] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#324035] transition cursor-pointer"
          >
            Join
          </button>
        )}
      </div>
    </div>
  );

  // Community Directory View
  return (
    <div className="space-y-4 overflow-x-hidden">
      <div className="flex items-center justify-between gap-2 px-4 pt-1 pb-2">
        <div className="min-w-0 flex-1 overflow-x-auto no-scrollbar">
          <div className="min-w-[420px]">
            <BouncingDotTabs
              labels={DIRECTORY_PILLS.map((p) => p.label)}
              activeIndex={Math.max(
                0,
                DIRECTORY_PILLS.findIndex((p) => p.id === dirFilter)
              )}
              onChange={(idx) => {
                const chosen = DIRECTORY_PILLS[idx];
                if (chosen) setDirFilter(chosen.id);
              }}
              background="transparent"
              activeColor="#18181B"
              inactiveColor="#71717A"
              dotColor="#3F4E42"
              size={8}
              arc={32}
              font={{
                fontFamily: '"Inter", system-ui, sans-serif',
                fontWeight: 600,
                fontSize: 13.5,
                letterSpacing: '-0.01em',
                lineHeight: '1.2em',
              }}
              advanced={{
                wordGap: 18,
                dotGap: 6,
                dotLead: 4,
                dotYOffset: 0,
                rowY: 50,
                minArc: 14,
                stretch: 28,
                takeoffSquash: 15,
                landSquash: 20,
              }}
            />
          </div>
        </div>
      </div>

      {filteredDirectory.length > 0 ? (
        <section className="space-y-2.5">
          <h2 className="px-1 text-xs font-bold uppercase tracking-wider text-[#77766F]">
            {dirFilter === 'joined'
              ? `Joined (${filteredDirectory.length})`
              : `${DIRECTORY_PILLS.find((p) => p.id === dirFilter)?.label ?? ''} • Sorted by Members`}
          </h2>
          <div className="space-y-2.5">{filteredDirectory.map(renderCommunityCard)}</div>
        </section>
      ) : dirFilter === 'joined' ? (
        <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center space-y-3">
          <p className="text-sm font-semibold text-[#20211F]">
            You haven&apos;t joined any communities yet.
          </p>
          <p className="text-xs text-[#77766F]">
            Explore Departments, Hostels, Clubs, or Interests to connect with your peers.
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setDirFilter('department')}
              className="rounded-full bg-[#3F4E42] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#324035] transition cursor-pointer"
            >
              Explore Departments
            </button>
            <button
              type="button"
              onClick={() => setDirFilter('club')}
              className="rounded-full border border-[#E7E3DC] bg-[#F5F2EC] px-4 py-1.5 text-xs font-semibold text-[#20211F] hover:bg-[#EAE5DC] transition cursor-pointer"
            >
              Browse Clubs
            </button>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center">
          <p className="text-sm font-semibold text-[#20211F]">
            No communities in this category yet.
          </p>
          <p className="mt-1 text-xs text-[#77766F]">
            Portal administrators create and publish official campus communities.
          </p>
        </div>
      )}
    </div>
  );
};
