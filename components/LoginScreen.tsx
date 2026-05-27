import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  Alert,
  ScrollView,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import NetInfo from '@react-native-community/netinfo';
import Constants from 'expo-constants';
import { supabase } from '../lib/supabase';
import {
  cacheCredentials,
  cacheSession,
  clearCachedCredentials,
  getCachedEmail,
  hasCachedCredentials,
  restoreCachedSession,
  verifyOfflineCredentials,
} from '../lib/offline-auth';
import {
  MOBILE_ACCESS_DENIED,
  sessionHasMobileAccess,
} from '../lib/roles';
import { hasCompletedOnboarding } from '../lib/onboarding';
import { T, alpha } from '../lib/tokens';
import {
  EMAIL_MAX,
  PASSWORD_MAX,
  isValidEmail,
  normalizeEmail,
} from '../lib/validation';
import BrandMark from './rep/BrandMark';
import GradientButton from './rep/GradientButton';

export default function LoginScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [hasCached, setHasCached] = useState(false);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const passwordRef = useRef<TextInput>(null);
  const version = Constants.expoConfig?.version ?? null;

  useEffect(() => {
    NetInfo.fetch().then((state) => setIsOnline(!!state.isConnected));
    const unsub = NetInfo.addEventListener((state) => {
      setIsOnline(!!state.isConnected);
    });
    hasCachedCredentials().then(setHasCached);
    getCachedEmail().then((e) => {
      if (e) setEmail((cur) => cur || e);
    });
    return unsub;
  }, []);

  const onlineLogin = async () => {
    const { data: signedIn, error } = await supabase.auth.signInWithPassword({
      email: normalizeEmail(email),
      password,
    });
    if (error) {
      Alert.alert('Error', error.message);
      return false;
    }
    if (!sessionHasMobileAccess(signedIn.session)) {
      await supabase.auth.signOut();
      await clearCachedCredentials();
      Alert.alert('Access denied', MOBILE_ACCESS_DENIED);
      return false;
    }
    await cacheCredentials(email, password);
    const { data } = await supabase.auth.getSession();
    if (data.session) await cacheSession(data.session);
    return true;
  };

  const offlineLogin = async () => {
    const ok = await verifyOfflineCredentials(normalizeEmail(email), password);
    if (!ok) {
      Alert.alert(
        'Offline sign-in failed',
        hasCached
          ? 'Email or password does not match cached credentials.'
          : 'You must sign in online at least once before using offline mode.',
      );
      return false;
    }
    const restored = await restoreCachedSession();
    if (!restored) {
      Alert.alert(
        'Offline sign-in failed',
        'No saved session is available. Connect to the internet to sign in.',
      );
      return false;
    }
    const { data } = await supabase.auth.getSession();
    if (!sessionHasMobileAccess(data.session)) {
      await supabase.auth.signOut();
      await clearCachedCredentials();
      Alert.alert('Access denied', MOBILE_ACCESS_DENIED);
      return false;
    }
    return true;
  };

  const handleLogin = async () => {
    if (!email || !password || loading) return;
    if (!isValidEmail(email)) {
      Alert.alert('Invalid email', 'Enter a valid work email address.');
      return;
    }
    setLoading(true);
    const ok = isOnline ? await onlineLogin() : await offlineLogin();
    setLoading(false);
    if (ok) {
      const onboarded = await hasCompletedOnboarding();
      router.replace(onboarded ? '/home' : '/onboarding/welcome');
    }
  };

  const isDisabled = !email || !password || loading;
  const offlineButFirstTime = !isOnline && !hasCached;

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={{ flex: 1, backgroundColor: T.bg }}
    >
      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          paddingHorizontal: 24,
          paddingTop: 24 + insets.top,
          paddingBottom: 24 + insets.bottom,
          justifyContent: 'space-between',
        }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Connection chip */}
        <View style={{ alignItems: 'center' }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              backgroundColor: isOnline ? alpha(T.lime, 0.15) : alpha(T.gold, 0.18),
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: 999,
            }}
          >
            <View
              style={{
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: isOnline ? T.lime : T.gold,
              }}
            />
            <Text style={{ color: isOnline ? T.lime : T.gold, fontSize: 10.5, fontWeight: '700', letterSpacing: 0.4 }}>
              {isOnline ? 'ONLINE' : 'OFFLINE'}
            </Text>
          </View>
        </View>

        {/* Brand block */}
        <View style={{ alignItems: 'center', gap: 14, marginTop: 28 }}>
          <BrandMark size={88} />
          <Text style={{ fontSize: 26, fontWeight: '700', color: T.ink, letterSpacing: -0.6, marginTop: 6, textAlign: 'center' }}>
            Sales Innovations<Text style={{ color: T.orange }}>.</Text> App
          </Text>
          <Text style={{ fontSize: 14, color: T.dim, textAlign: 'center', maxWidth: 280 }}>
            Field rep app · clock in, audit, ship.
          </Text>
        </View>

        {/* Form */}
        <View style={{ gap: 12, marginTop: 32 }}>
          {!isOnline && (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: 10,
                backgroundColor: alpha(T.gold, 0.12),
                borderColor: alpha(T.gold, 0.4),
                borderWidth: 1,
                borderRadius: 12,
                paddingHorizontal: 12,
                paddingVertical: 10,
              }}
            >
              <Text style={{ color: T.gold, fontSize: 13 }}>!</Text>
              <Text style={{ color: T.gold, fontSize: 12, flex: 1, lineHeight: 16 }}>
                {hasCached
                  ? 'Offline mode — using cached credentials.'
                  : 'No internet. Sign in online once first.'}
              </Text>
            </View>
          )}

          <View>
            <Text style={{ fontSize: 11, color: T.dim, textTransform: 'uppercase', letterSpacing: 0.6, fontWeight: '600', marginBottom: 8, paddingLeft: 4 }}>
              Work email
            </Text>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                backgroundColor: T.card2,
                borderRadius: 14,
                paddingHorizontal: 14,
                paddingVertical: 14,
                borderWidth: 1,
                borderColor: T.line,
              }}
            >
              <Text style={{ color: T.dimmer, fontSize: 16, fontWeight: '600' }}>@</Text>
              <TextInput
                style={{ flex: 1, color: T.ink, fontSize: 15, padding: 0 }}
                placeholder="you@company.com"
                placeholderTextColor={T.dimmer}
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={EMAIL_MAX}
                returnKeyType="next"
                onSubmitEditing={() => passwordRef.current?.focus()}
                blurOnSubmit={false}
              />
            </View>
          </View>

          <View>
            <Text style={{ fontSize: 11, color: T.dim, textTransform: 'uppercase', letterSpacing: 0.6, fontWeight: '600', marginBottom: 8, paddingLeft: 4 }}>
              Password
            </Text>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                backgroundColor: T.card2,
                borderRadius: 14,
                paddingHorizontal: 14,
                paddingVertical: 14,
                borderWidth: 1,
                borderColor: T.line,
              }}
            >
              <Text style={{ color: T.dimmer, fontSize: 16 }}>🔒</Text>
              <TextInput
                ref={passwordRef}
                style={{ flex: 1, color: T.ink, fontSize: 15, padding: 0 }}
                placeholder="••••••••"
                placeholderTextColor={T.dimmer}
                value={password}
                onChangeText={setPassword}
                secureTextEntry={!showPassword}
                maxLength={PASSWORD_MAX}
                returnKeyType="go"
                onSubmitEditing={handleLogin}
              />
              <TouchableOpacity onPress={() => setShowPassword((v) => !v)} hitSlop={8}>
                <Text style={{ fontSize: 11, color: T.orange, fontWeight: '700', letterSpacing: 0.5 }}>
                  {showPassword ? 'HIDE' : 'SHOW'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={{ marginTop: 10 }}>
            <GradientButton
              label={loading ? 'Signing in…' : isOnline ? 'Sign in →' : 'Sign in (offline) →'}
              loading={loading}
              disabled={isDisabled || offlineButFirstTime}
              onPress={handleLogin}
            />
          </View>
        </View>

        {/* Footer */}
        <View style={{ alignItems: 'center', gap: 6, marginTop: 24 }}>
          <Text style={{ fontSize: 13, color: T.dim, textAlign: 'center' }}>
            Don't have an account?{' '}
            <Text style={{ color: T.orange, fontWeight: '600' }}>Contact your admin</Text>
          </Text>
          {version && (
            <Text style={{ fontSize: 11, color: T.dimmer, letterSpacing: 0.4 }}>v{version}</Text>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
