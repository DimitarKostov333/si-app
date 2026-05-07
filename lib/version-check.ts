import Constants from 'expo-constants';
import { Platform } from 'react-native';

// Expected JSON shape at VERSION_URL (all fields optional):
// {
//   "minimum": "1.4.0",   // below this, app is hard-blocked
//   "latest":  "1.5.0",   // below this, soft prompt is shown
//   "android": "https://...",  // download URL surfaced on Android
//   "ios":     "https://..."   // download URL surfaced on iOS
// }
const VERSION_URL = 'https://stratetigicbw.com/version.json';
const TIMEOUT_MS = 5000;

export type VersionStatus =
  | { state: 'ok' }
  | { state: 'soft'; latest: string; downloadUrl: string | null }
  | { state: 'force'; minimum: string; downloadUrl: string | null };

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((p) => parseInt(p, 10) || 0);
  const pb = b.split('.').map((p) => parseInt(p, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const ai = pa[i] ?? 0;
    const bi = pb[i] ?? 0;
    if (ai < bi) return -1;
    if (ai > bi) return 1;
  }
  return 0;
}

export async function checkVersion(): Promise<VersionStatus> {
  if (__DEV__) return { state: 'ok' };

  const current = Constants.expoConfig?.version ?? '0.0.0';

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    const response = await fetch(VERSION_URL, {
      cache: 'no-store',
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!response.ok) return { state: 'ok' };

    const data: {
      minimum?: string;
      latest?: string;
      android?: string;
      ios?: string;
    } = await response.json();

    const downloadUrl =
      Platform.OS === 'ios' ? data.ios ?? null : data.android ?? null;

    if (data.minimum && compareVersions(current, data.minimum) < 0) {
      return { state: 'force', minimum: data.minimum, downloadUrl };
    }
    if (data.latest && compareVersions(current, data.latest) < 0) {
      return { state: 'soft', latest: data.latest, downloadUrl };
    }
    return { state: 'ok' };
  } catch {
    return { state: 'ok' };
  }
}
