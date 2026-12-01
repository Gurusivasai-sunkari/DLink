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
  ShieldAlert,
  UserX,
} from 'lucide-react';
import type { CommunityPost, PostCategory, PublicAuthor } from '../types';
import { AuthorIdentity, AnonymousModeToggle } from '../features/anonymous-system/IdentityBadge';
import { cn } from '../utils/cn';

const CATEGORY_STYLES: Record<PostCategory, string> = {
  General: 'bg-slate-100 text-slate-700 border-slate-200',
  'Campus Life': 'bg-indigo-50 text-indigo-700 border-indigo-200',
  Opinions: 'bg-amber-50 text-amber-700 border-amber-200',
  Confessions: 'bg-violet-50 text-violet-700 border-violet-200',
  Questions: 'bg-sky-50 text-sky-700 border-sky-200',
  Events: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Achievements: 'bg-teal-50 text-teal-700 border-teal-200',
  'Random Talks': 'bg-rose-50 text-rose-700 border-rose-200',
  'Campus Stories': 'bg-orange-50 text-orange-700 border-orange-200',
};

interface PostCardProps {
  post: CommunityPost;
  defaultAnonymous: boolean;
  onToggleLike: (postId: string) => void;
  onToggleBookmark: (postId: string) => void;
  onShare: (postId: string) => void;
  onVotePoll: (postId: string, optionId: string) => void;
  onAddComment: (postId: string, content: string, isAnonymous: boolean) => void;
  onAddReply: (postId: string, commentId: string, content: string, isAnonymous: boolean) => void;
  onToggleCommentLike: (postId: string, commentId: string) => void;
  onReportPost: (post: CommunityPost) => void;
  onBlockAuthor?: (author: PublicAuthor) => void;
  onAuthorClick?: (author: PublicAuthor) => void;
  previewMode?: boolean;
}

export const PostCard: React.FC<PostCardProps> = ({
  post,
  defaultAnonymous,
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
  const [replyText, setReplyText] = useState('');
  const [replyAnon, setReplyAnon] = useState(defaultAnonymous);
  const [menuOpen, setMenuOpen] = useState(false);

  const totalPollVotes = post.poll
    ? post.poll.options.reduce((sum, o) => sum + o.votes, 0)
    : 0;

  const handleCommentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = commentText.trim();
    if (!trimmed) return;
    onAddComment(post.id, trimmed, commentAnon);
    setCommentText('');
    setShowComments(true);
  };

  const handleReplySubmit = (e: React.FormEvent, commentId: string) => {
    e.preventDefault();
    const trimmed = replyText.trim();
    if (!trimmed) return;
    onAddReply(post.id, commentId, trimmed, replyAnon);
    setReplyText('');
    setReplyingToId(null);
  };

  return (
    <article
      className={cn(
        'rounded-2xl border bg-white p-4 sm:p-5 transition-shadow hover:shadow-sm',
        post.isAnonymous ? 'border-indigo-100/90' : 'border-[#E4E4EA]'
      )}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <AuthorIdentity
          isAnonymous={post.isAnonymous}
          author={post.isAnonymous ? undefined : post.author}
          timestamp={post.timestamp}
          onAuthorClick={post.isAnonymous ? undefined : onAuthorClick}
        />

        <div className="flex items-center gap-2 shrink-0">
          <span
            className={cn(
              'rounded-full border px-2.5 py-0.5 text-[11px] font-semibold',
              CATEGORY_STYLES[post.category]
            )}
          >
            {post.category}
          </span>
          {!previewMode && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                className="rounded-lg p-1.5 text-[#7E7E8F] hover:bg-slate-100 hover:text-[#17171B] transition"
                aria-label="More options"
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>
              {menuOpen && (
                <div
                  className="absolute right-0 mt-1.5 w-48 rounded-xl border border-[#E4E4EA] bg-white p-1.5 shadow-lg z-20"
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
                    <div className="flex items-center gap-2 px-3 py-1.5 text-[11px] text-[#7E7E8F]">
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
                      Protected anonymous post
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Content */}
      <div className="mt-3.5 space-y-2.5">
        {post.title && (
          <h3 className="font-display text-base sm:text-[17px] font-bold leading-snug text-[#17171B]">
            {post.title}
          </h3>
        )}
        <p className="text-sm leading-relaxed text-[#2F2F38] whitespace-pre-line">
          {post.content}
        </p>

        {post.imageUrl && (
          <div className="overflow-hidden rounded-xl border border-[#E4E4EA] bg-slate-100 mt-2">
            <img
              src={post.imageUrl}
              alt={post.title || 'Campus post attachment'}
              className="max-h-72 w-full object-cover"
              loading="lazy"
            />
          </div>
        )}

        {/* Poll */}
        {post.poll && (
          <div className="mt-3 rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] p-3.5">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <p className="text-xs font-semibold text-[#17171B]">{post.poll.question}</p>
              <span className="text-[11px] font-medium text-[#7E7E8F] shrink-0">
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
                      'relative w-full overflow-hidden rounded-lg border px-3 py-2 text-left text-xs transition',
                      isVoted
                        ? 'border-indigo-500 bg-indigo-50/70 font-semibold text-indigo-950'
                        : 'border-[#E4E4EA] bg-white hover:border-indigo-300 text-[#17171B]'
                    )}
                  >
                    {hasVotedAny && (
                      <span
                        className={cn(
                          'absolute inset-y-0 left-0 transition-all duration-300',
                          isVoted ? 'bg-indigo-200/60' : 'bg-slate-200/50'
                        )}
                        style={{ width: `${pct}%` }}
                      />
                    )}
                    <span className="relative flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5">
                        {isVoted && <CheckCircle2 className="h-3.5 w-3.5 text-indigo-600 shrink-0" />}
                        {opt.text}
                      </span>
                      {hasVotedAny && (
                        <span className="font-mono text-[11px] font-semibold text-[#525260]">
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
          <div className="flex flex-wrap gap-1.5 pt-1">
            {post.tags.map((tag) => (
              <span
                key={tag}
                className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-[#525260]"
              >
                #{tag.replace(/^#/, '')}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Action Footer */}
      {!previewMode && (
        <div className="mt-4 flex items-center justify-between border-t border-[#F0F0F5] pt-3">
          <div className="flex items-center gap-1 sm:gap-2">
            <button
              type="button"
              onClick={() => onToggleLike(post.id)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition',
                post.likedByMe
                  ? 'bg-rose-50 text-rose-600'
                  : 'text-[#525260] hover:bg-slate-100 hover:text-[#17171B]'
              )}
            >
              <Heart className={cn('h-4 w-4', post.likedByMe && 'fill-rose-500 text-rose-500')} />
              <span>{post.likes}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowComments((v) => !v)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition',
                showComments
                  ? 'bg-indigo-50 text-indigo-700'
                  : 'text-[#525260] hover:bg-slate-100 hover:text-[#17171B]'
              )}
            >
              <MessageCircle className="h-4 w-4" />
              <span>
                {post.comments.reduce((acc, c) => acc + 1 + c.replies.length, 0)}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onShare(post.id)}
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#525260] hover:bg-slate-100 hover:text-[#17171B] transition"
            >
              <Share2 className="h-4 w-4" />
              <span className="hidden sm:inline">{post.shares}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => onToggleBookmark(post.id)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition',
              post.bookmarked
                ? 'bg-indigo-50 text-indigo-700'
                : 'text-[#525260] hover:bg-slate-100 hover:text-[#17171B]'
            )}
            aria-label="Save post"
          >
            <Bookmark className={cn('h-4 w-4', post.bookmarked && 'fill-indigo-600 text-indigo-600')} />
            <span className="hidden sm:inline">{post.bookmarked ? 'Saved' : 'Save'}</span>
          </button>
        </div>
      )}

      {/* Expandable Comments Thread */}
      {!previewMode && showComments && (
        <div className="mt-3.5 space-y-3 border-t border-[#F0F0F5] pt-3.5 animate-fade-up">
          {/* Comment composer */}
          <form onSubmit={handleCommentSubmit} className="space-y-2">
            <AnonymousModeToggle
              isAnonymous={commentAnon}
              onChange={setCommentAnon}
              label="Reply as"
              compact
            />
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
                className="flex-1 rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs text-[#17171B] placeholder:text-[#7E7E8F] focus:border-indigo-400 focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={!commentText.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40 transition"
              >
                <Send className="h-3.5 w-3.5" />
                Reply
              </button>
            </div>
          </form>

          {/* Existing comments */}
          {post.comments.length === 0 ? (
            <p className="text-center text-xs text-[#7E7E8F] py-2">
              No comments yet. Start the discussion!
            </p>
          ) : (
            <div className="space-y-2.5">
              {post.comments.map((comment) => (
                <div
                  key={comment.id}
                  className="rounded-xl border border-[#EFEFF4] bg-[#F9F9FB] p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <AuthorIdentity
                      isAnonymous={comment.isAnonymous}
                      author={comment.isAnonymous ? undefined : comment.author}
                      timestamp={comment.timestamp}
                      compact
                      onAuthorClick={comment.isAnonymous ? undefined : onAuthorClick}
                    />
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[#2F2F38]">
                    {comment.content}
                  </p>
                  <div className="mt-2 flex items-center gap-3 text-[11px] font-medium text-[#7E7E8F]">
                    <button
                      type="button"
                      onClick={() => onToggleCommentLike(post.id, comment.id)}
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
                      onClick={() =>
                        setReplyingToId(replyingToId === comment.id ? null : comment.id)
                      }
                      className="inline-flex items-center gap-1 hover:text-indigo-600 transition"
                    >
                      <CornerDownRight className="h-3 w-3" />
                      Reply
                    </button>
                  </div>

                  {/* Nested replies */}
                  {comment.replies.length > 0 && (
                    <div className="mt-2.5 space-y-2 border-l-2 border-indigo-100 pl-3">
                      {comment.replies.map((rep) => (
                        <div key={rep.id} className="rounded-lg bg-white p-2.5 border border-[#EFEFF4]">
                          <AuthorIdentity
                            isAnonymous={rep.isAnonymous}
                            author={rep.isAnonymous ? undefined : rep.author}
                            timestamp={rep.timestamp}
                            compact
                            onAuthorClick={rep.isAnonymous ? undefined : onAuthorClick}
                          />
                          <p className="mt-1.5 text-xs text-[#2F2F38]">{rep.content}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Inline reply box */}
                  {replyingToId === comment.id && (
                    <form
                      onSubmit={(e) => handleReplySubmit(e, comment.id)}
                      className="mt-2.5 space-y-2 border-t border-[#E4E4EA] pt-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-medium text-[#525260]">
                          Reply identity:
                        </span>
                        <button
                          type="button"
                          onClick={() => setReplyAnon((v) => !v)}
                          className={cn(
                            'rounded-full px-2.5 py-0.5 text-[11px] font-semibold border transition',
                            replyAnon
                              ? 'bg-slate-900 text-indigo-200 border-slate-900'
                              : 'bg-white text-slate-700 border-[#E4E4EA]'
                          )}
                        >
                          {replyAnon ? 'Anonymous Student' : 'Public Profile'}
                        </button>
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={replyText}
                          onChange={(e) => setReplyText(e.target.value)}
                          placeholder="Write a reply..."
                          className="flex-1 rounded-lg border border-[#E4E4EA] bg-white px-3 py-1.5 text-xs focus:border-indigo-400 focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={!replyText.trim()}
                          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
                        >
                          Send
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </article>
  );
};
