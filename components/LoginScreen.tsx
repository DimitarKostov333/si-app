import React, { useState } from 'react';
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
import { Platform } from 'react-native';
import { useRouter } from 'expo-router';
import * as LocalAuthentication from 'expo-local-authentication';
import { supabase } from '../lib/supabase';
import AnimatedButton from './AnimatedButton';

export default function LoginScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  const handleLogin = async () => {
    if (!email || !password) return;
    setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setLoading(false);
    if (error) {
      Alert.alert('Error', error.message);
    } else {
      // Enable biometric for future logins
      const hasHardware = await LocalAuthentication.hasHardwareAsync();
      const isEnrolled = await LocalAuthentication.isEnrolledAsync();
      if (hasHardware && isEnrolled) {
        if (Platform.OS === 'web') {
          localStorage.setItem('biometric_enabled', 'true');
        } else {
          const SecureStore = require('expo-secure-store');
          await SecureStore.setItemAsync('biometric_enabled', 'true');
        }
      }
      router.replace('/home');
    }
  };

  const isDisabled = !email || !password || loading;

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
          isDisabled ? 'bg-blue-800/50' : 'bg-blue-600'
        }`}
        onPress={handleLogin}
        disabled={isDisabled}
      >
        {loading ? (
          <ActivityIndicator color="#fff" size="small" />
        ) : (
          <Text className="text-white text-sm font-semibold">Sign In</Text>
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
