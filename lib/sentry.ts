import * as Sentry from '@sentry/react-native';
import Constants from 'expo-constants';

// Set EXPO_PUBLIC_SENTRY_DSN in .env to enable.
// Without a DSN, Sentry calls are no-ops — the app still runs normally.
const DSN = process.env.EXPO_PUBLIC_SENTRY_DSN ?? '';

let initialized = false;

export function initSentry(): void {
  if (initialized) return;
  if (!DSN) return;
  if (__DEV__) return;

  Sentry.init({
    dsn: DSN,
    release: Constants.expoConfig?.version,
    tracesSampleRate: 0.1,
    enableAutoSessionTracking: true,
  });
  initialized = true;
}

export const ErrorBoundary = Sentry.ErrorBoundary;
export { Sentry };
