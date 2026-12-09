import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  BookOpen,
  Bookmark,
  Calendar,
  Compass,
  Home,
  Search,
  Settings,
  Shield,
  User,
  Users,
} from 'lucide-react';
import type { NavSection, UserProfile } from '../types';
import { DLinkLogo } from '../components/DLinkLogo';
import { isAdminRole } from '../features/auth/roleAccess';
import { cn } from '../utils/cn';

interface BottomNavItem {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

const BOTTOM_NAV: BottomNavItem[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'communities', label: 'Communities', icon: Users },
  { id: 'study-hub', label: 'Study Hub', icon: BookOpen },
  { id: 'discover', label: 'Discover', icon: Compass },
  { id: 'calendar', label: 'Calendar', icon: Calendar },
];

interface AppLayoutProps {
  activeSection: NavSection;
  onNavigate: (section: NavSection) => void;
  user: UserProfile;
  unreadNotifications: number;
  savedCount: number;
  children: React.ReactNode;
}

export const AppLayout: React.FC<AppLayoutProps> = ({
  activeSection,
  onNavigate,
  user,
  unreadNotifications,
  savedCount,
  children,
}) => {
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement>(null);

  const isAdmin = isAdminRole(user.role);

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
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
      {/* Sticky Glassmorphic Top Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-2xl items-center justify-between px-4">
          <button
            type="button"
            onClick={() => handleNavClick('home')}
            className="text-left focus:outline-none"
            aria-label="Go to DLink Home"
          >
            <DLinkLogo />
          </button>

          {/* Minimal Right Header Actions */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleNavClick('search')}
              className={cn(
                'flex h-9 w-9 items-center justify-center rounded-xl transition',
                activeSection === 'search'
                  ? 'bg-[#1E3A8A]/10 text-[#1E3A8A]'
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
                  ? 'bg-[#1E3A8A]/10 text-[#1E3A8A]'
                  : 'text-[#64748B] hover:bg-slate-100 hover:text-[#0F172A]'
              )}
              aria-label="Notifications"
              title="Notifications"
            >
              <Bell className="h-[18px] w-[18px]" strokeWidth={2} />
              {unreadNotifications > 0 && (
                <span
                  className="absolute right-2 top-2 h-2 w-2 rounded-full bg-[#1E3A8A] ring-2 ring-white"
                  aria-label={`${unreadNotifications} unread notifications`}
                />
              )}
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={() => handleNavClick('admin')}
                className={cn(
                  'flex h-9 w-9 items-center justify-center rounded-xl transition',
                  activeSection === 'admin'
                    ? 'bg-[#1E3A8A] text-white shadow-xs'
                    : 'bg-[#1E3A8A]/10 text-[#1E3A8A] hover:bg-[#1E3A8A]/15'
                )}
                aria-label="Admin Workspace"
                title="Admin Workspace"
              >
                <Shield className="h-[18px] w-[18px]" strokeWidth={2} />
              </button>
            )}

            {/* User Profile Avatar Pill + Dropdown */}
            <div className="relative pl-0.5" ref={profileMenuRef}>
              <button
                type="button"
                onClick={() => setProfileMenuOpen((v) => !v)}
                aria-expanded={profileMenuOpen}
                aria-haspopup="menu"
                aria-label="Open profile menu"
                className={cn(
                  'flex items-center gap-2 rounded-full border p-0.5 pr-2.5 transition',
                  profileMenuOpen
                    ? 'border-[#1E3A8A] bg-[#EFF6FF]'
                    : 'border-slate-200/80 bg-white hover:border-slate-300'
                )}
              >
                <span
                  className={cn(
                    'flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-display text-[11px] font-bold',
                    user.avatarColor
                  )}
                >
                  {user.initials}
                </span>
                <span className="hidden sm:inline max-w-[96px] truncate text-xs font-semibold text-[#0F172A]">
                  {user.displayName.split(' ')[0]}
                </span>
              </button>

              {profileMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-60 rounded-2xl border border-slate-200/80 bg-white p-1.5 shadow-[0_8px_24px_rgba(15,23,42,0.08)] z-40 animate-fade-up"
                >
                  <div className="border-b border-slate-200/80 px-3 py-2.5 mb-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-xs font-bold tracking-tight text-[#0F172A]">
                        {user.displayName}
                      </p>
                      {isAdmin && (
                        <span className="rounded-full bg-[#EFF6FF] border border-blue-200 px-2 py-0.5 text-[10px] font-bold text-[#1E3A8A]">
                          ADMIN
                        </span>
                      )}
                    </div>
                    <p className="truncate text-[11px] text-[#64748B]">
                      {user.department} • {user.year}
                    </p>
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleNavClick('profile')}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] transition"
                  >
                    <User className="h-4 w-4 text-[#64748B]" />
                    Profile
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleNavClick('saved')}
                    className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] transition"
                  >
                    <span className="flex items-center gap-2.5">
                      <Bookmark className="h-4 w-4 text-[#64748B]" />
                      Saved
                    </span>
                    {savedCount > 0 && (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-[#475569]">
                        {savedCount}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleNavClick('notifications')}
                    className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] transition"
                  >
                    <span className="flex items-center gap-2.5">
                      <Bell className="h-4 w-4 text-[#64748B]" />
                      Notifications
                    </span>
                    {unreadNotifications > 0 && (
                      <span className="rounded-full bg-[#EFF6FF] px-2 py-0.5 text-[10px] font-bold text-[#1E3A8A]">
                        {unreadNotifications}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleNavClick('settings')}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] transition"
                  >
                    <Settings className="h-4 w-4 text-[#64748B]" />
                    Settings & Privacy
                  </button>

                  {isAdmin && (
                    <div className="mt-1 border-t border-slate-200/80 pt-1">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => handleNavClick('admin')}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-[#1E3A8A] hover:bg-[#EFF6FF] transition"
                      >
                        <Shield className="h-4 w-4" />
                        Admin Workspace
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Centered Single-Column Main Feed Container */}
      <main className="w-full max-w-2xl mx-auto flex-1 px-4 pt-4 pb-24">
        {children}
      </main>

      {/* Fixed Glassmorphic 5-Tab Bottom Navigation */}
      <nav
        aria-label="Primary navigation"
        className="fixed bottom-0 inset-x-0 z-30 border-t border-slate-200/80 bg-white/85 backdrop-blur-md"
      >
        <div className="mx-auto grid max-w-2xl grid-cols-5 h-16 px-2">
          {BOTTOM_NAV.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={cn(
                  'flex flex-col items-center justify-center gap-1 rounded-xl transition',
                  active ? 'text-[#1E3A8A]' : 'text-[#64748B] hover:text-[#0F172A]'
                )}
              >
                <span
                  className={cn(
                    'flex h-7 w-12 items-center justify-center rounded-full transition-colors',
                    active ? 'bg-[#1E3A8A]/10' : 'bg-transparent'
                  )}
                >
                  <Icon className="h-[18px] w-[18px]" strokeWidth={2} />
                </span>
                <span
                  className={cn(
                    'text-[10px] leading-none tracking-tight',
                    active ? 'font-semibold' : 'font-medium'
                  )}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};
