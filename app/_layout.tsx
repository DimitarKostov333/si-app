import "../global.css";
import { useEffect, useState, useRef } from 'react';
import { Stack, useRouter, useSegments } from 'expo-router';
import { Alert, AppState, Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as LocalAuthentication from 'expo-local-authentication';
import { supabase } from '../lib/supabase';
import { startQueueListener, scheduleFlush } from '../lib/offline-queue';
import { initSentry, ErrorBoundary } from '../lib/sentry';
import { cacheSession } from '../lib/offline-auth';
import { reportAppVersion } from '../lib/version-report';
import { recordAppLogin, recordAppLogout } from '../lib/app-events';
import { sessionHasMobileAccess, MOBILE_ACCESS_DENIED } from '../lib/roles';
import { hasCompletedOnboarding } from '../lib/onboarding';
import UpdateGate from '../components/UpdateGate';
import UploadIndicator from '../components/UploadIndicator';

initSentry();

const SESSION_DURATION_MS = 4 * 60 * 60 * 1000; // 4 hours
const AUTHED_ROUTES = ['home', 'store', 'stock-on-hand', 'cigarettes', 'competitor-activity', 'in-store-activity', 'trade-evaluation', 'audit-summary', 'onboarding'];
const BIOMETRIC_KEY = 'biometric_enabled';

async function isBiometricEnabled(): Promise<boolean> {
  if (Platform.OS === 'web') {
    return localStorage.getItem(BIOMETRIC_KEY) === 'true';
  }
  const SecureStore = require('expo-secure-store');
  const val = await SecureStore.getItemAsync(BIOMETRIC_KEY);
  return val === 'true';
}

export default function RootLayout() {
  const router = useRouter();
  const segments = useSegments();
  const [biometricVerified, setBiometricVerified] = useState(false);
  const biometricChecked = useRef(false);
  const lastUserIdRef = useRef<string | null>(null);
  const sessionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    startQueueListener();
    // Paced, not immediate: an offline app that the rep foregrounds a few times
    // would otherwise burn an attempt per resume and poison-pill the queue.
    // Explicit syncs (the sync chip, post-capture drains) still call
    // flushQueue() directly.
    scheduleFlush('app.launch');

    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') scheduleFlush('app.foreground');
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (_event, session) => {
      if (_event === 'SIGNED_IN' && session?.user?.id) {
        recordAppLogin(session.user.id).catch(() => {});
        lastUserIdRef.current = session.user.id;
      } else if (_event === 'SIGNED_OUT') {
        if (lastUserIdRef.current) {
          recordAppLogout(lastUserIdRef.current).catch(() => {});
        }
        lastUserIdRef.current = null;
      } else if (session?.user?.id) {
        lastUserIdRef.current = session.user.id;
      }

      // Defence-in-depth: if a session arrives (initial restore, refresh, etc.)
      // belonging to an account that is no longer allowed in the mobile app,
      // sign them straight out so they cannot reach an authed route.
      if (session && !sessionHasMobileAccess(session)) {
        try {
          await supabase.auth.signOut();
        } catch {
          // ignore — local-only signOut still clears the in-memory session
        }
        Alert.alert('Access denied', MOBILE_ACCESS_DENIED);
        return;
      }

      if (session) {
        cacheSession(session).catch(() => {});
        reportAppVersion().catch(() => {});
        const signedInAt = new Date(session.user.last_sign_in_at ?? 0).getTime();
        const elapsed = Date.now() - signedInAt;
        if (elapsed >= SESSION_DURATION_MS) {
          supabase.auth.signOut();
          return;
        }
        if (sessionTimerRef.current) clearTimeout(sessionTimerRef.current);
        sessionTimerRef.current = setTimeout(() => {
          supabase.auth.signOut();
        }, SESSION_DURATION_MS - elapsed);

        // Check if biometric verification is needed
        if (!biometricChecked.current) {
          biometricChecked.current = true;
          const onboarded = await hasCompletedOnboarding();
          if (!onboarded) {
            setBiometricVerified(true);
            if (segments[0] !== 'onboarding') router.replace('/onboarding/welcome');
            return;
          }
          const enabled = await isBiometricEnabled();
          const hasHardware = await LocalAuthentication.hasHardwareAsync();
          const isEnrolled = await LocalAuthentication.isEnrolledAsync();

          if (enabled && hasHardware && isEnrolled) {
            const result = await LocalAuthentication.authenticateAsync({
              promptMessage: 'Verify your identity',
              fallbackLabel: 'Use password',
              disableDeviceFallback: false,
            });

            if (result.success) {
              setBiometricVerified(true);
              if (!AUTHED_ROUTES.includes(segments[0] as string)) router.replace('/home');
            } else {
              supabase.auth.signOut();
            }
          } else {
            setBiometricVerified(true);
            if (!AUTHED_ROUTES.includes(segments[0] as string)) router.replace('/home');
          }
        } else if (biometricVerified) {
          if (!AUTHED_ROUTES.includes(segments[0] as string)) router.replace('/home');
        }
      } else {
        if (sessionTimerRef.current) {
          clearTimeout(sessionTimerRef.current);
          sessionTimerRef.current = null;
        }
        biometricChecked.current = false;
        setBiometricVerified(false);
        if (segments[0] !== undefined && segments[0] !== '(index)') {
          router.replace('/');
        }
      }
    });

    return () => {
      subscription.unsubscribe();
      if (sessionTimerRef.current) {
        clearTimeout(sessionTimerRef.current);
        sessionTimerRef.current = null;
      }
    };
  }, [segments, biometricVerified]);

  return (
    <ErrorBoundary>
      <SafeAreaProvider>
        <UpdateGate>
          <View style={{ flex: 1 }}>
            <Stack screenOptions={{
              headerShown: false,
              animation: 'fade',
            }} />
            <UploadIndicator />
          </View>
        </UpdateGate>
      </SafeAreaProvider>
    </ErrorBoundary>
  );
}
