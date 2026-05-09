import type { Session, User } from '@supabase/supabase-js';

export const ROLES = {
  SUPER_ADMIN: 'super_admin',
  CUSTOMER: 'customer',
  MERCHANDISER: 'merchandiser',
} as const;

export type AppRole = (typeof ROLES)[keyof typeof ROLES];

export function isAppRole(value: unknown): value is AppRole {
  return (
    value === ROLES.SUPER_ADMIN ||
    value === ROLES.CUSTOMER ||
    value === ROLES.MERCHANDISER
  );
}

export function getUserRole(
  user: User | null | undefined,
): AppRole | null {
  const raw = user?.app_metadata?.role;
  return isAppRole(raw) ? raw : null;
}

/** Mobile is reserved for super_admins and merchandisers. */
export function hasMobileAccess(user: User | null | undefined): boolean {
  const role = getUserRole(user);
  return role === ROLES.SUPER_ADMIN || role === ROLES.MERCHANDISER;
}

export function sessionHasMobileAccess(
  session: Session | null | undefined,
): boolean {
  return hasMobileAccess(session?.user ?? null);
}

export const MOBILE_ACCESS_DENIED =
  'Your account is not allowed to use the mobile app. Please contact your admin.';
