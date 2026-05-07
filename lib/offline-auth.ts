import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import { supabase } from './supabase';

const EMAIL_KEY = 'offline_email';
const HASH_KEY = 'offline_password_hash';
const SALT_KEY = 'offline_password_salt';
const SESSION_KEY = 'offline_session';

const isWeb = Platform.OS === 'web';

async function getItem(key: string): Promise<string | null> {
  if (isWeb) return localStorage.getItem(key);
  return SecureStore.getItemAsync(key);
}

async function setItem(key: string, value: string): Promise<void> {
  if (isWeb) {
    localStorage.setItem(key, value);
    return;
  }
  await SecureStore.setItemAsync(key, value);
}

async function delItem(key: string): Promise<void> {
  if (isWeb) {
    localStorage.removeItem(key);
    return;
  }
  await SecureStore.deleteItemAsync(key);
}

async function generateSalt(): Promise<string> {
  const bytes = await Crypto.getRandomBytesAsync(16);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hashPassword(password: string, salt: string): Promise<string> {
  return Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    `${salt}:${password}`,
    { encoding: Crypto.CryptoEncoding.HEX }
  );
}

export async function cacheCredentials(email: string, password: string): Promise<void> {
  let salt = await getItem(SALT_KEY);
  if (!salt) {
    salt = await generateSalt();
    await setItem(SALT_KEY, salt);
  }
  const hash = await hashPassword(password, salt);
  await setItem(EMAIL_KEY, email.trim().toLowerCase());
  await setItem(HASH_KEY, hash);
}

export type CachedSession = {
  access_token: string;
  refresh_token: string;
  expires_at: number | null;
  user_id: string | null;
  user_email: string | null;
};

export async function cacheSession(session: {
  access_token: string;
  refresh_token: string;
  expires_at?: number | null;
  user?: { id: string; email?: string | null } | null;
} | null): Promise<void> {
  if (!session) return;
  const minimal: CachedSession = {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: session.expires_at ?? null,
    user_id: session.user?.id ?? null,
    user_email: session.user?.email ?? null,
  };
  await setItem(SESSION_KEY, JSON.stringify(minimal));
}

export async function getCachedSession(): Promise<CachedSession | null> {
  const raw = await getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as CachedSession;
  } catch {
    return null;
  }
}

export async function clearCachedCredentials(): Promise<void> {
  await delItem(EMAIL_KEY);
  await delItem(HASH_KEY);
  await delItem(SALT_KEY);
  await delItem(SESSION_KEY);
}

export async function hasCachedCredentials(): Promise<boolean> {
  const email = await getItem(EMAIL_KEY);
  return Boolean(email);
}

export async function getCachedEmail(): Promise<string | null> {
  return getItem(EMAIL_KEY);
}

export async function verifyOfflineCredentials(email: string, password: string): Promise<boolean> {
  const cachedEmail = await getItem(EMAIL_KEY);
  const cachedHash = await getItem(HASH_KEY);
  const salt = await getItem(SALT_KEY);
  if (!cachedEmail || !cachedHash || !salt) return false;
  if (cachedEmail !== email.trim().toLowerCase()) return false;
  const hash = await hashPassword(password, salt);
  return hash === cachedHash;
}

export async function restoreCachedSession(): Promise<boolean> {
  const cached = await getCachedSession();
  if (!cached) return false;

  // Try to set the Supabase session — even when offline this populates local state
  // so subsequent getSession() calls return a usable user. setSession will attempt
  // to refresh if the token is near expiry; we tolerate a refresh failure here.
  try {
    await supabase.auth.setSession({
      access_token: cached.access_token,
      refresh_token: cached.refresh_token,
    });
  } catch {
    // ignore — fall through to verify state
  }

  const { data } = await supabase.auth.getSession();
  return Boolean(data.session);
}

// Test-only export
export const __test = { hashPassword, generateSalt };
