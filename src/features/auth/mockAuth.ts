import type { UserRole } from '../../types';

export interface AuthSession {
  userId: string;
  role: UserRole;
  /** Identifies whether this session came from default student access or dev-only elevation */
  source: 'default_student' | 'dev_mock_admin';
}

const DEV_ADMIN_SESSION_KEY = 'dlink_dev_admin_session';

export function isLocalDevHost(): boolean {
  if (!import.meta.env.DEV) return false;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1';
}

/**
 * Mock role-based authentication provider.
 *
 * Security boundary notes for future backend integration:
 * - Every visitor defaults strictly to `'student'`.
 * - In production builds (`import.meta.env.PROD`) or non-local hosts (such as
 *   another device accessing the app over LAN), admin elevation is disabled.
 * - Replace `getSession()` with a verified server session / JWT claim check
 *   when connecting the production backend.
 */
export const mockAuthService = {
  getInitialRole(): UserRole {
    if (!isLocalDevHost()) {
      return 'student';
    }
    try {
      const flag = window.localStorage.getItem(DEV_ADMIN_SESSION_KEY);
      return flag === 'admin' ? 'admin' : 'student';
    } catch {
      return 'student';
    }
  },

  getSession(userId: string, activeRole: UserRole): AuthSession {
    const safeRole: UserRole =
      activeRole === 'admin' && isLocalDevHost() ? 'admin' : 'student';
    return {
      userId,
      role: safeRole,
      source: safeRole === 'admin' ? 'dev_mock_admin' : 'default_student',
    };
  },

  setDevRole(role: UserRole): UserRole {
    if (!isLocalDevHost()) {
      return 'student';
    }
    try {
      if (role === 'admin') {
        window.localStorage.setItem(DEV_ADMIN_SESSION_KEY, 'admin');
        return 'admin';
      }
      window.localStorage.removeItem(DEV_ADMIN_SESSION_KEY);
      return 'student';
    } catch {
      return 'student';
    }
  },
};

declare global {
  interface Window {
    __DLINK_DEV_AUTH__?: {
      getRole: () => UserRole;
      setRole: (role: UserRole) => void;
    };
  }
}

/**
 * Registers a development-only role switcher exclusively on localhost in DEV mode.
 * Never exposed in production builds or to remote devices on the network,
 * and never rendered in the normal student interface.
 */
export function registerDevAuthBridge(
  getRole: () => UserRole,
  onRoleChange: (role: UserRole) => void
): () => void {
  if (!isLocalDevHost()) {
    delete window.__DLINK_DEV_AUTH__;
    return () => {};
  }

  window.__DLINK_DEV_AUTH__ = {
    getRole,
    setRole: (nextRole: UserRole) => {
      const resolved = mockAuthService.setDevRole(nextRole);
      onRoleChange(resolved);
    },
  };

  return () => {
    delete window.__DLINK_DEV_AUTH__;
  };
}
