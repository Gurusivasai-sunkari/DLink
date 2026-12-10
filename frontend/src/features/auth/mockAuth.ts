import type { UserRole } from '../../types';

export interface AuthSession {
  userId: string;
  role: UserRole;
  token?: string;
  source: 'google_oauth' | 'admin_credentials' | 'demo_student';
}

const AUTH_TOKEN_KEY = 'dlink_auth_token';
const AUTH_ROLE_KEY = 'dlink_auth_role';

export function isDemoModeEnabled(): boolean {
  return Boolean(import.meta.env.DEV && import.meta.env.VITE_ENABLE_DEMO_MODE === 'true');
}

export function isLocalDevHost(): boolean {
  if (!import.meta.env.DEV) return false;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1';
}

export const authStorage = {
  getToken(): string | null {
    try {
      return window.localStorage.getItem(AUTH_TOKEN_KEY);
    } catch {
      return null;
    }
  },
  setSession(token: string, role: UserRole) {
    try {
      window.localStorage.setItem(AUTH_TOKEN_KEY, token);
      window.localStorage.setItem(AUTH_ROLE_KEY, role);
    } catch {
      // Ignore storage errors
    }
  },
  clearSession() {
    try {
      window.localStorage.removeItem(AUTH_TOKEN_KEY);
      window.localStorage.removeItem(AUTH_ROLE_KEY);
    } catch {
      // Ignore storage errors
    }
  },
  getStoredRole(): UserRole {
    try {
      const val = window.localStorage.getItem(AUTH_ROLE_KEY) as UserRole | null;
      if (
        val === 'student' ||
        val === 'community_moderator' ||
        val === 'moderator' ||
        val === 'admin' ||
        val === 'super_admin'
      ) {
        return val;
      }
      return 'student';
    } catch {
      return 'student';
    }
  },
};

export const mockAuthService = {
  getInitialRole(): UserRole {
    return authStorage.getStoredRole();
  },

  getSession(userId: string, activeRole: UserRole): AuthSession {
    const token = authStorage.getToken() ?? undefined;
    return {
      userId,
      role: activeRole,
      token,
      source: token
        ? activeRole === 'student'
          ? 'google_oauth'
          : 'admin_credentials'
        : 'demo_student',
    };
  },
};
