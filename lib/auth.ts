import { supabase } from './supabase';

// Read the locally-cached session WITHOUT a network round-trip.
//
// supabase.auth.getUser() hits /auth/v1/user to validate the JWT, which
// fails offline ("Not authenticated"). For our offline-first flows
// (clock-in, audit-start, capture screens) we only need the user id —
// that's already in the session cached by ExpoSecureStoreAdapter, so
// getSession() suffices and never blocks on the network.
export async function getCurrentUser(): Promise<{ id: string; email?: string | null } | null> {
  const { data: { session } } = await supabase.auth.getSession();
  return session?.user ?? null;
}

export async function requireCurrentUserId(): Promise<string> {
  const u = await getCurrentUser();
  if (!u) throw new Error('Not authenticated');
  return u.id;
}
