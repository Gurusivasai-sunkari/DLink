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
const LEGACY_AUTH_TOKEN_KEY = 'dlink_token';

// Remove any editable role left by earlier versions; role is always fetched from the server.
try {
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

// Persist bearer token across browser restarts until expiration or explicit logout.
export const authStorage = {
  getToken(): string | null {
    try {
      const token =
        window.localStorage.getItem(AUTH_TOKEN_KEY) ??
        window.sessionStorage.getItem(AUTH_TOKEN_KEY);
      if (token) return token;

      const legacy =
        window.localStorage.getItem(LEGACY_AUTH_TOKEN_KEY) ??
        window.sessionStorage.getItem(LEGACY_AUTH_TOKEN_KEY);
      if (legacy) {
        window.localStorage.setItem(AUTH_TOKEN_KEY, legacy);
        window.sessionStorage.setItem(AUTH_TOKEN_KEY, legacy);
        window.localStorage.removeItem(LEGACY_AUTH_TOKEN_KEY);
        window.sessionStorage.removeItem(LEGACY_AUTH_TOKEN_KEY);
        return legacy;
      }
      return null;
    } catch {
      return null;
    }
  },
  setSession(token: string) {
    try {
      window.localStorage.setItem(AUTH_TOKEN_KEY, token);
      window.sessionStorage.setItem(AUTH_TOKEN_KEY, token);
      window.localStorage.removeItem(LEGACY_AUTH_TOKEN_KEY);
      window.sessionStorage.removeItem(LEGACY_AUTH_TOKEN_KEY);
    } catch {
      // Ignore storage errors
    }
  },
  reconcileStorageChange(key: string | null, previousToken: string): boolean {
    if (key !== null && key !== AUTH_TOKEN_KEY && key !== LEGACY_AUTH_TOKEN_KEY) return false;
    try {
      const next = window.localStorage.getItem(AUTH_TOKEN_KEY) ??
        window.localStorage.getItem(LEGACY_AUTH_TOKEN_KEY);
      if (next === previousToken) return false;
      // Do not fall back to a mirrored credential after another tab removed it.
      for (const tokenKey of [AUTH_TOKEN_KEY, LEGACY_AUTH_TOKEN_KEY]) {
        if (window.sessionStorage.getItem(tokenKey) === previousToken) {
          window.sessionStorage.removeItem(tokenKey);
        }
      }
      return true;
    } catch {
      return true;
    }
  },

  clearSession() {
    try {
      window.localStorage.removeItem(AUTH_TOKEN_KEY);
      window.localStorage.removeItem(LEGACY_AUTH_TOKEN_KEY);
      window.localStorage.removeItem('dlink_auth_role');
      window.sessionStorage.removeItem(AUTH_TOKEN_KEY);
      window.sessionStorage.removeItem(LEGACY_AUTH_TOKEN_KEY);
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
