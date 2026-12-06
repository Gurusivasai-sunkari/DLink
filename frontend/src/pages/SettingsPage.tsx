import React from 'react';
import {
  Info,
  RotateCcw,
  ShieldCheck,
  Sliders,
  UserX,
  VenetianMask,
} from 'lucide-react';
import type { PublicAuthor, UserProfile } from '../types';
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
  onResetDemo: () => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  user,
  blockedAuthors,
  onUpdateProfile,
  onUnblockAuthor,
  onResetDemo,
}) => {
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
      <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5">
        <h1 className="font-display text-xl font-bold text-[#17171B] flex items-center gap-2">
          <Sliders className="h-5 w-5 text-indigo-600" />
          Privacy, Anonymity & Preferences
        </h1>
        <p className="text-xs text-[#525260] mt-0.5">
          Control how your identity appears across DLink and customize your personalized campus feed.
        </p>
      </section>

      {/* Anonymity & Privacy */}
      <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5 space-y-4">
        <h2 className="font-display text-base font-bold text-[#17171B] flex items-center gap-2">
          <VenetianMask className="h-4 w-4 text-indigo-600" />
          Identity & Privacy Controls
        </h2>

        <div className="space-y-3">
          <div className="flex items-center justify-between gap-4 rounded-xl border border-[#EFEFF4] bg-[#F9F9FB] p-3.5">
            <div>
              <p className="text-xs font-bold text-[#17171B]">Default to Anonymous Mode</p>
              <p className="text-[11px] text-[#525260]">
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
                  ? 'bg-slate-900 text-indigo-200'
                  : 'border border-[#E4E4EA] bg-white text-[#525260]'
              )}
            >
              {user.defaultAnonymous ? 'Enabled' : 'Disabled'}
            </button>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-xl border border-[#EFEFF4] bg-[#F9F9FB] p-3.5">
            <div>
              <p className="text-xs font-bold text-[#17171B]">Public Profile Discoverability</p>
              <p className="text-[11px] text-[#525260]">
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
                  ? 'bg-indigo-600 text-white'
                  : 'border border-[#E4E4EA] bg-white text-[#525260]'
              )}
            >
              {user.discoverable ? 'Discoverable' : 'Hidden'}
            </button>
          </div>
        </div>

        {/* Prototype transparency note */}
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3.5 flex gap-2.5 text-xs text-indigo-950">
          <Info className="h-4 w-4 shrink-0 text-indigo-600 mt-0.5" />
          <p className="leading-relaxed">
            <strong>Frontend Prototype Notice:</strong> This interactive prototype demonstrates DLink’s anonymous UI and local mock data separation. Production launch requires dedicated backend authentication, isolated identity storage, and authorized moderation infrastructure.
          </p>
        </div>
      </section>

      {/* Personalized Feed Interests */}
      <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5 space-y-3">
        <h2 className="font-display text-base font-bold text-[#17171B]">
          Personalized Feed Interests
        </h2>
        <p className="text-xs text-[#525260]">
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
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : 'border-[#E4E4EA] bg-[#F9F9FB] text-[#525260] hover:border-indigo-300'
                )}
              >
                {active ? `✓ ${int}` : `+ ${int}`}
              </button>
            );
          })}
        </div>
      </section>

      {/* Blocked Users */}
      <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5 space-y-3">
        <h2 className="font-display text-base font-bold text-[#17171B] flex items-center gap-2">
          <UserX className="h-4 w-4 text-rose-600" />
          Blocked Accounts ({blockedAuthors.length})
        </h2>
        {blockedAuthors.length === 0 ? (
          <p className="text-xs text-[#7E7E8F]">
            You haven’t blocked any accounts. You can block public profiles from any post menu.
          </p>
        ) : (
          <div className="space-y-2">
            {blockedAuthors.map((b) => (
              <div
                key={b.id}
                className="flex items-center justify-between rounded-xl border border-[#EFEFF4] bg-[#F9F9FB] px-3.5 py-2.5"
              >
                <div className="text-xs">
                  <p className="font-semibold text-[#17171B]">{b.name}</p>
                  <p className="text-[#7E7E8F]">{b.handle}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onUnblockAuthor(b.id)}
                  className="rounded-lg border border-[#E4E4EA] bg-white px-3 py-1 text-xs font-semibold text-[#17171B]"
                >
                  Unblock
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Community Guidelines & Demo Reset */}
      <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5 space-y-3">
        <h2 className="font-display text-base font-bold text-[#17171B] flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-emerald-600" />
          Community Safety Guidelines
        </h2>
        <ul className="list-disc pl-5 space-y-1 text-xs text-[#525260]">
          <li>Anonymous mode protects honest expression, never harassment, threats, or bullying.</li>
          <li>Zero doxxing: never share room numbers, phone numbers, or private student info.</li>
          <li>No anonymous direct messaging exists on DLink by design.</li>
          <li>All reported items are reviewed through authorized Campus Moderation workflows.</li>
        </ul>
        <div className="pt-2 border-t border-[#F0F0F5] flex justify-end">
          <button
            type="button"
            onClick={onResetDemo}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset Prototype Demo Data
          </button>
        </div>
      </section>
    </div>
  );
};
