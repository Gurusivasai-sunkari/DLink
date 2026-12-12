import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Bell,
  BookOpen,
  Bookmark,
  Gamepad2,
  Home,
  Settings,
  Shield,
  User,
  Users,
} from 'lucide-react';
import type { NavSection, UserProfile } from '../types';
import { DLinkLogo } from '../components/DLinkLogo';
import GooeySearch from '../components/ui/GooeySearch';
import { GlassProfileMenu } from '../components/ui/GlassProfileMenu';
import { isAdminRole } from '../features/auth/roleAccess';
import { cn } from '../utils/cn';

interface PrimaryNavItem {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

/**
 * V1 Primary Navigation: Strictly 4 items.
 * Home, Communities, Study, Fun Zone.
 */
const PRIMARY_NAV: PrimaryNavItem[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'communities', label: 'Communities', icon: Users },
  { id: 'study-hub', label: 'Study', icon: BookOpen },
  { id: 'fun-zone', label: 'Fun Zone', icon: Gamepad2 },
];

interface AppLayoutProps {
  activeSection: NavSection;
  onNavigate: (section: NavSection) => void;
  user: UserProfile;
  unreadNotifications: number;
  savedCount: number;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  isAuthenticated?: boolean;
  isDemoMode?: boolean;
  onGoogleSignIn?: (idToken: string) => Promise<void> | void;
  onSignOut?: () => void;
  children: React.ReactNode;
}

export const AppLayout: React.FC<AppLayoutProps> = ({
  activeSection,
  onNavigate,
  user,
  unreadNotifications,
  savedCount,
  searchQuery = '',
  onSearchChange,
  isAuthenticated = false,
  isDemoMode = false,
  onGoogleSignIn,
  onSignOut,
  children,
}) => {
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : false
  );
  const profileMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mq = window.matchMedia?.('(min-width: 768px)');
    if (!mq) return;
    const sync = () => setIsDesktop(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const isStaff = isAdminRole(user.role);

  useEffect(() => {
    if (!profileMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        profileMenuRef.current &&
        !profileMenuRef.current.contains(e.target as Node)
      ) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [profileMenuOpen]);

  const handleNavClick = (section: NavSection) => {
    onNavigate(section);
    setProfileMenuOpen(false);
  };

  const searchPlaceholder =
    activeSection === 'communities'
      ? 'Search communities...'
      : activeSection === 'study-hub'
        ? 'Search doubts & notes...'
        : 'Search DLink';

  const isFunZoneMode = activeSection === 'fun-zone';

  const centerTitle =
    activeSection === 'communities'
      ? 'Communities'
      : activeSection === 'study-hub'
        ? 'Study Hub'
        : activeSection === 'fun-zone'
          ? 'Fun Zone'
          : null;

  return (
    <div
      className={cn(
        'min-h-screen flex flex-col transition-colors duration-300',
        isFunZoneMode
          ? 'bg-[#0B0F19] text-[#F8FAFC]'
          : 'bg-[#F8FAFC] text-[#0F172A]'
      )}
    >
      {/* Sticky Top Header */}
      <header
        className={cn(
          'sticky top-0 z-30 border-b backdrop-blur-md transition-colors duration-300',
          isFunZoneMode
            ? 'border-[#1E293B] bg-[#0B0F19]/95'
            : 'border-[#E2E8F0] bg-[#F8FAFC]/95'
        )}
      >
        <div className="relative mx-auto flex h-14 max-w-5xl items-center justify-between gap-2 px-4">
          {/* Left: Circular 'D' logo (mobile) / DLinkLogo (md+) + Contextual GooeySearch */}
          <div className="z-10 flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => handleNavClick('home')}
              className="inline-flex shrink-0 items-center justify-center text-left focus:outline-none"
              aria-label="Go to DLink Home"
            >
              <span
                className={cn(
                  'flex md:hidden h-9 w-9 items-center justify-center rounded-full font-display text-base font-bold leading-none',
                  isFunZoneMode
                    ? 'bg-[#2563EB] text-white'
                    : 'bg-[#0F172A] text-white'
                )}
              >
                D
              </span>
              <span className="hidden md:inline-flex items-center">
                <DLinkLogo showCampusTag={false} />
              </span>
            </button>

            <div className="flex min-w-0 items-center overflow-visible">
              <GooeySearch
                placeholder={searchPlaceholder}
                background="transparent"
                fill={isFunZoneMode ? '#111827' : '#FFFFFF'}
                borderColor={
                  isFunZoneMode ? 'rgba(51, 65, 85, 0.85)' : 'rgba(226, 232, 240, 1)'
                }
                iconColor={isFunZoneMode ? '#94A3B8' : '#334155'}
                textColor={isFunZoneMode ? '#F8FAFC' : '#0F172A'}
                placeholderColor={
                  isFunZoneMode
                    ? 'rgba(148, 163, 184, 0.7)'
                    : 'rgba(100, 116, 139, 0.75)'
                }
                barHeight={36}
                width={isDesktop ? 260 : 210}
                gap={8}
                value={searchQuery}
                onOpenChange={setSearchExpanded}
                onValueChange={(val) => {
                  onSearchChange?.(val);
                  if (
                    activeSection !== 'search' &&
                    activeSection !== 'communities' &&
                    activeSection !== 'study-hub' &&
                    val.trim().length > 0
                  ) {
                    onNavigate('search');
                  }
                }}
                onSubmit={(val) => {
                  onSearchChange?.(val);
                  if (
                    activeSection !== 'communities' &&
                    activeSection !== 'study-hub'
                  ) {
                    handleNavClick('search');
                  }
                }}
              />
            </div>
          </div>

          {/* Center Tab Title (Communities / Study Hub / Fun Zone) */}
          {centerTitle && (
            <h1
              className={cn(
                'pointer-events-none absolute left-1/2 -translate-x-1/2 text-[17px] font-bold tracking-tight transition-opacity duration-150',
                isFunZoneMode ? 'text-[#F8FAFC]' : 'text-[#0F172A]',
                searchExpanded ? 'max-[420px]:opacity-0' : 'opacity-100'
              )}
            >
              {centerTitle}
            </h1>
          )}

          {/* Right Group */}
          <div className="z-10 flex shrink-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => handleNavClick('notifications')}
              className={cn(
                'relative flex h-9 w-9 items-center justify-center rounded-xl transition',
                activeSection === 'notifications'
                  ? 'bg-[#EFF6FF] text-[#2563EB]'
                  : isFunZoneMode
                    ? 'text-[#94A3B8] hover:bg-[#111827] hover:text-[#F8FAFC]'
                    : 'text-[#64748B] hover:bg-white hover:text-[#0F172A]'
              )}
              aria-label="Notifications"
              title="Notifications"
            >
              <Bell className="h-[18px] w-[18px]" strokeWidth={2} />
              {unreadNotifications > 0 && (
                <span
                  className={cn(
                    'absolute right-1.5 top-1.5 flex h-2 w-2 rounded-full bg-[#2563EB] ring-2',
                    isFunZoneMode ? 'ring-[#0B0F19]' : 'ring-[#F8FAFC]'
                  )}
                  aria-label={`${unreadNotifications} unread notifications`}
                />
              )}
            </button>

            {isStaff && (
              <button
                type="button"
                onClick={() => handleNavClick('admin')}
                className={cn(
                  'flex h-9 w-9 items-center justify-center rounded-xl transition',
                  activeSection === 'admin'
                    ? 'bg-[#0F172A] text-white shadow-xs'
                    : isFunZoneMode
                      ? 'bg-[#111827] text-[#94A3B8] hover:text-white'
                      : 'bg-white border border-[#E2E8F0] text-[#475569] hover:text-[#0F172A]'
                )}
                aria-label="Admin Workspace"
                title="Admin Workspace"
              >
                <Shield className="h-[18px] w-[18px]" strokeWidth={2} />
              </button>
            )}

            {/* User Profile Avatar Pill + Dropdown */}
            <div className="relative flex items-center" ref={profileMenuRef}>
              <button
                type="button"
                onClick={() => setProfileMenuOpen((v) => !v)}
                aria-expanded={profileMenuOpen}
                aria-haspopup="menu"
                aria-label="Open profile menu"
                className={cn(
                  'inline-flex h-9 items-center gap-2 rounded-full border p-0 sm:p-0.5 sm:pr-2.5 transition',
                  isFunZoneMode
                    ? profileMenuOpen
                      ? 'border-[#2563EB] bg-[#111827]'
                      : 'border-[#334155] bg-[#111827] hover:border-[#475569]'
                    : profileMenuOpen
                      ? 'border-[#2563EB] bg-[#EFF6FF]'
                      : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1]'
                )}
              >
                <span
                  className={cn(
                    'flex h-9 w-9 sm:h-8 sm:w-8 items-center justify-center rounded-full font-display text-xs font-bold leading-none',
                    user.avatarColor
                  )}
                >
                  {user.initials}
                </span>
                <span
                  className={cn(
                    'hidden sm:inline max-w-[110px] truncate text-xs font-semibold',
                    isFunZoneMode ? 'text-[#F8FAFC]' : 'text-[#0F172A]'
                  )}
                >
                  {user.displayName.split(' ')[0]}
                </span>
              </button>

              <GlassProfileMenu
                open={profileMenuOpen}
                onClose={() => setProfileMenuOpen(false)}
                user={user}
                savedCount={savedCount}
                isAuthenticated={isAuthenticated}
                isDemoMode={isDemoMode}
                onNavigate={handleNavClick}
                onGoogleSignIn={onGoogleSignIn}
                onSignOut={onSignOut}
              />
            </div>
          </div>
        </div>
      </header>

      {/* Responsive Shell: Compact Desktop Sidebar + Spacious Mobile-First Content */}
      <div className="mx-auto flex w-full max-w-5xl flex-1 gap-6 px-4 pt-4 pb-24 lg:py-6">
        {/* Desktop Left Rail */}
        <aside className="hidden lg:flex w-52 shrink-0 flex-col justify-between sticky top-20 self-start">
          <nav className="space-y-1" aria-label="Primary Navigation">
            {PRIMARY_NAV.map((item) => {
              const Icon = item.icon;
              const active = activeSection === item.id;
              const isFunZone = item.id === 'fun-zone';
              const accentText =
                item.id === 'home'
                  ? 'text-[#2563EB]'
                  : item.id === 'communities'
                    ? 'text-[#0D9488]'
                    : item.id === 'study-hub'
                      ? 'text-[#4F46E5]'
                      : 'text-[#06B6D4]';

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item.id)}
                  className={cn(
                    'relative flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition',
                    active
                      ? isFunZoneMode
                        ? 'text-white font-semibold'
                        : 'text-[#0F172A] font-semibold'
                      : isFunZoneMode
                        ? 'text-[#94A3B8] hover:bg-[#111827] hover:text-white'
                        : 'text-[#475569] hover:bg-white hover:text-[#0F172A]'
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="desktop-nav-active"
                      className={cn(
                        'absolute inset-0 rounded-xl border shadow-xs',
                        isFunZoneMode
                          ? 'bg-[#111827] border-[#334155]'
                          : 'bg-white border-[#E2E8F0]'
                      )}
                      transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                    />
                  )}
                  <Icon
                    className={cn(
                      'relative z-10 h-[18px] w-[18px] shrink-0',
                      active
                        ? accentText
                        : isFunZoneMode
                          ? 'text-[#64748B]'
                          : 'text-[#64748B]'
                    )}
                    strokeWidth={active ? 2.2 : 1.9}
                  />
                  <span className="relative z-10 truncate">{item.label}</span>
                  {active && isFunZone && (
                    <span
                      className="relative z-10 ml-auto h-2 w-2 rounded-full bg-[#06B6D4]"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}

            <div
              className={cn(
                'pt-4 mt-4 border-t space-y-1',
                isFunZoneMode ? 'border-[#1E293B]' : 'border-[#E2E8F0]'
              )}
            >
              {[
                { id: 'saved' as NavSection, label: 'Saved', icon: Bookmark },
                { id: 'profile' as NavSection, label: 'Profile', icon: User },
                { id: 'settings' as NavSection, label: 'Settings', icon: Settings },
              ].map((item) => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavClick(item.id)}
                    className={cn(
                      'flex w-full items-center justify-between rounded-xl px-3.5 py-2 text-xs font-medium transition',
                      active
                        ? isFunZoneMode
                          ? 'bg-[#111827] border border-[#334155] text-white font-semibold'
                          : 'bg-white border border-[#E2E8F0] text-[#0F172A] font-semibold shadow-xs'
                        : isFunZoneMode
                          ? 'text-[#94A3B8] hover:bg-[#111827] hover:text-white'
                          : 'text-[#64748B] hover:bg-white hover:text-[#0F172A]'
                    )}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    {item.id === 'saved' && savedCount > 0 && (
                      <span
                        className={cn(
                          'rounded-full px-1.5 py-0.5 text-[10px] font-semibold',
                          isFunZoneMode
                            ? 'bg-[#1E293B] text-[#94A3B8]'
                            : 'bg-[#F1F5F9] text-[#475569]'
                        )}
                      >
                        {savedCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </nav>
        </aside>

        {/* Central Feed / Workspace */}
        <main className="min-w-0 flex-1 max-w-2xl mx-auto lg:mx-0">
          {children}
        </main>
      </div>

      {/* Mobile-First Fixed 4-Item Bottom Navigation */}
      <nav
        aria-label="Mobile Bottom Navigation"
        className={cn(
          'fixed bottom-0 inset-x-0 z-30 border-t backdrop-blur-md lg:hidden transition-colors duration-300',
          isFunZoneMode
            ? 'border-[#1E293B] bg-[#0B0F19]/95'
            : 'border-[#E2E8F0] bg-white/95'
        )}
      >
        <div className="mx-auto grid max-w-md grid-cols-4 h-16 px-1">
          {PRIMARY_NAV.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            const isFunZone = item.id === 'fun-zone';
            const pillColor =
              item.id === 'home'
                ? 'bg-[#2563EB]'
                : item.id === 'communities'
                  ? 'bg-[#0D9488]'
                  : item.id === 'study-hub'
                    ? 'bg-[#4F46E5]'
                    : 'bg-[#06B6D4]';
            const activeIconColor =
              item.id === 'home'
                ? 'text-[#2563EB]'
                : item.id === 'communities'
                  ? 'text-[#0D9488]'
                  : item.id === 'study-hub'
                    ? 'text-[#4F46E5]'
                    : 'text-[#06B6D4]';

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={cn(
                  'relative flex flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-medium transition active:scale-95',
                  active
                    ? isFunZoneMode
                      ? 'text-white font-semibold'
                      : 'text-[#0F172A] font-semibold'
                    : isFunZoneMode
                      ? 'text-[#94A3B8]'
                      : 'text-[#64748B]'
                )}
              >
                {active && (
                  <motion.span
                    layoutId="mobile-nav-pill"
                    className={cn('absolute top-1 h-1 w-8 rounded-full', pillColor)}
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  />
                )}
                <span className="relative inline-flex items-center justify-center">
                  <Icon
                    className={cn('h-5 w-5', active && activeIconColor)}
                    strokeWidth={active ? 2.3 : 1.85}
                  />
                  {active && isFunZone && (
                    <span
                      className="absolute -right-1.5 -top-0.5 h-2 w-2 rounded-full bg-[#06B6D4] ring-2 ring-[#0B0F19]"
                      aria-hidden="true"
                    />
                  )}
                </span>
                <span className="leading-none">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};
