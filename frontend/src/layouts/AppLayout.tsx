import { funZoneUnseen } from '../services/funZoneUnseen';
import React, { createContext, useContext, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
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
import { HeaderBrand } from '../components/Dilo';
import GooeySearch from '../components/ui/GooeySearch';
import { GlassProfileMenu } from '../components/ui/GlassProfileMenu';
import { UserAvatar } from '../components/UserAvatar';
import { isPureAdminRole, isSuperAdminRole, parseSectionFromLocation } from '../features/auth/roleAccess';
import { useKeyboardOpen } from '../hooks/useKeyboardOpen';
import { useScrollNavVisibility } from '../hooks/useScrollNavVisibility';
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
  onSearchSubmit?: (query: string) => void;
  onSearchOpenChange?: (open: boolean) => void;
  isAuthenticated?: boolean;
  isDemoMode?: boolean;
  onGoogleSignIn?: (idToken: string) => Promise<void> | void;
  onSignOut?: () => void;
  adminMode?: boolean;
  onToggleAdminMode?: () => void;
  hideChrome?: boolean;
  children: React.ReactNode;
}

const LOCATION_CHANGE_EVENT = 'dlink:locationchange';
let historyPatched = false;

function ensureHistoryPatched() {
  if (historyPatched || typeof window === 'undefined') return;
  historyPatched = true;
  const origPush = window.history.pushState.bind(window.history);
  const origReplace = window.history.replaceState.bind(window.history);
  window.history.pushState = (...args) => {
    origPush(...args);
    window.dispatchEvent(new Event(LOCATION_CHANGE_EVENT));
  };
  window.history.replaceState = (...args) => {
    origReplace(...args);
    window.dispatchEvent(new Event(LOCATION_CHANGE_EVENT));
  };
}

function subscribeLocation(callback: () => void): () => void {
  ensureHistoryPatched();
  window.addEventListener('popstate', callback);
  window.addEventListener(LOCATION_CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener('popstate', callback);
    window.removeEventListener(LOCATION_CHANGE_EVENT, callback);
  };
}

function getLocationPathname(): string {
  return typeof window !== 'undefined' ? window.location.pathname : '/home';
}

const ScrollNavVisibilityContext = createContext<boolean>(true);

/** Reads the shared AppLayout scroll-aware navigation visibility without adding a second scroll listener. */
export function useSharedNavVisible(): boolean {
  return useContext(ScrollNavVisibilityContext);
}

export const AppLayout: React.FC<AppLayoutProps> = ({
  activeSection,
  onNavigate,
  user,
  unreadNotifications,
  savedCount,
  searchQuery = '',
  onSearchChange,
  onSearchSubmit,
  onSearchOpenChange,
  isAuthenticated = false,
  isDemoMode = false,
  onGoogleSignIn,
  onSignOut,
  adminMode = false,
  onToggleAdminMode,
  hideChrome = false,
  children,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const pathname = useSyncExternalStore(subscribeLocation, getLocationPathname, () => '/home');
  const locationSection = parseSectionFromLocation(pathname, typeof window !== 'undefined' ? window.location.hash : '');
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [searchExpanded, setSearchExpanded] = useState(false);
  const searchOpenRef = useRef(false);
  const handleSearchOpenChange = useCallback((open: boolean) => {
    setSearchExpanded(open);
    if (searchOpenRef.current === open) return;
    searchOpenRef.current = open;
    onSearchOpenChange?.(open);
  }, [onSearchOpenChange]);
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : false
  );
  const funZoneCount = useSyncExternalStore(funZoneUnseen.subscribe, () => funZoneUnseen.counts().all);
  const isKeyboardOpen = useKeyboardOpen();
  const isNavVisible = useScrollNavVisibility(
    hideChrome || isKeyboardOpen,
    activeSection
  );

  const funZoneBadgeText =
    funZoneCount > 10 ? '10+' : funZoneCount >= 1 ? String(funZoneCount) : null;
  const profileMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mq = window.matchMedia?.('(min-width: 768px)');
    if (!mq) return;
    const sync = () => setIsDesktop(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const showAdminShield = isPureAdminRole(user.role);
  const isSuperAdmin = isSuperAdminRole(user.role);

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
        : activeSection === 'fun-zone'
          ? 'Fun Zone'
          : null;

  if (hideChrome) {
    return (
      <div className="min-h-screen overflow-x-clip bg-[#F8FAFC] text-[#0F172A]">
        {children}
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col overflow-x-clip bg-[radial-gradient(circle_at_10%_8%,#F5F3FF_0%,transparent_45%),radial-gradient(circle_at_90%_14%,#FFF8F3_0%,transparent_45%),#F8FAFC] text-[#0F172A]">
      {/* Sticky Frosted Glass Top Header */}
      <header
        className={cn(
          'sticky top-0 z-30 border-b border-slate-100 bg-white/85 backdrop-blur-md will-change-transform transition-transform duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
          isNavVisible ? 'translate-y-0' : '-translate-y-full pointer-events-none'
        )}
      >
        <div className="relative mx-auto flex h-14 max-w-5xl items-center justify-between gap-1.5 px-3 sm:gap-2 sm:px-4">
          {/* Left: Responsive Dilo brand + Contextual GooeySearch */}
          <div className="z-10 flex min-w-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => handleNavClick('home')}
              className="inline-flex shrink-0 items-center justify-center text-left focus-visible:outline-2 active:scale-[0.98] transition-all duration-200 cursor-pointer"
              aria-label="Go to DLink Home"
            >
              <HeaderBrand />
            </button>

            <div className="flex min-w-0 items-center overflow-visible">
              <GooeySearch
                placeholder={searchPlaceholder}
                background="transparent"
                fill="#FFFFFF"
                borderColor="rgba(226, 232, 240, 0.9)"
                iconColor="#475569"
                textColor="#0F172A"
                placeholderColor="rgba(100, 116, 139, 0.75)"
                barHeight={36}
                width={isDesktop ? 260 : 168}
                gap={8}
                value={searchQuery}
                onOpenChange={handleSearchOpenChange}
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
                  onSearchSubmit?.(val);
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
                'pointer-events-none absolute left-1/2 -translate-x-1/2 text-[17px] font-bold tracking-tight text-[#0F172A] transition-opacity duration-150',
                searchExpanded ? 'max-[420px]:opacity-0' : 'opacity-100'
              )}
            >
              {centerTitle}
            </h1>
          )}

          {/* Right Group */}
          <div className="z-10 flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            <button
              type="button"
              onClick={() => handleNavClick('notifications')}
              className={cn(
                'relative flex h-9 w-9 items-center justify-center rounded-xl transition',
                activeSection === 'notifications'
                  ? 'bg-indigo-50 text-[#6366F1]'
                  : 'text-[#64748B] hover:bg-white hover:text-[#0F172A]'
              )}
              aria-label="Notifications"
              title="Notifications"
            >
              <Bell className="h-[18px] w-[18px]" strokeWidth={2} />
              {unreadNotifications > 0 && (
                <span
                  className="absolute right-1.5 top-1.5 flex h-2 w-2 rounded-full bg-[#6366F1] ring-2 ring-white"
                  aria-label={`${unreadNotifications} unread notifications`}
                />
              )}
            </button>

            {showAdminShield && (
              <button
                type="button"
                onClick={() => onToggleAdminMode?.()}
                aria-pressed={adminMode}
                className={cn(
                  'flex h-9 w-9 items-center justify-center rounded-xl border transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#526457]',
                  adminMode
                    ? 'border-[#20211F] bg-[#20211F] text-white shadow-xs'
                    : 'border-[#E7E3DC] bg-white text-[#526457] hover:bg-[#EDF1EE]'
                )}
                aria-label={adminMode ? 'Deactivate Admin Mode' : 'Activate Admin Mode'}
                title={adminMode ? 'Admin Mode Active — Click to deactivate' : 'Activate Admin Mode'}
              >
                <Shield className="h-[18px] w-[18px]" strokeWidth={2} />
              </button>
            )}

            {isSuperAdmin && (
              <button
                type="button"
                onClick={() => handleNavClick('admin')}
                className={cn(
                  'flex h-9 w-9 items-center justify-center rounded-xl transition',
                  activeSection === 'admin'
                    ? 'bg-[#0F172A] text-white shadow-xs'
                    : 'bg-white border border-slate-100 text-[#475569] hover:text-[#0F172A]'
                )}
                aria-label="Super Admin Console"
                title="Super Admin Governance Console"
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
                  'inline-flex h-9 items-center justify-center gap-2 rounded-full border p-0 max-sm:w-9 sm:p-0.5 sm:pr-2.5 transition',
                  profileMenuOpen
                    ? 'border-[#6366F1] bg-indigo-50'
                    : 'border-slate-200 bg-white hover:border-indigo-200'
                )}
              >
                <UserAvatar
                  avatarId={user.avatarId}
                  initials={user.initials}
                  avatarColor={user.avatarColor}
                  size="sm"
                  className="h-[34px] w-[34px] sm:h-8 sm:w-8"
                />
                <span className="hidden sm:inline max-w-[110px] truncate text-xs font-semibold text-[#0F172A]">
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

      {showAdminShield && adminMode && (
        <div className="border-b border-[#D4CFC5] bg-[#20211F] text-white">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-2 w-2 rounded-full bg-emerald-400" />
              <span className="font-semibold">Admin Mode Active</span>
              <span className="hidden sm:inline text-slate-300">
                Contextual moderation controls are visible across feeds, comments, and community chats.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleNavClick('admin')}
                className="rounded-lg bg-[#526457] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#435347] transition"
              >
                Admin Operations
              </button>
              <button
                type="button"
                onClick={() => onToggleAdminMode?.()}
                className="rounded-lg border border-slate-600 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-slate-800 transition"
              >
                Exit Admin Mode
              </button>
            </div>
          </div>
        </div>
      )}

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
                    'relative flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm transition-all duration-200 active:scale-[0.98]',
                    active
                      ? 'text-[#20211F] font-bold'
                      : 'text-[#77766F] font-medium hover:bg-white/80 hover:text-[#20211F]'
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="desktop-nav-active"
                      className="absolute inset-0 rounded-xl border border-slate-100 bg-white/95 backdrop-blur-md shadow-xs"
                      transition={prefersReducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 30 }}
                    />
                  )}
                  <Icon
                    className={cn(
                      'relative z-10 h-[18px] w-[18px] shrink-0',
                      active ? 'text-[#20211F]' : 'text-[#77766F]'
                    )}
                    strokeWidth={active ? 2.4 : 1.9}
                  />
                  <span className="relative z-10 truncate">{item.label}</span>
                  {isFunZone && funZoneBadgeText && (
                    <span className="relative z-10 ml-auto bg-[#FF5A36] text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full leading-none shadow-sm">
                      {funZoneBadgeText}
                    </span>
                  )}
                </button>
              );
            })}

            <div className="pt-4 mt-4 border-t border-slate-200/80 space-y-1">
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
                      'flex w-full items-center justify-between rounded-xl px-3.5 py-2 text-xs transition',
                      active
                        ? 'bg-white/95 border border-slate-100 text-[#20211F] font-bold shadow-xs'
                        : 'text-[#77766F] font-medium hover:bg-white/80 hover:text-[#20211F]'
                    )}
                  >
                    <span className="flex items-center gap-3">
                      <Icon
                        className={cn(
                          'h-4 w-4 shrink-0',
                          active ? 'text-[#20211F]' : 'text-[#77766F]'
                        )}
                        strokeWidth={active ? 2.4 : 1.9}
                      />
                      <span>{item.label}</span>
                    </span>
                    {item.id === 'saved' && savedCount > 0 && (
                      <span className="rounded-full bg-[#F5F2EC] px-1.5 py-0.5 text-[10px] font-bold text-[#20211F]">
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
        <main data-navigation-surface className="min-w-0 flex-1 max-w-2xl mx-auto lg:mx-0">
          <ScrollNavVisibilityContext.Provider value={isNavVisible}>
            {children}
          </ScrollNavVisibilityContext.Provider>
        </main>
      </div>

      {/* Mobile-First Floating White Bottom Navigation */}
      <nav
        aria-label="Mobile Bottom Navigation"
        className={cn(
          'dlink-bottom-nav fixed bottom-0 inset-x-0 z-30 border-t border-slate-100 bg-white/95 backdrop-blur-md shadow-[0_-4px_20px_-4px_rgba(99,102,241,0.08)] lg:hidden will-change-transform transition-transform duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
          isKeyboardOpen || activeSection === 'post-detail'
            ? 'hidden'
            : isNavVisible
              ? 'translate-y-0'
              : 'translate-y-full pointer-events-none'
        )}
      >
        <div className="relative mx-auto grid max-w-md grid-cols-4 h-16 px-1">
          {(() => {
            const activePrimaryIndex = PRIMARY_NAV.findIndex((item) => item.id === locationSection);
            return activePrimaryIndex >= 0 ? (
              <div
                aria-hidden="true"
                style={{ transform: `translate3d(${activePrimaryIndex * 100}%, 0, 0)` }}
                className="pointer-events-none absolute top-1 left-1 w-[calc((100%-0.5rem)/4)] flex justify-center will-change-transform transition-transform duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
              >
                <span className="h-1 w-8 rounded-full bg-[#20211F]" />
              </div>
            ) : null;
          })()}
          {PRIMARY_NAV.map((item) => {
            const Icon = item.icon;
            const active = locationSection === item.id;
            const isFunZone = item.id === 'fun-zone';

            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => handleNavClick(item.id)}
                className={cn(
                  'dlink-nav-item relative flex flex-col items-center justify-center gap-1 rounded-xl text-[11px] transition active:scale-95',
                  active ? 'text-[#20211F] font-bold' : 'text-[#77766F] font-medium'
                )}
              >
                <span className="relative inline-flex items-center justify-center">
                  <Icon
                    className={cn('h-5 w-5', active ? 'text-[#20211F]' : 'text-[#77766F]')}
                    strokeWidth={active ? 2.4 : 1.85}
                  />
                  {isFunZone && funZoneBadgeText && (
                    <span className="absolute -right-3 -top-1.5 bg-[#FF5A36] text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full leading-none shadow-sm ring-2 ring-white">
                      {funZoneBadgeText}
                    </span>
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
