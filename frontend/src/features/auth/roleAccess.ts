import type { NavSection, UserRole } from '../../types';

export interface RoleRoutePolicy {
  section: NavSection;
  path: string;
  allowedRoles: UserRole[];
}

const ALL_ROLES: UserRole[] = [
  'student',
  'community_moderator',
  'moderator',
  'admin',
  'super_admin',
];

const STAFF_ROLES: UserRole[] = [
  'admin',
  'super_admin',
];

export const ROLE_ROUTES: RoleRoutePolicy[] = [
  { section: 'home', path: '/home', allowedRoles: ALL_ROLES },
  { section: 'communities', path: '/communities', allowedRoles: ALL_ROLES },
  { section: 'study-hub', path: '/study-hub', allowedRoles: ALL_ROLES },
  { section: 'fun-zone', path: '/fun-zone', allowedRoles: ALL_ROLES },
  { section: 'saved', path: '/saved', allowedRoles: ALL_ROLES },
  { section: 'profile', path: '/profile', allowedRoles: ALL_ROLES },
  { section: 'notifications', path: '/notifications', allowedRoles: ALL_ROLES },
  { section: 'search', path: '/search', allowedRoles: ALL_ROLES },
  { section: 'settings', path: '/settings', allowedRoles: ALL_ROLES },
  { section: 'post-detail', path: '/posts', allowedRoles: ALL_ROLES },
  { section: 'admin', path: '/admin', allowedRoles: STAFF_ROLES },
  { section: 'admin-login', path: '/admin/login', allowedRoles: ALL_ROLES },
  { section: 'access-denied', path: '/access-denied', allowedRoles: ALL_ROLES },
  { section: 'terms', path: '/terms', allowedRoles: ALL_ROLES },
  { section: 'privacy', path: '/privacy', allowedRoles: ALL_ROLES },
  { section: 'not-found', path: '/404', allowedRoles: ALL_ROLES },
];

export function canAccessSection(section: NavSection, role: UserRole): boolean {
  const policy = ROLE_ROUTES.find((r) => r.section === section);
  if (!policy) return false;
  return policy.allowedRoles.includes(role);
}

export function isAdminRole(role: UserRole | undefined | null): boolean {
  return role === 'super_admin' || role === 'admin';
}

export function isPureAdminRole(role: UserRole | undefined | null): boolean {
  return role === 'admin';
}

export function isModeratorRole(role: UserRole | undefined | null): boolean {
  return role === 'moderator' || role === 'community_moderator';
}

export function isSuperAdminRole(role: UserRole | undefined | null): boolean {
  return role === 'super_admin';
}

export function getPathForSection(section: NavSection): string {
  return ROLE_ROUTES.find((r) => r.section === section)?.path ?? '/home';
}

export function parseSectionFromLocation(
  pathname: string = window.location.pathname,
  hash: string = window.location.hash
): NavSection {
  const normalizedHash = hash.replace(/^#/, '').toLowerCase();
  if (normalizedHash === '/admin/login') {
    return 'admin-login';
  }
  if (normalizedHash === '/admin' || normalizedHash.startsWith('/admin/')) {
    return 'admin';
  }

  const normalizedPath = pathname.toLowerCase().replace(/\/+$/, '') || '/';
  if (normalizedPath === '/') {
    return 'home';
  }
  if (normalizedPath === '/admin/login') {
    return 'admin-login';
  }
  if (normalizedPath === '/admin' || normalizedPath.startsWith('/admin/')) {
    return 'admin';
  }
  // Legacy /calendar or /discover URLs redirect cleanly into Fun Zone
  if (normalizedPath === '/calendar' || normalizedPath === '/discover') {
    return 'fun-zone';
  }

  if (normalizedPath === '/posts' || normalizedPath.startsWith('/posts/')) {
    return 'post-detail';
  }
  if (normalizedPath.startsWith('/users/')) {
    return 'profile';
  }
  const matched = ROLE_ROUTES.find((r) => r.path === normalizedPath);
  return matched ? matched.section : 'not-found';
}

export function parseProfileUserIdFromLocation(
  pathname: string = window.location.pathname
): string | null {
  const match = pathname.match(/^\/users\/([^/]+)\/?$/i);
  if (match && match[1]) {
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return match[1];
    }
  }
  return null;
}

export function parsePostIdFromLocation(
  pathname: string = window.location.pathname,
  search: string = window.location.search
): string | null {
  const match = pathname.match(/^\/posts\/([^/]+)\/?$/i);
  if (match && match[1]) {
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return match[1];
    }
  }
  const params = new URLSearchParams(search);
  const queryPostId = params.get('post');
  return queryPostId && queryPostId.trim() ? queryPostId.trim() : null;
}

export function parseCommunityLocationState(
  search: string = window.location.search
): {
  chatId: string | null;
  detailId: string | null;
  segment: 'communities' | 'chats' | null;
} {
  const params = new URLSearchParams(search);
  const chatId = params.get('chat')?.trim() || null;
  const detailId = params.get('community')?.trim() || null;
  const tab = params.get('tab')?.trim().toLowerCase();
  const segment = tab === 'chats' ? 'chats' : tab === 'communities' ? 'communities' : null;
  return { chatId, detailId, segment };
}
