import { Platform } from 'react-native';
import { supabase } from './supabase';

export type Store = {
  id: number;
  trade_channel: string;
  store_name: string;
};

const CACHE_KEY = 'cached_stores';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

type CacheEntry = {
  timestamp: number;
  data: Store[];
};

async function readCache(): Promise<CacheEntry | null> {
  try {
    if (Platform.OS === 'web') {
      const raw = localStorage.getItem(CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    }
    const FileSystem = require('expo-file-system');
    const path = FileSystem.documentDirectory + 'stores_cache.json';
    const info = await FileSystem.getInfoAsync(path);
    if (!info.exists) return null;
    const raw = await FileSystem.readAsStringAsync(path);
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function writeCache(data: Store[]): Promise<void> {
  const entry: CacheEntry = { timestamp: Date.now(), data };
  try {
    if (Platform.OS === 'web') {
      localStorage.setItem(CACHE_KEY, JSON.stringify(entry));
      return;
    }
    const FileSystem = require('expo-file-system');
    const path = FileSystem.documentDirectory + 'stores_cache.json';
    await FileSystem.writeAsStringAsync(path, JSON.stringify(entry));
  } catch {}
}

export async function getStores(): Promise<Store[]> {
  const cache = await readCache();
  if (cache && Date.now() - cache.timestamp < CACHE_TTL_MS) {
    return cache.data;
  }

  const { data, error } = await supabase
    .from('stores')
    .select('id, trade_channel, store_name')
    .order('store_name');

  if (error || !data) {
    // Fall back to stale cache if available
    if (cache) return cache.data;
    throw new Error(error?.message ?? 'Failed to fetch stores');
  }

  await writeCache(data);
  return data;
}
