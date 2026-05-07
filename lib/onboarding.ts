import { Platform } from 'react-native';

const ONBOARDING_KEY = 'onboarding_complete';
const BIOMETRIC_KEY = 'biometric_enabled';

async function readKey(key: string): Promise<string | null> {
  if (Platform.OS === 'web') return localStorage.getItem(key);
  const SecureStore = require('expo-secure-store');
  return SecureStore.getItemAsync(key);
}

async function writeKey(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    localStorage.setItem(key, value);
    return;
  }
  const SecureStore = require('expo-secure-store');
  await SecureStore.setItemAsync(key, value);
}

export async function hasCompletedOnboarding(): Promise<boolean> {
  return (await readKey(ONBOARDING_KEY)) === 'true';
}

export async function markOnboardingComplete(): Promise<void> {
  await writeKey(ONBOARDING_KEY, 'true');
}

export async function setBiometricEnabled(enabled: boolean): Promise<void> {
  await writeKey(BIOMETRIC_KEY, enabled ? 'true' : 'false');
}
