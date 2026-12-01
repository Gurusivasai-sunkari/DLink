import React, { useState } from 'react';
import {
  Award,
  Bell,
  BookOpen,
  Bookmark,
  Briefcase,
  Eye,
  Gamepad2,
  Home,
  Menu,
  Plus,
  Search,
  Settings,
  Shield,
  User,
  Users,
  VenetianMask,
  X,
} from 'lucide-react';
import type { NavSection, UserProfile, UserRole } from '../types';
import { DLinkLogo } from '../components/DLinkLogo';
import { isAdminRole } from '../features/auth/roleAccess';
import { cn } from '../utils/cn';

interface NavItem {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
  roles?: UserRole[];
}

const PRIMARY_NAV: NavItem[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'community', label: 'Campus Community', icon: Users },
  { id: 'fun-zone', label: 'Fun Zone', icon: Gamepad2 },
  { id: 'study-hub', label: 'Study Hub', icon: BookOpen },
  { id: 'engagement', label: 'Engagement', icon: Award },
  { id: 'utilities', label: 'Student Utilities', icon: Briefcase },
];

const SECONDARY_NAV: NavItem[] = [
  { id: 'saved', label: 'Saved', icon: Bookmark },
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'admin', label: 'Admin Console', icon: Shield, roles: ['admin'] },
];

interface AppLayoutProps {
  activeSection: NavSection;
  onNavigate: (section: NavSection) => void;
  user: UserProfile;
  unreadNotifications: number;
  savedCount: number;
  searchQuery: string;
  onSearchSubmit: (query: string) => void;
  onToggleDefaultAnonymous: () => void;
  onOpenCreateModal: () => void;
  rightSidebar?: React.ReactNode;
  children: React.ReactNode;
}

export const AppLayout: React.FC<AppLayoutProps> = ({
  activeSection,
  onNavigate,
  user,
  unreadNotifications,
  savedCount,
  searchQuery,
  onSearchSubmit,
  onToggleDefaultAnonymous,
  onOpenCreateModal,
  rightSidebar,
  children,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [headerSearch, setHeaderSearch] = useState(searchQuery);

  const isAdmin = isAdminRole(user.role);
  const visibleSecondaryNav = SECONDARY_NAV.filter(
    (item) => !item.roles || item.roles.includes(user.role)
  );

  const handleNavClick = (section: NavSection) => {
    onNavigate(section);
    setMobileMenuOpen(false);
  };

  const handleSearchForm = (e: React.FormEvent) => {
    e.preventDefault();
    onSearchSubmit(headerSearch);
  };

  return (
    <div className="min-h-screen bg-[#F9F9FB] text-[#17171B] flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[#E4E4EA] bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1400px] items-center justify-between gap-3 px-4 sm:px-6">
          {/* Mobile menu + logo */}
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden rounded-xl p-2 text-[#525260] hover:bg-slate-100"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => handleNavClick('home')}
              className="text-left lg:hidden"
            >
              <DLinkLogo />
            </button>
            <div className="hidden lg:block w-56 shrink-0">
              <button
                type="button"
                onClick={() => handleNavClick('home')}
                className="text-left"
              >
                <DLinkLogo showTagline />
              </button>
            </div>
          </div>

          {/* Global Search Input */}
          <form
            onSubmit={handleSearchForm}
            className="hidden sm:flex flex-1 max-w-md items-center relative"
          >
            <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-[#7E7E8F]" />
            <input
              type="search"
              value={headerSearch}
              onChange={(e) => setHeaderSearch(e.target.value)}
              onFocus={() => {
                if (activeSection !== 'search' && headerSearch.trim()) {
                  onSearchSubmit(headerSearch);
                }
              }}
              placeholder="Search posts, doubts, groups, events..."
              className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] py-2 pl-10 pr-4 text-xs text-[#17171B] placeholder:text-[#7E7E8F] focus:border-indigo-400 focus:bg-white focus:outline-none transition"
            />
          </form>

          {/* Right Header Controls */}
          <div className="flex items-center gap-2">
            {/* Quick Identity Switcher Pill */}
            <button
              type="button"
              onClick={onToggleDefaultAnonymous}
              title="Toggle default posting identity"
              className={cn(
                'inline-flex items-center gap-1.5 rounded-xl border px-2.5 sm:px-3 py-1.5 text-xs font-semibold transition',
                user.defaultAnonymous
                  ? 'border-slate-800 bg-slate-900 text-indigo-200'
                  : 'border-[#E4E4EA] bg-[#F9F9FB] text-[#525260] hover:border-indigo-300'
              )}
            >
              {user.defaultAnonymous ? (
                <VenetianMask className="h-3.5 w-3.5 text-indigo-300" />
              ) : (
                <Eye className="h-3.5 w-3.5 text-indigo-600" />
              )}
              <span className="hidden md:inline">
                {user.defaultAnonymous ? 'Anonymous Default' : 'Public Default'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => handleNavClick('search')}
              className="sm:hidden rounded-xl border border-[#E4E4EA] p-2 text-[#525260] hover:bg-slate-100"
              aria-label="Search"
            >
              <Search className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => handleNavClick('notifications')}
              className={cn(
                'relative rounded-xl border p-2 transition',
                activeSection === 'notifications'
                  ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                  : 'border-[#E4E4EA] bg-white text-[#525260] hover:bg-slate-50'
              )}
              aria-label="Notifications"
            >
              <Bell className="h-4 w-4" />
              {unreadNotifications > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-indigo-600 px-1 text-[10px] font-bold text-white">
                  {unreadNotifications}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={onOpenCreateModal}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 sm:px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 transition"
            >
              <Plus className="h-4 w-4" />
              <span className="hidden sm:inline">Create</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main 3-Column Desktop Shell */}
      <div className="mx-auto flex w-full max-w-[1400px] flex-1 gap-6 px-4 sm:px-6 py-6 pb-24 lg:pb-8">
        {/* Left Sidebar (Desktop) */}
        <aside className="hidden lg:flex w-60 shrink-0 flex-col justify-between sticky top-22 self-start max-h-[calc(100vh-6.5rem)]">
          <nav className="space-y-1">
            <p className="px-3 pb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#7E7E8F]">
              Core Pillars
            </p>
            {PRIMARY_NAV.map((item) => {
              const Icon = item.icon;
              const active = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item.id)}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition',
                    active
                      ? 'bg-indigo-50 text-indigo-700 font-semibold'
                      : 'text-[#525260] hover:bg-white hover:text-[#17171B]'
                  )}
                >
                  <Icon
                    className={cn(
                      'h-4 w-4 shrink-0',
                      active ? 'text-indigo-600' : 'text-[#7E7E8F]'
                    )}
                  />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}

            <div className="pt-4">
              <p className="px-3 pb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#7E7E8F]">
                {isAdmin ? 'Personal & Moderation' : 'Personal'}
              </p>
              {visibleSecondaryNav.map((item) => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavClick(item.id)}
                    className={cn(
                      'flex w-full items-center justify-between rounded-xl px-3 py-2 text-sm font-medium transition',
                      active
                        ? 'bg-indigo-50 text-indigo-700 font-semibold'
                        : 'text-[#525260] hover:bg-white hover:text-[#17171B]'
                    )}
                  >
                    <span className="flex items-center gap-3 truncate">
                      <Icon
                        className={cn(
                          'h-4 w-4 shrink-0',
                          active ? 'text-indigo-600' : 'text-[#7E7E8F]'
                        )}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.id === 'saved' && savedCount > 0 && (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-[#525260]">
                        {savedCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </nav>

          {/* Sidebar User Footer */}
          <button
            type="button"
            onClick={() => handleNavClick('profile')}
            className="mt-6 flex items-center gap-2.5 rounded-2xl border border-[#E4E4EA] bg-white p-3 text-left hover:border-indigo-200 transition"
          >
            <div
              className={cn(
                'flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-display text-xs font-bold',
                user.avatarColor
              )}
            >
              {user.initials}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-[#17171B]">{user.name}</p>
              <p className="truncate text-[11px] text-[#7E7E8F]">
                {user.department} • {user.year}
              </p>
            </div>
          </button>
        </aside>

        {/* Central Content */}
        <main className="min-w-0 flex-1">{children}</main>

        {/* Contextual Right Sidebar */}
        {rightSidebar}
      </div>

      {/* Mobile Collapsible Navigation Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-[2px] lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            className="h-full w-72 bg-white p-4 shadow-xl flex flex-col justify-between overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <div className="flex items-center justify-between pb-4 border-b border-[#E4E4EA]">
                <DLinkLogo showTagline />
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-lg p-1.5 text-[#7E7E8F] hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="mt-4 space-y-1">
                {[...PRIMARY_NAV, ...visibleSecondaryNav, { id: 'notifications' as NavSection, label: 'Notifications', icon: Bell }, { id: 'search' as NavSection, label: 'Global Search', icon: Search }].map(
                  (item) => {
                    const Icon = item.icon;
                    const active = activeSection === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleNavClick(item.id)}
                        className={cn(
                          'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition',
                          active
                            ? 'bg-indigo-50 text-indigo-700 font-semibold'
                            : 'text-[#525260] hover:bg-slate-50'
                        )}
                      >
                        <Icon className="h-4 w-4" />
                        {item.label}
                      </button>
                    );
                  }
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation */}
      <nav className="fixed bottom-0 inset-x-0 z-30 border-t border-[#E4E4EA] bg-white/95 backdrop-blur-md lg:hidden">
        <div className="grid grid-cols-5 h-16">
          {[
            { id: 'home' as NavSection, label: 'Home', icon: Home },
            { id: 'community' as NavSection, label: 'Community', icon: Users },
            { id: 'fun-zone' as NavSection, label: 'Fun Zone', icon: Gamepad2 },
            { id: 'study-hub' as NavSection, label: 'Study', icon: BookOpen },
            { id: 'utilities' as NavSection, label: 'Utilities', icon: Briefcase },
          ].map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={cn(
                  'flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition',
                  active ? 'text-indigo-600 font-semibold' : 'text-[#7E7E8F]'
                )}
              >
                <Icon className="h-5 w-5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};
