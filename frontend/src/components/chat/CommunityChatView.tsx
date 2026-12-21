import React, {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowDown, ArrowLeft } from 'lucide-react';
import type { Community, CommunityMessage, UserProfile } from '../../types';
import { CommunityAvatar } from './CommunityAvatar';
import { ChatComposer } from './ChatComposer';
import { ChatMessageItem } from './ChatMessageItem';
import { useKeyboardOpen } from '../../hooks/useKeyboardOpen';
import { cn } from '../../utils/cn';

function shortCommunityName(name: string): string {
  const first = name.split(/[—–-]/)[0].trim();
  if (first.length <= 14) return first;
  return `${first.slice(0, 12)}…`;
}

interface CommunityAmbientTint {
  r: number;
  g: number;
  b: number;
  a: number;
  accentHex: string;
}

const FALLBACK_TINTS: CommunityAmbientTint[] = [
  { r: 99, g: 102, b: 241, a: 0.11, accentHex: '#4F46E5' },
  { r: 245, g: 158, b: 11, a: 0.11, accentHex: '#D97706' },
  { r: 63, g: 78, b: 66, a: 0.12, accentHex: '#3F4E42' },
];

function getCommunityAmbientTint(comm: Community): CommunityAmbientTint {
  const lower = comm.name.toLowerCase();
  if (lower.includes('cse') || lower.includes('computer')) {
    return { r: 59, g: 130, b: 246, a: 0.12, accentHex: '#2563EB' };
  }
  if (lower.includes('placement') || lower.includes('career')) {
    return { r: 16, g: 185, b: 129, a: 0.13, accentHex: '#059669' };
  }
  if (
    lower.includes('vedavathi') ||
    lower.includes('vedavati') ||
    lower.includes('ganga') ||
    comm.category === 'hostel'
  ) {
    return { r: 139, g: 92, b: 246, a: 0.12, accentHex: '#7C3AED' };
  }
  let hash = 0;
  for (let i = 0; i < comm.id.length; i += 1) {
    hash = (hash * 31 + comm.id.charCodeAt(i)) | 0;
  }
  return FALLBACK_TINTS[Math.abs(hash) % FALLBACK_TINTS.length];
}

function buildAmbientGradient(tint: CommunityAmbientTint): string {
  return `radial-gradient(125% 78% at 50% 100%, rgba(${tint.r}, ${tint.g}, ${tint.b}, ${tint.a}) 0%, rgba(${tint.r}, ${tint.g}, ${tint.b}, ${(tint.a * 0.38).toFixed(3)}) 46%, rgba(250, 249, 246, 0) 100%)`;
}

interface CommunityMessagePanelProps {
  community: Community;
  messages: CommunityMessage[];
  isActive: boolean;
  shouldRenderList: boolean;
  loadingMessages: boolean;
  loadError: string | null;
  userId: string;
  isStaff: boolean;
  prefersReducedMotion: boolean;
  onReply: (replyTo: CommunityMessage['replyTo']) => void;
  onReact: (messageId: string, emoji: string) => void;
  onReport: (msg: CommunityMessage) => void;
  onDelete?: (messageId: string) => void;
  onJumpStateChange?: (communityId: string, showJump: boolean, unreadCount: number) => void;
  registerScrollToBottom?: (communityId: string, fn: (() => void) | null) => void;
}

const CommunityMessagePanel: React.FC<CommunityMessagePanelProps> = memo(
  ({
    community,
    messages,
    isActive,
    shouldRenderList,
    loadingMessages,
    loadError,
    userId,
    isStaff,
    prefersReducedMotion,
    onReply,
    onReact,
    onReport,
    onDelete,
    onJumpStateChange,
    registerScrollToBottom,
  }) => {
    const listRef = useRef<HTMLDivElement | null>(null);
    const isNearBottomRef = useRef(true);
    const savedScrollTopRef = useRef<number | null>(null);
    const seenIdsRef = useRef<Set<string>>(new Set(messages.map((m) => m.id)));
    const unreadWhileScrolledRef = useRef(0);

    const scrollToBottom = useCallback(() => {
      const el = listRef.current;
      if (!el) return;
      el.scrollTo({
        top: el.scrollHeight,
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
      });
      isNearBottomRef.current = true;
      unreadWhileScrolledRef.current = 0;
      onJumpStateChange?.(community.id, false, 0);
    }, [community.id, onJumpStateChange, prefersReducedMotion]);

    useEffect(() => {
      registerScrollToBottom?.(community.id, scrollToBottom);
      return () => registerScrollToBottom?.(community.id, null);
    }, [community.id, registerScrollToBottom, scrollToBottom]);

    useLayoutEffect(() => {
      const el = listRef.current;
      if (!el || !shouldRenderList) return;
      if (savedScrollTopRef.current !== null) {
        el.scrollTop = savedScrollTopRef.current;
      } else {
        el.scrollTop = el.scrollHeight;
        isNearBottomRef.current = true;
      }
    }, [shouldRenderList, loadingMessages]);

    useEffect(() => {
      const el = listRef.current;
      if (!el || !shouldRenderList || messages.length === 0) return;

      const latest = messages[messages.length - 1];
      const isNew = !seenIdsRef.current.has(latest.id);
      if (!isNew) return;

      const sentByMe = latest.author?.id === userId && !latest.isAnonymous;
      if (isNearBottomRef.current || sentByMe) {
        requestAnimationFrame(() => {
          if (!listRef.current) return;
          listRef.current.scrollTo({
            top: listRef.current.scrollHeight,
            behavior: prefersReducedMotion ? 'auto' : 'smooth',
          });
          isNearBottomRef.current = true;
          unreadWhileScrolledRef.current = 0;
          if (isActive) {
            onJumpStateChange?.(community.id, false, 0);
          }
        });
      } else if (isActive) {
        unreadWhileScrolledRef.current += 1;
        onJumpStateChange?.(community.id, true, unreadWhileScrolledRef.current);
      }
    }, [messages, community.id, userId, isActive, shouldRenderList, prefersReducedMotion, onJumpStateChange]);

    const handleScroll = useCallback(() => {
      const el = listRef.current;
      if (!el) return;
      savedScrollTopRef.current = el.scrollTop;
      const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      const near = distFromBottom < 96;
      isNearBottomRef.current = near;
      if (near) {
        unreadWhileScrolledRef.current = 0;
        if (isActive) onJumpStateChange?.(community.id, false, 0);
      } else if (isActive) {
        onJumpStateChange?.(community.id, true, unreadWhileScrolledRef.current);
      }
    }, [community.id, isActive, onJumpStateChange]);

    if (!shouldRenderList) {
      return (
        <div className="flex h-full w-full shrink-0 flex-col items-center justify-center px-6 text-center">
          <CommunityAvatar community={community} size="lg" className="mb-3" />
          <p className="font-display text-sm font-bold text-[#18181B]">
            {community.name}
          </p>
        </div>
      );
    }

    return (
      <div
        ref={listRef}
        onScroll={handleScroll}
        className="h-full w-full shrink-0 overflow-y-auto overscroll-contain px-3 py-4 sm:px-5"
      >
        <div className="mx-auto w-full max-w-3xl">
          {isActive && loadError && (
            <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {loadError}
            </div>
          )}

          {loadingMessages && messages.length === 0 ? (
            <div className="space-y-3 py-2">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="h-14 w-3/4 rounded-2xl border border-black/[0.06] bg-white shimmer"
                />
              ))}
            </div>
          ) : !(isActive && loadError) && messages.length === 0 ? (
            <div className="flex min-h-[260px] flex-col items-center justify-center px-4 text-center">
              <CommunityAvatar community={community} size="lg" className="mb-3" />
              <p className="font-display text-sm font-bold text-[#18181B]">
                {community.name}
              </p>
              <p className="mt-1 text-xs text-[#71717A]">
                No messages yet. Start the conversation below.
              </p>
            </div>
          ) : (
            messages.map((msg, idx) => {
              const isMine = Boolean(
                msg.isOwnMessage || (!msg.isAnonymous && msg.author?.id === userId)
              );
              const prev = idx > 0 ? messages[idx - 1] : null;
              const isGroupedWithPrev = Boolean(
                prev &&
                  !msg.isAnonymous &&
                  !prev.isAnonymous &&
                  msg.author?.id &&
                  prev.author?.id === msg.author.id
              );
              const isNew = !seenIdsRef.current.has(msg.id);
              if (isNew) seenIdsRef.current.add(msg.id);

              return (
                <ChatMessageItem
                  key={msg.id}
                  msg={msg}
                  isMine={isMine}
                  isGroupedWithPrev={isGroupedWithPrev}
                  alreadyReported={msg.reportedBy.includes(userId)}
                  isStaff={isStaff}
                  animateEntry={isNew}
                  onReply={onReply}
                  onReact={onReact}
                  onReport={onReport}
                  onDelete={onDelete}
                />
              );
            })
          )}
        </div>
      </div>
    );
  }
);

CommunityMessagePanel.displayName = 'CommunityMessagePanel';

interface CommunityChatViewProps {
  community: Community;
  joinedCommunities: Community[];
  messages: CommunityMessage[];
  allMessages?: CommunityMessage[];
  unreadByCommunity?: Record<string, number>;
  loadingMessages?: boolean;
  loadError?: string | null;
  user: UserProfile;
  isStaff: boolean;
  onBack: () => void;
  onSwitchCommunity: (communityId: string) => void;
  onToggleJoinCommunity: (communityId: string) => void;
  onSendMessage: (
    communityId: string,
    text: string,
    isAnonymous: boolean,
    replyTo?: CommunityMessage['replyTo'],
    fileName?: string,
    imageUrl?: string,
    mediaIds?: string[],
    attachments?: import('../../types').MediaAttachmentItem[]
  ) => void;
  onReactMessage: (messageId: string, emoji: string) => void;
  onReportMessage: (msg: CommunityMessage) => void;
  onDeleteMessage?: (messageId: string) => void;
}

const TRACK_TRANSITION = 'transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)';
const INDICATOR_TRANSITION =
  'transform 0.26s cubic-bezier(0.22, 1, 0.36, 1), width 0.26s cubic-bezier(0.22, 1, 0.36, 1)';

export const CommunityChatView: React.FC<CommunityChatViewProps> = ({
  community,
  joinedCommunities,
  messages,
  allMessages,
  unreadByCommunity = {},
  loadingMessages = false,
  loadError = null,
  user,
  isStaff,
  onBack,
  onSwitchCommunity,
  onToggleJoinCommunity,
  onSendMessage,
  onReactMessage,
  onReportMessage,
  onDeleteMessage,
}) => {
  const [replyTarget, setReplyTarget] = useState<CommunityMessage['replyTo'] | undefined>(undefined);
  const [jumpState, setJumpState] = useState<{
    communityId: string;
    show: boolean;
    unread: number;
  }>({ communityId: community.id, show: false, unread: 0 });
  const [tabIndicator, setTabIndicator] = useState<{ left: number; width: number }>({
    left: 0,
    width: 0,
  });

  const isKeyboardOpen = useKeyboardOpen();
  const prefersReducedMotion = Boolean(useReducedMotion());

  const trackCommunities = useMemo(
    () => (joinedCommunities.length > 0 ? joinedCommunities : [community]),
    [joinedCommunities, community]
  );

  const activeIndex = useMemo(() => {
    const idx = trackCommunities.findIndex((c) => c.id === community.id);
    return idx >= 0 ? idx : 0;
  }, [trackCommunities, community.id]);

  const messagesByCommunity = useMemo(() => {
    const map = new Map<string, CommunityMessage[]>();
    const source = allMessages ?? messages;
    for (const msg of source) {
      const arr = map.get(msg.communityId);
      if (arr) {
        arr.push(msg);
      } else {
        map.set(msg.communityId, [msg]);
      }
    }
    if (!map.has(community.id)) {
      map.set(community.id, messages);
    }
    return map;
  }, [allMessages, messages, community.id]);

  const currentTint = useMemo(
    () => getCommunityAmbientTint(community),
    [community]
  );

  const trackRef = useRef<HTMLDivElement | null>(null);
  const tabScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollToBottomFns = useRef<Record<string, (() => void) | null>>({});
  const touchRef = useRef({
    active: false,
    startX: 0,
    startY: 0,
    startTime: 0,
    dx: 0,
    dy: 0,
    isLockedHorizontal: false,
    isRejectedVertical: false,
  });

  // Reset reply and jump state when switching communities
  useEffect(() => {
    setReplyTarget(undefined);
    setJumpState({ communityId: community.id, show: false, unread: 0 });
  }, [community.id]);

  // Sync GPU track transform when activeIndex changes
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    track.style.transition = prefersReducedMotion ? 'none' : TRACK_TRANSITION;
    track.style.transform = `translate3d(-${activeIndex * 100}%, 0, 0)`;
  }, [activeIndex, prefersReducedMotion]);

  // Measure and GPU-translate active bottom community tab indicator
  const measureTabIndicator = useCallback(() => {
    const container = tabScrollRef.current;
    if (!container) return;
    const activeBtn = container.querySelector<HTMLElement>(
      `[data-tab-id="${community.id}"]`
    );
    if (!activeBtn) return;
    setTabIndicator({
      left: activeBtn.offsetLeft,
      width: activeBtn.offsetWidth,
    });
  }, [community.id]);

  useLayoutEffect(() => {
    measureTabIndicator();
    const container = tabScrollRef.current;
    if (!container) return;
    const activeBtn = container.querySelector<HTMLElement>(
      `[data-tab-id="${community.id}"]`
    );
    if (activeBtn) {
      activeBtn.scrollIntoView({
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
        inline: 'center',
        block: 'nearest',
      });
    }
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measureTabIndicator);
    ro.observe(container);
    return () => ro.disconnect();
  }, [community.id, measureTabIndicator, prefersReducedMotion, isKeyboardOpen]);

  const handleTouchStart = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      if (trackCommunities.length <= 1 || prefersReducedMotion) return;
      if (e.touches.length !== 1) return;
      const target = e.target as HTMLElement | null;
      if (
        target?.closest('button, a, input, textarea, select, [data-no-swipe]')
      ) {
        return;
      }
      const t = e.touches[0];
      touchRef.current = {
        active: true,
        startX: t.clientX,
        startY: t.clientY,
        startTime: Date.now(),
        dx: 0,
        dy: 0,
        isLockedHorizontal: false,
        isRejectedVertical: false,
      };
    },
    [trackCommunities.length, prefersReducedMotion]
  );

  const handleTouchMove = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      const state = touchRef.current;
      if (!state.active || state.isRejectedVertical || e.touches.length !== 1) {
        return;
      }

      const t = e.touches[0];
      const dx = t.clientX - state.startX;
      const dy = t.clientY - state.startY;
      state.dx = dx;
      state.dy = dy;

      if (!state.isLockedHorizontal) {
        if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) {
          state.isRejectedVertical = true;
          return;
        }
        if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.3) {
          state.isLockedHorizontal = true;
        } else {
          return;
        }
      }

      const track = trackRef.current;
      if (!track) return;

      const atFirst = activeIndex === 0 && dx > 0;
      const atLast = activeIndex === trackCommunities.length - 1 && dx < 0;
      const effectiveDx = atFirst || atLast ? dx * 0.25 : dx;

      track.style.transition = 'none';
      track.style.transform = `translate3d(calc(-${activeIndex * 100}% + ${effectiveDx}px), 0, 0)`;
    },
    [activeIndex, trackCommunities.length]
  );

  const handleTouchEnd = useCallback(() => {
    const state = touchRef.current;
    if (!state.active) return;
    state.active = false;

    const track = trackRef.current;
    if (!state.isLockedHorizontal) return;

    const elapsed = Math.max(1, Date.now() - state.startTime);
    const velocity = state.dx / elapsed;
    const total = trackCommunities.length;
    const shouldSwitch =
      Math.abs(state.dx) > 55 || Math.abs(velocity) > 0.35;

    const nextIndex = shouldSwitch
      ? Math.max(0, Math.min(total - 1, activeIndex + (state.dx < 0 ? 1 : -1)))
      : activeIndex;

    if (track) {
      track.style.transition = prefersReducedMotion ? 'none' : TRACK_TRANSITION;
      track.style.transform = `translate3d(-${nextIndex * 100}%, 0, 0)`;
    }

    if (nextIndex !== activeIndex) {
      onSwitchCommunity(trackCommunities[nextIndex].id);
    }
  }, [activeIndex, onSwitchCommunity, prefersReducedMotion, trackCommunities]);

  const handleClearReply = useCallback(() => setReplyTarget(undefined), []);

  const registerScrollToBottom = useCallback(
    (communityId: string, fn: (() => void) | null) => {
      scrollToBottomFns.current[communityId] = fn;
    },
    []
  );

  const handleJumpStateChange = useCallback(
    (communityId: string, show: boolean, unread: number) => {
      if (communityId !== community.id) return;
      setJumpState((prev) =>
        prev.communityId === communityId &&
        prev.show === show &&
        prev.unread === unread
          ? prev
          : { communityId, show, unread }
      );
    },
    [community.id]
  );

  const surfaceInitial = prefersReducedMotion
    ? { opacity: 0 }
    : {
        opacity: 0.55,
        y: 36,
        scale: 0.96,
        borderTopLeftRadius: 36,
        borderTopRightRadius: 36,
      };
  const surfaceAnimate = prefersReducedMotion
    ? { opacity: 1 }
    : {
        opacity: 1,
        y: 0,
        scale: 1,
        borderTopLeftRadius: 0,
        borderTopRightRadius: 0,
      };

  return (
    <motion.section
      initial={surfaceInitial}
      animate={surfaceAnimate}
      transition={
        prefersReducedMotion
          ? { duration: 0.12 }
          : { type: 'spring', stiffness: 360, damping: 32, mass: 0.85 }
      }
      className="fixed inset-0 z-40 flex h-[100dvh] w-full flex-col overflow-hidden bg-[#EFECE4]"
    >
      {/* Unified Active Chat Surface Card */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[#FAF9F6]">
        {/* Community-Linked Ambient Color Gradient */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-0"
          style={{
            background: buildAmbientGradient(currentTint),
            transition: prefersReducedMotion
              ? 'none'
              : 'background 0.28s cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        />

        {/* Clean Top Header Bar (no About/Info button) */}
        <header className="relative z-20 shrink-0 border-b border-black/[0.06] bg-white/90 px-3 py-2.5 pt-[max(0.625rem,env(safe-area-inset-top))] backdrop-blur-md sm:px-5">
          <div className="mx-auto flex w-full max-w-3xl items-center gap-2.5">
            <button
              type="button"
              onClick={onBack}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-black/[0.08] bg-[#FAF9F6] text-[#18181B] transition hover:bg-[#EFECE4] cursor-pointer"
              aria-label="Back"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>

            <CommunityAvatar community={community} size="sm" />

            <div className="min-w-0 flex-1">
              <h1 className="truncate font-display text-sm font-bold text-[#18181B] sm:text-base">
                {community.name}
              </h1>
              <p className="text-[11px] font-medium text-[#71717A]">
                {community.memberCount}{' '}
                {community.memberCount === 1 ? 'member' : 'members'}
              </p>
            </div>
          </div>
        </header>

        {/* Lightweight GPU-Composited Horizontal Flex Track */}
        <div
          className="relative z-10 flex-1 overflow-hidden"
          style={{ touchAction: 'pan-y' }}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
        >
          <div
            ref={trackRef}
            className="flex h-full w-full"
            style={{
              willChange: 'transform',
              transform: `translate3d(-${activeIndex * 100}%, 0, 0)`,
              transition: prefersReducedMotion ? 'none' : TRACK_TRANSITION,
            }}
          >
            {trackCommunities.map((comm, idx) => {
              const isActive = comm.id === community.id;
              const shouldRenderList = Math.abs(idx - activeIndex) <= 1;
              const panelMessages = messagesByCommunity.get(comm.id) ?? [];

              return (
                <CommunityMessagePanel
                  key={comm.id}
                  community={comm}
                  messages={panelMessages}
                  isActive={isActive}
                  shouldRenderList={shouldRenderList}
                  loadingMessages={isActive ? loadingMessages : false}
                  loadError={isActive ? loadError : null}
                  userId={user.id}
                  isStaff={isStaff}
                  prefersReducedMotion={prefersReducedMotion}
                  onReply={setReplyTarget}
                  onReact={onReactMessage}
                  onReport={onReportMessage}
                  onDelete={onDeleteMessage}
                  onJumpStateChange={handleJumpStateChange}
                  registerScrollToBottom={registerScrollToBottom}
                />
              );
            })}
          </div>

          {jumpState.communityId === community.id &&
            jumpState.show &&
            messages.length > 0 && (
              <button
                type="button"
                onClick={() => scrollToBottomFns.current[community.id]?.()}
                className="absolute bottom-3 right-4 z-20 inline-flex items-center gap-1.5 rounded-full bg-[#18181B] px-3 py-1.5 text-[11px] font-semibold text-white shadow-md hover:bg-[#27272A] cursor-pointer"
              >
                <ArrowDown className="h-3.5 w-3.5" />
                {jumpState.unread > 0 ? `${jumpState.unread} new` : 'Latest'}
              </button>
            )}
        </div>

        {/* Bottom Composer Docked Above the Switcher */}
        <div className="relative z-20 shrink-0 px-2.5 py-2 bg-transparent">
          <div className="mx-auto w-full max-w-3xl">
            {!community.isJoined ? (
              <div className="flex flex-col items-center justify-between gap-3 bg-[#FAF9F6] p-4 sm:flex-row">
                <p className="text-xs text-[#52525B]">
                  Join <strong>{community.name}</strong> to participate in this
                  conversation.
                </p>
                <button
                  type="button"
                  onClick={() => onToggleJoinCommunity(community.id)}
                  className="shrink-0 rounded-full bg-[#3F4E42] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#324035] cursor-pointer"
                >
                  Join Community
                </button>
              </div>
            ) : (
              <ChatComposer
                communityId={community.id}
                communityName={community.name}
                userDisplayName={user.displayName}
                defaultAnonymous={user.defaultAnonymous}
                disabled={user.isSuspended}
                replyTarget={replyTarget}
                onClearReply={handleClearReply}
                onSend={onSendMessage}
              />
            )}
          </div>
        </div>
      </div>

      {/* Unified Folder-Tab Pedestal Switcher — hidden when mobile keyboard is open */}
      {joinedCommunities.length > 0 && (
        <nav
          aria-label="Switch community chat"
          className={cn(
            'relative z-20 shrink-0 bg-[#EFECE4] px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-0',
            isKeyboardOpen && 'hidden'
          )}
        >
          <div
            ref={tabScrollRef}
            className="relative mx-auto flex w-full max-w-3xl items-start gap-1.5 overflow-x-auto no-scrollbar"
          >
            {/* Single GPU-translated active tab pedestal */}
            {tabIndicator.width > 0 && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-0 left-0 z-0 h-[36px] rounded-b-2xl rounded-t-none border-x border-b border-black/[0.08] shadow-[0_6px_16px_-6px_rgba(24,24,27,0.14)]"
                style={{
                  width: `${tabIndicator.width}px`,
                  transform: `translate3d(${tabIndicator.left}px, 0, 0)`,
                  transition: prefersReducedMotion ? 'none' : INDICATOR_TRANSITION,
                  background: `linear-gradient(180deg, rgba(255,255,255,0.98) 0%, rgba(${currentTint.r}, ${currentTint.g}, ${currentTint.b}, 0.14) 100%)`,
                }}
              />
            )}

            {joinedCommunities.map((comm) => {
              const active = comm.id === community.id;
              const unread = unreadByCommunity[comm.id] ?? 0;
              const tint = getCommunityAmbientTint(comm);

              return (
                <button
                  key={comm.id}
                  data-tab-id={comm.id}
                  type="button"
                  onClick={() => {
                    if (!active) onSwitchCommunity(comm.id);
                  }}
                  className={cn(
                    'relative z-10 inline-flex shrink-0 items-center gap-2 px-3 py-2 text-xs transition-colors cursor-pointer select-none',
                    active
                      ? 'h-[36px] rounded-b-2xl rounded-t-none font-bold text-[#18181B]'
                      : 'mt-1 rounded-xl font-medium text-[#52525B] hover:bg-black/[0.04] hover:text-[#18181B]'
                  )}
                >
                  <CommunityAvatar community={comm} size="xs" />
                  <span className="whitespace-nowrap">
                    {shortCommunityName(comm.name)}
                  </span>
                  {active && (
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: tint.accentHex }}
                    />
                  )}
                  {!active && unread > 0 && (
                    <span
                      className="h-2 w-2 rounded-full bg-[#3F4E42]"
                      aria-label={`${unread} unread`}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </motion.section>
  );
};
