import React, { useState } from 'react';
import {
  Bookmark,
  CheckCircle2,
  CornerDownRight,
  Flag,
  Heart,
  MessageCircle,
  MoreHorizontal,
  Send,
  Share2,
  Shield,
  ShieldAlert,
  Trash2,
  UserX,
} from 'lucide-react';
import type {
  CommunityPost,
  ModerationStatus,
  PostCategory,
  PostComment,
  PublicAuthor,
} from '../types';
import {
  AuthorIdentity,
  IdentitySelectorPill,
} from '../features/anonymous-system/IdentityBadge';
import { cn } from '../utils/cn';

export const CATEGORY_LABELS: Record<PostCategory, string> = {
  campus_voice: 'Campus Voice',
  opinion: 'Opinion',
  confession: 'Confession',
  experience: 'Experience',
  poll: 'Poll',
};

const CATEGORY_STYLES: Record<PostCategory, string> = {
  campus_voice: 'bg-[#EFF6FF] text-[#1E3A8A] border-blue-200/80',
  opinion: 'bg-amber-50 text-amber-800 border-amber-200/80',
  confession: 'bg-slate-100 text-slate-700 border-slate-200/80',
  experience: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  poll: 'bg-sky-50 text-sky-700 border-sky-200/80',
};

function getEffectiveStatus(status?: ModerationStatus): ModerationStatus {
  return status ?? 'published';
}

function countNestedComments(comments: PostComment[], isAdminView: boolean): number {
  let count = 0;
  for (const c of comments) {
    const status = getEffectiveStatus(c.moderationStatus);
    if (status === 'removed' && !isAdminView) continue;
    if (status === 'pending_review' && !isAdminView) continue;
    count += 1 + countNestedComments(c.replies ?? [], isAdminView);
  }
  return count;
}

interface CommentNodeProps {
  comment: PostComment;
  depth: number;
  postId: string;
  currentUserDisplayName: string;
  defaultAnonymous: boolean;
  isAdminView: boolean;
  replyingToId: string | null;
  onSetReplyingTo: (commentId: string | null) => void;
  onAddReply: (
    postId: string,
    parentCommentId: string,
    content: string,
    isAnonymous: boolean,
    replyToAuthor?: string
  ) => void;
  onToggleCommentLike: (postId: string, commentId: string) => void;
  onAuthorClick?: (author: PublicAuthor) => void;
}

const CommentNode: React.FC<CommentNodeProps> = ({
  comment,
  depth,
  postId,
  currentUserDisplayName,
  defaultAnonymous,
  isAdminView,
  replyingToId,
  onSetReplyingTo,
  onAddReply,
  onToggleCommentLike,
  onAuthorClick,
}) => {
  const [replyText, setReplyText] = useState('');
  const [replyAnon, setReplyAnon] = useState(defaultAnonymous);

  const commentStatus = getEffectiveStatus(comment.moderationStatus);
  if (!isAdminView && commentStatus !== 'published') {
    return null;
  }

  const targetDisplayLabel =
    comment.isAnonymous || !comment.author
      ? 'Anonymous Student'
      : comment.author.name;

  const isReplyingHere = replyingToId === comment.id;
  const visibleReplies = (comment.replies ?? []).filter((r) => {
    const st = getEffectiveStatus(r.moderationStatus);
    return isAdminView ? st !== 'removed' : st === 'published';
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = replyText.trim();
    if (!trimmed) return;
    onAddReply(postId, comment.id, trimmed, replyAnon, targetDisplayLabel);
    setReplyText('');
    onSetReplyingTo(null);
  };

  return (
    <div className="space-y-2">
      <div
        className={cn(
          'rounded-xl border p-3',
          depth === 0
            ? 'border-slate-200/80 bg-[#F8FAFC]'
            : 'border-slate-200/80 bg-white'
        )}
      >
        <div className="flex items-start justify-between gap-2">
          <AuthorIdentity
            isAnonymous={comment.isAnonymous}
            author={comment.isAnonymous ? undefined : comment.author}
            timestamp={comment.timestamp}
            compact
            onAuthorClick={comment.isAnonymous ? undefined : onAuthorClick}
          />
          {isAdminView && (
            <span className="font-mono text-[10px] text-[#1E3A8A] bg-[#EFF6FF] px-1.5 py-0.5 rounded border border-blue-200">
              {comment.realAuthorId}
            </span>
          )}
        </div>

        <p className="mt-2 text-xs leading-relaxed text-[#334155]">
          {comment.replyToAuthor && (
            <span className="mr-1.5 inline-flex items-center rounded-md bg-[#EFF6FF] px-1.5 py-0.5 text-[11px] font-semibold text-[#1E3A8A]">
              @{comment.replyToAuthor}
            </span>
          )}
          {comment.content}
        </p>

        <div className="mt-2 flex items-center gap-3 text-[11px] font-medium text-[#64748B]">
          <button
            type="button"
            onClick={() => onToggleCommentLike(postId, comment.id)}
            className={cn(
              'inline-flex items-center gap-1 hover:text-rose-600 transition',
              comment.likedByMe && 'text-rose-600'
            )}
          >
            <Heart
              className={cn(
                'h-3 w-3',
                comment.likedByMe && 'fill-rose-500 text-rose-500'
              )}
            />
            {comment.likes}
          </button>
          <button
            type="button"
            onClick={() => onSetReplyingTo(isReplyingHere ? null : comment.id)}
            className={cn(
              'inline-flex items-center gap-1 transition',
              isReplyingHere ? 'text-[#1E3A8A] font-semibold' : 'hover:text-[#1E3A8A]'
            )}
          >
            <CornerDownRight className="h-3 w-3" />
            Reply
          </button>
        </div>

        {/* Inline Reply Box Targeting This Exact Comment / Counter-Reply */}
        {isReplyingHere && (
          <form
            onSubmit={handleSubmit}
            className="mt-2.5 space-y-2 border-t border-slate-200/80 pt-2.5 animate-fade-up"
          >
            <p className="text-[11px] text-[#64748B]">
              Replying to{' '}
              <span className="font-semibold text-[#1E3A8A]">@{targetDisplayLabel}</span>
            </p>
            <input
              type="text"
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              placeholder={`Reply to @${targetDisplayLabel}...`}
              className="w-full rounded-lg border border-slate-200/80 bg-[#F8FAFC] px-3 py-1.5 text-xs text-[#0F172A] focus:border-[#1E3A8A] focus:bg-white focus:outline-none"
              autoFocus
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <IdentitySelectorPill
                displayName={currentUserDisplayName}
                isAnonymous={replyAnon}
                onChange={setReplyAnon}
              />
              <button
                type="submit"
                disabled={!replyText.trim()}
                className="inline-flex items-center gap-1 rounded-full bg-[#1E3A8A] px-3 py-1 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-40"
              >
                <Send className="h-3 w-3" />
                Reply
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Nested Replies with Vertical Connector Line */}
      {visibleReplies.length > 0 && (
        <div
          className={cn(
            'space-y-2 border-l-2 border-slate-200',
            depth < 2 ? 'ml-3 pl-3' : 'pl-2.5'
          )}
        >
          {visibleReplies.map((child) => (
            <CommentNode
              key={child.id}
              comment={child}
              depth={depth + 1}
              postId={postId}
              currentUserDisplayName={currentUserDisplayName}
              defaultAnonymous={defaultAnonymous}
              isAdminView={isAdminView}
              replyingToId={replyingToId}
              onSetReplyingTo={onSetReplyingTo}
              onAddReply={onAddReply}
              onToggleCommentLike={onToggleCommentLike}
              onAuthorClick={onAuthorClick}
            />
          ))}
        </div>
      )}
    </div>
  );
};

interface PostCardProps {
  post: CommunityPost;
  currentUserDisplayName?: string;
  defaultAnonymous: boolean;
  isAdminView?: boolean;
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
  onBlockAuthor?: (author: PublicAuthor) => void;
  onAuthorClick?: (author: PublicAuthor) => void;
  previewMode?: boolean;
}

export const PostCard: React.FC<PostCardProps> = ({
  post,
  currentUserDisplayName = 'You',
  defaultAnonymous,
  isAdminView = false,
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
  previewMode = false,
}) => {
  const [showComments, setShowComments] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [commentAnon, setCommentAnon] = useState(defaultAnonymous);
  const [replyingToId, setReplyingToId] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  const totalPollVotes = post.poll
    ? post.poll.options.reduce((sum, o) => sum + o.votes, 0)
    : 0;

  const visibleTopComments = post.comments.filter((c) => {
    const st = getEffectiveStatus(c.moderationStatus);
    return isAdminView ? st !== 'removed' : st === 'published';
  });
  const totalCommentCount = countNestedComments(post.comments, isAdminView);

  const handleCommentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = commentText.trim();
    if (!trimmed) return;
    onAddComment(post.id, trimmed, commentAnon);
    setCommentText('');
    setShowComments(true);
  };

  return (
    <article
      className={cn(
        'rounded-2xl border bg-white p-4 sm:p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] transition',
        post.moderationStatus === 'pending_review'
          ? 'border-amber-300'
          : 'border-slate-200/80'
      )}
    >
      {/* Inline Admin Controls — only rendered inside unified shell when user.role === 'admin' */}
      {isAdminView && !previewMode && (
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200/80 bg-[#EFF6FF] px-3 py-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-2 text-[#1E3A8A] font-semibold">
            <Shield className="h-3.5 w-3.5 shrink-0" />
            <span>Admin</span>
            <span className="font-mono text-[10px] bg-white px-2 py-0.5 rounded border border-blue-200/80">
              realAuthorId: {post.realAuthorId}
            </span>
            <span className="rounded bg-white px-2 py-0.5 border border-blue-200/80 uppercase text-[10px]">
              {post.moderationStatus}
            </span>
            {post.reportedBy.length > 0 && (
              <span className="rounded bg-rose-50 text-rose-700 px-2 py-0.5 border border-rose-200">
                {post.reportedBy.length} report(s)
              </span>
            )}
          </div>
          {onAdminModeratePost && (
            <div className="flex items-center gap-1.5">
              {post.moderationStatus !== 'published' && (
                <button
                  type="button"
                  onClick={() => onAdminModeratePost(post.id, 'published')}
                  className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                >
                  Approve
                </button>
              )}
              {post.moderationStatus !== 'removed' && (
                <button
                  type="button"
                  onClick={() => onAdminModeratePost(post.id, 'removed')}
                  className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700"
                >
                  <Trash2 className="h-3 w-3" /> Remove
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <AuthorIdentity
          isAnonymous={post.isAnonymous}
          author={post.isAnonymous ? undefined : post.author}
          timestamp={post.timestamp}
          onAuthorClick={post.isAnonymous ? undefined : onAuthorClick}
        />

        <div className="flex items-center gap-1.5 shrink-0">
          <span
            className={cn(
              'rounded-full border px-2.5 py-0.5 text-[11px] font-semibold',
              CATEGORY_STYLES[post.category]
            )}
          >
            {CATEGORY_LABELS[post.category]}
          </span>
          {!previewMode && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                className="rounded-lg p-1.5 text-[#64748B] hover:bg-slate-100 hover:text-[#0F172A] transition"
                aria-label="More options"
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>
              {menuOpen && (
                <div
                  className="absolute right-0 mt-1.5 w-48 rounded-xl border border-slate-200/80 bg-white p-1.5 shadow-lg z-20"
                  onMouseLeave={() => setMenuOpen(false)}
                >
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
                  {!post.isAnonymous && post.author && onBlockAuthor && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onBlockAuthor(post.author!);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 transition"
                    >
                      <UserX className="h-3.5 w-3.5" />
                      Block {post.author.name.split(' ')[0]}
                    </button>
                  )}
                  {post.isAnonymous && (
                    <div className="flex items-center gap-2 px-3 py-1.5 text-[11px] text-[#64748B]">
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[#1E3A8A]" />
                      Identity hidden from students
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="mt-3.5 space-y-2.5">
        {post.title && (
          <h3 className="font-display text-base sm:text-[17px] font-bold tracking-tight leading-snug text-[#0F172A]">
            {post.title}
          </h3>
        )}
        <p className="text-sm leading-relaxed text-[#334155] whitespace-pre-line">
          {post.content}
        </p>

        {post.imageUrl && (
          <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-slate-100 mt-2">
            <img
              src={post.imageUrl}
              alt={post.title || 'Campus post attachment'}
              className="max-h-72 w-full object-cover"
              loading="lazy"
            />
          </div>
        )}

        {post.poll && (
          <div className="mt-3 rounded-xl border border-slate-200/80 bg-[#F8FAFC] p-3.5">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <p className="text-xs font-semibold text-[#0F172A]">{post.poll.question}</p>
              <span className="text-[11px] font-medium text-[#64748B] shrink-0">
                {totalPollVotes} votes • {post.poll.endsIn}
              </span>
            </div>
            <div className="space-y-2">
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
                        ? 'border-[#1E3A8A] bg-white font-semibold text-[#1E3A8A]'
                        : 'border-slate-200/80 bg-white hover:border-slate-300 text-[#0F172A]'
                    )}
                  >
                    <span
                      className={cn(
                        'absolute inset-y-0 left-0 transition-all duration-500 ease-out',
                        isVoted ? 'bg-[#1E3A8A]/12' : 'bg-slate-200/45'
                      )}
                      style={{ width: hasVotedAny ? `${pct}%` : '0%' }}
                    />
                    <span className="relative flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5">
                        {isVoted && (
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#1E3A8A] shrink-0" />
                        )}
                        {opt.text}
                      </span>
                      {hasVotedAny && (
                        <span className="font-mono text-[11px] font-semibold text-[#64748B]">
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

        {post.tags.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {post.tags.map((tag) => (
              <span
                key={tag}
                className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-[#64748B]"
              >
                #{tag.replace(/^#/, '')}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Action Footer */}
      {!previewMode && (
        <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onToggleLike(post.id)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition',
                post.likedByMe
                  ? 'bg-rose-50 text-rose-600'
                  : 'text-[#64748B] hover:bg-slate-100 hover:text-[#0F172A]'
              )}
            >
              <Heart className={cn('h-3.5 w-3.5', post.likedByMe && 'fill-rose-500 text-rose-500')} />
              <span>{post.likes}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowComments((v) => !v)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition',
                showComments
                  ? 'bg-[#EFF6FF] text-[#1E3A8A]'
                  : 'text-[#64748B] hover:bg-slate-100 hover:text-[#0F172A]'
              )}
            >
              <MessageCircle className="h-3.5 w-3.5" />
              <span>{totalCommentCount}</span>
            </button>

            <button
              type="button"
              onClick={() => onShare(post.id)}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-[#64748B] hover:bg-slate-100 hover:text-[#0F172A] transition"
            >
              <Share2 className="h-3.5 w-3.5" />
              <span>{post.shares}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => onToggleBookmark(post.id)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition',
              post.bookmarked
                ? 'bg-[#EFF6FF] text-[#1E3A8A]'
                : 'text-[#64748B] hover:bg-slate-100 hover:text-[#0F172A]'
            )}
            aria-label="Save post"
          >
            <Bookmark className={cn('h-3.5 w-3.5', post.bookmarked && 'fill-[#1E3A8A] text-[#1E3A8A]')} />
            <span>{post.bookmarked ? 'Saved' : 'Save'}</span>
          </button>
        </div>
      )}

      {/* Expandable Nested Comments Thread */}
      {!previewMode && showComments && (
        <div className="mt-3.5 space-y-3 border-t border-slate-100 pt-3.5 animate-fade-up">
          <form onSubmit={handleCommentSubmit} className="space-y-2">
            <input
              type="text"
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              placeholder={
                commentAnon
                  ? 'Write an anonymous comment...'
                  : 'Add a thoughtful reply...'
              }
              className="w-full rounded-xl border border-slate-200/80 bg-[#F8FAFC] px-3.5 py-2 text-xs text-[#0F172A] placeholder:text-[#64748B] focus:border-[#1E3A8A] focus:bg-white focus:outline-none"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <IdentitySelectorPill
                displayName={currentUserDisplayName}
                isAnonymous={commentAnon}
                onChange={setCommentAnon}
              />
              <button
                type="submit"
                disabled={!commentText.trim()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#1E3A8A] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-40 transition"
              >
                <Send className="h-3 w-3" />
                Reply
              </button>
            </div>
          </form>

          {visibleTopComments.length === 0 ? (
            <p className="text-center text-xs text-[#64748B] py-2">
              No comments yet. Start the discussion!
            </p>
          ) : (
            <div className="space-y-2.5">
              {visibleTopComments.map((comment) => (
                <CommentNode
                  key={comment.id}
                  comment={comment}
                  depth={0}
                  postId={post.id}
                  currentUserDisplayName={currentUserDisplayName}
                  defaultAnonymous={defaultAnonymous}
                  isAdminView={isAdminView}
                  replyingToId={replyingToId}
                  onSetReplyingTo={setReplyingToId}
                  onAddReply={onAddReply}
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
