import React from 'react';
import {
  FileWarning,
  Hash,
  Settings,
  Shield,
  Sparkles,
  UserCheck,
  Users,
} from 'lucide-react';
import type { AuditLog } from '../../types';
import { formatLocalDateTime, humanizeActionLabel } from './GovernancePrimitives';

export interface ActivityEntry {
  id: string;
  action: string;
  details: string;
  adminName?: string | null;
  targetOwnerName?: string | null;
  targetId?: string;
  reporterName?: string | null;
  timestamp: string;
}

function tileForAction(action: string): { Icon: React.ComponentType<{ className?: string }>; bg: string } {
  const a = action.toUpperCase();
  if (a.includes('HASHTAG')) return { Icon: Hash, bg: '#AFF9FC' };
  if (a.includes('REPORT') || a.includes('CONTENT') || a.includes('POST')) return { Icon: FileWarning, bg: '#FFD0DF' };
  if (a.includes('QOTD') || a.includes('BATTLE') || a.includes('FUN')) return { Icon: Sparkles, bg: '#FFFF9C' };
  if (a.includes('COMMUNITY')) return { Icon: Users, bg: '#83EBAA' };
  if (a.includes('ROLE') || a.includes('SUSPEND') || a.includes('SLIP')) return { Icon: Shield, bg: '#F1BBFC' };
  if (a.includes('DISPLAY_NAME')) return { Icon: UserCheck, bg: '#AFF9FC' };
  return { Icon: Settings, bg: '#E1FAEC' };
}

interface ActivityTimelineProps {
  items: ActivityEntry[];
  onInspect: (item: ActivityEntry) => void;
}

export const ActivityTimeline: React.FC<ActivityTimelineProps> = ({ items, onInspect }) => {
  return (
    <div className="divide-y divide-[#DDE4DE]">
      {items.map((item) => {
        const { Icon, bg } = tileForAction(item.action);
        return (
          <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-1 last:pb-1">
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <div
                style={{ backgroundColor: bg }}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[#00564C]"
                aria-hidden="true"
              >
                <Icon className="h-[18px] w-[18px]" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[14px] font-bold text-[#103E38] leading-snug">
                  {humanizeActionLabel(item.action)}
                </p>
                <p className="text-[13px] text-[#5B726E] line-clamp-2">{item.details}</p>
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0 ml-auto">
              <span className="text-[12px] text-[#5B726E] whitespace-nowrap">
                {formatLocalDateTime(item.timestamp)}
              </span>
              <button
                type="button"
                onClick={() => onInspect(item)}
                className="text-[13px] font-bold text-[#00564C] hover:underline cursor-pointer"
              >
                Details
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
};

export function mapAuditLogToActivity(log: AuditLog): ActivityEntry {
  return {
    id: log.id,
    action: log.action,
    details: log.details,
    adminName: log.adminName,
    targetOwnerName: log.targetOwnerName,
    targetId: log.targetId,
    reporterName: log.reporterName,
    timestamp: log.timestamp,
  };
}
