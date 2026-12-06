import React from 'react';
import { Eye, EyeOff, ShieldCheck, VenetianMask } from 'lucide-react';
import type { PublicAuthor } from '../../types';
import { cn } from '../../utils/cn';

interface AuthorIdentityProps {
  isAnonymous: boolean;
  author?: PublicAuthor;
  timestamp: string;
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
  compact = false,
  onAuthorClick,
}) => {
  if (isAnonymous || !author) {
    return (
      <div className="flex items-center gap-2.5">
        <div
          className={cn(
            'flex shrink-0 items-center justify-center rounded-full bg-slate-900 text-indigo-200 ring-2 ring-indigo-100',
            compact ? 'h-7 w-7' : 'h-9 w-9'
          )}
          title="Anonymous Student — public identity hidden"
        >
          <VenetianMask className={compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-semibold text-[#17171B]">
              Anonymous Student
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700 border border-slate-200">
              <EyeOff className="h-2.5 w-2.5 text-indigo-600" />
              Identity Hidden
            </span>
          </div>
          <p className="text-xs text-[#7E7E8F]">
            Campus Verified • {timestamp}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2.5">
      <button
        type="button"
        onClick={() => onAuthorClick?.(author)}
        className={cn(
          'flex shrink-0 items-center justify-center rounded-full font-display font-bold shadow-xs transition hover:opacity-90',
          author.avatarColor,
          compact ? 'h-7 w-7 text-[11px]' : 'h-9 w-9 text-xs'
        )}
      >
        {author.initials}
      </button>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onAuthorClick?.(author)}
            className="truncate text-sm font-semibold text-[#17171B] hover:text-indigo-600 transition-colors"
          >
            {author.name}
          </button>
          {author.verified && (
            <ShieldCheck
              className="h-3.5 w-3.5 shrink-0 text-indigo-600"
              aria-label="Campus verified"
            />
          )}
          <span className="text-xs text-[#7E7E8F] truncate">{author.handle}</span>
        </div>
        <p className="text-xs text-[#7E7E8F] truncate">
          {author.department} • {author.year} • {timestamp}
        </p>
      </div>
    </div>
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
          ? 'border-indigo-200 bg-indigo-50/70'
          : 'border-[#E4E4EA] bg-[#F9F9FB]',
        compact ? 'px-3 py-2' : 'px-3.5 py-2.5'
      )}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <div
          className={cn(
            'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors',
            isAnonymous ? 'bg-slate-900 text-indigo-200' : 'bg-white text-slate-600 border border-[#E4E4EA]'
          )}
        >
          {isAnonymous ? <VenetianMask className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </div>
        <div className="min-w-0">
          <p className="text-xs font-semibold text-[#17171B] flex items-center gap-1.5">
            {label}:{' '}
            <span className={isAnonymous ? 'text-indigo-700' : 'text-slate-700'}>
              {isAnonymous ? 'Anonymous Student' : 'Public Profile'}
            </span>
          </p>
          {!compact && (
            <p className="text-[11px] text-[#525260] truncate">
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
          'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-1',
          isAnonymous ? 'bg-indigo-600' : 'bg-slate-300'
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
