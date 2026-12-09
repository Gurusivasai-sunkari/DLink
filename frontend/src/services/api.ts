import { authStorage } from '../features/auth/mockAuth';
import type { UserProfile } from '../types';

const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

export function isBackendConfigured(): boolean {
  return Boolean(API_BASE);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!API_BASE) {
    throw new Error('Backend API URL is not configured (set VITE_API_URL).');
  }
  const token = authStorage.getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const apiClient = {
  googleSignIn(idToken: string) {
    return request<{ token: string; user: UserProfile }>('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ idToken }),
    });
  },
  adminLogin(registrationNumber: string, password: string) {
    return request<{
      token: string;
      mustChangePassword?: boolean;
      user: UserProfile;
    }>('/api/auth/admin/login', {
      method: 'POST',
      body: JSON.stringify({ registrationNumber, password }),
    });
  },
  changeAdminPassword(newPassword: string) {
    return request<{ ok: boolean }>('/api/auth/admin/change-password', {
      method: 'POST',
      body: JSON.stringify({ newPassword }),
    });
  },
  getMe() {
    return request<{ user: UserProfile }>('/api/auth/me');
  },
};
