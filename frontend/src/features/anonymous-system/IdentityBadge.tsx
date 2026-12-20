import React from 'react';
import { ChevronDown, Eye, ShieldCheck, VenetianMask } from 'lucide-react';
import type { PublicAuthor } from '../../types';
import { UserAvatar } from '../../components/UserAvatar';
import { cn } from '../../utils/cn';

interface AuthorIdentityProps {
  isAnonymous: boolean;
  author?: PublicAuthor;
  timestamp: string;
  timestampTitle?: string;
  compact?: boolean;
  onAuthorClick?: (author: PublicAuthor) => void;
}

/**
 * Renders either an anonymous masked identity (with zero public profile links
 * or identifying metadata) or a verified public student identity.
 */
export const AuthorIdentity: React.FC<AuthorIdentityProps> = ({
  isAnonymous,
  author,
  timestamp,
  timestampTitle,
  compact = false,
  onAuthorClick,
}) => {
  if (isAnonymous || !author) {
    return (
      <div className="flex items-center gap-2.5 min-w-0">
        <div
          className={cn(
            'flex shrink-0 items-center justify-center rounded-full bg-slate-900 text-blue-100 ring-1 ring-slate-200',
            compact ? 'h-7 w-7' : 'h-[38px] w-[38px]'
          )}
          title="Anonymous Student — public identity hidden"
        >
          <VenetianMask className={compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate whitespace-nowrap text-[14px] font-semibold tracking-tight text-neutral-900">
              Anonymous S...
            </span>
            <ShieldCheck
              className="h-3.5 w-3.5 shrink-0 text-neutral-500"
              aria-label="Campus verified"
            />
          </div>
          <p className="truncate whitespace-nowrap text-[13px] text-neutral-500">
            <span title={timestampTitle}>{timestamp}</span>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <button
        type="button"
        onClick={() => onAuthorClick?.(author)}
        className="shrink-0 rounded-full transition hover:opacity-90 cursor-pointer"
      >
        <UserAvatar
          avatarId={author.avatarId}
          initials={author.initials}
          avatarColor={author.avatarColor}
          alt={author.name}
          size={compact ? 'xs' : 'sm'}
          className={compact ? 'h-7 w-7' : 'h-[38px] w-[38px]'}
        />
      </button>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onAuthorClick?.(author)}
            className="truncate text-[14px] font-semibold tracking-tight text-neutral-900 hover:text-[#526457] transition-colors cursor-pointer"
          >
            {author.name}
          </button>
          {author.verified && (
            <ShieldCheck
              className="h-3.5 w-3.5 shrink-0 text-[#526457]"
              aria-label="Campus verified"
            />
          )}
        </div>
        <p className="text-[13px] text-neutral-500 truncate">
          {author.department} • {author.year} • <span title={timestampTitle}>{timestamp}</span>
        </p>
      </div>
    </div>
  );
};

interface IdentitySelectorPillProps {
  displayName: string;
  isAnonymous: boolean;
  onChange: (value: boolean) => void;
}

/**
 * Subtle, compact identity selector pill placed beside submit buttons.
 * Defaults to `Posting as [Display Name]` and toggles smoothly to
 * `Anonymous (Hidden from students)`.
 */
export const IdentitySelectorPill: React.FC<IdentitySelectorPillProps> = ({
  displayName,
  isAnonymous,
  onChange,
}) => {
  return (
    <button
      type="button"
      onClick={() => onChange(!isAnonymous)}
      title="Click to switch between your public display name and anonymous mode"
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition select-none',
        isAnonymous
          ? 'border-slate-800 bg-slate-900 text-slate-100 hover:bg-slate-800'
          : 'border-slate-200/80 bg-[#F8FAFC] text-[#55544E] hover:border-[#526457]/40 hover:text-[#20211F]'
      )}
    >
      {isAnonymous ? (
        <VenetianMask className="h-3.5 w-3.5 text-blue-200 shrink-0" />
      ) : (
        <Eye className="h-3.5 w-3.5 text-[#526457] shrink-0" />
      )}
      <span className="truncate max-w-[200px]">
        {isAnonymous ? 'Anonymous (Hidden from students)' : `Posting as ${displayName}`}
      </span>
      <ChevronDown className="h-3 w-3 opacity-70 shrink-0" />
    </button>
  );
};

interface AnonymousToggleProps {
  isAnonymous: boolean;
  onChange: (value: boolean) => void;
  label?: string;
  compact?: boolean;
}

export const AnonymousModeToggle: React.FC<AnonymousToggleProps> = ({
  isAnonymous,
  onChange,
  label = 'Identity Mode',
  compact = false,
}) => {
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-3 rounded-xl border transition-colors',
        isAnonymous
          ? 'border-[#BFDBFE] bg-[#EFF6FF]/70'
          : 'border-slate-200/80 bg-[#F8FAFC]',
        compact ? 'px-3 py-2' : 'px-3.5 py-2.5'
      )}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <div
          className={cn(
            'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors',
            isAnonymous
              ? 'bg-slate-900 text-blue-200'
              : 'bg-white text-slate-600 border border-slate-200'
          )}
        >
          {isAnonymous ? <VenetianMask className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </div>
        <div className="min-w-0">
          <p className="text-xs font-semibold text-[#20211F] flex items-center gap-1.5">
            {label}:{' '}
            <span className={isAnonymous ? 'text-[#526457]' : 'text-slate-700'}>
              {isAnonymous ? 'Anonymous Student' : 'Public Profile'}
            </span>
          </p>
          {!compact && (
            <p className="text-[11px] text-[#77766F] truncate">
              {isAnonymous
                ? 'Name, handle, photo, department & year stay hidden publicly.'
                : 'Your verified student name & department will be visible.'}
            </p>
          )}
        </div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={isAnonymous}
        onClick={() => onChange(!isAnonymous)}
        className={cn(
          'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-[#526457] focus:ring-offset-1',
          isAnonymous ? 'bg-[#526457]' : 'bg-slate-300'
        )}
      >
        <span
          className={cn(
            'pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition duration-200',
            isAnonymous ? 'translate-x-5' : 'translate-x-0'
          )}
        />
      </button>
    </div>
  );
};
