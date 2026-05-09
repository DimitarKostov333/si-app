import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { supabase } from './supabase';

/**
 * Insert an app-level event into public.app_events. Best-effort: failures
 * are swallowed because we never want telemetry to break the user flow.
 */
async function recordAppEvent(
  kind: 'app_login' | 'app_logout',
  userId: string,
): Promise<void> {
  try {
    await supabase.from('app_events').insert({
      user_id: userId,
      kind,
      platform: Platform.OS,
      app_version: Constants.expoConfig?.version ?? null,
    });
  } catch {
    // intentionally swallowed
  }
}

export function recordAppLogin(userId: string): Promise<void> {
  return recordAppEvent('app_login', userId);
}

export function recordAppLogout(userId: string): Promise<void> {
  return recordAppEvent('app_logout', userId);
}
