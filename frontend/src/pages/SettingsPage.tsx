import React, { useState } from 'react';
import {
  AlertTriangle,
  RotateCcw,
  ShieldCheck,
  Sliders,
  UserX,
  VenetianMask,
} from 'lucide-react';
import type { PublicAuthor, UserProfile } from '../types';
import { apiClient, isBackendConfigured } from '../services/api';
import { cn } from '../utils/cn';

const AVAILABLE_INTERESTS = [
  'Tech & Coding',
  'Campus Life',
  'Startups',
  'Photography',
  'Design',
  'Music & Arts',
  'Sports',
  'Academics',
  'Gaming',
];

interface SettingsPageProps {
  user: UserProfile;
  blockedAuthors: PublicAuthor[];
  onUpdateProfile: (next: UserProfile) => void;
  onUnblockAuthor: (authorId: string) => void;
  onSubmitAppeal?: (reason: string) => Promise<void>;
  onResetDemo: () => void;
  isDemoMode?: boolean;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  user,
  blockedAuthors,
  onUpdateProfile,
  onUnblockAuthor,
  onSubmitAppeal,
  onResetDemo,
  isDemoMode = false,
}) => {
  const [appealReason, setAppealReason] = useState('');
  const [appealSubmitting, setAppealSubmitting] = useState(false);
  const [appealError, setAppealError] = useState<string | null>(null);
  const [appealSuccess, setAppealSuccess] = useState(false);

  const [requestedName, setRequestedName] = useState(user.displayName);
  const [nameChangeReason, setNameChangeReason] = useState('');
  const [nameFeedback, setNameFeedback] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const usedNameChanges = user.displayNameChangeCount ?? 0;
  const freeRemaining = Math.max(0, 3 - usedNameChanges);

  const handleDisplayNameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setNameFeedback(null);
    setNameError(null);
    const trimmed = requestedName.trim();
    if (trimmed.length < 2) {
      setNameError('Display name must be at least 2 characters.');
      return;
    }
    if (trimmed === user.displayName) {
      setNameError('Enter a different display name.');
      return;
    }
    if (freeRemaining > 0) {
      onUpdateProfile({
        ...user,
        displayName: trimmed,
        displayNameChangeCount: usedNameChanges + 1,
      });
      setNameFeedback(`Display name updated (${freeRemaining - 1} free changes remaining).`);
      return;
    }
    if (nameChangeReason.trim().length < 5) {
      setNameError('Free allowance exhausted. Please provide a reason (min 5 characters) for Admin approval.');
      return;
    }
    if (isBackendConfigured()) {
      try {
        await apiClient.submitDisplayNameRequest(trimmed, nameChangeReason.trim());
        setNameChangeReason('');
        setNameFeedback('Display name change request submitted for Admin review.');
      } catch (err) {
        setNameError(err instanceof Error ? err.message : 'Unable to submit request.');
      }
    }
  };

  const handleAppealSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = appealReason.trim();
    if (trimmed.length < 10) {
      setAppealError('Please provide at least 10 characters explaining your appeal.');
      return;
    }
    if (!onSubmitAppeal) return;
    setAppealError(null);
    setAppealSuccess(false);
    setAppealSubmitting(true);
    try {
      await onSubmitAppeal(trimmed);
      setAppealReason('');
      setAppealSuccess(true);
    } catch (err) {
      setAppealError(err instanceof Error ? err.message : 'Unable to submit appeal.');
    } finally {
      setAppealSubmitting(false);
    }
  };
  const toggleInterest = (interest: string) => {
    const exists = user.interests.includes(interest);
    onUpdateProfile({
      ...user,
      interests: exists
        ? user.interests.filter((i) => i !== interest)
        : [...user.interests, interest],
    });
  };

  return (
    <div className="space-y-5 max-w-3xl">
      <section className="rounded-2xl border border-[#E7E3DC] bg-white p-5">
        <h1 className="font-display text-xl font-bold text-[#20211F] flex items-center gap-2">
          <Sliders className="h-5 w-5 text-[#20211F]" />
          Privacy, Anonymity & Preferences
        </h1>
        <p className="text-xs text-[#55544E] mt-0.5">
          Control how your identity appears across DLink and customize your personalized campus feed.
        </p>
      </section>

      {/* Anonymity & Privacy */}
      <section className="rounded-2xl border border-[#E7E3DC] bg-white p-5 space-y-4">
        <h2 className="font-display text-base font-bold text-[#20211F] flex items-center gap-2">
          <VenetianMask className="h-4 w-4 text-[#20211F]" />
          Identity & Privacy Controls
        </h2>

        <div className="space-y-3">
          <div className="flex items-center justify-between gap-4 rounded-xl border border-[#EFEFF4] bg-[#F5F2EC] p-3.5">
            <div>
              <p className="text-xs font-bold text-[#20211F]">Default to Anonymous Mode</p>
              <p className="text-[11px] text-[#55544E]">
                Start new posts, comments, and questions with your public identity hidden.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onUpdateProfile({ ...user, defaultAnonymous: !user.defaultAnonymous })
              }
              className={cn(
                'rounded-xl px-3.5 py-1.5 text-xs font-semibold transition',
                user.defaultAnonymous
                  ? 'bg-[#20211F] text-white'
                  : 'border border-[#E7E3DC] bg-white text-[#55544E]'
              )}
            >
              {user.defaultAnonymous ? 'Enabled' : 'Disabled'}
            </button>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-xl border border-[#EFEFF4] bg-[#F5F2EC] p-3.5">
            <div>
              <p className="text-xs font-bold text-[#20211F]">Public Profile Discoverability</p>
              <p className="text-[11px] text-[#55544E]">
                Allow classmates to find your public profile in Global Search (never links anonymous posts).
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onUpdateProfile({ ...user, discoverable: !user.discoverable })
              }
              className={cn(
                'rounded-xl px-3.5 py-1.5 text-xs font-semibold transition',
                user.discoverable
                  ? 'bg-[#20211F] text-white'
                  : 'border border-[#E7E3DC] bg-white text-[#55544E]'
              )}
            >
              {user.discoverable ? 'Discoverable' : 'Hidden'}
            </button>
          </div>

          <form onSubmit={handleDisplayNameSubmit} className="rounded-xl border border-[#EFEFF4] bg-[#F5F2EC] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-[#20211F]">Display Name</p>
              <span className="text-[11px] font-semibold text-[#526457]">
                {freeRemaining > 0
                  ? `${freeRemaining} of 3 free changes left`
                  : 'Approval required (3 free changes used)'}
              </span>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={requestedName}
                onChange={(e) => setRequestedName(e.target.value)}
                className="flex-1 rounded-lg border border-[#E7E3DC] bg-white px-3 py-1.5 text-xs"
                minLength={2}
                maxLength={80}
              />
              <button
                type="submit"
                className="rounded-lg bg-[#20211F] px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                {freeRemaining > 0 ? 'Update Name' : 'Request Approval'}
              </button>
            </div>
            {freeRemaining === 0 && (
              <input
                type="text"
                value={nameChangeReason}
                onChange={(e) => setNameChangeReason(e.target.value)}
                placeholder="Reason for 4th+ display name change..."
                className="w-full rounded-lg border border-[#E7E3DC] bg-white px-3 py-1.5 text-xs"
              />
            )}
            {nameError && <p className="text-[11px] text-rose-600">{nameError}</p>}
            {nameFeedback && <p className="text-[11px] text-emerald-700">{nameFeedback}</p>}
          </form>
        </div>
      </section>

      {/* Personalized Feed Interests */}
      <section className="rounded-2xl border border-[#E7E3DC] bg-white p-5 space-y-3">
        <h2 className="font-display text-base font-bold text-[#20211F]">
          Personalized Feed Interests
        </h2>
        <p className="text-xs text-[#55544E]">
          Select topics to tailor your Home “Personalized Feed” tab.
        </p>
        <div className="flex flex-wrap gap-2">
          {AVAILABLE_INTERESTS.map((int) => {
            const active = user.interests.includes(int);
            return (
              <button
                key={int}
                type="button"
                onClick={() => toggleInterest(int)}
                className={cn(
                  'rounded-full border px-3 py-1.5 text-xs font-semibold transition',
                  active
                    ? 'border-[#20211F] bg-[#20211F] text-white'
                    : 'border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E] hover:border-slate-400'
                )}
              >
                {active ? `✓ ${int}` : `+ ${int}`}
              </button>
            );
          })}
        </div>
      </section>

      {/* Blocked Users */}
      <section className="rounded-2xl border border-[#E7E3DC] bg-white p-5 space-y-3">
        <h2 className="font-display text-base font-bold text-[#20211F] flex items-center gap-2">
          <UserX className="h-4 w-4 text-rose-600" />
          Blocked Accounts ({blockedAuthors.length})
        </h2>
        {blockedAuthors.length === 0 ? (
          <p className="text-xs text-[#77766F]">
            You haven’t blocked any accounts. You can block public profiles from any post menu.
          </p>
        ) : (
          <div className="space-y-2">
            {blockedAuthors.map((b) => (
              <div
                key={b.id}
                className="flex items-center justify-between rounded-xl border border-[#EFEFF4] bg-[#F5F2EC] px-3.5 py-2.5"
              >
                <div className="text-xs">
                  <p className="font-semibold text-[#20211F]">{b.name}</p>
                  <p className="text-[#77766F]">{b.handle}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onUnblockAuthor(b.id)}
                  className="rounded-lg border border-[#E7E3DC] bg-white px-3 py-1 text-xs font-semibold text-[#20211F]"
                >
                  Unblock
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Moderation Appeals */}
      {onSubmitAppeal && (
        <section className="rounded-2xl border border-[#E7E3DC] bg-white p-5 space-y-3">
          <h2 className="font-display text-base font-bold text-[#20211F] flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            Moderation Appeals
          </h2>
          <p className="text-xs text-[#77766F]">
            If your account was suspended or content was flagged by mistake, submit an appeal for Campus Moderation review.
          </p>
          <form onSubmit={handleAppealSubmit} className="space-y-2.5">
            <textarea
              rows={3}
              value={appealReason}
              onChange={(e) => {
                setAppealReason(e.target.value);
                if (appealError) setAppealError(null);
                if (appealSuccess) setAppealSuccess(false);
              }}
              placeholder="Explain why this moderation action should be reviewed (min 10 characters)..."
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-3 text-xs text-[#20211F] focus:border-[#526457] focus:bg-white focus:outline-none resize-none"
              minLength={10}
              maxLength={1000}
              required
            />
            {appealError && (
              <p className="text-xs text-rose-600">{appealError}</p>
            )}
            {appealSuccess && (
              <p className="text-xs text-emerald-700">
                Appeal submitted to Campus Moderation.
              </p>
            )}
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={appealSubmitting || appealReason.trim().length < 10}
                className="rounded-xl bg-[#526457] px-4 py-2 text-xs font-semibold text-white hover:bg-[#435348] disabled:opacity-40 transition"
              >
                {appealSubmitting ? 'Submitting...' : 'Submit Appeal'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Community Guidelines & Demo Reset */}
      <section className="rounded-2xl border border-[#E7E3DC] bg-white p-5 space-y-3">
        <h2 className="font-display text-base font-bold text-[#20211F] flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-emerald-600" />
          Community Safety Guidelines
        </h2>
        <ul className="list-disc pl-5 space-y-1 text-xs text-[#55544E]">
          <li>Anonymous mode protects honest expression, never harassment, threats, or bullying.</li>
          <li>Zero doxxing: never share room numbers, phone numbers, or private student info.</li>
          <li>No anonymous direct messaging exists on DLink by design.</li>
          <li>All reported items are reviewed through authorized Campus Moderation workflows.</li>
        </ul>
        {isDemoMode && (
          <div className="pt-2 border-t border-[#F0F0F5] flex justify-end">
            <button
              type="button"
              onClick={onResetDemo}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset Demo Data
            </button>
          </div>
        )}
      </section>
    </div>
  );
};
