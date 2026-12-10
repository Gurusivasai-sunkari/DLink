import type { UserRole } from '../../types';

export interface AuthSession {
  userId: string;
  role: UserRole;
  token?: string;
  source: 'google_oauth' | 'admin_credentials' | 'demo_student' | 'signed_out';
}

// Fail closed: a production bundle without a backend must not run.
if (import.meta.env.PROD && !import.meta.env.VITE_API_URL?.trim()) {
  throw new Error('VITE_API_URL is required in production.');
}

const AUTH_TOKEN_KEY = 'dlink_auth_token';

// Remove the long-lived token and editable role left by earlier versions.
try {
  window.localStorage.removeItem(AUTH_TOKEN_KEY);
  window.localStorage.removeItem('dlink_auth_role');
} catch {
  // Ignore storage errors
}

export function isDemoModeEnabled(): boolean {
  return Boolean(import.meta.env.DEV && import.meta.env.VITE_ENABLE_DEMO_MODE === 'true');
}

export function isLocalDevHost(): boolean {
  if (!import.meta.env.DEV) return false;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1';
}

// sessionStorage ends with the tab. It is still readable by injected scripts (XSS).
export const authStorage = {
  getToken(): string | null {
    try {
      return window.sessionStorage.getItem(AUTH_TOKEN_KEY);
    } catch {
      return null;
    }
  },
  setSession(token: string) {
    try {
      window.sessionStorage.setItem(AUTH_TOKEN_KEY, token);
    } catch {
      // Ignore storage errors
    }
  },
  clearSession() {
    try {
      window.sessionStorage.removeItem(AUTH_TOKEN_KEY);
    } catch {
      // Ignore storage errors
    }
  },
};

export const mockAuthService = {
  getInitialRole(): UserRole {
    // Always least privilege until the server confirms a role.
    return 'student';
  },

  getSession(userId: string, activeRole: UserRole): AuthSession {
    const token = authStorage.getToken() ?? undefined;
    return {
      userId,
      role: token ? activeRole : 'student',
      token,
      source: token
        ? activeRole === 'student'
          ? 'google_oauth'
          : 'admin_credentials'
        : import.meta.env.PROD
          ? 'signed_out'
          : 'demo_student',
    };
  },
};