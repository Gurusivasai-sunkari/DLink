/**
 * Single authoritative frontend contract for manual college email onboarding validation.
 * Matches backend/app/core/config.py `allowed_email_domain` (default: "srmap.edu.in").
 *
 * Policy note: College email is manually entered profile information only — NO OTP
 * or mailbox ownership verification is performed. Personal Google accounts remain
 * supported independently for primary authentication.
 */
export const COLLEGE_EMAIL_DOMAIN = 'srmap.edu.in';

const COLLEGE_EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[^\s@.]{2,}$/;

export function normalizeCollegeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidCollegeEmailFormat(value: string): boolean {
  const normalized = normalizeCollegeEmail(value);
  return normalized.length > 0 && normalized.length <= 254 && COLLEGE_EMAIL_RE.test(normalized);
}

export function isValidCollegeEmailDomain(value: string): boolean {
  const normalized = normalizeCollegeEmail(value);
  if (!isValidCollegeEmailFormat(normalized)) return false;
  const parts = normalized.split('@');
  return parts.length === 2 && parts[1] === COLLEGE_EMAIL_DOMAIN;
}
