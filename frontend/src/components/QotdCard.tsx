import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  CornerDownRight,
  Flag,
  Lightbulb,
  MoreHorizontal,
  Send,
  Sparkles,
  Trash2,
  VenetianMask,
} from 'lucide-react';
import type { PublicAuthor, UserProfile } from '../types';
import { IdentitySelectorPill } from '../features/anonymous-system/IdentityBadge';
import { useLocalStorage } from '../hooks/useLocalStorage';
import { apiClient, isBackendConfigured } from '../services/api';
import { realtimeClient } from '../services/realtime';
import { authStorage } from '../features/auth/mockAuth';
import { cn } from '../utils/cn';

type QotdQuickReaction = 'like' | 'fire' | 'laugh';

export interface QotdReplyItem {
  id: string;
  authorLabel: string;
  isAnonymous: boolean;
  isOwn?: boolean;
  author?: PublicAuthor;
  text: string;
  timestamp: string;
  reactions: Record<QotdQuickReaction, number>;
  myReaction?: QotdQuickReaction | '';
}

export interface QotdAnswerItem {
  id: string;
  authorLabel: string;
  isAnonymous: boolean;
  isOwn?: boolean;
  author?: PublicAuthor;
  text: string;
  timestamp: string;
  reactions: Record<QotdQuickReaction, number>;
  myReaction?: QotdQuickReaction | '';
  replies: QotdReplyItem[];
}

interface QotdCardProps {
  user: UserProfile;
  onAuthorClick?: (author: PublicAuthor) => void;
  onReportQotdContent?: (payload: {
    targetType: 'Comment';
    targetId: string;
    targetSnippet: string;
    isAnonymousTarget: boolean;
  }) => void;
}

const DEFAULT_SUGGESTER: PublicAuthor = {
  id: 'u-2',
  name: 'Diya Krishnan',
  handle: '@diya.k',
  avatarColor: 'bg-emerald-600 text-white',
  initials: 'DK',
  department: 'CSE',
  year: '3rd Year',
  verified: true,
};

const INITIAL_QOTD_ANSWERS: QotdAnswerItem[] = [
  {
    id: 'q-1',
    authorLabel: 'Anonymous Student',
    isAnonymous: true,
    text: 'Secret shaded walkway from Vedavati Hostel straight to Academic Block C.',
    timestamp: '2h ago',
    reactions: { like: 41, fire: 12, laugh: 3 },
    myReaction: '',
    replies: [
      {
        id: 'qr-1',
        authorLabel: 'Aarav Mehta',
        isAnonymous: false,
        author: {
          id: 'u-1',
          name: 'Aarav Mehta',
          handle: '@aarav.m',
          avatarColor: 'bg-indigo-600 text-white',
          initials: 'AM',
          department: 'CSE',
          year: '4th Year',
          verified: true,
        },
        text: 'That breeze at 4 PM saves lives during summer semester.',
        timestamp: '1h ago',
        reactions: { like: 9, fire: 4, laugh: 2 },
        myReaction: '',
      },
    ],
  },
  {
    id: 'q-2',
    authorLabel: 'Diya Krishnan',
    isAnonymous: false,
    author: DEFAULT_SUGGESTER,
    text: '24/7 rooftop hammock garden with fast Wi-Fi and fairy lights.',
    timestamp: '4h ago',
    reactions: { like: 29, fire: 18, laugh: 1 },
    myReaction: '',
    replies: [],
  },
];

const QUICK_REACTIONS: Array<{
  key: QotdQuickReaction;
  emoji: string;
  label: string;
}> = [
  { key: 'like', emoji: '👍', label: 'Like' },
  { key: 'fire', emoji: '🔥', label: 'Fire' },
  { key: 'laugh', emoji: '😂', label: 'Haha' },
];

export const QotdCard: React.FC<QotdCardProps> = ({
  user,
  onAuthorClick,
  onReportQotdContent,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [prompt, setPrompt] = useState(
    'What campus spot or ritual makes your week better?'
  );
  const hasBackend = isBackendConfigured() && Boolean(authStorage.getToken());
  const [suggestedBy, setSuggestedBy] = useState<{
    name: string;
    author?: PublicAuthor;
  }>(
    hasBackend
      ? { name: 'Campus Member' }
      : { name: DEFAULT_SUGGESTER.name, author: DEFAULT_SUGGESTER }
  );

  const [answers, setAnswers] = useLocalStorage<QotdAnswerItem[]>(
    'dlink_v1_qotd_home',
    hasBackend ? [] : INITIAL_QOTD_ANSWERS
  );
  const [answerInput, setAnswerInput] = useState('');
  const [answerAnon, setAnswerAnon] = useState(user.defaultAnonymous);

  // Suggest a Question inline drawer state
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [suggestInput, setSuggestInput] = useState('');
  const [suggestStatus, setSuggestStatus] = useState<string | null>(null);
  const [, setQotdSuggestions] = useLocalStorage<
    Array<{ id: string; question: string; suggestedBy: string; authorId: string; createdAt: string }>
  >('dlink_v1_qotd_suggestions', []);

  // Nested reply & menu state
  const [openRepliesIds, setOpenRepliesIds] = useState<Record<string, boolean>>({});
  const [replyingToId, setReplyingToId] = useState<string | null>(null);
  const [replyInput, setReplyInput] = useState('');
  const [replyAnon, setReplyAnon] = useState(user.defaultAnonymous);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  useEffect(() => {
    if (!hasBackend) return;
    let cancelled = false;
    apiClient
      .getQotd()
      .then((res) => {
        if (cancelled) return;
        if (res.question?.prompt) {
          setPrompt(res.question.prompt);
        }
        const maybeSuggester = (res.question as { suggestedBy?: string })?.suggestedBy;
        setSuggestedBy({ name: maybeSuggester || 'Campus Member' });
        if (Array.isArray(res.responses) && res.responses.length > 0) {
          setAnswers(
            res.responses.map((r) => ({
              id: r.id,
              authorLabel: r.authorLabel,
              isAnonymous: r.isAnonymous,
              isOwn: Boolean(r.isOwn),
              text: r.text,
              timestamp: 'Today',
              reactions: { like: 0, fire: 0, laugh: 0 },
              myReaction: '',
              replies: [],
            }))
          );
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [hasBackend]);

  useEffect(() => {
    if (!hasBackend) return;
    const unsubCreated = realtimeClient.subscribe<{ response: any }>(
      'fun_zone:response_created',
      (ev) => {
        const r = ev?.response;
        if (!r?.id) return;
        setAnswers((prev) => {
          if (prev.some((a) => a.id === r.id)) return prev;
          return [
            {
              id: r.id,
              authorLabel: r.authorLabel || 'Student',
              isAnonymous: Boolean(r.isAnonymous),
              isOwn: false,
              text: r.text || '',
              timestamp: 'Just now',
              reactions: { like: 0, fire: 0, laugh: 0 },
              myReaction: '',
              replies: [],
            },
            ...prev,
          ];
        });
      }
    );
    const unsubDeleted = realtimeClient.subscribe<{ id: string }>(
      'fun_zone:response_deleted',
      (ev) => {
        if (!ev?.id) return;
        setAnswers((prev) => prev.filter((a) => a.id !== ev.id));
      }
    );
    return () => {
      unsubCreated();
      unsubDeleted();
    };
  }, [hasBackend, setAnswers]);

  const handleSubmitAnswer = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = answerInput.trim();
    if (!trimmed) return;

    const localAuthor: PublicAuthor | undefined = answerAnon
      ? undefined
      : {
          id: user.id,
          name: user.displayName,
          handle: user.handle,
          avatarColor: user.avatarColor,
          initials: user.initials,
          department: user.department,
          year: user.year,
          verified: true,
        };

    if (hasBackend) {
      try {
        const res = await apiClient.submitQotdResponse(trimmed, answerAnon);
        setAnswers((prev) => [
          {
            id: res.response.id,
            authorLabel: res.response.authorLabel,
            isAnonymous: res.response.isAnonymous,
            isOwn: true,
            author: localAuthor,
            text: res.response.text,
            timestamp: 'Just now',
            reactions: { like: 0, fire: 0, laugh: 0 },
            myReaction: '',
            replies: [],
          },
          ...prev,
        ]);
        setAnswerInput('');
        return;
      } catch {
        // Fall through to local append if offline
      }
    }

    setAnswers((prev) => [
      {
        id: `q-${Date.now()}`,
        authorLabel: answerAnon ? 'Anonymous Student' : user.displayName,
        isAnonymous: answerAnon,
        isOwn: true,
        author: localAuthor,
        text: trimmed,
        timestamp: 'Just now',
        reactions: { like: 1, fire: 0, laugh: 0 },
        myReaction: 'like',
        replies: [],
      },
      ...prev,
    ]);
    setAnswerInput('');
  };

  const handleSuggestQuestion = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = suggestInput.trim();
    if (!trimmed) return;
    setQotdSuggestions((prev) => [
      {
        id: `qs-${Date.now()}`,
        question: trimmed,
        suggestedBy: user.displayName,
        authorId: user.id,
        createdAt: new Date().toISOString(),
      },
      ...prev,
    ]);
    setSuggestInput('');
    setSuggestStatus(`Submitted! Credited to ${user.displayName}.`);
    setTimeout(() => {
      setSuggestStatus(null);
      setSuggestOpen(false);
    }, 1800);
  };

  const toggleAnswerReaction = (answerId: string, key: QotdQuickReaction) => {
    setAnswers((prev) =>
      prev.map((a) => {
        if (a.id !== answerId) return a;
        const nextReactions = { ...(a.reactions || { like: 0, fire: 0, laugh: 0 }) };
        if (a.myReaction === key) {
          nextReactions[key] = Math.max(0, (nextReactions[key] ?? 1) - 1);
          return { ...a, reactions: nextReactions, myReaction: '' };
        }
        if (a.myReaction) {
          nextReactions[a.myReaction] = Math.max(
            0,
            (nextReactions[a.myReaction] ?? 1) - 1
          );
        }
        nextReactions[key] = (nextReactions[key] ?? 0) + 1;
        return { ...a, reactions: nextReactions, myReaction: key };
      })
    );
  };

  const toggleReplyReaction = (
    answerId: string,
    replyId: string,
    key: QotdQuickReaction
  ) => {
    setAnswers((prev) =>
      prev.map((a) => {
        if (a.id !== answerId) return a;
        return {
          ...a,
          replies: (a.replies ?? []).map((r) => {
            if (r.id !== replyId) return r;
            const nextReactions = { ...(r.reactions || { like: 0, fire: 0, laugh: 0 }) };
            if (r.myReaction === key) {
              nextReactions[key] = Math.max(0, (nextReactions[key] ?? 1) - 1);
              return { ...r, reactions: nextReactions, myReaction: '' };
            }
            if (r.myReaction) {
              nextReactions[r.myReaction] = Math.max(
                0,
                (nextReactions[r.myReaction] ?? 1) - 1
              );
            }
            nextReactions[key] = (nextReactions[key] ?? 0) + 1;
            return { ...r, reactions: nextReactions, myReaction: key };
          }),
        };
      })
    );
  };

  const handleSubmitReply = (e: React.FormEvent, answerId: string) => {
    e.preventDefault();
    const trimmed = replyInput.trim();
    if (!trimmed) return;
    const newReply: QotdReplyItem = {
      id: `qr-${Date.now()}`,
      authorLabel: replyAnon ? 'Anonymous Student' : user.displayName,
      isAnonymous: replyAnon,
      isOwn: true,
      ...(replyAnon
        ? {}
        : {
            author: {
              id: user.id,
              name: user.displayName,
              handle: user.handle,
              avatarColor: user.avatarColor,
              initials: user.initials,
              department: user.department,
              year: user.year,
              verified: true,
            },
          }),
      text: trimmed,
      timestamp: 'Just now',
      reactions: { like: 0, fire: 0, laugh: 0 },
      myReaction: '',
    };
    setAnswers((prev) =>
      prev.map((a) =>
        a.id === answerId ? { ...a, replies: [...(a.replies ?? []), newReply] } : a
      )
    );
    setOpenRepliesIds((prev) => ({ ...prev, [answerId]: true }));
    setReplyInput('');
    setReplyingToId(null);
  };

  const handleDeleteAnswer = async (answerId: string) => {
    const prevAnswers = answers;
    setOpenMenuId(null);
    setAnswers((prev) => prev.filter((a) => a.id !== answerId));
    if (hasBackend) {
      try {
        await apiClient.deleteQotdResponse(answerId);
      } catch {
        setAnswers(prevAnswers);
      }
    }
  };

  const handleDeleteReply = (answerId: string, replyId: string) => {
    setOpenMenuId(null);
    setAnswers((prev) =>
      prev.map((a) =>
        a.id === answerId
          ? { ...a, replies: (a.replies || []).filter((r) => r.id !== replyId) }
          : a
      )
    );
  };

  const handleReport = (id: string, snippet: string, isAnonymousTarget: boolean) => {
    setOpenMenuId(null);
    onReportQotdContent?.({
      targetType: 'Comment',
      targetId: id,
      targetSnippet: snippet,
      isAnonymousTarget,
    });
  };

  return (
    <section className="rounded-2xl border border-[#E7E3DC] bg-white shadow-[0_1px_2px_rgba(32,33,31,0.03)] overflow-hidden transition-all">
      {/* Collapsed / Header Row */}
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-3 p-3.5 sm:p-4 text-left hover:bg-[#F5F2EC]/50 transition cursor-pointer"
      >
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-sky-500 to-indigo-600 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
              <Sparkles className="h-3 w-3" />
              Question of the Day
            </span>
            <span className="text-[11px] font-semibold text-[#77766F]">
              {answers.length} {answers.length === 1 ? 'response' : 'responses'}
            </span>
          </div>
          <p
            className={cn(
              'font-display text-xs sm:text-sm font-bold text-[#20211F]',
              !expanded && 'line-clamp-1'
            )}
          >
            {prompt}
          </p>
        </div>

        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E]">
          {expanded ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </span>
      </button>

      {/* Expanded State */}
      {expanded && (
        <div className="border-t border-[#EFECE6] p-3.5 sm:p-4 space-y-3.5 animate-fade-up">
          {/* Credit Chip + Suggest a Question Trigger */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1 rounded-full border border-[#E7E3DC] bg-[#F5F2EC] px-2.5 py-1 text-[11px] text-[#55544E]">
              <span>Suggested by</span>
              {suggestedBy.author && onAuthorClick ? (
                <button
                  type="button"
                  onClick={() => onAuthorClick(suggestedBy.author!)}
                  className="font-bold text-[#20211F] hover:text-indigo-600 hover:underline"
                >
                  {suggestedBy.name}
                </button>
              ) : (
                <span className="font-bold text-[#20211F]">{suggestedBy.name}</span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setSuggestOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-[11px] font-bold text-indigo-700 hover:bg-indigo-100 transition"
            >
              <Lightbulb className="h-3.5 w-3.5" />
              Suggest a Question
            </button>
          </div>

          {/* Inline Suggest a Question Drawer */}
          {suggestOpen && (
            <form
              onSubmit={handleSuggestQuestion}
              className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 space-y-2 animate-fade-up"
            >
              <p className="text-[11px] font-bold text-indigo-900">
                Pitch a Question of the Day (credited to {user.displayName})
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={suggestInput}
                  onChange={(e) => setSuggestInput(e.target.value)}
                  placeholder="e.g. Most underrated spot on campus?"
                  className="flex-1 rounded-xl border border-indigo-200 bg-white px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                  required
                />
                <button
                  type="submit"
                  className="rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-indigo-700 transition"
                >
                  Submit
                </button>
              </div>
              {suggestStatus && (
                <p className="text-[11px] font-semibold text-emerald-700">
                  {suggestStatus}
                </p>
              )}
            </form>
          )}

          {/* Answer Input */}
          <form onSubmit={handleSubmitAnswer} className="space-y-2">
            <div className="flex gap-2">
              <input
                type="text"
                value={answerInput}
                onChange={(e) => setAnswerInput(e.target.value)}
                placeholder="Write your answer to today's question..."
                className="flex-1 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-2 text-xs text-[#20211F] placeholder:text-[#77766F] focus:border-indigo-500 focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={!answerInput.trim()}
                className="inline-flex items-center justify-center rounded-xl bg-[#20211F] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#333532] disabled:opacity-40 transition"
                aria-label="Post answer"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
            <IdentitySelectorPill
              displayName={user.displayName}
              isAnonymous={answerAnon}
              onChange={setAnswerAnon}
            />
          </form>

          {/* Answers List */}
          <div className="space-y-2.5 max-h-96 overflow-y-auto pr-0.5">
            {answers.length === 0 ? (
              <p className="py-3 text-center text-xs text-[#77766F]">
                No answers yet. Be the first to reply!
              </p>
            ) : (
              answers.map((ans) => {
                const replies = ans.replies ?? [];
                const repliesOpen = Boolean(openRepliesIds[ans.id]);
                const menuKey = `qotd-ans-${ans.id}`;

                return (
                  <div
                    key={ans.id}
                    className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC]/70 p-3 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-[11px]">
                        {ans.isAnonymous ? (
                          <span className="inline-flex items-center gap-1 font-bold text-[#20211F]">
                            <VenetianMask className="h-3.5 w-3.5 text-indigo-600" />
                            Anonymous Student
                          </span>
                        ) : ans.author && onAuthorClick ? (
                          <button
                            type="button"
                            onClick={() => onAuthorClick(ans.author!)}
                            className="font-bold text-[#20211F] hover:underline"
                          >
                            {ans.authorLabel}
                          </button>
                        ) : (
                          <span className="font-bold text-[#20211F]">
                            {ans.authorLabel}
                          </span>
                        )}
                        <span className="text-[#77766F]">• {ans.timestamp}</span>
                      </div>

                      <div className="relative">
                        <button
                          type="button"
                          onClick={() =>
                            setOpenMenuId((prev) => (prev === menuKey ? null : menuKey))
                          }
                          className="rounded-lg p-1 text-[#77766F] hover:bg-white hover:text-[#20211F]"
                          aria-label="Answer options"
                        >
                          <MoreHorizontal className="h-3.5 w-3.5" />
                        </button>
                        {openMenuId === menuKey && (
                          <div className="absolute right-0 top-full mt-1 w-32 rounded-xl border border-[#E7E3DC] bg-white p-1 shadow-lg z-20">
                            {(ans.isOwn ||
                              ans.author?.id === user.id ||
                              user.role === 'admin' ||
                              user.role === 'super_admin') && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteAnswer(ans.id)}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Delete
                              </button>
                            )}
                            {!(ans.isOwn || ans.author?.id === user.id) && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleReport(ans.id, ans.text, ans.isAnonymous)
                                }
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                              >
                                <Flag className="h-3.5 w-3.5" />
                                Report
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    <p className="text-xs sm:text-sm text-[#1E293B] leading-relaxed">
                      {ans.text}
                    </p>

                    {/* Quick Reactions + Reply + Show/Hide Replies */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {QUICK_REACTIONS.map((rx) => {
                          const count = ans.reactions?.[rx.key] ?? 0;
                          const active = ans.myReaction === rx.key;
                          return (
                            <button
                              key={rx.key}
                              type="button"
                              onClick={() => toggleAnswerReaction(ans.id, rx.key)}
                              title={rx.label}
                              className={cn(
                                'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition active:scale-90',
                                active
                                  ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                                  : 'border-[#E7E3DC] bg-white text-[#55544E] hover:bg-[#EDE8DF]'
                              )}
                            >
                              <span>{rx.emoji}</span>
                              <span>{count}</span>
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex items-center gap-3 text-[11px] font-semibold text-[#55544E]">
                        <button
                          type="button"
                          onClick={() =>
                            setReplyingToId((prev) => (prev === ans.id ? null : ans.id))
                          }
                          className="inline-flex items-center gap-1 hover:text-[#20211F]"
                        >
                          <CornerDownRight className="h-3 w-3" />
                          Reply
                        </button>
                        {replies.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setOpenRepliesIds((prev) => ({
                                ...prev,
                                [ans.id]: !prev[ans.id],
                              }))
                            }
                            className="text-indigo-700 hover:underline"
                          >
                            {repliesOpen
                              ? 'Hide Replies'
                              : `Show Replies (${replies.length})`}
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Inline Reply Form */}
                    {replyingToId === ans.id && (
                      <form
                        onSubmit={(e) => handleSubmitReply(e, ans.id)}
                        className="space-y-2 border-t border-[#E7E3DC] pt-2 animate-fade-up"
                      >
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={replyInput}
                            onChange={(e) => setReplyInput(e.target.value)}
                            placeholder={`Replying to ${ans.authorLabel}...`}
                            className="flex-1 rounded-lg border border-[#E7E3DC] bg-white px-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                            autoFocus
                          />
                          <button
                            type="submit"
                            disabled={!replyInput.trim()}
                            className="rounded-lg bg-[#20211F] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                          >
                            Send
                          </button>
                        </div>
                        <IdentitySelectorPill
                          displayName={user.displayName}
                          isAnonymous={replyAnon}
                          onChange={setReplyAnon}
                        />
                      </form>
                    )}

                    {/* Nested Replies */}
                    {replies.length > 0 && repliesOpen && (
                      <div className="mt-2 space-y-2 border-l-2 border-stone-300 pl-3">
                        {replies.map((rep) => {
                          const repMenuKey = `qotd-rep-${rep.id}`;
                          return (
                            <div
                              key={rep.id}
                              className="rounded-xl border border-[#E7E3DC] bg-white p-2.5 space-y-1.5"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-1.5 text-[11px]">
                                  {rep.isAnonymous ? (
                                    <span className="inline-flex items-center gap-1 font-bold text-[#20211F]">
                                      <VenetianMask className="h-3 w-3 text-indigo-600" />
                                      Anonymous Student
                                    </span>
                                  ) : rep.author && onAuthorClick ? (
                                    <button
                                      type="button"
                                      onClick={() => onAuthorClick(rep.author!)}
                                      className="font-bold text-[#20211F] hover:underline"
                                    >
                                      {rep.authorLabel}
                                    </button>
                                  ) : (
                                    <span className="font-bold text-[#20211F]">
                                      {rep.authorLabel}
                                    </span>
                                  )}
                                  <span className="text-[#77766F]">
                                    • {rep.timestamp}
                                  </span>
                                </div>

                                <div className="relative">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setOpenMenuId((prev) =>
                                        prev === repMenuKey ? null : repMenuKey
                                      )
                                    }
                                    className="rounded-lg p-1 text-[#77766F] hover:bg-[#F5F2EC] hover:text-[#20211F]"
                                    aria-label="Reply options"
                                  >
                                    <MoreHorizontal className="h-3.5 w-3.5" />
                                  </button>
                                  {openMenuId === repMenuKey && (
                                    <div className="absolute right-0 top-full mt-1 w-32 rounded-xl border border-[#E7E3DC] bg-white p-1 shadow-lg z-20">
                                      {(rep.isOwn ||
                                        rep.author?.id === user.id ||
                                        user.role === 'admin' ||
                                        user.role === 'super_admin') && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleDeleteReply(ans.id, rep.id)
                                          }
                                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                                        >
                                          <Trash2 className="h-3.5 w-3.5" />
                                          Delete
                                        </button>
                                      )}
                                      {!(rep.isOwn || rep.author?.id === user.id) && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleReport(rep.id, rep.text, rep.isAnonymous)
                                          }
                                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                                        >
                                          <Flag className="h-3.5 w-3.5" />
                                          Report
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </div>

                              <p className="text-xs text-[#1E293B]">{rep.text}</p>

                              <div className="flex flex-wrap items-center gap-1.5">
                                {QUICK_REACTIONS.map((rx) => {
                                  const count = rep.reactions?.[rx.key] ?? 0;
                                  const active = rep.myReaction === rx.key;
                                  return (
                                    <button
                                      key={rx.key}
                                      type="button"
                                      onClick={() =>
                                        toggleReplyReaction(ans.id, rep.id, rx.key)
                                      }
                                      className={cn(
                                        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition active:scale-90',
                                        active
                                          ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                                          : 'border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E]'
                                      )}
                                    >
                                      <span>{rx.emoji}</span>
                                      <span>{count}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </section>
  );
};
