import React from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  AlertTriangle,
  BookX,
  ClipboardList,
  FileWarning,
  Hash,
  LayoutDashboard,
  Scale,
  Settings,
  Sparkles,
  UserCheck,
  UserCog,
  Users,
} from 'lucide-react';
import { cn } from '../../utils/cn';

export type ConsoleModule =
  | 'overview'
  | 'reports'
  | 'communities'
  | 'fun-zone'
  | 'staff'
  | 'dictionary'
  | 'hashtags'
  | 'pink-slips'
  | 'appeals'
  | 'name-requests'
  | 'audit'
  | 'settings';

interface NavGroup {
  label: string;
  items: { id: ConsoleModule; label: string; icon: LucideIcon }[];
}

export const GOVERNANCE_NAV_GROUPS: NavGroup[] = [
  {
    label: 'WORKSPACE',
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'communities', label: 'Communities', icon: Users },
      { id: 'fun-zone', label: 'Fun Zone Queue', icon: Sparkles },
    ],
  },
  {
    label: 'MODERATION',
    items: [
      { id: 'reports', label: 'Reports & Escalations', icon: FileWarning },
      { id: 'appeals', label: 'Appeals', icon: Scale },
      { id: 'pink-slips', label: 'Student Enforcement Records', icon: AlertTriangle },
      { id: 'name-requests', label: 'Display Name Requests', icon: UserCheck },
    ],
  },
  {
    label: 'PLATFORM',
    items: [
      { id: 'staff', label: 'Admin & Moderator Management', icon: UserCog },
      { id: 'dictionary', label: 'Restricted Dictionary', icon: BookX },
      { id: 'hashtags', label: 'Official Hashtags', icon: Hash },
    ],
  },
  {
    label: 'SYSTEM',
    items: [
      { id: 'audit', label: 'Audit Logs', icon: ClipboardList },
      { id: 'settings', label: 'Governance Settings', icon: Settings },
    ],
  },
];

interface GovernanceSidebarProps {
  activeModule: ConsoleModule;
  mobileOpen: boolean;
  onSelect: (id: ConsoleModule) => void;
  onCloseMobile: () => void;
}

const NavList: React.FC<{
  activeModule: ConsoleModule;
  onSelect: (id: ConsoleModule) => void;
}> = ({ activeModule, onSelect }) => (
  <div className="space-y-5">
    {GOVERNANCE_NAV_GROUPS.map((group) => (
      <div key={group.label}>
        <p className="px-3 mb-2 text-[11px] font-bold uppercase tracking-[1.4px] text-[#627671]">
          {group.label}
        </p>
        <div className="space-y-1">
          {group.items.map((item) => {
            const Icon = item.icon;
            const active = activeModule === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item.id)}
                className={cn(
                  'sa-nav-btn flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[14px] font-semibold tracking-[-0.01em] cursor-pointer',
                  active
                    ? 'sa-nav-active shadow-xs'
                    : 'text-[#103E38] hover:bg-[#E1FAEC]/70 hover:text-[#00564C]'
                )}
                aria-current={active ? 'page' : undefined}
              >
                <Icon className="h-[18px] w-[18px] shrink-0 mt-0.5" />
                <span className="leading-snug">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    ))}
  </div>
);

export const GovernanceSidebar: React.FC<GovernanceSidebarProps> = ({
  activeModule,
  mobileOpen,
  onSelect,
  onCloseMobile,
}) => {
  return (
    <>
      {/* Desktop persistent sidebar */}
      <aside className="hidden lg:block w-[272px] shrink-0 border-r border-[#D4DED8] pr-5">
        <nav aria-label="Governance modules" className="sticky top-[100px] pb-6">
          <NavList activeModule={activeModule} onSelect={onSelect} />
        </nav>
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden bg-[#002C27]/45 backdrop-blur-[2px]"
          onClick={onCloseMobile}
        >
          <nav
            aria-label="Mobile governance modules"
            className="h-full w-[285px] max-w-[85vw] bg-white p-5 border-r border-[#D3DED8] shadow-xl overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <NavList
              activeModule={activeModule}
              onSelect={(id) => {
                onSelect(id);
                onCloseMobile();
              }}
            />
          </nav>
        </div>
      )}
    </>
  );
};
