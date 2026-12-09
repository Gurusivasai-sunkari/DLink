import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Bell,
  BookOpen,
  Bookmark,
  Gamepad2,
  Home,
  LogOut,
  Search,
  Settings,
  Shield,
  User,
  Users,
} from 'lucide-react';
import type { NavSection, UserProfile } from '../types';
import { DLinkLogo } from '../components/DLinkLogo';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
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
  isAuthenticated?: boolean;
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
  isAuthenticated = false,
  onGoogleSignIn,
  onSignOut,
  children,
}) => {
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement>(null);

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

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#0F172A] flex flex-col">
      {/* Sticky Glassmorphic Top Header */}
      <header className="sticky top-0 z-30 border-b border-[#E5E9F0] bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4">
          <button
            type="button"
            onClick={() => handleNavClick('home')}
            className="text-left focus:outline-none"
            aria-label="Go to DLink Home"
          >
            <DLinkLogo />
          </button>

          {/* Secondary Header Actions */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleNavClick('search')}
              className={cn(
                'flex h-9 w-9 items-center justify-center rounded-xl transition',
                activeSection === 'search'
                  ? 'bg-[#EEF3FF] text-[#1B3B82]'
                  : 'text-[#64748B] hover:bg-slate-100 hover:text-[#0F172A]'
              )}
              aria-label="Search"
              title="Search"
            >
              <Search className="h-[18px] w-[18px]" strokeWidth={2} />
            </button>

            <button
              type="button"
              onClick={() => handleNavClick('notifications')}
              className={cn(
                'relative flex h-9 w-9 items-center justify-center rounded-xl transition',
                activeSection === 'notifications'
                  ? 'bg-[#EEF3FF] text-[#1B3B82]'
                  : 'text-[#64748B] hover:bg-slate-100 hover:text-[#0F172A]'
              )}
              aria-label="Notifications"
              title="Notifications"
            >
              <Bell className="h-[18px] w-[18px]" strokeWidth={2} />
              {unreadNotifications > 0 && (
                <span
                  className="absolute right-1.5 top-1.5 flex h-2 w-2 rounded-full bg-[#1B3B82] ring-2 ring-white"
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
                    ? 'bg-[#1B3B82] text-white shadow-xs'
                    : 'bg-[#EEF3FF] text-[#1B3B82] hover:bg-blue-100'
                )}
                aria-label="Admin Workspace"
                title="Admin Workspace"
              >
                <Shield className="h-[18px] w-[18px]" strokeWidth={2} />
              </button>
            )}

            {/* User Profile Avatar Pill + Dropdown */}
            <div className="relative pl-1" ref={profileMenuRef}>
              <button
                type="button"
                onClick={() => setProfileMenuOpen((v) => !v)}
                aria-expanded={profileMenuOpen}
                aria-haspopup="menu"
                aria-label="Open profile menu"
                className={cn(
                  'flex items-center gap-2 rounded-full border p-0.5 sm:pr-2.5 transition',
                  profileMenuOpen
                    ? 'border-[#1B3B82] bg-[#EEF3FF]'
                    : 'border-[#E5E9F0] bg-white hover:border-slate-300'
                )}
              >
                <span
                  className={cn(
                    'flex h-8 w-8 items-center justify-center rounded-full font-display text-xs font-bold',
                    user.avatarColor
                  )}
                >
                  {user.initials}
                </span>
                <span className="hidden sm:inline max-w-[110px] truncate text-xs font-semibold text-[#0F172A]">
                  {user.displayName.split(' ')[0]}
                </span>
              </button>

              {profileMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-60 rounded-2xl border border-[#E5E9F0] bg-white p-1.5 shadow-xl animate-fade-up z-40"
                >
                  <div className="border-b border-slate-100 px-3 py-2.5 mb-1">
                    <p className="truncate text-xs font-bold text-[#0F172A]">
                      {user.displayName}
                    </p>
                    <p className="truncate text-[11px] text-[#64748B]">
                      {user.department} • {user.year}
                    </p>
                    {user.email && (
                      <p className="truncate text-[10px] text-[#64748B] mt-0.5">
                        {user.email}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleNavClick('profile')}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F7F8FA] transition"
                  >
                    <User className="h-3.5 w-3.5 text-[#64748B]" />
                    My Profile
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleNavClick('saved')}
                    className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F7F8FA] transition"
                  >
                    <span className="flex items-center gap-2.5">
                      <Bookmark className="h-3.5 w-3.5 text-[#64748B]" />
                      Saved
                    </span>
                    {savedCount > 0 && (
                      <span className="rounded-full bg-[#EEF3FF] px-2 py-0.5 text-[10px] font-semibold text-[#1B3B82]">
                        {savedCount}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleNavClick('settings')}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F7F8FA] transition"
                  >
                    <Settings className="h-3.5 w-3.5 text-[#64748B]" />
                    Settings & Privacy
                  </button>

                  <div className="my-1 border-t border-slate-100" />

                  {!isAuthenticated && onGoogleSignIn && (
                    <div className="px-2 py-1">
                      <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">
                        SRM AP Student Sign-In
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
                      Sign Out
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
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item.id)}
                  className={cn(
                    'relative flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition',
                    active
                      ? 'text-[#1B3B82] font-semibold'
                      : 'text-[#475569] hover:bg-white hover:text-[#0F172A]'
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="desktop-nav-active"
                      className="absolute inset-0 rounded-xl bg-[#EEF3FF] border border-blue-200/60"
                      transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                    />
                  )}
                  <Icon
                    className={cn(
                      'relative z-10 h-[18px] w-[18px] shrink-0',
                      active ? 'text-[#1B3B82]' : 'text-[#64748B]'
                    )}
                    strokeWidth={active ? 2.2 : 1.9}
                  />
                  <span className="relative z-10 truncate">{item.label}</span>
                </button>
              );
            })}

            <div className="pt-4 mt-4 border-t border-[#E5E9F0] space-y-1">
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
                        ? 'bg-[#EEF3FF] text-[#1B3B82] font-semibold'
                        : 'text-[#64748B] hover:bg-white hover:text-[#0F172A]'
                    )}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    {item.id === 'saved' && savedCount > 0 && (
                      <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-[#475569]">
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
        className="fixed bottom-0 inset-x-0 z-30 border-t border-[#E5E9F0] bg-white/95 backdrop-blur-md lg:hidden"
      >
        <div className="mx-auto grid max-w-md grid-cols-4 h-16 px-1">
          {PRIMARY_NAV.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={cn(
                  'relative flex flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-medium transition active:scale-95',
                  active ? 'text-[#1B3B82] font-semibold' : 'text-[#64748B]'
                )}
              >
                {active && (
                  <motion.span
                    layoutId="mobile-nav-pill"
                    className="absolute top-1 h-1 w-8 rounded-full bg-[#1B3B82]"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  />
                )}
                <Icon
                  className="h-5 w-5"
                  strokeWidth={active ? 2.3 : 1.85}
                />
                <span className="leading-none">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};
