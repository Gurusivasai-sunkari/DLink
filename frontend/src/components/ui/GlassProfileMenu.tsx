import React, { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Bookmark, LogOut, Settings, User } from 'lucide-react';
import type { NavSection, UserProfile } from '../../types';
import { GoogleSignInButton } from '../GoogleSignInButton';

interface GlassProfileMenuProps {
  open: boolean;
  onClose: () => void;
  user: UserProfile;
  savedCount: number;
  isAuthenticated?: boolean;
  isDemoMode?: boolean;
  onNavigate: (section: NavSection) => void;
  onGoogleSignIn?: (idToken: string) => Promise<void> | void;
  onSignOut?: () => void;
}

const GRID_COLS = 13;
const GRID_ROWS = 9;
const CELL = 40;

function radialFade(col: number, row: number): number {
  const cx = (GRID_COLS - 1) / 2;
  const cy = (GRID_ROWS - 1) / 2;
  const dx = (col - cx) / (GRID_COLS / 2);
  const dy = (row - cy) / (GRID_ROWS / 2);
  const dist = Math.sqrt(dx * dx + dy * dy);
  return Math.max(0, 1 - dist * 1.05);
}

export const GlassProfileMenu: React.FC<GlassProfileMenuProps> = ({
  open,
  onClose,
  user,
  savedCount,
  isAuthenticated = true,
  isDemoMode = false,
  onNavigate,
  onGoogleSignIn,
  onSignOut,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="menu"
          initial={{ scale: 0.88, opacity: 0, y: -6 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          exit={{ scale: 0.88, opacity: 0, y: -6 }}
          transition={{ type: 'spring', stiffness: 380, damping: 28, mass: 0.75 }}
          style={{
            position: 'absolute',
            top: 'calc(100% + 10px)',
            right: 0,
            transformOrigin: 'top right',
          }}
          className="z-50 min-w-[228px] w-60 max-w-[calc(100vw-24px)]"
        >
          {/* Subtle radial-faded hairline grid backdrop behind the open menu (desktop/tablet only to prevent mobile overflow) */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-1/2 -z-10 hidden sm:grid -translate-x-1/2 -translate-y-1/2 overflow-visible"
            style={{
              width: GRID_COLS * CELL,
              height: GRID_ROWS * CELL,
              gridTemplateColumns: `repeat(${GRID_COLS}, ${CELL}px)`,
              gridTemplateRows: `repeat(${GRID_ROWS}, ${CELL}px)`,
            }}
          >
            {Array.from({ length: GRID_ROWS }).map((_, r) =>
              Array.from({ length: GRID_COLS }).map((__, c) => {
                const opacity = radialFade(c, r);
                return (
                  <div
                    key={`${r}-${c}`}
                    style={{
                      width: CELL,
                      height: CELL,
                      borderTop: '1px solid rgba(0,0,0,0.06)',
                      borderLeft: '1px solid rgba(0,0,0,0.06)',
                      opacity,
                    }}
                  />
                );
              })
            )}
          </div>

          {/* Liquid glass card */}
          <div className="rounded-[22px] bg-white/88 backdrop-blur-xl border border-black/[0.09] shadow-[0_20px_50px_rgba(24,24,27,0.12),inset_0_1px_0_rgba(255,255,255,0.9)] p-1.5">
            <div className="border-b border-black/[0.07] px-3 py-2.5 mb-1">
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-xs font-bold text-[#18181B]">
                  {user.displayName}
                </p>
                {isDemoMode && (
                  <span className="shrink-0 rounded-full bg-amber-100 border border-amber-200 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                    Dev Preview
                  </span>
                )}
              </div>
              <p className="truncate text-[11px] text-[#71717A]">
                {[user.department, user.year].filter(Boolean).join(' • ') || 'DLink Member'}
              </p>
              {user.email && (
                <p className="truncate text-[10px] text-[#71717A] mt-0.5">
                  {user.email}
                </p>
              )}
            </div>

            <button
              type="button"
              role="menuitem"
              onClick={() => onNavigate('profile')}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#18181B] hover:bg-black/[0.05] transition-colors cursor-pointer"
            >
              <User className="h-3.5 w-3.5 text-[#71717A]" />
              My Profile
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => onNavigate('saved')}
              className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium text-[#18181B] hover:bg-black/[0.05] transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2.5">
                <Bookmark className="h-3.5 w-3.5 text-[#71717A]" />
                Saved
              </span>
              {savedCount > 0 && (
                <span className="rounded-full bg-[#3F4E42]/10 px-2 py-0.5 text-[10px] font-semibold text-[#3F4E42]">
                  {savedCount}
                </span>
              )}
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => onNavigate('settings')}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#18181B] hover:bg-black/[0.05] transition-colors cursor-pointer"
            >
              <Settings className="h-3.5 w-3.5 text-[#71717A]" />
              Settings & Privacy
            </button>

            <div className="my-1 h-px bg-black/[0.07]" />

            {!isAuthenticated && !isDemoMode && onGoogleSignIn && (
              <div className="px-2 py-1">
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[#71717A]">
                  Student Sign-In (Google)
                </p>
                <GoogleSignInButton
                  onCredential={async (idToken) => {
                    await onGoogleSignIn(idToken);
                    onClose();
                  }}
                />
              </div>
            )}

            {onSignOut && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onClose();
                  onSignOut();
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-500/10 transition-colors cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
                {isDemoMode ? 'Exit Preview' : 'Sign Out'}
              </button>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default GlassProfileMenu;
