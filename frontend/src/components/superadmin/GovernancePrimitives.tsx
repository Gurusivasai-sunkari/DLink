import React from 'react';
import type { LucideIcon } from 'lucide-react';
import { Inbox } from 'lucide-react';
import { cn } from '../../utils/cn';

export const ACTION_LABELS: Record<string, string> = {
  OFFICIAL_HASHTAG_CREATED: 'Official hashtag created',
  OFFICIAL_HASHTAG_UPDATED: 'Official hashtag updated',
  CONTENT_DELETED: 'Content removed',
  POST_DELETED: 'Post removed',
  COMMENT_DELETED: 'Comment removed',
  REPORT_RESOLVED: 'Report resolved',
  REPORT_DISMISSED: 'Report dismissed',
  REPORT_ESCALATED: 'Report escalated',
  REPORT_OVERRIDDEN: 'Report decision overridden',
  PINK_SLIP_ISSUED: 'Pink slip issued',
  PINK_SLIP_REVERSED: 'Pink slip reversed',
  USER_SUSPENDED: 'Account suspended',
  USER_RESTORED: 'Account restored',
  ROLE_UPDATED: 'Role permissions updated',
  COMMUNITY_CREATED: 'Community created',
  COMMUNITY_UPDATED: 'Community updated',
  QOTD_PUBLISHED: 'Question of the day published',
  QOTD_ACTIVATED: 'Question of the day published',
  QOTD_DELETED: 'Question of the day removed',
  CAMPUS_BATTLE_PUBLISHED: 'Campus Battle published',
  CAMPUS_BATTLE_ACTIVATED: 'Campus Battle published',
  CAMPUS_BATTLE_DELETED: 'Campus Battle deleted',
  KEYWORD_ADDED: 'Restricted term added',
  KEYWORD_UPDATED: 'Restricted term updated',
  KEYWORD_REMOVED: 'Restricted term removed',
  DICTIONARY_CSV_IMPORT: 'Dictionary CSV imported',
  GOVERNANCE_SETTINGS_UPDATED: 'Governance settings updated',
  DISPLAY_NAME_APPROVED: 'Display name request approved',
  DISPLAY_NAME_REJECTED: 'Display name request rejected',
  APPEAL_APPROVED: 'Appeal approved',
  APPEAL_REJECTED: 'Appeal rejected',
};

export function humanizeActionLabel(rawAction: string): string {
  const key = rawAction.trim().toUpperCase();
  if (ACTION_LABELS[key]) return ACTION_LABELS[key];
  const words = key
    .toLowerCase()
    .split('_')
    .filter(Boolean);
  if (words.length === 0) return rawAction;
  return words[0].charAt(0).toUpperCase() + words[0].slice(1) + (words.length > 1 ? ' ' + words.slice(1).join(' ') : '');
}

export function formatLocalDateTime(value?: string | null): string {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString(undefined, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export const SectionHeader: React.FC<{
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}> = ({ title, subtitle, action }) => (
  <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
    <div>
      <h1 className="text-[28px] md:text-[36px] font-extrabold leading-[1.12] tracking-[-0.035em] text-[#00564C]">
        {title}
      </h1>
      {subtitle && (
        <p className="mt-1 text-[14px] md:text-[15px] text-[#5B726E]">{subtitle}</p>
      )}
    </div>
    {action && <div className="shrink-0">{action}</div>}
  </div>
);

export const GovernancePanel: React.FC<{
  title?: string;
  subtitle?: string;
  headerAction?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}> = ({ title, subtitle, headerAction, children, className }) => (
  <section className={cn('sa-panel p-5 md:p-6', className)}>
    {(title || headerAction) && (
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          {title && (
            <h2 className="text-[19px] md:text-[21px] font-bold tracking-[-0.02em] text-[#103E38]">
              {title}
            </h2>
          )}
          {subtitle && <p className="mt-0.5 text-[13px] text-[#5B726E]">{subtitle}</p>}
        </div>
        {headerAction}
      </div>
    )}
    {children}
  </section>
);

export const EmptyState: React.FC<{
  icon?: LucideIcon;
  title: string;
  description?: string;
  action?: React.ReactNode;
}> = ({ icon: Icon = Inbox, title, description, action }) => (
  <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
    <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-[#D3DED8] bg-[#F8F8F2] text-[#00564C]">
      <Icon className="h-7 w-7" />
    </div>
    <h3 className="text-[16px] font-bold text-[#103E38]">{title}</h3>
    {description && (
      <p className="mt-1 max-w-md text-[13px] text-[#5B726E]">{description}</p>
    )}
    {action && <div className="mt-4">{action}</div>}
  </div>
);

export const LoadingSkeleton: React.FC<{ rows?: number }> = ({ rows = 3 }) => (
  <div className="space-y-3 animate-pulse" aria-busy="true" aria-label="Loading governance records">
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} className="h-14 rounded-xl border border-[#DDE4DE] bg-[#F8F8F2]" />
    ))}
  </div>
);

export const SettingsToggle: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
}> = ({ checked, onChange, label, description }) => (
  <label className="flex items-center justify-between gap-4 rounded-xl border border-[#DDE4DE] bg-white px-4 py-3.5 cursor-pointer hover:border-[#00564C]/40 transition">
    <div className="min-w-0">
      <p className="text-[14px] font-bold text-[#103E38]">{label}</p>
      {description && <p className="text-[13px] text-[#5B726E]">{description}</p>}
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-[26px] w-[46px] shrink-0 items-center rounded-full border transition-colors duration-200 cursor-pointer',
        checked
          ? 'bg-[#00564C] border-[#00564C]'
          : 'bg-[#CCD6D3] border-[#B6C4BF]'
      )}
    >
      <span
        className={cn(
          'inline-block h-[18px] w-[18px] rounded-full transition-transform duration-200',
          checked
            ? 'translate-x-[23px] bg-[#83EBAA]'
            : 'translate-x-[3px] bg-white'
        )}
      />
    </button>
  </label>
);
