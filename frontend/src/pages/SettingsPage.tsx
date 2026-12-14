import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  RotateCcw,
  ShieldCheck,
  UserX,
  VenetianMask,
} from 'lucide-react';
import type {
  EligibleModerationAction,
  PublicAuthor,
  UserAppealRecord,
  UserProfile,
} from '../types';
import { SUPPORTED_INTERESTS } from '../constants/profile';
import { apiClient, isBackendConfigured } from '../services/api';
import { authStorage } from '../features/auth/mockAuth';
import { cn } from '../utils/cn';
import LabelInput from '../components/ui/LabelInput';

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
  const [eligibleActions, setEligibleActions] = useState<EligibleModerationAction[]>([]);
  const [myAppeals, setMyAppeals] = useState<UserAppealRecord[]>([]);
  const [appealsLoading, setAppealsLoading] = useState(false);
  const [selectedAction, setSelectedAction] = useState<EligibleModerationAction | null>(null);
  const [appealReason, setAppealReason] = useState('');
  const [appealSubmitting, setAppealSubmitting] = useState(false);
  const [appealError, setAppealError] = useState<string | null>(null);
  const [appealSuccess, setAppealSuccess] = useState(false);

  const loadAppealsData = () => {
    if (!isBackendConfigured() || !authStorage.getToken()) return;
    setAppealsLoading(true);
    apiClient
      .getEligibleAppeals()
      .then((res) => {
        setEligibleActions(res.eligibleActions || []);
        setMyAppeals(res.appeals || []);
      })
      .catch(() => {})
      .finally(() => setAppealsLoading(false));
  };

  useEffect(() => {
    loadAppealsData();
  }, [user.id, user.isSuspended]);

  const [requestedName, setRequestedName] = useState(user.displayName);
  const [nameChangeReason, setNameChangeReason] = useState('');
  const [nameFeedback, setNameFeedback] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);

  useEffect(() => {
    setRequestedName(user.displayName);
  }, [user.displayName]);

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
      setNameFeedback(`Display name updated (${freeRemaining - 1} free left).`);
      return;
    }
    if (nameChangeReason.trim().length < 5) {
      setNameError('Provide a reason (min 5 characters) for Admin review.');
      return;
    }
    if (isBackendConfigured()) {
      try {
        await apiClient.submitDisplayNameRequest(trimmed, nameChangeReason.trim());
        setNameChangeReason('');
        setNameFeedback('Change request submitted for Admin review.');
      } catch (err) {
        setNameError(err instanceof Error ? err.message : 'Unable to submit request.');
      }
    }
  };

  const handleAppealSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAction) return;
    const trimmed = appealReason.trim();
    if (trimmed.length < 10) {
      setAppealError('Please provide at least 10 characters.');
      return;
    }
    setAppealError(null);
    setAppealSuccess(false);
    setAppealSubmitting(true);
    try {
      if (isBackendConfigured() && authStorage.getToken()) {
        await apiClient.submitAppeal(
          trimmed,
          selectedAction.targetType,
          selectedAction.targetId
        );
        loadAppealsData();
      } else if (onSubmitAppeal) {
        await onSubmitAppeal(trimmed);
      }
      setAppealReason('');
      setSelectedAction(null);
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
    <div className="space-y-4 pb-6 max-w-2xl">
      <div className="px-0.5">
        <h1 className="font-display text-lg sm:text-xl font-bold text-[#18181B]">
          Settings
        </h1>
        <p className="text-xs text-[#71717A]">
          Privacy, feed preferences, and account controls.
        </p>
      </div>

      {/* 1. Privacy & Identity */}
      <section className="rounded-2xl border border-[#E2DFD7] bg-white divide-y divide-black/[0.06]">
        <div className="px-4 py-3">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-[#71717A] flex items-center gap-1.5">
            <VenetianMask className="h-3.5 w-3.5 text-[#3F4E42]" />
            Privacy & Identity
          </h2>
        </div>

        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#18181B]">Default Anonymous Mode</p>
            <p className="text-[11px] text-[#71717A]">
              Start new posts and replies with your identity hidden.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={user.defaultAnonymous}
            onClick={() =>
              onUpdateProfile({ ...user, defaultAnonymous: !user.defaultAnonymous })
            }
            className={cn(
              'h-8 shrink-0 rounded-full px-3 text-xs font-semibold transition-colors cursor-pointer',
              user.defaultAnonymous
                ? 'bg-[#3F4E42] text-white'
                : 'border border-black/[0.10] bg-[#FAF9F6] text-[#55544E]'
            )}
          >
            {user.defaultAnonymous ? 'On' : 'Off'}
          </button>
        </div>

        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#18181B]">Public Profile Discoverability</p>
            <p className="text-[11px] text-[#71717A]">
              Allow classmates to find your public profile in Search.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={user.discoverable}
            onClick={() =>
              onUpdateProfile({ ...user, discoverable: !user.discoverable })
            }
            className={cn(
              'h-8 shrink-0 rounded-full px-3 text-xs font-semibold transition-colors cursor-pointer',
              user.discoverable
                ? 'bg-[#3F4E42] text-white'
                : 'border border-black/[0.10] bg-[#FAF9F6] text-[#55544E]'
            )}
          >
            {user.discoverable ? 'Visible' : 'Hidden'}
          </button>
        </div>
      </section>

      {/* 2. Feed Preferences */}
      <section className="rounded-2xl border border-[#E2DFD7] bg-white p-4 space-y-2.5">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wide text-[#71717A]">
            Feed Preferences
          </h2>
          <p className="text-[11px] text-[#71717A] mt-0.5">
            Synced with your Profile to tune your For You feed.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {SUPPORTED_INTERESTS.map((interest) => {
            const active = user.interests.includes(interest);
            return (
              <button
                key={interest}
                type="button"
                onClick={() => toggleInterest(interest)}
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                  active
                    ? 'border-[#3F4E42] bg-[#3F4E42] text-white'
                    : 'border-black/[0.10] bg-[#FAF9F6] text-[#374151] hover:bg-[#F3F1EC]'
                )}
              >
                {active && <Check className="h-3 w-3" />}
                {interest}
              </button>
            );
          })}
        </div>
      </section>

      {/* 3. Account */}
      <section className="rounded-2xl border border-[#E2DFD7] bg-white divide-y divide-black/[0.06]">
        <div className="px-4 py-3">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-[#71717A]">
            Account
          </h2>
        </div>

        {/* Display Name (3-free-changes workflow) */}
        <form onSubmit={handleDisplayNameSubmit} className="px-4 py-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[#18181B]">Display Name</p>
            <span className="text-[11px] font-medium text-[#3F4E42]">
              {freeRemaining > 0
                ? `${freeRemaining} of 3 free left`
                : 'Admin review required'}
            </span>
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <LabelInput
              size="sm"
              label="Display Name"
              value={requestedName}
              onChange={setRequestedName}
              className="flex-1"
            />
            <button
              type="submit"
              className="mt-1.5 h-10 shrink-0 rounded-full bg-[#18181B] px-4 text-xs font-semibold text-white hover:bg-black cursor-pointer"
            >
              {freeRemaining > 0 ? 'Update' : 'Request'}
            </button>
          </div>
          {freeRemaining === 0 && (
            <LabelInput
              size="sm"
              label="Change Reason"
              value={nameChangeReason}
              onChange={setNameChangeReason}
            />
          )}
          {nameError && <p className="text-[11px] text-rose-600">{nameError}</p>}
          {nameFeedback && <p className="text-[11px] text-emerald-700">{nameFeedback}</p>}
        </form>

        {/* Account Info */}
        <div className="px-4 py-3 space-y-1.5 text-xs">
          <p className="font-semibold text-[#18181B]">Account Information</p>
          <div className="grid grid-cols-2 gap-y-1 text-[11px] text-[#71717A]">
            <span>Handle</span>
            <span className="text-right font-medium text-[#18181B] truncate">{user.handle}</span>
            <span>Branch & Year</span>
            <span className="text-right font-medium text-[#18181B] truncate">
              {user.department} • {user.year}
            </span>
            {user.registrationNumber && (
              <>
                <span>Reg. Number</span>
                <span className="text-right font-medium text-[#18181B] truncate">
                  {user.registrationNumber}
                </span>
              </>
            )}
          </div>
        </div>

        {/* Blocked Accounts */}
        <div className="px-4 py-3 space-y-2">
          <p className="text-xs font-semibold text-[#18181B] flex items-center gap-1.5">
            <UserX className="h-3.5 w-3.5 text-rose-600" />
            Blocked Accounts ({blockedAuthors.length})
          </p>
          {blockedAuthors.length === 0 ? (
            <p className="text-[11px] text-[#71717A]">
              No blocked accounts.
            </p>
          ) : (
            <div className="space-y-1.5">
              {blockedAuthors.map((b) => (
                <div
                  key={b.id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-[#FAF9F6] px-3 py-2"
                >
                  <div className="min-w-0 text-xs">
                    <p className="font-semibold text-[#18181B] truncate">{b.name}</p>
                    <p className="text-[11px] text-[#71717A] truncate">{b.handle}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onUnblockAuthor(b.id)}
                    className="h-8 shrink-0 rounded-full border border-black/[0.10] bg-white px-3 text-xs font-semibold text-[#18181B] cursor-pointer"
                  >
                    Unblock
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* My Appeals (Action-Linked Moderation Appeals) */}
        <div className="px-4 py-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[#18181B] flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
              My Appeals
            </p>
            {appealsLoading && (
              <span className="text-[11px] text-[#71717A]">Loading...</span>
            )}
          </div>

          {appealSuccess && (
            <p className="text-[11px] text-emerald-700">
              Appeal submitted for review.
            </p>
          )}

          {eligibleActions.length > 0 && (
            <div className="space-y-2">
              {eligibleActions.map((act) => (
                <div
                  key={`${act.targetType}-${act.targetId}`}
                  className="rounded-xl border border-amber-200/70 bg-amber-50/50 p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#18181B]">
                      {act.title}
                    </span>
                    {act.hasPendingAppeal ? (
                      <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-semibold text-amber-800">
                        Appeal Pending
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedAction(act);
                          setAppealError(null);
                          setAppealSuccess(false);
                        }}
                        className="h-7 rounded-full bg-[#3F4E42] px-3 text-[11px] font-semibold text-white hover:bg-[#323F35] cursor-pointer"
                      >
                        Appeal this decision
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-[#55544E] line-clamp-2">{act.detail}</p>
                </div>
              ))}
            </div>
          )}

          {selectedAction && (
            <form
              onSubmit={handleAppealSubmit}
              className="rounded-xl border border-[#3F4E42]/25 bg-[#FAF9F6] p-3 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[#18181B]">
                  Appealing: {selectedAction.title}
                </p>
                <button
                  type="button"
                  onClick={() => setSelectedAction(null)}
                  className="text-[11px] font-medium text-[#71717A] hover:text-[#18181B] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
              <textarea
                rows={2}
                value={appealReason}
                onChange={(e) => {
                  setAppealReason(e.target.value);
                  if (appealError) setAppealError(null);
                }}
                placeholder="Explain why this moderation decision should be reviewed (min 10 chars)..."
                className="w-full rounded-xl border border-black/[0.10] bg-white p-2.5 text-xs text-[#18181B] focus:border-[#3F4E42] focus:outline-none resize-none"
                minLength={10}
                maxLength={1000}
                required
              />
              {appealError && <p className="text-[11px] text-rose-600">{appealError}</p>}
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={appealSubmitting || appealReason.trim().length < 10}
                  className="h-8 rounded-full bg-[#3F4E42] px-3.5 text-xs font-semibold text-white disabled:opacity-40 cursor-pointer"
                >
                  {appealSubmitting ? 'Submitting...' : 'Submit Appeal'}
                </button>
              </div>
            </form>
          )}

          {myAppeals.length > 0 ? (
            <div className="space-y-1.5">
              {myAppeals.map((ap) => (
                <div
                  key={ap.id}
                  className="rounded-xl bg-[#FAF9F6] px-3 py-2 text-xs space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#18181B]">
                      {ap.targetType ? ap.targetType.replace(/_/g, ' ') : 'Moderation Appeal'}
                    </span>
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-[10px] font-semibold',
                        ap.status === 'Approved'
                          ? 'bg-emerald-100 text-emerald-800'
                          : ap.status === 'Rejected'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-amber-100 text-amber-800'
                      )}
                    >
                      {ap.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#55544E]">{ap.reason}</p>
                  {ap.decisionReason && (
                    <p className="text-[11px] text-[#3F4E42]">
                      Decision note: {ap.decisionReason}
                    </p>
                  )}
                </div>
              ))}
            </div>
          ) : (
            eligibleActions.length === 0 &&
            !appealsLoading && (
              <p className="text-[11px] text-[#71717A]">
                No moderation actions to appeal.
              </p>
            )
          )}
        </div>
      </section>

      {/* 4. Support & Legal */}
      <section className="rounded-2xl border border-[#E2DFD7] bg-white p-4 space-y-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-[#71717A] flex items-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5 text-[#3F4E42]" />
          Support & Legal
        </h2>
        <ul className="space-y-1 text-[11px] text-[#55544E] list-disc pl-4">
          <li>Community Guidelines: no harassment, hate speech, threats, or doxxing.</li>
          <li>Privacy Policy: anonymous posts never expose your identity to peers.</li>
          <li>All reported content is reviewed through Campus Moderation workflows.</li>
        </ul>
        {isDemoMode && (
          <div className="pt-2 border-t border-black/[0.06] flex justify-end">
            <button
              type="button"
              onClick={onResetDemo}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset Demo Data
            </button>
          </div>
        )}
      </section>
    </div>
  );
};
