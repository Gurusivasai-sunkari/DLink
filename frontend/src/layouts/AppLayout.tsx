import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Bell,
  BookOpen,
  Bookmark,
  Gamepad2,
  Home,
  LogOut,
  Settings,
  Shield,
  User,
  Users,
} from 'lucide-react';
import type { NavSection, UserProfile } from '../types';
import { DLinkLogo } from '../components/DLinkLogo';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import GooeySearch from '../components/ui/GooeySearch';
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

  const centerTitle =
    activeSection === 'communities'
      ? 'Communities'
      : activeSection === 'study-hub'
        ? 'Study Hub'
        : null;

  return (
    <div className="min-h-screen bg-[#F5F2EC] text-[#20211F] flex flex-col">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 border-b border-[#E7E3DC] bg-[#F5F2EC]/95 backdrop-blur-md">
        <div className="relative mx-auto flex h-14 max-w-5xl items-center justify-between gap-2 px-4">
          {/* Left: Circular 'D' logo (mobile) / DLinkLogo (md+) + Contextual GooeySearch */}
          <div className="z-10 flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => handleNavClick('home')}
              className="inline-flex shrink-0 items-center justify-center text-left focus:outline-none"
              aria-label="Go to DLink Home"
            >
              <span className="flex md:hidden h-9 w-9 items-center justify-center rounded-full bg-[#20211F] font-display text-base font-bold leading-none text-white">
                D
              </span>
              <span className="hidden md:inline-flex items-center">
                <DLinkLogo />
              </span>
            </button>

            <div className="flex min-w-0 items-center overflow-visible">
              <GooeySearch
                placeholder={searchPlaceholder}
                background="transparent"
                fill="#FFFFFF"
                borderColor="rgba(24, 24, 27, 0.12)"
                iconColor="#27272A"
                textColor="#18181B"
                placeholderColor="rgba(24, 24, 27, 0.45)"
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

          {/* Center Tab Title (Communities / Study Hub) */}
          {centerTitle && (
            <h1
              className={cn(
                'pointer-events-none absolute left-1/2 -translate-x-1/2 text-[17px] font-bold tracking-tight text-[#18181B] transition-opacity duration-150',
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
                  ? 'bg-[#EDF1EE] text-[#526457]'
                  : 'text-[#77766F] hover:bg-white hover:text-[#20211F]'
              )}
              aria-label="Notifications"
              title="Notifications"
            >
              <Bell className="h-[18px] w-[18px]" strokeWidth={2} />
              {unreadNotifications > 0 && (
                <span
                  className="absolute right-1.5 top-1.5 flex h-2 w-2 rounded-full bg-[#A56F52] ring-2 ring-[#F5F2EC]"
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
                    ? 'bg-[#20211F] text-white shadow-xs'
                    : 'bg-[#EDF1EE] text-[#526457] hover:bg-[#DFE7E1]'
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
                  profileMenuOpen
                    ? 'border-[#526457] bg-[#EDF1EE]'
                    : 'border-[#E7E3DC] bg-white hover:border-[#D4CFC5]'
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
                <span className="hidden sm:inline max-w-[110px] truncate text-xs font-semibold text-[#20211F]">
                  {user.displayName.split(' ')[0]}
                </span>
              </button>

              {profileMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-60 rounded-2xl border border-[#E7E3DC] bg-white p-1.5 shadow-xl animate-fade-up z-40"
                >
                  <div className="border-b border-[#EFECE6] px-3 py-2.5 mb-1">
                    <p className="truncate text-xs font-bold text-[#20211F]">
                      {user.displayName}
                    </p>
                    <p className="truncate text-[11px] text-[#77766F]">
                      {[user.department, user.year].filter(Boolean).join(' • ') || 'DLink Member'}
                    </p>
                    {user.email && (
                      <p className="truncate text-[10px] text-[#77766F] mt-0.5">
                        {user.email}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleNavClick('profile')}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#20211F] hover:bg-[#F5F2EC] transition"
                  >
                    <User className="h-3.5 w-3.5 text-[#77766F]" />
                    My Profile
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleNavClick('saved')}
                    className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium text-[#20211F] hover:bg-[#F5F2EC] transition"
                  >
                    <span className="flex items-center gap-2.5">
                      <Bookmark className="h-3.5 w-3.5 text-[#77766F]" />
                      Saved
                    </span>
                    {savedCount > 0 && (
                      <span className="rounded-full bg-[#EDF1EE] px-2 py-0.5 text-[10px] font-semibold text-[#526457]">
                        {savedCount}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleNavClick('settings')}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#20211F] hover:bg-[#F5F2EC] transition"
                  >
                    <Settings className="h-3.5 w-3.5 text-[#77766F]" />
                    Settings & Privacy
                  </button>

                  <div className="my-1 border-t border-[#EFECE6]" />

                  {!isAuthenticated && !isDemoMode && onGoogleSignIn && (
                    <div className="px-2 py-1">
                      <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[#77766F]">
                        Student Sign-In (Google)
                      </p>
                      <GoogleSignInButton
                        onCredential={async (idToken) => {
                          await onGoogleSignIn(idToken);
                          setProfileMenuOpen(false);
                        }}
                      />
                    </div>
                  )}

                  {onSignOut && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        onSignOut();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 transition"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      {isDemoMode ? 'Exit Preview' : 'Sign Out'}
                    </button>
                  )}
                </div>
              )}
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
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item.id)}
                  className={cn(
                    'relative flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition',
                    active
                      ? isFunZone
                        ? 'text-rose-700 font-semibold'
                        : 'text-[#20211F] font-semibold'
                      : 'text-[#55544E] hover:bg-white hover:text-[#20211F]'
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="desktop-nav-active"
                      className={cn(
                        'absolute inset-0 rounded-xl border shadow-xs',
                        isFunZone
                          ? 'bg-gradient-to-r from-amber-50/95 via-rose-50/90 to-violet-50/95 border-rose-200/80'
                          : 'bg-white border-[#E7E3DC]'
                      )}
                      transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                    />
                  )}
                  <Icon
                    className={cn(
                      'relative z-10 h-[18px] w-[18px] shrink-0',
                      active
                        ? isFunZone
                          ? 'text-rose-500'
                          : 'text-[#526457]'
                        : 'text-[#77766F]'
                    )}
                    strokeWidth={active ? 2.2 : 1.9}
                  />
                  <span className="relative z-10 truncate">{item.label}</span>
                  {active && isFunZone && (
                    <span
                      className="relative z-10 ml-auto h-2 w-2 rounded-full bg-gradient-to-tr from-amber-500 via-rose-500 to-violet-500 shadow-xs"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}

            <div className="pt-4 mt-4 border-t border-[#E7E3DC] space-y-1">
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
                        ? 'bg-white border border-[#E7E3DC] text-[#20211F] font-semibold shadow-xs'
                        : 'text-[#77766F] hover:bg-white hover:text-[#20211F]'
                    )}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    {item.id === 'saved' && savedCount > 0 && (
                      <span className="rounded-full bg-[#EDE8DF] px-1.5 py-0.5 text-[10px] font-semibold text-[#55544E]">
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
        className="fixed bottom-0 inset-x-0 z-30 border-t border-[#E7E3DC] bg-white/95 backdrop-blur-md lg:hidden"
      >
        <div className="mx-auto grid max-w-md grid-cols-4 h-16 px-1">
          {PRIMARY_NAV.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            const isFunZone = item.id === 'fun-zone';
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={cn(
                  'relative flex flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-medium transition active:scale-95',
                  active
                    ? isFunZone
                      ? 'text-rose-600 font-semibold'
                      : 'text-[#20211F] font-semibold'
                    : 'text-[#77766F]'
                )}
              >
                {active && (
                  <motion.span
                    layoutId="mobile-nav-pill"
                    className={cn(
                      'absolute top-1 h-1 w-8 rounded-full',
                      isFunZone
                        ? 'bg-gradient-to-r from-amber-500 via-rose-500 to-violet-500'
                        : 'bg-[#526457]'
                    )}
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  />
                )}
                <span className="relative inline-flex items-center justify-center">
                  <Icon
                    className={cn('h-5 w-5', active && isFunZone && 'text-rose-500')}
                    strokeWidth={active ? 2.3 : 1.85}
                  />
                  {active && isFunZone && (
                    <span
                      className="absolute -right-1.5 -top-0.5 h-2 w-2 rounded-full bg-gradient-to-tr from-amber-500 via-rose-500 to-violet-500 ring-2 ring-white"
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
