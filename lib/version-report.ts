import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { supabase } from './supabase';

/**
 * Report the running mobile app version to Supabase, stored in the user's
 * `user_metadata`. Only writes when the value differs (or is missing) so
 * we don't hammer auth on every launch.
 *
 * Best-effort: failures are swallowed so they never block app startup.
 */
export async function reportAppVersion(): Promise<void> {
  try {
    const current = Constants.expoConfig?.version ?? null;
    if (!current) return;

    const { data } = await supabase.auth.getUser();
    const meta = data.user?.user_metadata ?? {};
    const storedVersion = meta.app_version as string | undefined;
    const storedPlatform = meta.app_platform as string | undefined;

    if (storedVersion === current && storedPlatform === Platform.OS) return;

    await supabase.auth.updateUser({
      data: {
        app_version: current,
        app_platform: Platform.OS,
        app_version_seen_at: new Date().toISOString(),
      },
    });
  } catch {
    // intentionally swallowed
  }
}
