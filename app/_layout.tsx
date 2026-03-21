import "../global.css";
import { useEffect } from 'react';
import { Stack, useRouter, useSegments } from 'expo-router';
import { supabase } from '../lib/supabase';
import { startQueueListener } from '../lib/offline-queue';

const SESSION_DURATION_MS = 4 * 60 * 60 * 1000; // 4 hours
const AUTHED_ROUTES = ['home', 'store', 'orders', 'competitor-activity', 'in-store-activity', 'trade-evaluation'];

export default function RootLayout() {
  const router = useRouter();
  const segments = useSegments();

  useEffect(() => {
    startQueueListener();
  }, []);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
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

        if (!AUTHED_ROUTES.includes(segments[0] as string)) router.replace('/home');
        return () => clearTimeout(timeout);
      } else {
        if (segments[0] !== undefined && segments[0] !== '(index)') {
          router.replace('/');
        }
      }
    });

    return () => subscription.unsubscribe();
  }, [segments]);

  return (
    <Stack screenOptions={{
      headerShown: false,
      animation: 'fade',
    }} />
  );
}
