import React, { useState } from 'react';
import {
  Bookmark,
  Check,
  CheckCircle2,
  CornerDownRight,
  Edit3,
  Heart,
  MessageCircle,
  MoreHorizontal,
  Send,
  Share2,
  ShieldAlert,
  SmilePlus,
  Trash2,
  UserX,
  Flag,
} from 'lucide-react';
import type {
  CommunityPost,
  ModerationStatus,
  PostCategory,
  PostComment,
  PublicAuthor,
  ReactionType,
} from '../types';
import {
  AuthorIdentity,
  IdentitySelectorPill,
} from '../features/anonymous-system/IdentityBadge';
import { CAMPUS_REACTIONS, getReactionDef } from '../utils/reactions';
import { cn } from '../utils/cn';

const CATEGORY_META: Record<PostCategory, { label: string; style: string }> = {
  campus_voice: {
    label: 'Campus Voice',
    style: 'bg-[#EDF1EE] text-[#526457] border-blue-200/80',
  },
  opinion: {
    label: 'Opinion',
    style: 'bg-amber-50 text-amber-800 border-amber-200/80',
  },
  confession: {
    label: 'Confession',
    style: 'bg-slate-900 text-slate-100 border-slate-800',
  },
  experience: {
    label: 'Experience',
    style: 'bg-emerald-50 text-emerald-800 border-emerald-200/80',
  },
  question: {
    label: 'Question',
    style: 'bg-sky-50 text-sky-800 border-sky-200/80',
  },
  poll: {
    label: 'Poll',
    style: 'bg-violet-50 text-violet-800 border-violet-200/80',
  },
};

function countCommentsRecursive(
  comments: PostComment[],
  isAdminView: boolean
): number {
  let count = 0;
  for (const c of comments) {
    const visible = isAdminView
      ? c.moderationStatus !== 'removed'
      : c.moderationStatus === 'published';
    if (!visible) continue;
    count += 1 + countCommentsRecursive(c.replies ?? [], isAdminView);
  }
  return count;
}

interface CommentNodeProps {
  comment: PostComment;
  postId: string;
  depth?: number;
  isAdminView: boolean;
  currentUserDisplayName: string;
  replyTarget: { parentCommentId: string; replyToAuthor: string } | null;
  replyText: string;
  replyAnon: boolean;
  onSetReplyTarget: (target: { parentCommentId: string; replyToAuthor: string } | null) => void;
  onSetReplyText: (text: string) => void;
  onSetReplyAnon: (anon: boolean) => void;
  onReplySubmit: (e: React.FormEvent) => void;
  onToggleCommentLike: (postId: string, commentId: string) => void;
  onAuthorClick?: (author: PublicAuthor) => void;
}

const CommentNode: React.FC<CommentNodeProps> = ({
  comment,
  postId,
  depth = 0,
  isAdminView,
  currentUserDisplayName,
  replyTarget,
  replyText,
  replyAnon,
  onSetReplyTarget,
  onSetReplyText,
  onSetReplyAnon,
  onReplySubmit,
  onToggleCommentLike,
  onAuthorClick,
}) => {
  const visibleReplies = (comment.replies ?? []).filter((r) =>
    isAdminView ? r.moderationStatus !== 'removed' : r.moderationStatus === 'published'
  );
  const [repliesExpanded, setRepliesExpanded] = useState(visibleReplies.length <= 2);

  const commentAuthorLabel =
    comment.isAnonymous || !comment.author ? 'Anonymous Student' : comment.author.name;

  const isReplyingHere = replyTarget?.parentCommentId === comment.id;

  return (
    <div
      className={cn(
        'rounded-xl border border-[#E7E3DC] p-3',
        depth === 0 ? 'bg-[#F5F2EC]' : 'bg-white'
      )}
    >
      <AuthorIdentity
        isAnonymous={comment.isAnonymous}
        author={comment.isAnonymous ? undefined : comment.author}
        timestamp={comment.timestamp}
        compact
        onAuthorClick={comment.isAnonymous ? undefined : onAuthorClick}
      />
      <p className="mt-2 text-xs leading-relaxed text-[#1E293B]">
        {comment.replyToAuthor && (
          <span className="mr-1.5 inline-flex items-center rounded-md bg-[#EDF1EE] px-1.5 py-0.5 text-[10px] font-semibold text-[#526457]">
            @{comment.replyToAuthor}
          </span>
        )}
        {comment.content}
      </p>

      <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] font-medium text-[#77766F]">
        <button
          type="button"
          onClick={() => onToggleCommentLike(postId, comment.id)}
          className={cn(
            'inline-flex items-center gap-1 hover:text-rose-600 transition',
            comment.likedByMe && 'text-rose-600'
          )}
        >
          <Heart
            className={cn('h-3 w-3', comment.likedByMe && 'fill-rose-500 text-rose-500')}
          />
          {comment.likes}
        </button>

        <button
          type="button"
          onClick={() =>
            onSetReplyTarget(
              isReplyingHere
                ? null
                : {
                    parentCommentId: comment.id,
                    replyToAuthor: commentAuthorLabel,
                  }
            )
          }
          className="inline-flex items-center gap-1 hover:text-[#526457] transition"
        >
          <CornerDownRight className="h-3 w-3" />
          Reply
        </button>

        {visibleReplies.length > 0 && (
          <button
            type="button"
            onClick={() => setRepliesExpanded((v) => !v)}
            className="text-[11px] font-semibold text-[#526457] hover:underline"
          >
            {repliesExpanded
              ? 'Hide replies'
              : `View ${visibleReplies.length} ${
                  visibleReplies.length === 1 ? 'reply' : 'replies'
                }`}
          </button>
        )}
      </div>

      {isReplyingHere && (
        <form
          onSubmit={onReplySubmit}
          className="mt-2.5 space-y-2 border-t border-[#E7E3DC] pt-2.5 animate-fade-up"
        >
          <p className="text-[11px] font-semibold text-[#526457]">
            Replying to {replyTarget.replyToAuthor}
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              value={replyText}
              onChange={(e) => onSetReplyText(e.target.value)}
              placeholder={`Replying to ${replyTarget.replyToAuthor}...`}
              className="flex-1 rounded-lg border border-[#E7E3DC] bg-white px-3 py-1.5 text-xs focus:border-[#526457] focus:outline-none"
              autoFocus
            />
            <button
              type="submit"
              disabled={!replyText.trim()}
              className="rounded-lg bg-[#526457] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#435348] disabled:opacity-40"
            >
              Send
            </button>
          </div>
          <IdentitySelectorPill
            displayName={currentUserDisplayName}
            isAnonymous={replyAnon}
            onChange={onSetReplyAnon}
          />
        </form>
      )}

      {visibleReplies.length > 0 && repliesExpanded && (
        <div className="mt-2.5 space-y-2 border-l-2 border-stone-300 pl-3">
          {visibleReplies.map((rep) => (
            <CommentNode
              key={rep.id}
              comment={rep}
              postId={postId}
              depth={depth + 1}
              isAdminView={isAdminView}
              currentUserDisplayName={currentUserDisplayName}
              replyTarget={replyTarget}
              replyText={replyText}
              replyAnon={replyAnon}
              onSetReplyTarget={onSetReplyTarget}
              onSetReplyText={onSetReplyText}
              onSetReplyAnon={onSetReplyAnon}
              onReplySubmit={onReplySubmit}
              onToggleCommentLike={onToggleCommentLike}
              onAuthorClick={onAuthorClick}
            />
          ))}
        </div>
      )}
    </div>
  );
};

// Optional comma-separated hostnames, e.g. "media.example.com". Public, not a secret.
const MEDIA_HOSTS: string[] = (import.meta.env.VITE_MEDIA_HOSTS || '')
  .split(',')
  .map((h: string) => h.trim().toLowerCase())
  .filter(Boolean);

function safeImageUrl(value: unknown, allowLocalPreview: boolean): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim(), window.location.origin);
    if (url.protocol === 'blob:') return url.href;
    if (url.protocol === 'data:') {
      return allowLocalPreview && /^data:image\/(png|jpe?g|gif|webp);/i.test(url.href)
        ? url.href
        : null;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.origin === window.location.origin) return url.href;
    if (url.protocol !== 'https:') return null;
    if (MEDIA_HOSTS.length > 0 && !MEDIA_HOSTS.includes(url.hostname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

interface PostCardProps {
  post: CommunityPost;
  currentUserId?: string;
  currentUserDisplayName: string;
  defaultAnonymous: boolean;
  isAdminView?: boolean;
  onAdminModeratePost?: (postId: string, status: ModerationStatus) => void;
  onToggleLike: (postId: string) => void;
  onReactPost?: (postId: string, reaction: ReactionType) => void;
  onEditPost?: (postId: string, nextTitle: string | undefined, nextContent: string) => void;
  onDeletePost?: (postId: string) => void;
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
  onBlockAuthor?: (author: PublicAuthor) => void;
  onAuthorClick?: (author: PublicAuthor) => void;
  previewMode?: boolean;
}

export const PostCard: React.FC<PostCardProps> = ({
  post,
  currentUserId,
  currentUserDisplayName,
  defaultAnonymous,
  isAdminView = false,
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
  previewMode = false,
}) => {
  const [showComments, setShowComments] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [commentAnon, setCommentAnon] = useState(defaultAnonymous);
  const [replyTarget, setReplyTarget] = useState<{
    parentCommentId: string;
    replyToAuthor: string;
  } | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replyAnon, setReplyAnon] = useState(defaultAnonymous);
  const [menuOpen, setMenuOpen] = useState(false);
  const [reactionTrayOpen, setReactionTrayOpen] = useState(false);
  const [poppingReaction, setPoppingReaction] = useState<string | null>(null);

  // Inline edit state for author's own posts
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(post.title ?? '');
  const [editContent, setEditContent] = useState(post.content);

  const isOwnPost = Boolean(
    post.isOwnPost || (currentUserId && post.realAuthorId === currentUserId)
  );

  const rawImages =
    post.imageUrls && post.imageUrls.length > 0
      ? post.imageUrls
      : post.imageUrl
        ? [post.imageUrl]
        : [];
  const images = rawImages
    .map((url) => safeImageUrl(url, previewMode))
    .filter((url): url is string => url !== null);

  const totalPollVotes = post.poll
    ? post.poll.options.reduce((sum, o) => sum + o.votes, 0)
    : 0;

  const reactionCounts = post.reactions ?? {};
  const topReactions = Object.entries(reactionCounts)
    .filter(([, count]) => (count ?? 0) > 0)
    .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
    .slice(0, 3);
  if (
    post.myReaction &&
    !topReactions.some(([type]) => type === post.myReaction) &&
    (reactionCounts[post.myReaction] ?? 0) > 0
  ) {
    topReactions.push([post.myReaction, reactionCounts[post.myReaction] ?? 1]);
  }

  const handleCommentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = commentText.trim();
    if (!trimmed) return;
    onAddComment(post.id, trimmed, commentAnon);
    setCommentText('');
    setShowComments(true);
  };

  const handleReplySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyTarget) return;
    const trimmed = replyText.trim();
    if (!trimmed) return;
    onAddReply(
      post.id,
      replyTarget.parentCommentId,
      trimmed,
      replyAnon,
      replyTarget.replyToAuthor
    );
    setReplyText('');
    setReplyTarget(null);
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editContent.trim() || !onEditPost) return;
    onEditPost(post.id, editTitle.trim() || undefined, editContent.trim());
    setEditing(false);
  };

  const catMeta = CATEGORY_META[post.category] ?? CATEGORY_META.campus_voice;
  const visibleComments = post.comments.filter((c) =>
    isAdminView ? c.moderationStatus !== 'removed' : c.moderationStatus === 'published'
  );
  const totalCommentCount = countCommentsRecursive(visibleComments, isAdminView);

  return (
    <article
      className={cn(
        'rounded-2xl border bg-white p-4 sm:p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all hover:border-slate-300/90',
        post.isAnonymous ? 'border-[#E7E3DC]' : 'border-[#E7E3DC]'
      )}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <AuthorIdentity
            isAnonymous={post.isAnonymous}
            author={post.isAnonymous ? undefined : post.author}
            timestamp={post.timestamp}
            onAuthorClick={post.isAnonymous ? undefined : onAuthorClick}
          />
          {post.communityName && (
            <p className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-[#EDE8DF] px-2 py-0.5 text-[10px] font-semibold text-[#55544E]">
              in {post.communityName}
            </p>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {post.moderationStatus === 'pending_review' && (
            <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
              Pending Review
            </span>
          )}
          <span
            className={cn(
              'rounded-full border px-2.5 py-0.5 text-[10px] font-semibold',
              catMeta.style
            )}
          >
            {catMeta.label}
          </span>

          {!previewMode && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                className="rounded-lg p-1.5 text-[#77766F] hover:bg-slate-100 hover:text-[#20211F] transition"
                aria-label="More options"
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>
              {menuOpen && (
                <div
                  className="absolute right-0 mt-1.5 w-48 rounded-xl border border-[#E7E3DC] bg-white p-1.5 shadow-lg z-20 animate-fade-up"
                  onMouseLeave={() => setMenuOpen(false)}
                >
                  {isOwnPost && onEditPost && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        setEditTitle(post.title ?? '');
                        setEditContent(post.content);
                        setEditing(true);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-[#20211F] hover:bg-slate-50 transition"
                    >
                      <Edit3 className="h-3.5 w-3.5 text-[#526457]" />
                      Edit post
                    </button>
                  )}
                  {isOwnPost && onDeletePost && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onDeletePost(post.id);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 transition"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete post
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onReportPost(post);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 transition"
                  >
                    <Flag className="h-3.5 w-3.5" />
                    Report post
                  </button>
                  {!post.isAnonymous && post.author && onBlockAuthor && !isOwnPost && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onBlockAuthor(post.author!);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-[#55544E] hover:bg-slate-100 transition"
                    >
                      <UserX className="h-3.5 w-3.5" />
                      Block {post.author.name.split(' ')[0]}
                    </button>
                  )}
                  {post.isAnonymous && (
                    <div className="flex items-center gap-2 px-3 py-1.5 text-[11px] text-[#77766F]">
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[#526457]" />
                      Protected anonymous post
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Content or Inline Edit */}
      {editing ? (
        <form onSubmit={handleSaveEdit} className="mt-3 space-y-2.5">
          <input
            type="text"
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            placeholder="Headline (optional)"
            className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs font-semibold text-[#20211F] focus:border-[#526457] focus:bg-white focus:outline-none"
          />
          <textarea
            rows={3}
            value={editContent}
            onChange={(e) => setEditContent(e.target.value)}
            className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-sm text-[#20211F] focus:border-[#526457] focus:bg-white focus:outline-none resize-none"
            required
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-xl border border-[#E7E3DC] px-3 py-1.5 text-xs font-semibold text-[#55544E]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded-xl bg-[#526457] px-3.5 py-1.5 text-xs font-semibold text-white"
            >
              <Check className="h-3.5 w-3.5" /> Save
            </button>
          </div>
        </form>
      ) : (
        <div className="mt-3 space-y-2.5">
          {post.title && (
            <h3 className="font-display text-[15px] sm:text-base font-bold leading-snug text-[#20211F]">
              {post.title}
            </h3>
          )}
          <p className="text-[13.5px] sm:text-sm leading-relaxed text-[#1E293B] whitespace-pre-line">
            {post.content}
          </p>

          {/* Single or Multiple Images */}
          {images.length === 1 && (
            <div className="overflow-hidden rounded-xl border border-[#E7E3DC] bg-slate-100 mt-2">
              <img
                src={images[0]}
                alt={post.title || 'Campus post attachment'}
                className="max-h-80 w-full object-cover"
                loading="lazy"
                referrerPolicy="no-referrer"
              />
            </div>
          )}
          {images.length > 1 && (
            <div
              className={cn(
                'grid gap-1.5 mt-2 overflow-hidden rounded-xl',
                images.length === 2 ? 'grid-cols-2' : 'grid-cols-2'
              )}
            >
              {images.slice(0, 4).map((url, idx) => (
                <div
                  key={idx}
                  className={cn(
                    'overflow-hidden rounded-lg border border-[#E7E3DC] bg-slate-100',
                    images.length === 3 && idx === 0 && 'col-span-2'
                  )}
                >
                  <img
                    src={url}
                    alt={`${post.title || 'Attachment'} ${idx + 1}`}
                    className="h-44 w-full object-cover"
                    loading="lazy"
                    referrerPolicy="no-referrer"
                  />
                </div>
              ))}
            </div>
          )}

          {/* Poll */}
          {post.poll && (
            <div className="mt-3 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-3.5">
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <p className="text-xs font-semibold text-[#20211F]">{post.poll.question}</p>
                <span className="text-[11px] font-medium text-[#77766F] shrink-0">
                  {totalPollVotes} votes • {post.poll.endsIn}
                </span>
              </div>
              <div className="space-y-1.5">
                {post.poll.options.map((opt) => {
                  const pct =
                    totalPollVotes > 0 ? Math.round((opt.votes / totalPollVotes) * 100) : 0;
                  const isVoted = post.poll?.votedOptionId === opt.id;
                  const hasVotedAny = Boolean(post.poll?.votedOptionId);

                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={previewMode}
                      onClick={() => onVotePoll(post.id, opt.id)}
                      className={cn(
                        'relative w-full overflow-hidden rounded-xl border px-3 py-2 text-left text-xs transition',
                        isVoted
                          ? 'border-[#526457] bg-[#EDF1EE] font-semibold text-[#20211F]'
                          : 'border-[#E7E3DC] bg-white hover:border-[#526457]/50 text-[#20211F]'
                      )}
                    >
                      {hasVotedAny && (
                        <span
                          className={cn(
                            'absolute inset-y-0 left-0 transition-all duration-300',
                            isVoted ? 'bg-[#526457]/15' : 'bg-slate-200/60'
                          )}
                          style={{ width: `${pct}%` }}
                        />
                      )}
                      <span className="relative flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5">
                          {isVoted && (
                            <CheckCircle2 className="h-3.5 w-3.5 text-[#526457] shrink-0" />
                          )}
                          {opt.text}
                        </span>
                        {hasVotedAny && (
                          <span className="font-mono text-[11px] font-semibold text-[#55544E]">
                            {pct}%
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Tags */}
          {post.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {post.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-md bg-[#EDE8DF] px-2 py-0.5 text-[11px] font-medium text-[#55544E]"
                >
                  #{tag.replace(/^#/, '')}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Admin Moderation Bar */}
      {isAdminView && onAdminModeratePost && post.moderationStatus === 'pending_review' && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs">
          <span className="font-medium text-amber-900">
            Held by moderation filter{post.realAuthorId ? ` • Author ID: ${post.realAuthorId}` : ''}
          </span>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => onAdminModeratePost(post.id, 'published')}
              className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
            >
              Approve
            </button>
            <button
              type="button"
              onClick={() => onAdminModeratePost(post.id, 'removed')}
              className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700"
            >
              Remove
            </button>
          </div>
        </div>
      )}

      {/* Action Footer with 10-Emoji Campus Reaction System */}
      {!previewMode && (
        <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
          <div className="flex flex-wrap items-center gap-1 sm:gap-1.5 relative">
            {/* Active / Top Reacted Emoji Pills */}
            {topReactions.length > 0 ? (
              topReactions.map(([type, count]) => {
                const def = getReactionDef(type);
                if (!def) return null;
                const isMine = post.myReaction === type;
                const isPopping = poppingReaction === type;
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => {
                      setPoppingReaction(type);
                      setTimeout(() => setPoppingReaction(null), 240);
                      if (onReactPost) {
                        onReactPost(post.id, def.type);
                      } else {
                        onToggleLike(post.id);
                      }
                    }}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold transition-all active:scale-90',
                      isMine
                        ? def.activeClass
                        : 'border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E] hover:bg-[#EDE8DF]',
                      isPopping && 'scale-110'
                    )}
                    title={def.label}
                  >
                    <span>{def.emoji}</span>
                    <span>{count}</span>
                  </button>
                );
              })
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (onReactPost) {
                    onReactPost(post.id, 'love');
                  } else {
                    onToggleLike(post.id);
                  }
                }}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition active:scale-95',
                  post.likedByMe
                    ? 'border-rose-300 bg-rose-50 text-rose-700'
                    : 'border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E] hover:bg-[#EDE8DF]'
                )}
                aria-label="Like post"
              >
                <span>❤️</span>
                <span>{post.likes}</span>
              </button>
            )}

            {/* +😊 Reaction Picker Trigger */}
            {onReactPost && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setReactionTrayOpen((v) => !v)}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full border px-2 py-1 text-xs font-semibold transition active:scale-95',
                    reactionTrayOpen
                      ? 'border-[#20211F] bg-[#20211F] text-white'
                      : 'border-[#E7E3DC] bg-white text-[#55544E] hover:bg-[#F5F2EC]'
                  )}
                  aria-label="Open 10-emoji reaction picker"
                  title="React"
                >
                  <SmilePlus className="h-3.5 w-3.5" />
                </button>

                {reactionTrayOpen && (
                  <div
                    className="absolute bottom-full left-0 mb-2 grid grid-cols-5 gap-1 rounded-2xl border border-[#E7E3DC] bg-white p-1.5 shadow-xl z-20 w-52 animate-fade-up"
                    onMouseLeave={() => setReactionTrayOpen(false)}
                  >
                    {CAMPUS_REACTIONS.map((r) => (
                      <button
                        key={r.type}
                        type="button"
                        onClick={() => {
                          setPoppingReaction(r.type);
                          setTimeout(() => setPoppingReaction(null), 240);
                          onReactPost(post.id, r.type);
                          setReactionTrayOpen(false);
                        }}
                        title={r.label}
                        className={cn(
                          'flex h-8 w-8 items-center justify-center rounded-xl text-base transition hover:scale-120 hover:bg-[#EDE8DF]',
                          post.myReaction === r.type && 'bg-[#EDF1EE] ring-1 ring-[#526457]'
                        )}
                      >
                        {r.emoji}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowComments((v) => !v)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium transition active:scale-95',
                showComments
                  ? 'bg-[#EDF1EE] text-[#526457]'
                  : 'text-[#55544E] hover:bg-[#F5F2EC] hover:text-[#20211F]'
              )}
            >
              <MessageCircle className="h-4 w-4" />
              <span>{totalCommentCount}</span>
            </button>

            <button
              type="button"
              onClick={() => onShare(post.id)}
              className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium text-[#55544E] hover:bg-[#F5F2EC] hover:text-[#20211F] transition active:scale-95"
              aria-label="Share post"
            >
              <Share2 className="h-4 w-4" />
              <span className="hidden sm:inline">{post.shares}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => onToggleBookmark(post.id)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium transition active:scale-95 shrink-0',
              post.bookmarked
                ? 'bg-[#EDF1EE] text-[#526457]'
                : 'text-[#55544E] hover:bg-[#F5F2EC] hover:text-[#20211F]'
            )}
            aria-label="Save post"
          >
            <Bookmark
              className={cn(
                'h-4 w-4',
                post.bookmarked && 'fill-[#526457] text-[#526457]'
              )}
            />
            <span className="hidden sm:inline">{post.bookmarked ? 'Saved' : 'Save'}</span>
          </button>
        </div>
      )}

      {/* Expandable Comments Thread */}
      {!previewMode && showComments && (
        <div className="mt-3.5 space-y-3 border-t border-slate-100 pt-3.5 animate-fade-up">
          <form onSubmit={handleCommentSubmit} className="space-y-2">
            <div className="flex gap-2">
              <input
                type="text"
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder={
                  commentAnon
                    ? 'Write an anonymous comment...'
                    : 'Add to the campus conversation...'
                }
                className="flex-1 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-2 text-xs text-[#20211F] placeholder:text-[#77766F] focus:border-[#526457] focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={!commentText.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#526457] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#435348] disabled:opacity-40 transition"
              >
                <Send className="h-3.5 w-3.5" />
                Reply
              </button>
            </div>
            <IdentitySelectorPill
              displayName={currentUserDisplayName}
              isAnonymous={commentAnon}
              onChange={setCommentAnon}
            />
          </form>

          {visibleComments.length === 0 ? (
            <p className="text-center text-xs text-[#77766F] py-2">
              No comments yet. Start the discussion!
            </p>
          ) : (
            <div className="space-y-2.5">
              {visibleComments.map((comment) => (
                <CommentNode
                  key={comment.id}
                  comment={comment}
                  postId={post.id}
                  isAdminView={isAdminView}
                  currentUserDisplayName={currentUserDisplayName}
                  replyTarget={replyTarget}
                  replyText={replyText}
                  replyAnon={replyAnon}
                  onSetReplyTarget={setReplyTarget}
                  onSetReplyText={setReplyText}
                  onSetReplyAnon={setReplyAnon}
                  onReplySubmit={handleReplySubmit}
                  onToggleCommentLike={onToggleCommentLike}
                  onAuthorClick={onAuthorClick}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </article>
  );
};