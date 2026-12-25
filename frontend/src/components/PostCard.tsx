import { createMutationLocks, clearSubmittedDraft } from '../services/mutationOwnership';
import { useCallbackProps } from '../hooks/useCallbackProps';
import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  CornerDownRight,
  Edit3,
  Heart,
  Lock,
  MessageCircle,
  MoreHorizontal,
  Plus,
  Send,
  Share2,
  ShieldAlert,
  ThumbsUp,
  Trash2,
  UserX,
  Flag,
} from 'lucide-react';
import { UserAvatar } from './UserAvatar';
import { Modal } from './Modal';
import { apiClient, isBackendConfigured } from '../services/api';
import type {
  CommunityPost,
  MediaAttachmentItem,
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
import { MediaGallery } from './media/MediaGallery';
import {
  MediaAttachmentPicker,
  type PendingAttachmentItem,
} from './media/MediaAttachmentPicker';

let sharedAudioCtx: AudioContext | null = null;
function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  return sharedAudioCtx;
}

interface SoundProfile {
  notes: number[];
  gap: number;
  duration: number;
  volume: number;
  wave?: OscillatorType;
}

const SOUND_2: SoundProfile = {
  notes: [659.25, 830.61, 987.77, 1318.51],
  gap: 0.09,
  duration: 0.85,
  volume: 0.25,
};

const SOUND_7: SoundProfile = {
  notes: [987.77, 1174.66, 1318.51, 1567.98, 1760, 2093],
  gap: 0.05,
  duration: 0.75,
  volume: 0.18,
};

const SOUND_13: SoundProfile = {
  notes: [587.33, 880.0, 1174.66, 1479.98],
  gap: 0.075,
  duration: 0.95,
  volume: 0.24,
};

const SOUND_17: SoundProfile = {
  notes: [1174.66, 1396.91, 1760, 2093, 2349.32],
  gap: 0.04,
  duration: 0.75,
  volume: 0.18,
};

const SOUND_21: SoundProfile = {
  notes: [329.63, 415.3, 493.88, 659.25, 830.61],
  gap: 0.035,
  duration: 1.3,
  volume: 0.23,
};

const SOUND_23: SoundProfile = {
  notes: [440, 554.37, 659.25, 880, 1108.73, 1318.51],
  gap: 0.05,
  duration: 0.95,
  volume: 0.24,
  wave: 'triangle',
};

const SOUND_24: SoundProfile = {
  notes: [1046.5, 1318.51, 1567.98],
  gap: 0.055,
  duration: 0.7,
  volume: 0.24,
  wave: 'sine',
};

const SOUND_25: SoundProfile = {
  notes: [1318.51, 1174.66, 1567.98, 1760, 2093],
  gap: 0.06,
  duration: 0.85,
  volume: 0.2,
  wave: 'sine',
};

const SOUND_26: SoundProfile = {
  notes: [392, 493.88, 587.33, 783.99, 987.77],
  gap: 0.065,
  duration: 1.0,
  volume: 0.25,
  wave: 'triangle',
};

const SOUND_27: SoundProfile = {
  notes: [523.25, 659.25, 783.99, 987.77, 1318.51],
  gap: 0.055,
  duration: 1.1,
  volume: 0.23,
  wave: 'sine',
};

const LIKE_SOUNDS: SoundProfile[] = [
  SOUND_2,
  SOUND_7,
  SOUND_13,
  SOUND_17,
  SOUND_21,
  SOUND_23,
  SOUND_24,
  SOUND_25,
  SOUND_26,
  SOUND_27,
];

export async function playConfessionSound(
  type: 'tab' | 'reveal' | 'like' | 'emoji' | 'rose'
): Promise<void> {
  try {
    const audioCtx = getAudioContext();
    if (!audioCtx) return;
    await audioCtx.resume();

    let profile: SoundProfile;
    if (type === 'tab') {
      profile = SOUND_7;
    } else if (type === 'reveal') {
      profile = SOUND_2;
    } else if (type === 'like') {
      profile = LIKE_SOUNDS[Math.floor(Math.random() * LIKE_SOUNDS.length)];
    } else if (type === 'emoji') {
      profile = SOUND_17;
    } else {
      profile = SOUND_21;
    }

    const now = audioCtx.currentTime;
    profile.notes.forEach((freq, idx) => {
      const start = now + idx * profile.gap;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = profile.wave ?? 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(profile.volume, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + profile.duration);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(start);
      osc.stop(start + profile.duration + 0.03);
    });
  } catch {
    // Ignore autoplay/audio context errors
  }
}

export interface RomanticBurstOptions {
  minSize?: number;
  maxSize?: number;
  spreadX?: number;
  minY?: number;
  maxY?: number;
  duration?: number;
}

export function spawnRomanticBurst(
  eventOrEl: React.MouseEvent | HTMLElement | null,
  emojis: string[],
  count = 22,
  options?: RomanticBurstOptions
): void {
  if (typeof document === 'undefined' || emojis.length === 0) return;

  let x = window.innerWidth / 2;
  let y = window.innerHeight / 2;

  if (eventOrEl) {
    if ('clientX' in eventOrEl) {
      if (eventOrEl.clientX > 0 || eventOrEl.clientY > 0) {
        x = eventOrEl.clientX;
        y = eventOrEl.clientY;
      } else if (eventOrEl.currentTarget instanceof HTMLElement) {
        const rect = eventOrEl.currentTarget.getBoundingClientRect();
        x = rect.left + rect.width / 2;
        y = rect.top + rect.height / 2;
      }
    } else if (eventOrEl instanceof HTMLElement) {
      const rect = eventOrEl.getBoundingClientRect();
      x = rect.left + rect.width / 2;
      y = rect.top + rect.height / 2;
    }
  }

  const minSize = options?.minSize ?? 20;
  const maxSize = options?.maxSize ?? 28;
  const spreadX = options?.spreadX ?? 280;
  const minY = options?.minY ?? -260;
  const maxY = options?.maxY ?? -120;
  const baseDuration = options?.duration ?? 1300;

  for (let i = 0; i < count; i++) {
    const span = document.createElement('span');
    span.textContent = emojis[Math.floor(Math.random() * emojis.length)];
    const size = minSize + Math.random() * (maxSize - minSize);
    span.style.cssText = `
      position: fixed;
      left: ${x}px;
      top: ${y}px;
      font-size: ${size}px;
      line-height: 1;
      pointer-events: none;
      z-index: 99999;
      user-select: none;
      transform: translate(-50%, -50%);
    `;
    document.body.appendChild(span);

    const dx = (Math.random() - 0.5) * spreadX;
    const dy = minY + Math.random() * (maxY - minY);
    const rot = (Math.random() - 0.5) * 110;
    const duration = baseDuration + Math.random() * 500;

    try {
      const anim = span.animate(
        [
          { transform: 'translate(-50%, -50%) scale(0.4) rotate(0deg)', opacity: 1 },
          {
            transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(1.35) rotate(${rot}deg)`,
            opacity: 0,
          },
        ],
        {
          duration,
          easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
          fill: 'forwards',
        }
      );
      anim.onfinish = () => span.remove();
    } catch {
      setTimeout(() => span.remove(), duration);
    }
  }
}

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
  roomId?: string;
  shared?: boolean;
  depth?: number;
  isAdminView: boolean;
  currentUserId?: string;
  currentUserDisplayName: string;
  expandedIds: Record<string, boolean>;
  onToggleExpand: (commentId: string) => void;
  replyTarget: { parentCommentId: string; replyToAuthor: string } | null;
  replyText: string;
  replyAnon: boolean;
  replyAttachments: PendingAttachmentItem[];
  isSubmittingReply: boolean;
  onSetReplyTarget: (target: { parentCommentId: string; replyToAuthor: string } | null) => void;
  onSetReplyText: (text: string) => void;
  onSetReplyAnon: (anon: boolean) => void;
  onSetReplyAttachments: React.Dispatch<React.SetStateAction<PendingAttachmentItem[]>>;
  onReplySubmit: (e: React.FormEvent) => void;
  onToggleCommentLike: (postId: string, commentId: string) => void;
  onDeleteComment?: (postId: string, commentId: string) => void;
  onReportComment?: () => void;
  onAuthorClick?: (author: PublicAuthor) => void;
  hideInlineCommentComposer?: boolean;
  onSelectReplyTarget?: (target: { parentCommentId: string; replyToAuthor: string } | null) => void;
  showCommentAttachments?: boolean;
}

const CommentNode: React.FC<CommentNodeProps> = ({
  comment,
  postId,
  roomId,
  shared,
  depth = 0,
  isAdminView,
  currentUserId,
  currentUserDisplayName,
  expandedIds,
  onToggleExpand,
  replyTarget,
  replyText,
  replyAnon,
  replyAttachments,
  isSubmittingReply,
  onSetReplyTarget,
  onSetReplyText,
  onSetReplyAnon,
  onSetReplyAttachments,
  onReplySubmit,
  onToggleCommentLike,
  onDeleteComment,
  onReportComment,
  onAuthorClick,
  hideInlineCommentComposer = false,
  onSelectReplyTarget,
  showCommentAttachments = false,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const visibleReplies = (comment.replies ?? []).filter((r) =>
    isAdminView ? r.moderationStatus !== 'removed' : r.moderationStatus === 'published'
  );
  const repliesExpanded = Boolean(expandedIds[comment.id]);

  const commentAuthorLabel =
    comment.isAnonymous || !comment.author ? 'Anonymous Student' : comment.author.name;

  const isReplyingHere = replyTarget?.parentCommentId === comment.id;
  const isOwn = Boolean(
    comment.isOwnComment ||
      (currentUserId &&
        (comment.realAuthorId === currentUserId ||
          (!comment.isAnonymous && comment.author?.id === currentUserId)))
  );
  const canDelete = Boolean(onDeleteComment && (isOwn || isAdminView));

  return (
    <div
      className={cn(
        'min-w-0 rounded-xl border border-[#E7E3DC] p-2.5 sm:p-3',
        depth === 0 ? 'bg-[#F5F2EC]' : 'bg-white'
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
        {(canDelete || (!isOwn && onReportComment)) && (
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              className="rounded-lg p-1 text-[#77766F] hover:bg-white/80 hover:text-[#20211F] transition"
              aria-label="Reply options"
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </button>
            {menuOpen && (
              <div className="absolute right-0 top-full mt-1 w-32 rounded-xl border border-[#E7E3DC] bg-white p-1 shadow-lg z-20">
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onDeleteComment?.(postId, comment.id);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete
                  </button>
                )}
                {!isOwn && onReportComment && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onReportComment();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                  >
                    <Flag className="h-3.5 w-3.5" />
                    Report
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      <div className="mt-2 space-y-1.5">
        {(comment.content.trim().length > 0 || comment.replyToAuthor) && (
          <p className="break-words text-[14px] leading-[1.45] text-neutral-900">
            {comment.replyToAuthor && (
              <span className="mr-1.5 inline-flex items-center rounded-md bg-[#EDF1EE] px-1.5 py-0.5 text-[11px] font-semibold text-[#526457]">
                @{comment.replyToAuthor}
              </span>
            )}
            {comment.content}
          </p>
        )}

        {showCommentAttachments && comment.attachments && comment.attachments.length > 0 && (
          <MediaGallery
            attachments={comment.attachments.slice(0, 1)}
            altPrefix="Reply attachment"
            compact
            disableLightbox
            interactive
            viewerSource={{ postId, commentId: comment.id, roomId, shared }}
          />
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2.5 text-[11px] font-medium text-[#77766F]">
        <button
          type="button"
          onClick={() => onToggleCommentLike(postId, comment.id)}
          className={cn(
            'inline-flex items-center gap-1 py-0.5 hover:text-rose-600 transition',
            comment.likedByMe && 'text-rose-600'
          )}
          aria-label={`Like comment: ${comment.likes}`}
        >
          <Heart
            className={cn('h-3 w-3', comment.likedByMe && 'fill-rose-500 text-rose-500')}
          />
          <span className="tabular-nums">{comment.likes}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            if (onSelectReplyTarget) {
              onSelectReplyTarget(
                isReplyingHere
                  ? null
                  : {
                      parentCommentId: comment.id,
                      replyToAuthor: commentAuthorLabel,
                    }
              );
              return;
            }
            onSetReplyTarget(
              isReplyingHere
                ? null
                : {
                  parentCommentId: comment.id,
                  replyToAuthor: commentAuthorLabel,
                }
            );
          }}
          className="inline-flex items-center gap-1 py-0.5 hover:text-[#526457] transition cursor-pointer"
        >
          <CornerDownRight className="h-3 w-3" />
          Reply
        </button>

        {visibleReplies.length > 0 && (
          <button
            type="button"
            onClick={() => onToggleExpand(comment.id)}
            aria-expanded={repliesExpanded}
            aria-label={
              repliesExpanded
                ? `Hide ${visibleReplies.length} ${visibleReplies.length === 1 ? 'reply' : 'replies'}`
                : `View ${visibleReplies.length} ${visibleReplies.length === 1 ? 'reply' : 'replies'}`
            }
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-[#526457] hover:bg-[#EDF1EE]/80 transition cursor-pointer"
          >
            <span>
              {repliesExpanded
                ? 'Hide replies'
                : `View ${visibleReplies.length} ${visibleReplies.length === 1 ? 'reply' : 'replies'
                }`}
            </span>
            <ChevronDown
              className={cn(
                'h-3.5 w-3.5 transition-transform duration-150',
                repliesExpanded && 'rotate-180'
              )}
            />
          </button>
        )}
      </div>

      {!hideInlineCommentComposer && isReplyingHere && (
        <form
          onSubmit={onReplySubmit}
          className="mt-2.5 space-y-2 border-t border-[#E7E3DC] pt-2.5 animate-fade-up"
        >
          <p className="text-[11px] font-semibold text-[#526457]">
            Replying to {replyTarget.replyToAuthor}
          </p>
          <div className="flex min-w-0 gap-2">
            <input
              type="text"
              value={replyText}
              onChange={(e) => onSetReplyText(e.target.value)}
              placeholder={`Replying to ${replyTarget.replyToAuthor}...`}
              className="min-w-0 flex-1 rounded-lg border border-[#E7E3DC] bg-white px-3 py-1.5 text-xs focus:border-[#526457] focus:outline-none"
              autoFocus
            />
            <button
              type="submit"
              disabled={
                isSubmittingReply ||
                replyAttachments.some((a) => a.status === 'compressing' || a.status === 'uploading' || a.status === 'error') ||
                (!replyText.trim() && !replyAttachments.some((a) => a.status === 'done'))
              }
              className="shrink-0 rounded-lg bg-[#526457] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#435348] disabled:opacity-40 cursor-pointer"
            >
              {isSubmittingReply ? 'Sending...' : 'Send'}
            </button>
          </div>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <IdentitySelectorPill
              displayName={currentUserDisplayName}
              isAnonymous={replyAnon}
              onChange={onSetReplyAnon}
            />
            <MediaAttachmentPicker
              items={replyAttachments}
              onChange={onSetReplyAttachments}
              purpose="reply_image"
              maxItems={1}
              compact
              label="Image"
              disabled={isSubmittingReply}
            />
          </div>
        </form>
      )}

      {visibleReplies.length > 0 && repliesExpanded && (
        <div
          className={cn(
            'mt-2.5 space-y-2 border-l border-stone-300/90 animate-fade-up',
            depth < 2 ? 'pl-2.5 sm:pl-3' : 'pl-2'
          )}
        >
          {visibleReplies.map((rep) => (
            <CommentNode
              key={rep.id}
              comment={rep}
              postId={postId}
              roomId={roomId}
              shared={shared}
              depth={depth + 1}
              isAdminView={isAdminView}
              currentUserId={currentUserId}
              currentUserDisplayName={currentUserDisplayName}
              expandedIds={expandedIds}
              onToggleExpand={onToggleExpand}
              replyTarget={replyTarget}
              replyText={replyText}
              replyAnon={replyAnon}
              replyAttachments={replyAttachments}
              isSubmittingReply={isSubmittingReply}
              onSetReplyTarget={onSetReplyTarget}
              onSetReplyText={onSetReplyText}
              onSetReplyAnon={onSetReplyAnon}
              onSetReplyAttachments={onSetReplyAttachments}
              onReplySubmit={onReplySubmit}
              onToggleCommentLike={onToggleCommentLike}
              onDeleteComment={onDeleteComment}
              onReportComment={onReportComment}
              onAuthorClick={onAuthorClick}
              showCommentAttachments={showCommentAttachments}
              hideInlineCommentComposer={hideInlineCommentComposer}
              onSelectReplyTarget={onSelectReplyTarget}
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
  onAddComment: (
    postId: string,
    content: string,
    isAnonymous: boolean,
    mediaIds?: string[],
    attachments?: MediaAttachmentItem[]
  ) => void | Promise<boolean>;
  onAddReply: (
    postId: string,
    parentCommentId: string,
    content: string,
    isAnonymous: boolean,
    replyToAuthor?: string,
    mediaIds?: string[],
    attachments?: MediaAttachmentItem[]
  ) => void | Promise<boolean>;
  onDeleteComment?: (postId: string, commentId: string) => void;
  onToggleCommentLike: (postId: string, commentId: string) => void;
  onReportPost: (post: CommunityPost) => void;
  onBlockAuthor?: (author: PublicAuthor) => void;
  onAuthorClick?: (author: PublicAuthor) => void;
  onTagClick?: (tag: string) => void;
  onOpenDetail?: (postId: string) => void;
  isFeedPreview?: boolean;
  defaultCommentsOpen?: boolean;
  onSelectReplyTarget?: (target: { parentCommentId: string; replyToAuthor: string } | null) => void;
  externalReplyTarget?: { parentCommentId: string; replyToAuthor: string } | null;
  hideInlineCommentComposer?: boolean;
  previewMode?: boolean;
  romanticConfessionCard?: boolean;
}

const PostCardContent: React.FC<PostCardProps> = ({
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
  onDeleteComment,
  onToggleCommentLike,
  onReportPost,
  onBlockAuthor,
  onAuthorClick,
  onTagClick,
  onOpenDetail,
  isFeedPreview = false,
  defaultCommentsOpen = false,
  hideInlineCommentComposer = false,
  onSelectReplyTarget,
  externalReplyTarget,
  previewMode = false,
  romanticConfessionCard = true,
}) => {
  const [showComments, setShowComments] = useState(defaultCommentsOpen);
  const [expandedCommentIds, setExpandedCommentIds] = useState<Record<string, boolean>>({});
  const [commentText, setCommentText] = useState('');
  const [commentAnon, setCommentAnon] = useState(defaultAnonymous);
  const [commentAttachments, setCommentAttachments] = useState<PendingAttachmentItem[]>([]);
  const [isSubmittingComment, setIsSubmittingComment] = useState(false);
  const [replyTarget, setReplyTarget] = useState<{
    parentCommentId: string;
    replyToAuthor: string;
  } | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replyAnon, setReplyAnon] = useState(defaultAnonymous);
  const [replyAttachments, setReplyAttachments] = useState<PendingAttachmentItem[]>([]);
  const [isSubmittingReply, setIsSubmittingReply] = useState(false);
  useEffect(() => {
    if (externalReplyTarget?.parentCommentId) {
      setExpandedCommentIds((prev) =>
        prev[externalReplyTarget.parentCommentId]
          ? prev
          : { ...prev, [externalReplyTarget.parentCommentId]: true }
      );
    }
  }, [externalReplyTarget?.parentCommentId]);

  const [menuOpen, setMenuOpen] = useState(false);
  const [reactionTrayOpen, setReactionTrayOpen] = useState(false);
  const [poppingReaction, setPoppingReaction] = useState<string | null>(null);
  const [reactorsOpen, setReactorsOpen] = useState(false);
  const [reactorsLoading, setReactorsLoading] = useState(false);
  const [reactorsList, setReactorsList] = useState<
    Array<{
      userId: string;
      type: ReactionType;
      displayName: string;
      department?: string;
      year?: string;
      avatarId?: string | null;
      initials: string;
    }>
  >([]);

  const openReactorsModal = async () => {
    setReactorsOpen(true);
    const fallback = post.recentReactors ?? [];
    setReactorsList(fallback);
    if (!isBackendConfigured()) return;
    setReactorsLoading(true);
    try {
      const res = await apiClient.getPostReactions(post.id);
      setReactorsList(
        res.reactors.map((r) => {
          const name = r.displayName || 'Student';
          const initials =
            name
              .split(/\s+/)
              .filter(Boolean)
              .slice(0, 2)
              .map((part) => part[0]?.toUpperCase() || '')
              .join('') || 'ST';
          return {
            userId: r.userId,
            type: r.type,
            displayName: name,
            department: r.department || '',
            year: r.year || '',
            avatarId: r.avatarId,
            initials,
          };
        })
      );
    } catch {
      // Keep fallback recentReactors list
    } finally {
      setReactorsLoading(false);
    }
  };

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

  const buildReadyAttachments = (items: PendingAttachmentItem[]): {
    mediaIds: string[];
    attachments: MediaAttachmentItem[];
  } => {
    const doneItems = items.filter((it) => it.status === 'done');
    const mediaIds = doneItems
      .map((it) => it.mediaId)
      .filter((id): id is string => Boolean(id));
    const attachments: MediaAttachmentItem[] = doneItems
      .filter((it) => Boolean(it.url))
      .map((it, idx) => ({
        id: it.mediaId || `${it.localId}-${idx}`,
        mediaId: it.mediaId || it.localId,
        kind: 'image',
        mimeType: it.file.type || 'image/webp',
        sizeBytes: it.file.size,
        url: it.url || null,
        originalUrl: it.url || null,
      }));
    return { mediaIds, attachments };
  };

  const [composerLocks] = useState(createMutationLocks);
  const currentReply = useRef({ replyTarget, replyText, replyAttachments });
  currentReply.current = { replyTarget, replyText, replyAttachments };

  const handleCommentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (commentAttachments.some((a) => a.status === 'compressing' || a.status === 'uploading' || a.status === 'error')) return;
    const content = commentText.trim();
    const { mediaIds, attachments } = buildReadyAttachments(commentAttachments);
    if (!content && !attachments.length) return;
    const op = composerLocks.begin('comment');
    if (!op) return;
    setIsSubmittingComment(true);
    setShowComments(true);
    try {
      const ok = await onAddComment(post.id, content, commentAnon, mediaIds, attachments);
      if (ok !== false && op.owns()) {
        setCommentText((current) => clearSubmittedDraft(current, commentText, ''));
        setCommentAttachments((current) => clearSubmittedDraft(current, commentAttachments, []));
      }
    } finally {
      if (op.owns()) setIsSubmittingComment(false);
      op.release();
    }
  };

  const handleToggleExpand = (commentId: string) => {
    setExpandedCommentIds((prev) => ({ ...prev, [commentId]: !prev[commentId] }));
  };

  const handleReplySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyTarget || replyAttachments.some((a) => a.status === 'compressing' || a.status === 'uploading' || a.status === 'error')) return;
    const content = replyText.trim();
    const { mediaIds, attachments } = buildReadyAttachments(replyAttachments);
    if ((!content && !attachments.length) || attachments.length > 1) return;
    const op = composerLocks.begin('reply');
    if (!op) return;
    setIsSubmittingReply(true);
    setExpandedCommentIds((prev) => ({ ...prev, [replyTarget.parentCommentId]: true }));
    try {
      const ok = await onAddReply(post.id, replyTarget.parentCommentId, content, replyAnon,
        replyTarget.replyToAuthor, mediaIds, attachments);
      const current = currentReply.current;
      if (ok !== false && op.owns() && current.replyTarget === replyTarget) {
        setReplyText((value) => clearSubmittedDraft(value, replyText, ''));
        setReplyAttachments((value) => clearSubmittedDraft(value, replyAttachments, []));
        if (current.replyText === replyText && current.replyAttachments === replyAttachments) setReplyTarget(null);
      }
    } finally {
      if (op.owns()) setIsSubmittingReply(false);
      op.release();
    }
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editContent.trim() || !onEditPost) return;
    onEditPost(post.id, editTitle.trim() || undefined, editContent.trim());
    setEditing(false);
  };

  const isConfession = post.category === 'confession' && romanticConfessionCard;
  const [revealed, setRevealed] = useState(false);
  const [likeBurstKey, setLikeBurstKey] = useState(0);
  const [confessionReactions, setConfessionReactions] = useState<
    Record<'😍' | '🥺' | '😭' | '🔥', { count: number; active: boolean }>
  >({
    '😍': { count: 0, active: false },
    '🥺': { count: 0, active: false },
    '😭': { count: 0, active: false },
    '🔥': { count: 0, active: false },
  });
  const [roseSent, setRoseSent] = useState(false);

  const catMeta = CATEGORY_META[post.category] ?? CATEGORY_META.campus_voice;
  const visibleComments = post.comments.filter((c) =>
    isAdminView ? c.moderationStatus !== 'removed' : c.moderationStatus === 'published'
  );
  const totalCommentCount = Math.max(post.commentCount ?? 0, countCommentsRecursive(visibleComments, isAdminView));
  const cardCanOpenDetail = Boolean(isFeedPreview && !previewMode && onOpenDetail);

  return (
    <article
      data-scroll-anchor={'post:' + post.id}
      onClick={
        cardCanOpenDetail
          ? (e) => {
              const target = e.target as HTMLElement | null;
              if (target?.closest('button, a, input, textarea, select, [role="button"], form')) {
                return;
              }
              onOpenDetail!(post.id);
            }
          : undefined
      }
      style={
        isConfession
          ? {
              borderRadius: '32px 12px 32px 12px',
              background:
                'linear-gradient(135deg, #FFE4EC 0%, #FFF2F6 50%, #FFDCE7 100%)',
              border: '2px solid rgba(255, 77, 121, 0.78)',
              boxShadow: '0 14px 34px -6px rgba(255, 77, 121, 0.32)',
            }
          : undefined
      }
      className={cn(
        isConfession
          ? 'relative overflow-visible p-4 sm:p-5 transition-all duration-200'
          : hideInlineCommentComposer
            ? 'rounded-2xl border border-black/[0.06] bg-[#FCFBF9] p-4 sm:p-5 shadow-[0_2px_10px_rgba(0,0,0,0.03)]'
            : 'rounded-2xl border border-black/[0.06] bg-[#FCFBF9] p-3.5 sm:p-4 shadow-[0_2px_10px_rgba(0,0,0,0.03)] transition-colors duration-150 hover:border-black/[0.12]',
        cardCanOpenDetail && 'cursor-pointer'
      )}
    >
      {isConfession && (
        <>
          {/* Custom SVG Botanical Cherry Blossom Vine — Top-Left Corner */}
          <svg
            aria-hidden="true"
            viewBox="0 0 128 128"
            fill="none"
            className="pointer-events-none absolute -top-3.5 -left-3.5 z-10 h-24 w-24 sm:h-28 sm:w-28 drop-shadow-xs"
          >
            {/* Curved botanical stem */}
            <path
              d="M14 96 C 14 48, 30 22, 86 14"
              stroke="#FF5C8A"
              strokeWidth="1.8"
              strokeLinecap="round"
              opacity="0.82"
            />
            <path
              d="M28 42 C 20 30, 14 22, 12 14"
              stroke="#FF5C8A"
              strokeWidth="1.35"
              strokeLinecap="round"
              opacity="0.7"
            />
            {/* Sage-green leaves */}
            <path d="M52 20 C 58 10, 70 10, 72 18 C 64 22, 56 22, 52 20 Z" fill="#84A98C" opacity="0.85" />
            <path d="M18 66 C 8 60, 8 48, 16 46 C 21 53, 21 61, 18 66 Z" fill="#84A98C" opacity="0.82" />
            <path d="M36 30 C 38 20, 48 16, 52 22 C 46 28, 40 30, 36 30 Z" fill="#84A98C" opacity="0.78" />
            {/* Main Cherry Blossom at curve */}
            <g transform="translate(26, 28)">
              <ellipse cx="0" cy="-10" rx="6.5" ry="9" fill="#FFB3C6" />
              <ellipse cx="9.5" cy="-3" rx="6.5" ry="9" transform="rotate(72 9.5 -3)" fill="#FFB3C6" />
              <ellipse cx="6" cy="8" rx="6.5" ry="9" transform="rotate(144 6 8)" fill="#FFB3C6" />
              <ellipse cx="-6" cy="8" rx="6.5" ry="9" transform="rotate(-144 -6 8)" fill="#FFB3C6" />
              <ellipse cx="-9.5" cy="-3" rx="6.5" ry="9" transform="rotate(-72 -9.5 -3)" fill="#FFB3C6" />
              <circle cx="0" cy="0" r="6" fill="#FF758F" opacity="0.85" />
              <circle cx="0" cy="0" r="2.6" fill="#FFD166" />
              <circle cx="-2.2" cy="-2" r="0.9" fill="#FFD166" />
              <circle cx="2.4" cy="-1.5" r="0.9" fill="#FFD166" />
              <circle cx="0.5" cy="2.6" r="0.9" fill="#FFD166" />
            </g>
            {/* Secondary Blossom right */}
            <g transform="translate(66, 16) scale(0.68)">
              <ellipse cx="0" cy="-10" rx="6.5" ry="9" fill="#FFB3C6" />
              <ellipse cx="9.5" cy="-3" rx="6.5" ry="9" transform="rotate(72 9.5 -3)" fill="#FFB3C6" />
              <ellipse cx="6" cy="8" rx="6.5" ry="9" transform="rotate(144 6 8)" fill="#FFB3C6" />
              <ellipse cx="-6" cy="8" rx="6.5" ry="9" transform="rotate(-144 -6 8)" fill="#FFB3C6" />
              <ellipse cx="-9.5" cy="-3" rx="6.5" ry="9" transform="rotate(-72 -9.5 -3)" fill="#FFB3C6" />
              <circle cx="0" cy="0" r="5" fill="#FF758F" opacity="0.85" />
              <circle cx="0" cy="0" r="2.2" fill="#FFD166" />
            </g>
            {/* Rosebud lower-left */}
            <g transform="translate(15, 72) scale(0.6)">
              <ellipse cx="0" cy="-9" rx="6" ry="8.5" fill="#FF758F" />
              <ellipse cx="8" cy="-2" rx="6" ry="8.5" transform="rotate(68 8 -2)" fill="#FFB3C6" />
              <ellipse cx="-8" cy="-2" rx="6" ry="8.5" transform="rotate(-68 -8 -2)" fill="#FFB3C6" />
              <circle cx="0" cy="0" r="2.5" fill="#FFD166" />
            </g>
            {/* 4-point sparkles */}
            <path d="M96 14 L97.5 18 L101.5 19.5 L97.5 21 L96 25 L94.5 21 L90.5 19.5 L94.5 18 Z" fill="#FF5C8A" opacity="0.8" />
            <path d="M46 46 L47 48.5 L49.5 49.5 L47 50.5 L46 53 L45 50.5 L42.5 49.5 L45 48.5 Z" fill="#FFD166" opacity="0.9" />
          </svg>

          {/* Custom SVG Botanical Cherry Blossom & Rosebud Vine — Bottom-Right Corner */}
          <svg
            aria-hidden="true"
            viewBox="0 0 128 128"
            fill="none"
            className="pointer-events-none absolute -bottom-3.5 -right-3.5 z-10 h-24 w-24 sm:h-28 sm:w-28 drop-shadow-xs"
          >
            {/* Curved botanical stem */}
            <path
              d="M114 32 C 114 80, 98 106, 42 114"
              stroke="#FF5C8A"
              strokeWidth="1.8"
              strokeLinecap="round"
              opacity="0.82"
            />
            <path
              d="M100 86 C 108 98, 114 106, 116 114"
              stroke="#FF5C8A"
              strokeWidth="1.35"
              strokeLinecap="round"
              opacity="0.7"
            />
            {/* Sage-green leaves */}
            <path d="M76 108 C 70 118, 58 118, 56 110 C 64 106, 72 106, 76 108 Z" fill="#84A98C" opacity="0.85" />
            <path d="M110 62 C 120 68, 120 80, 112 82 C 107 75, 107 67, 110 62 Z" fill="#84A98C" opacity="0.82" />
            <path d="M92 98 C 90 108, 80 112, 76 106 C 82 100, 88 98, 92 98 Z" fill="#84A98C" opacity="0.78" />
            {/* Main Cherry Blossom at curve */}
            <g transform="translate(102, 100)">
              <ellipse cx="0" cy="-10" rx="6.5" ry="9" fill="#FFB3C6" />
              <ellipse cx="9.5" cy="-3" rx="6.5" ry="9" transform="rotate(72 9.5 -3)" fill="#FFB3C6" />
              <ellipse cx="6" cy="8" rx="6.5" ry="9" transform="rotate(144 6 8)" fill="#FFB3C6" />
              <ellipse cx="-6" cy="8" rx="6.5" ry="9" transform="rotate(-144 -6 8)" fill="#FFB3C6" />
              <ellipse cx="-9.5" cy="-3" rx="6.5" ry="9" transform="rotate(-72 -9.5 -3)" fill="#FFB3C6" />
              <circle cx="0" cy="0" r="6" fill="#FF758F" opacity="0.85" />
              <circle cx="0" cy="0" r="2.6" fill="#FFD166" />
              <circle cx="-2.2" cy="-2" r="0.9" fill="#FFD166" />
              <circle cx="2.4" cy="-1.5" r="0.9" fill="#FFD166" />
              <circle cx="0.5" cy="2.6" r="0.9" fill="#FFD166" />
            </g>
            {/* Secondary Blossom bottom-left */}
            <g transform="translate(62, 112) scale(0.68)">
              <ellipse cx="0" cy="-10" rx="6.5" ry="9" fill="#FFB3C6" />
              <ellipse cx="9.5" cy="-3" rx="6.5" ry="9" transform="rotate(72 9.5 -3)" fill="#FFB3C6" />
              <ellipse cx="6" cy="8" rx="6.5" ry="9" transform="rotate(144 6 8)" fill="#FFB3C6" />
              <ellipse cx="-6" cy="8" rx="6.5" ry="9" transform="rotate(-144 -6 8)" fill="#FFB3C6" />
              <ellipse cx="-9.5" cy="-3" rx="6.5" ry="9" transform="rotate(-72 -9.5 -3)" fill="#FFB3C6" />
              <circle cx="0" cy="0" r="5" fill="#FF758F" opacity="0.85" />
              <circle cx="0" cy="0" r="2.2" fill="#FFD166" />
            </g>
            {/* Rosebud upper-right */}
            <g transform="translate(113, 54) scale(0.6)">
              <ellipse cx="0" cy="-9" rx="6" ry="8.5" fill="#FF758F" />
              <ellipse cx="8" cy="-2" rx="6" ry="8.5" transform="rotate(68 8 -2)" fill="#FFB3C6" />
              <ellipse cx="-8" cy="-2" rx="6" ry="8.5" transform="rotate(-68 -8 -2)" fill="#FFB3C6" />
              <circle cx="0" cy="0" r="2.5" fill="#FFD166" />
            </g>
            {/* 4-point sparkles */}
            <path d="M32 114 L33.5 110 L37.5 108.5 L33.5 107 L32 103 L30.5 107 L26.5 108.5 L30.5 110 Z" fill="#FF5C8A" opacity="0.8" />
            <path d="M82 82 L83 79.5 L85.5 78.5 L83 77.5 L82 75 L81 77.5 L78.5 78.5 L81 79.5 Z" fill="#FFD166" opacity="0.9" />
          </svg>
        </>
      )}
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
                  {!isOwnPost && (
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
                  )}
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
          {(() => {
            const isLongPost =
              isFeedPreview &&
              !previewMode &&
              (post.content.length > 240 ||
                (post.content.match(/\n/g)?.length ?? 0) >= 4);
            const canOpenDetail = Boolean(isFeedPreview && !previewMode && onOpenDetail);

            if (isConfession) {
              return (
                <div className="relative space-y-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {revealed && (
                      <span className="inline-flex items-center rounded-full border border-[#FF5C8A]/45 bg-white/85 px-2.5 py-0.5 text-[10px] font-bold text-[#E11D48] shadow-2xs">
                        💖 REVEALED
                      </span>
                    )}
                    {post.confessionTargetName && (
                      <span className="inline-flex items-center rounded-full border border-[#FF5C8A]/40 bg-white/80 px-2.5 py-0.5 text-[11px] font-medium text-rose-700">
                        About: {post.confessionTargetName}
                      </span>
                    )}
                  </div>

                  {/* Unified Confession Body (No inner grey/white box) */}
                  <div className="relative py-2">
                    {!revealed ? (
                      <div className="relative min-h-[96px] pt-4">
                        <span className="pointer-events-none absolute -top-2 right-0 rotate-[6deg] rounded-lg border border-[#FF4D79]/50 bg-white/95 px-2.5 py-0.5 text-[9.5px] font-extrabold tracking-wide text-[#E11D48] shadow-xs">
                          TOP SECRET 👀 WHO IS IT?
                        </span>

                        <div
                          style={{
                            filter: 'blur(6px)',
                            userSelect: 'none',
                            opacity: 0.65,
                          }}
                          className="pointer-events-none space-y-1.5"
                        >
                          {post.title && (
                            <h3 className="font-display text-[15px] sm:text-base font-bold leading-snug text-[#20211F]">
                              {post.title}
                            </h3>
                          )}
                          <p className="text-[13.5px] sm:text-sm leading-relaxed text-[#1E293B] whitespace-pre-line break-words">
                            {post.content}
                          </p>
                        </div>

                        <div className="absolute inset-0 z-10 flex items-center justify-center">
                          <button
                            type="button"
                            onClick={(e) => {
                              setRevealed(true);
                              spawnRomanticBurst(
                                e,
                                ['🌸', '🌺', '🌷', '🌹', '💖', '❤️', '💕', '✨'],
                                40,
                                {
                                  minSize: 30,
                                  maxSize: 46,
                                  spreadX: 560,
                                  minY: -240,
                                  maxY: 140,
                                  duration: 1800,
                                }
                              );
                              void playConfessionSound('reveal');
                            }}
                            className="relative inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-[#3B0A1E] via-[#590D22] to-[#3B0A1E] px-4 py-2 pr-7 text-xs font-bold text-white shadow-[0_12px_26px_-6px_rgba(89,13,34,0.65)] hover:brightness-110 active:scale-95 transition-all cursor-pointer"
                          >
                            <span>✨ Tap to Reveal Secret ✨</span>
                            <span className="absolute -right-2.5 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-[#FF3E6C] text-white shadow-[0_0_12px_rgba(255,62,108,0.75)]">
                              <Lock className="h-3 w-3" />
                            </span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="relative pb-1">
                        <motion.div
                          initial={{ opacity: 0.4, scale: 0.96, filter: 'blur(8px)' }}
                          animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
                          transition={{ type: 'spring', stiffness: 320, damping: 24 }}
                          onClick={canOpenDetail ? () => onOpenDetail!(post.id) : undefined}
                          className={canOpenDetail ? 'cursor-pointer space-y-2' : 'space-y-2'}
                        >
                          {post.title && (
                            <h3 className="font-display text-[15px] sm:text-base font-bold leading-snug text-[#20211F]">
                              {post.title}
                            </h3>
                          )}
                          <p
                            className={
                              isFeedPreview
                                ? 'text-[15px] leading-[1.35] tracking-[-0.01em] font-normal text-neutral-900 whitespace-pre-line break-words'
                                : 'text-[17px] leading-[1.4] tracking-[-0.01em] font-normal text-neutral-900 whitespace-pre-line break-words'
                            }
                          >
                            {isLongPost && onOpenDetail ? (
                              <>
                                {(() => {
                                  const lines = post.content.split('\n');
                                  let snippet =
                                    lines.length > 4
                                      ? lines.slice(0, 4).join('\n')
                                      : post.content;
                                  if (snippet.length > 210) {
                                    snippet = snippet.slice(0, 210).replace(/\s+\S*$/, '');
                                  }
                                  return snippet.trimEnd();
                                })()}
                                {'... '}
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onOpenDetail(post.id);
                                  }}
                                  className="inline font-medium text-[14px] text-rose-700 hover:underline cursor-pointer"
                                >
                                  Show more
                                </button>
                              </>
                            ) : (
                              post.content
                            )}
                          </p>
                        </motion.div>

                        <div className="mt-3 flex justify-end pr-2">
                          <div className="relative inline-flex items-center">
                            {/* Subtle floating petal SVG accents around Send Rose pill */}
                            <svg
                              aria-hidden="true"
                              viewBox="0 0 24 24"
                              fill="none"
                              className="pointer-events-none absolute -top-2.5 -left-3 h-4 w-4 text-[#FF5C8A]"
                            >
                              <path
                                d="M12 4 C16 8, 16 14, 10 18 C6 14, 8 8, 12 4 Z"
                                fill="currentColor"
                                opacity="0.7"
                              />
                            </svg>
                            <svg
                              aria-hidden="true"
                              viewBox="0 0 24 24"
                              fill="none"
                              className="pointer-events-none absolute -bottom-2 -right-3 h-3.5 w-3.5 text-[#FF85A1]"
                            >
                              <path
                                d="M14 5 C18 9, 16 15, 10 17 C8 12, 10 7, 14 5 Z"
                                fill="currentColor"
                                opacity="0.75"
                              />
                            </svg>

                            <button
                              type="button"
                              disabled={roseSent}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (roseSent) return;
                                setRoseSent(true);
                                spawnRomanticBurst(
                                  e,
                                  ['🌹', '🌸', '🌺', '💖', '✨'],
                                  34
                                );
                                void playConfessionSound('rose');
                              }}
                              style={{
                                background:
                                  'linear-gradient(135deg, #FF4D79 0%, #FF85A1 100%)',
                                border: '1.5px solid rgba(255, 255, 255, 0.85)',
                                boxShadow: '0 6px 18px -2px rgba(255, 77, 121, 0.48)',
                              }}
                              className={cn(
                                'rotate-[-3deg] rounded-full px-3.5 py-1.5 text-xs font-bold text-white transition inline-flex items-center gap-1',
                                roseSent
                                  ? 'cursor-default opacity-95'
                                  : 'cursor-pointer hover:scale-105 active:scale-95'
                              )}
                            >
                              <span>{roseSent ? '🌹 Rose Sent 💖' : '🌹 Send Rose'}</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            }

            return (
              <div
                onClick={canOpenDetail ? () => onOpenDetail!(post.id) : undefined}
                className={canOpenDetail ? 'cursor-pointer space-y-2' : 'space-y-2'}
              >
                {post.category === 'confession' && post.confessionTargetName && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center rounded-full border border-[#E7E3DC] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#55544E]">
                      About: {post.confessionTargetName}
                    </span>
                  </div>
                )}
                {post.title && (
                  <h3 className="font-display text-[15px] sm:text-base font-bold leading-snug text-[#20211F]">
                    {post.title}
                  </h3>
                )}
                <p
                  className={
                    isFeedPreview
                      ? 'text-[15px] leading-[1.35] tracking-[-0.01em] font-normal text-neutral-900 whitespace-pre-line break-words'
                      : 'text-[17px] leading-[1.4] tracking-[-0.01em] font-normal text-neutral-900 whitespace-pre-line break-words'
                  }
                >
                  {isLongPost && onOpenDetail ? (
                    <>
                      {(() => {
                        const lines = post.content.split('\n');
                        let snippet =
                          lines.length > 4
                            ? lines.slice(0, 4).join('\n')
                            : post.content;
                        if (snippet.length > 210) {
                          snippet = snippet.slice(0, 210).replace(/\s+\S*$/, '');
                        }
                        return snippet.trimEnd();
                      })()}
                      {'... '}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenDetail(post.id);
                        }}
                        className="inline font-medium text-[14px] text-[#526457] hover:underline cursor-pointer"
                      >
                        Show more
                      </button>
                    </>
                  ) : (
                    post.content
                  )}
                </p>
              </div>
            );
          })()}

          {/* Single or Multiple Images */}
          {(images.length > 0 || (post.attachments && post.attachments.length > 0)) && (
            <MediaGallery
              attachments={post.attachments}
              imageUrls={images}
              altPrefix={post.title || 'Campus post attachment'}
              isDetail={!isFeedPreview}
              disableLightbox
              interactive={!previewMode}
              viewerSource={{ postId: post.id, roomId: post.communityId, shared: post.isSharedToCampus }}
            />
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
              {post.tags.map((tag) => {
                const cleanLabel = tag.replace(/^#/, '');
                return onTagClick ? (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => onTagClick(cleanLabel)}
                    className="rounded-md bg-[#EDE8DF] px-2 py-0.5 text-[11px] font-medium text-[#55544E] transition hover:bg-[#E2DBD0] hover:text-[#20211F] cursor-pointer"
                  >
                    #{cleanLabel}
                  </button>
                ) : (
                  <span
                    key={tag}
                    className="rounded-md bg-[#EDE8DF] px-2 py-0.5 text-[11px] font-medium text-[#55544E]"
                  >
                    #{cleanLabel}
                  </span>
                );
              })}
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

      {/* Modern Reaction Bar: Overlapping Avatar Stack + Count | Multi-Emoji Pills | + Picker | Comment & Share */}
      {!previewMode && (
        <div className="relative mt-3 flex flex-nowrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
          {/* Left: Overlapping Reactor Avatars + Clickable Total Count */}
          {(() => {
            const stack = (post.recentReactors ?? []).slice(0, 4);
            const totalCount =
              post.likes > 0
                ? post.likes
                : Object.values(reactionCounts).reduce((sum, n) => sum + (n ?? 0), 0);
            if (totalCount <= 0 && stack.length === 0) return null;
            const label = totalCount > 99 ? '99+' : `${totalCount}`;
            return (
              <button
                type="button"
                onClick={() => void openReactorsModal()}
                className="group flex shrink-0 items-center gap-1.5 rounded-full py-0.5 pr-1.5 transition hover:bg-black/[0.04] cursor-pointer"
                title="View who reacted"
                aria-label={`${totalCount} reactions — view who reacted`}
              >
                {stack.length > 0 && (
                  <span className="flex items-center -space-x-2">
                    {stack.map((r) => (
                      <UserAvatar
                        key={r.userId}
                        avatarId={r.avatarId}
                        initials={r.initials}
                        alt={r.displayName}
                        size="xs"
                        className="h-6 w-6 text-[9px] ring-2 ring-white shadow-2xs"
                      />
                    ))}
                  </span>
                )}
                <span className="text-[11px] font-bold tabular-nums text-[#55544E] group-hover:text-[#20211F]">
                  {label}
                </span>
              </button>
            );
          })()}

          {/* Middle: Scrollable Multi-Emoji Reaction Pills */}
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {isConfession ? (
              <>
                <div className="relative inline-flex shrink-0">
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.85 }}
                    animate={likeBurstKey > 0 ? { scale: [1, 1.25, 1] } : undefined}
                    transition={{ duration: 0.3 }}
                    onClick={(e) => {
                      setLikeBurstKey((k) => k + 1);
                      spawnRomanticBurst(
                        e,
                        ['🌸', '🌺', '🌷', '🌹', '💖', '❤️', '💕', '✨'],
                        24
                      );
                      void playConfessionSound('like');
                      onToggleLike(post.id);
                    }}
                    className={cn(
                      'inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold transition cursor-pointer',
                      post.likedByMe
                        ? 'border-[#FF3E6C] bg-[#FF3E6C] text-white shadow-xs'
                        : 'border-[#FF4D79]/45 bg-white/95 text-[#E11D48] hover:bg-rose-50'
                    )}
                    aria-label={`Like confession: ${post.likes}`}
                    title="Like"
                  >
                    <span className="leading-none">{post.likedByMe ? '🤍' : '❤️'}</span>
                    <span className="tabular-nums">{post.likes}</span>
                  </motion.button>
                </div>

                {revealed &&
                  (['😍', '🥺', '😭', '🔥'] as const).map((emoji) => {
                    const rxState = confessionReactions[emoji];
                    return (
                      <div key={emoji} className="relative inline-flex shrink-0">
                        <motion.button
                          type="button"
                          whileTap={{ scale: 0.85 }}
                          onClick={(e) => {
                            void playConfessionSound('emoji');
                            spawnRomanticBurst(e, [emoji, '💖', '🌸', '✨'], 16);
                            setConfessionReactions((prev) => {
                              const curr = prev[emoji];
                              return {
                                ...prev,
                                [emoji]: {
                                  active: !curr.active,
                                  count: curr.active
                                    ? Math.max(0, curr.count - 1)
                                    : curr.count + 1,
                                },
                              };
                            });
                          }}
                          className={cn(
                            'inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold shadow-sm transition cursor-pointer',
                            rxState.active
                              ? 'border-[#FF4D79] bg-rose-50 text-[#E11D48]'
                              : 'border-[#FF4D79]/40 bg-white/95 text-[#374151] hover:bg-rose-50'
                          )}
                        >
                          <span className="leading-none">{emoji}</span>
                          {rxState.count > 0 && (
                            <span className="tabular-nums">{rxState.count}</span>
                          )}
                        </motion.button>
                      </div>
                    );
                  })}
              </>
            ) : topReactions.length > 0 ? (
              topReactions.map(([type, count]) => {
                const def = getReactionDef(type);
                if (!def) return null;
                const isMine = post.myReaction === type;
                const isPopping = poppingReaction === type;
                if (type === 'like') {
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
                        'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition active:scale-95 cursor-pointer',
                        isMine
                          ? 'border-blue-600 bg-blue-600 text-white shadow-xs'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-700',
                        isPopping && 'scale-105'
                      )}
                      title={def.label}
                      aria-label={`${def.label}: ${count}`}
                    >
                      <ThumbsUp className="h-3.5 w-3.5 stroke-[1.75]" />
                      <span className="tabular-nums">{count}</span>
                    </button>
                  );
                }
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
                      'inline-flex h-8 shrink-0 items-center gap-1 rounded-full border px-2.5 text-xs font-bold transition-transform active:scale-90 cursor-pointer',
                      isMine
                        ? def.activeClass
                        : 'border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E] hover:bg-[#EDE8DF]',
                      isPopping && 'scale-110'
                    )}
                    title={def.label}
                    aria-label={`${def.label}: ${count}`}
                  >
                    <span className="leading-none">{def.emoji}</span>
                    <span className="tabular-nums">{count}</span>
                  </button>
                );
              })
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (onReactPost) {
                    onReactPost(post.id, 'like');
                  } else {
                    onToggleLike(post.id);
                  }
                }}
                className={cn(
                  'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition active:scale-95 cursor-pointer',
                  post.likedByMe
                    ? 'border-blue-600 bg-blue-600 text-white shadow-xs'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-700'
                )}
                aria-label={`Like post: ${post.likes}`}
                title="Like"
              >
                <ThumbsUp className="h-3.5 w-3.5 stroke-[1.75]" />
                <span className="tabular-nums">{post.likes}</span>
              </button>
            )}
          </div>

          {/* Fixed Right Action Cluster: + Picker + Comment + Share + Bookmark */}
          <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
            {onReactPost && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setReactionTrayOpen((v) => !v)}
                  className={cn(
                    'flex h-7 w-7 items-center justify-center rounded-full border transition active:scale-95 cursor-pointer',
                    reactionTrayOpen
                      ? 'border-[#20211F] bg-[#20211F] text-white'
                      : 'border-[#E7E3DC] bg-white text-[#55544E] hover:bg-[#F5F2EC]'
                  )}
                  aria-label="Add reaction"
                  title="Add reaction"
                >
                  <Plus className="h-3.5 w-3.5 stroke-[2.2]" />
                </button>

                {reactionTrayOpen && (
                  <div
                    className="absolute bottom-full right-0 mb-2 grid grid-cols-5 gap-1 rounded-2xl border border-[#E7E3DC] bg-white p-1.5 shadow-xl z-20 w-52 animate-fade-up"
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
              onClick={() => {
                if (cardCanOpenDetail) {
                  onOpenDetail!(post.id);
                } else {
                  setShowComments((v) => !v);
                }
              }}
              aria-expanded={cardCanOpenDetail ? undefined : showComments}
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-lg px-1.5 text-[11px] font-semibold transition active:scale-95 cursor-pointer',
                !cardCanOpenDetail && showComments
                  ? 'bg-[#EDF1EE] text-[#526457]'
                  : 'text-[#55544E] hover:bg-[#F5F2EC] hover:text-[#20211F]'
              )}
              aria-label={
                cardCanOpenDetail
                  ? `View replies (${totalCommentCount})`
                  : showComments
                    ? `Hide comments (${totalCommentCount})`
                    : `View comments (${totalCommentCount})`
              }
              title={cardCanOpenDetail ? 'Reply' : showComments ? 'Hide comments' : 'Comments'}
            >
              <MessageCircle className="h-3.5 w-3.5" />
              <span className="tabular-nums">{totalCommentCount}</span>
              {!cardCanOpenDetail && totalCommentCount > 0 && (
                <ChevronDown
                  className={cn(
                    'h-3 w-3 opacity-70 transition-transform duration-150',
                    showComments && 'rotate-180'
                  )}
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => onShare(post.id)}
              className="inline-flex h-7 items-center gap-1 rounded-lg px-1.5 text-[11px] font-medium text-[#55544E] hover:bg-[#F5F2EC] hover:text-[#20211F] transition active:scale-95"
              aria-label="Share post"
              title="Share"
            >
              <Share2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline tabular-nums">{post.shares}</span>
            </button>

            <button
              type="button"
              onClick={() => onToggleBookmark(post.id)}
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-lg px-1.5 text-[11px] font-medium transition active:scale-95',
                post.bookmarked
                  ? 'bg-[#EDF1EE] text-[#526457]'
                  : 'text-[#55544E] hover:bg-[#F5F2EC] hover:text-[#20211F]'
              )}
              aria-label={post.bookmarked ? 'Remove bookmark' : 'Save post'}
              title={post.bookmarked ? 'Saved' : 'Save'}
            >
              <Bookmark
                className={cn(
                  'h-3.5 w-3.5',
                  post.bookmarked && 'fill-[#526457] text-[#526457]'
                )}
              />
              <span className="hidden sm:inline">{post.bookmarked ? 'Saved' : 'Save'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Expandable Comments Thread */}
      {!previewMode && showComments && (
        <div className="mt-4 space-y-3 border-t border-[#E7E3DC] pt-3.5 animate-fade-up">
          {hideInlineCommentComposer && (
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-[#71717A]">
                Replies ({totalCommentCount})
              </h2>
            </div>
          )}
          {!hideInlineCommentComposer && (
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
                  className="min-w-0 flex-1 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-2 text-xs text-[#20211F] placeholder:text-[#77766F] focus:border-[#526457] focus:bg-white focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={
                    isSubmittingComment ||
                    commentAttachments.some((a) => a.status === 'compressing' || a.status === 'uploading' || a.status === 'error') ||
                    (!commentText.trim() && !commentAttachments.some((a) => a.status === 'done'))
                  }
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#526457] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#435348] disabled:opacity-40 transition cursor-pointer"
                >
                  <Send className="h-3.5 w-3.5" />
                  {isSubmittingComment ? 'Sending...' : 'Reply'}
                </button>
              </div>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <IdentitySelectorPill
                  displayName={currentUserDisplayName}
                  isAnonymous={commentAnon}
                  onChange={setCommentAnon}
                />
                <MediaAttachmentPicker
                  items={commentAttachments}
                  onChange={setCommentAttachments}
                  purpose="reply_image"
                  maxItems={1}
                  compact
                  label="Image"
                  disabled={isSubmittingComment}
                />
              </div>
            </form>
          )}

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
                  roomId={post.communityId}
                  shared={post.isSharedToCampus}
                  isAdminView={isAdminView}
                  currentUserId={currentUserId}
                  currentUserDisplayName={currentUserDisplayName}
                  expandedIds={expandedCommentIds}
                  onToggleExpand={handleToggleExpand}
                  replyTarget={externalReplyTarget !== undefined ? externalReplyTarget : replyTarget}
                  replyText={replyText}
                  replyAnon={replyAnon}
                  replyAttachments={replyAttachments}
                  isSubmittingReply={isSubmittingReply}
                  onSetReplyTarget={setReplyTarget}
                  onSetReplyText={setReplyText}
                  onSetReplyAnon={setReplyAnon}
                  onSetReplyAttachments={setReplyAttachments}
                  onReplySubmit={handleReplySubmit}
                  onToggleCommentLike={onToggleCommentLike}
                  onDeleteComment={onDeleteComment}
                  onReportComment={() => onReportPost(post)}
                  onAuthorClick={onAuthorClick}
                  hideInlineCommentComposer={hideInlineCommentComposer}
                  onSelectReplyTarget={onSelectReplyTarget}
                  showCommentAttachments={true}
                />
              ))}
            </div>
          )}
        </div>
      )}
      <Modal
        open={reactorsOpen}
        onClose={() => setReactorsOpen(false)}
        title="Reacted by"
        subtitle={`${reactorsList.length} ${reactorsList.length === 1 ? 'student' : 'students'} reacted`}
        maxWidthClass="max-w-sm"
      >
        <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
          {reactorsLoading && reactorsList.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#77766F]">Loading reactions...</p>
          ) : reactorsList.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#77766F]">No reactions yet.</p>
          ) : (
            reactorsList.map((r) => {
              const def = getReactionDef(r.type);
              return (
                <div key={`${r.userId}-${r.type}`} className="flex items-center justify-between gap-2.5 py-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <UserAvatar
                      avatarId={r.avatarId}
                      initials={r.initials}
                      alt={r.displayName}
                      size="sm"
                      className="h-8 w-8 shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[#20211F]">
                        {r.displayName}
                      </p>
                      {(r.department || r.year) && (
                        <p className="truncate text-[11px] text-[#77766F]">
                          {[r.department, r.year].filter(Boolean).join(' • ')}
                        </p>
                      )}
                    </div>
                  </div>
                  <span className="shrink-0 text-base" title={def?.label ?? r.type}>
                    {def?.emoji ?? '❤️'}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </Modal>
    </article>
  );
};

const MemoPostCard = React.memo(PostCardContent);
export const PostCard: React.FC<PostCardProps> = (props) => <MemoPostCard {...useCallbackProps(props)} />;
