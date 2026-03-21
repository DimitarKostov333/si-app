import "../global.css";
import { useEffect, useState, useRef } from 'react';
import { Stack, useRouter, useSegments } from 'expo-router';
import { Platform } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import { supabase } from '../lib/supabase';
import { startQueueListener } from '../lib/offline-queue';

const SESSION_DURATION_MS = 4 * 60 * 60 * 1000; // 4 hours
const AUTHED_ROUTES = ['home', 'store', 'orders', 'competitor-activity', 'in-store-activity', 'trade-evaluation'];
const BIOMETRIC_KEY = 'biometric_enabled';

async function isBiometricEnabled(): Promise<boolean> {
  if (Platform.OS === 'web') {
    return localStorage.getItem(BIOMETRIC_KEY) === 'true';
  }
  const SecureStore = require('expo-secure-store');
  const val = await SecureStore.getItemAsync(BIOMETRIC_KEY);
  return val === 'true';
}

async function setBiometricEnabled(): Promise<void> {
  if (Platform.OS === 'web') {
    localStorage.setItem(BIOMETRIC_KEY, 'true');
    return;
  }
  const SecureStore = require('expo-secure-store');
  await SecureStore.setItemAsync(BIOMETRIC_KEY, 'true');
}

export default function RootLayout() {
  const router = useRouter();
  const segments = useSegments();
  const [biometricVerified, setBiometricVerified] = useState(false);
  const biometricChecked = useRef(false);

  useEffect(() => {
    startQueueListener();
  }, []);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (_event, session) => {
      if (session) {
        const signedInAt = new Date(session.user.last_sign_in_at ?? 0).getTime();
        const elapsed = Date.now() - signedInAt;
        if (elapsed >= SESSION_DURATION_MS) {
          supabase.auth.signOut();
          return;
        }
        const timeout = setTimeout(() => {
          supabase.auth.signOut();
        }, SESSION_DURATION_MS - elapsed);

        // Check if biometric verification is needed
        if (!biometricChecked.current) {
          biometricChecked.current = true;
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
            // No biometric — first login or not available
            setBiometricVerified(true);
            if (hasHardware && isEnrolled) {
              await setBiometricEnabled();
            }
            if (!AUTHED_ROUTES.includes(segments[0] as string)) router.replace('/home');
          }
        } else if (biometricVerified) {
          if (!AUTHED_ROUTES.includes(segments[0] as string)) router.replace('/home');
        }

        return () => clearTimeout(timeout);
      } else {
        biometricChecked.current = false;
        setBiometricVerified(false);
        if (segments[0] !== undefined && segments[0] !== '(index)') {
          router.replace('/');
        }
      }
    });

    return () => subscription.unsubscribe();
  }, [segments, biometricVerified]);

  return (
    <Stack screenOptions={{
      headerShown: false,
      animation: 'fade',
    }} />
  );
}
