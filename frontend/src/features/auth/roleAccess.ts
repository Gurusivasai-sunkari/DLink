import type { NavSection, UserRole } from '../../types';

export interface RoleRoutePolicy {
  section: NavSection;
  path: string;
  allowedRoles: UserRole[];
}

export const ROLE_ROUTES: RoleRoutePolicy[] = [
  { section: 'home', path: '/home', allowedRoles: ['student', 'admin'] },
  { section: 'communities', path: '/communities', allowedRoles: ['student', 'admin'] },
  { section: 'study-hub', path: '/study-hub', allowedRoles: ['student', 'admin'] },
  { section: 'discover', path: '/discover', allowedRoles: ['student', 'admin'] },
  { section: 'calendar', path: '/calendar', allowedRoles: ['student', 'admin'] },
  { section: 'admin', path: '/admin', allowedRoles: ['admin'] },
  { section: 'saved', path: '/saved', allowedRoles: ['student', 'admin'] },
  { section: 'profile', path: '/profile', allowedRoles: ['student', 'admin'] },
  { section: 'notifications', path: '/notifications', allowedRoles: ['student', 'admin'] },
  { section: 'search', path: '/search', allowedRoles: ['student', 'admin'] },
  { section: 'settings', path: '/settings', allowedRoles: ['student', 'admin'] },
  { section: 'access-denied', path: '/access-denied', allowedRoles: ['student', 'admin'] },
  { section: 'dev-admin', path: '/dev-admin', allowedRoles: ['student', 'admin'] },
];

/**
 * Checks whether a user role is explicitly authorized for a section.
 * Normal users default to 'student' and can never access 'admin'.
 */
export function canAccessSection(section: NavSection, role: UserRole): boolean {
  const policy = ROLE_ROUTES.find((r) => r.section === section);
  if (!policy) return false;
  return policy.allowedRoles.includes(role);
}

export function isAdminRole(role: UserRole | undefined | null): boolean {
  return role === 'admin';
}

export function getPathForSection(section: NavSection): string {
  return ROLE_ROUTES.find((r) => r.section === section)?.path ?? '/home';
}

/**
 * Resolves a browser pathname/hash into a target NavSection.
 * `/` resolves cleanly to `'home'`.
 * Any `/admin` or `/admin/*` path (or `#/admin`) resolves to `'admin'`
 * so the route guard can enforce authorization and display Access Denied.
 */
export function parseSectionFromLocation(
  pathname: string = window.location.pathname,
  hash: string = window.location.hash
): NavSection {
  const normalizedHash = hash.replace(/^#/, '').toLowerCase();
  if (normalizedHash === '/admin' || normalizedHash.startsWith('/admin/')) {
    return 'admin';
  }

  const normalizedPath = pathname.toLowerCase().replace(/\/+$/, '') || '/';
  if (normalizedPath === '/') {
    return 'home';
  }
  if (normalizedPath === '/admin' || normalizedPath.startsWith('/admin/')) {
    return 'admin';
  }

  const matched = ROLE_ROUTES.find((r) => r.path === normalizedPath);
  return matched ? matched.section : 'home';
}
