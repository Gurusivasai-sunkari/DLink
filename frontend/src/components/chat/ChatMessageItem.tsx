import React, { useState } from 'react';
import { useCallbackProps } from '../../hooks/useCallbackProps';
import { motion, useReducedMotion } from 'framer-motion';
import { CornerDownLeft, FileText, Flag, MoreVertical, Trash2 } from 'lucide-react';
import type { CommunityMessage } from '../../types';
import { MediaGallery } from '../media/MediaGallery';
import { UserAvatar } from '../UserAvatar';
import { cn } from '../../utils/cn';

const QUICK_EMOJIS = ['👍', '🔥', '❤️', '😂'];

interface ChatMessageItemProps {
  msg: CommunityMessage;
  isMine: boolean;
  isGroupedWithPrev?: boolean;
  alreadyReported: boolean;
  isStaff: boolean;
  animateEntry?: boolean;
  onReply: (replyTo: NonNullable<CommunityMessage['replyTo']>) => void;
  onReact: (messageId: string, emoji: string) => void;
  onReport: (msg: CommunityMessage) => void;
  onDelete?: (messageId: string) => void;
}

const ChatMessageItemInner: React.FC<ChatMessageItemProps> = ({
  msg,
  isMine,
  isGroupedWithPrev = false,
  alreadyReported,
  isStaff,
  animateEntry = false,
  onReply,
  onReact,
  onReport,
  onDelete,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const prefersReducedMotion = useReducedMotion();

  const authorLabel =
    msg.isAnonymous || !msg.author ? 'Anonymous Student' : msg.author.displayName;
  const showSenderHeader = !isGroupedWithPrev;

  const content = (
    <div
      className={cn(
        'flex gap-2.5',
        isMine ? 'flex-row-reverse' : 'flex-row',
        isGroupedWithPrev ? 'mt-1' : 'mt-3.5 first:mt-0'
      )}
    >
      {/* Left avatar for incoming messages; spacer when grouped */}
      {!isMine &&
        (showSenderHeader ? (
          msg.isAnonymous || !msg.author ? (
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#18181B] text-[#E4E4E7] text-[11px] font-bold ring-1 ring-black/[0.06]">
              ?
            </span>
          ) : (
            <UserAvatar
              avatarId={msg.author.avatarId}
              initials={msg.author.initials}
              avatarColor={msg.author.avatarColor}
              alt={msg.author.displayName}
              size="xs"
              className="mt-0.5 h-8 w-8 ring-1 ring-black/[0.06]"
            />
          )
        ) : (
          <span className="w-8 shrink-0" aria-hidden="true" />
        ))}

      <div
        className={cn(
          'group relative min-w-0 max-w-[80%] sm:max-w-[68%] rounded-2xl px-3.5 py-2.5',
          isMine
            ? 'bg-[#3F4E42] text-white shadow-[0_1px_2px_rgba(24,24,27,0.08)]'
            : 'border border-black/[0.07] bg-white text-[#18181B] shadow-[0_1px_2px_rgba(24,24,27,0.04)]',
          isMine
            ? isGroupedWithPrev
              ? 'rounded-tr-md'
              : 'rounded-tr-sm'
            : isGroupedWithPrev
              ? 'rounded-tl-md'
              : 'rounded-tl-sm'
        )}
      >
        {/* Header: sender name (incoming first in group) + timestamp + actions */}
        <div
          className={cn(
            'flex items-center justify-between gap-3',
            showSenderHeader && !isMine ? 'mb-1' : 'mb-0.5'
          )}
        >
          <div className="flex min-w-0 items-center gap-2">
            {!isMine && showSenderHeader && (
              <span className="truncate text-[11.5px] font-semibold text-[#3F4E42]">
                {authorLabel}
              </span>
            )}
            <span
              className={cn(
                'shrink-0 text-[10px]',
                isMine ? 'text-white/70' : 'text-[#71717A]'
              )}
            >
              {msg.timestamp}
            </span>
          </div>

          <div className="relative flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() =>
                onReply({
                  id: msg.id,
                  authorLabel,
                  text: msg.text.slice(0, 70),
                })
              }
              className={cn(
                'rounded-lg p-1 transition cursor-pointer',
                isMine
                  ? 'text-white/75 hover:bg-white/15 hover:text-white'
                  : 'text-[#71717A] hover:bg-[#F5F2EC] hover:text-[#18181B]'
              )}
              aria-label="Reply to message"
            >
              <CornerDownLeft className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              className={cn(
                'rounded-lg p-1 transition cursor-pointer',
                isMine
                  ? 'text-white/75 hover:bg-white/15 hover:text-white'
                  : 'text-[#71717A] hover:bg-[#F5F2EC] hover:text-[#18181B]'
              )}
              aria-label="Message options"
              aria-expanded={menuOpen}
            >
              <MoreVertical className="h-3.5 w-3.5" />
            </button>

            {menuOpen && (
              <div
                className="absolute right-0 top-7 z-20 w-44 rounded-xl border border-black/[0.08] bg-white p-1 text-[#18181B] shadow-lg"
                onMouseLeave={() => setMenuOpen(false)}
              >
                {isMine ? (
                  onDelete && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onDelete(msg.id);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete Message
                    </button>
                  )
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={alreadyReported}
                      onClick={() => {
                        setMenuOpen(false);
                        onReport(msg);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50 cursor-pointer"
                    >
                      <Flag className="h-3.5 w-3.5" />
                      {alreadyReported ? 'Reported' : 'Report Message'}
                    </button>
                    {isStaff && onDelete && (
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onDelete(msg.id);
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove (Moderator)
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        {msg.replyTo && (
          <div
            className={cn(
              'mb-1.5 rounded-xl border-l-2 px-2.5 py-1.5 text-[11px] break-words',
              isMine
                ? 'border-white/55 bg-white/12 text-white/90'
                : 'border-[#3F4E42] bg-[#F5F2EC] text-[#52525B]'
            )}
          >
            <span className={cn('font-semibold', isMine ? 'text-white' : 'text-[#18181B]')}>
              {msg.replyTo.authorLabel}:
            </span>{' '}
            {msg.replyTo.text}
          </div>
        )}

        <p
          className={cn(
            'whitespace-pre-wrap break-words text-[13.5px] leading-relaxed sm:text-sm',
            isMine ? 'text-white' : 'text-[#18181B]'
          )}
        >
          {msg.text}
        </p>

        {((msg.attachments && msg.attachments.length > 0) || msg.imageUrl) && (
          <MediaGallery
            attachments={msg.attachments}
            imageUrls={msg.imageUrl ? [msg.imageUrl] : []}
            altPrefix="Chat attachment"
            compact
            chatPreview
            viewerSource={{ roomId: msg.communityId, messageId: msg.id }}
          />
        )}

        {msg.fileName && (
          <div
            className={cn(
              'mt-2 flex items-center gap-2 rounded-xl border px-3 py-2 text-xs',
              isMine
                ? 'border-white/15 bg-white/10 text-white'
                : 'border-[#E7E3DC] bg-[#F7F5F0] text-[#18181B]'
            )}
          >
            <FileText className="h-4 w-4 shrink-0" />
            <span className="truncate font-medium">{msg.fileName}</span>
          </div>
        )}

        {/* Reactions */}
        <div className="mt-1.5 flex flex-wrap gap-1">
          {QUICK_EMOJIS.map((emoji) => {
            const count = msg.reactions[emoji] ?? 0;
            return (
              <button
                key={emoji}
                type="button"
                onClick={() => onReact(msg.id, emoji)}
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] transition active:scale-95 cursor-pointer',
                  isMine
                    ? count > 0
                      ? 'border-white/35 bg-white/20 font-semibold text-white'
                      : 'border-white/15 bg-white/8 text-white/80 hover:bg-white/15'
                    : count > 0
                      ? 'border-[#3F4E42]/35 bg-[#EDF1EE] font-semibold text-[#3F4E42]'
                      : 'border-black/[0.07] bg-[#FAF9F6] text-[#71717A] hover:border-black/[0.15]'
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

  if (animateEntry && !prefersReducedMotion) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 8, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
      >
        {content}
      </motion.div>
    );
  }

  return content;
};

const MemoChatMessage = React.memo(ChatMessageItemInner);
export const ChatMessageItem = (props: ChatMessageItemProps) =>
  <MemoChatMessage {...useCallbackProps(props)} />;
