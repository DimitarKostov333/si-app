import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Alert,
} from 'react-native';
import { useRouter } from 'expo-router';
import NetInfo from '@react-native-community/netinfo';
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
import AnimatedButton from './AnimatedButton';

export default function LoginScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [hasCached, setHasCached] = useState(false);
  const router = useRouter();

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
      email,
      password,
    });
    if (error) {
      Alert.alert('Error', error.message);
      return false;
    }
    // Reject anyone whose role does not allow the mobile app. Sign them out,
    // do not cache their credentials, do not cache their session — they
    // should not be able to come back via offline mode either.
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
    const ok = await verifyOfflineCredentials(email, password);
    if (!ok) {
      Alert.alert(
        'Offline sign-in failed',
        hasCached
          ? 'Email or password does not match cached credentials.'
          : 'You must sign in online at least once before using offline mode.'
      );
      return false;
    }
    const restored = await restoreCachedSession();
    if (!restored) {
      Alert.alert(
        'Offline sign-in failed',
        'No saved session is available. Connect to the internet to sign in.'
      );
      return false;
    }
    // Pull the restored session and re-verify the role; revokes for
    // demoted accounts also require online to refresh.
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
    if (!email || !password) return;
    setLoading(true);
    const ok = isOnline ? await onlineLogin() : await offlineLogin();
    setLoading(false);
    if (ok) router.replace('/home');
  };

  const isDisabled = !email || !password || loading;
  const offlineButFirstTime = !isOnline && !hasCached;

  return (
    <KeyboardAvoidingView
      className="flex-1 bg-gray-900 justify-center px-8"
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <View className="mb-10">
        <Text className="text-blue-400 text-xs tracking-[4px] font-light">SALES</Text>
        <Text className="text-white text-3xl font-bold tracking-widest">INNOVATIONS</Text>
      </View>
      <Text className="text-gray-400 text-sm mb-6">Sign in to your account</Text>

      {!isOnline && (
        <View className="bg-amber-600/20 border border-amber-600/40 rounded-lg px-3 py-2 mb-4">
          <Text className="text-amber-300 text-xs">
            {hasCached
              ? 'Offline mode — using cached credentials.'
              : 'No internet connection. You must be online for first sign-in.'}
          </Text>
        </View>
      )}

      <Text className="text-gray-400 text-xs mb-1.5 ml-1">Email</Text>
      <TextInput
        className="bg-gray-800 border border-gray-700 rounded-lg h-12 px-4 text-white text-sm mb-5"
        placeholder="you@company.com"
        placeholderTextColor="#6b7280"
        value={email}
        onChangeText={setEmail}
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
      />

      <Text className="text-gray-400 text-xs mb-1.5 ml-1">Password</Text>
      <TextInput
        className="bg-gray-800 border border-gray-700 rounded-lg h-12 px-4 text-white text-sm mb-6"
        placeholder="••••••••"
        placeholderTextColor="#6b7280"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
      />

      <AnimatedButton
        className={`h-12 rounded-lg items-center justify-center ${
          isDisabled || offlineButFirstTime ? 'bg-blue-800/50' : 'bg-blue-600'
        }`}
        onPress={handleLogin}
        disabled={isDisabled || offlineButFirstTime}
      >
        {loading ? (
          <ActivityIndicator color="#fff" size="small" />
        ) : (
          <Text className="text-white text-sm font-semibold">
            {isOnline ? 'Sign In' : 'Sign In (offline)'}
          </Text>
        )}
      </AnimatedButton>

      <View className="flex-row justify-center mt-8">
        <Text className="text-gray-500 text-xs">Don't have an account? </Text>
        <TouchableOpacity>
          <Text className="text-blue-400 text-xs">Contact your admin</Text>
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}
