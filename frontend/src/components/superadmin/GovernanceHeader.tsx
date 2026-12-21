import React, { useEffect, useRef, useState } from 'react';
import { LogOut, Menu, X } from 'lucide-react';
import type { UserProfile } from '../../types';
import { getAvatarUrl } from '../../constants/avatars';
import defaultAdminAvatar from '../../assets/stickers/chai-avatar.webp';
import { DLinkMascot } from '../landing/DLinkMascot';
import type { ConsoleModule } from './GovernanceSidebar';

interface GovernanceHeaderProps {
  currentUser: UserProfile;
  activeModule?: ConsoleModule;
  mobileNavOpen: boolean;
  onToggleMobileNav: () => void;
  onSignOut?: () => void;
}

export const GovernanceHeader: React.FC<GovernanceHeaderProps> = ({
  currentUser,
  activeModule,
  mobileNavOpen,
  onToggleMobileNav,
  onSignOut,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuRendered, setMenuRendered] = useState(false);
  const [avatarStage, setAvatarStage] = useState<'user' | 'fallback' | 'initials'>(() =>
    getAvatarUrl(currentUser.avatarId) ? 'user' : 'fallback'
  );

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const userAvatarUrl = getAvatarUrl(currentUser.avatarId);

  useEffect(() => {
    setAvatarStage(userAvatarUrl ? 'user' : 'fallback');
  }, [userAvatarUrl]);

  const initials = (currentUser.displayName || 'SA')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'SA';

  // Close dropdown when navigating to another module
  useEffect(() => {
    setMenuOpen(false);
  }, [activeModule]);

  // Handle smooth mount/unmount for exit animation (140ms)
  useEffect(() => {
    if (menuOpen) {
      setMenuRendered(true);
      return;
    }
    if (!menuRendered) return;
    const timer = window.setTimeout(() => setMenuRendered(false), 140);
    return () => window.clearTimeout(timer);
  }, [menuOpen, menuRendered]);

  // Close on outside click or Escape
  useEffect(() => {
    if (!menuOpen) return;

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const resolvedImgSrc =
    avatarStage === 'user' && userAvatarUrl
      ? userAvatarUrl
      : avatarStage === 'fallback'
        ? defaultAdminAvatar
        : null;

  const handleImgError = () => {
    if (avatarStage === 'user') {
      setAvatarStage('fallback');
    } else {
      setAvatarStage('initials');
    }
  };

  return (
    <header className="sa-header sticky top-0 z-30 flex items-center px-4 md:px-[3%]">
      <div className="mx-auto flex w-full max-w-[1670px] items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onToggleMobileNav}
            className="lg:hidden flex h-10 w-10 items-center justify-center rounded-xl border border-[#00564C]/30 bg-white/80 text-[#00564C] hover:bg-white transition cursor-pointer"
            aria-label="Toggle governance navigation"
            aria-expanded={mobileNavOpen}
          >
            {mobileNavOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>

          {/* Left: Original transparent DLink mascot (D) + "Link" wordmark */}
          <div className="flex items-center gap-[5px] select-none">
            <DLinkMascot
              pose="badge"
              showTicks={false}
              animate={false}
              dColor="#00564C"
              className="h-9 w-9 md:h-10 md:w-10 shrink-0"
            />
            <span className="text-[28px] md:text-[29px] font-extrabold tracking-[-0.04em] text-[#00564C] leading-none">
              Link
            </span>
          </div>
        </div>

        {/* Right: Single circular profile avatar + account dropdown */}
        <div ref={containerRef} className="relative flex items-center">
          <button
            ref={triggerRef}
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="Account menu"
            className="sa-avatar-btn relative flex h-[38px] w-[38px] md:h-[42px] md:w-[42px] shrink-0 items-center justify-center overflow-hidden rounded-full border-[1.4px] border-[#00564C] bg-[#FAF8F4] cursor-pointer"
          >
            {resolvedImgSrc ? (
              <img
                src={resolvedImgSrc}
                alt={currentUser.displayName}
                onError={handleImgError}
                className="h-full w-full object-cover"
              />
            ) : (
              <span className="text-xs font-extrabold text-[#00564C]">{initials}</span>
            )}
          </button>

          {menuRendered && (
            <div
              role="menu"
              aria-label="Super Admin account"
              className={`sa-profile-dropdown absolute right-0 top-full mt-2.5 w-[272px] max-w-[calc(100vw-2rem)] p-4 z-50 ${
                menuOpen ? 'sa-profile-dropdown-enter' : 'sa-profile-dropdown-exit'
              }`}
            >
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border-[1.4px] border-[#00564C] bg-[#FAF8F4]">
                  {resolvedImgSrc ? (
                    <img
                      src={resolvedImgSrc}
                      alt={currentUser.displayName}
                      onError={handleImgError}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="text-xs font-extrabold text-[#00564C]">{initials}</span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-bold text-[#103E38]">
                    {currentUser.displayName}
                  </p>
                  <p className="truncate text-[12px] font-medium text-[#5B726E]">
                    {currentUser.registrationNumber || 'SUPER_ADMIN'}
                  </p>
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between gap-2">
                <span className="inline-flex items-center rounded-full border border-[#54BC7F] bg-[#83EBAA]/60 px-2.5 py-0.5 text-[11px] font-bold text-[#00564C]">
                  Super Admin
                </span>
                <span className="text-[12px] font-semibold text-[#5B726E]">SRM AP</span>
              </div>

              {onSignOut && (
                <>
                  <div className="my-3 border-t border-[#DDE4DE]" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onSignOut();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-bold text-[#9B2240] hover:bg-[#FFD0DF]/65 focus-visible:bg-[#FFD0DF]/65 focus-visible:outline-none transition-colors cursor-pointer"
                  >
                    <LogOut className="h-4 w-4 shrink-0" />
                    <span>Sign out</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
