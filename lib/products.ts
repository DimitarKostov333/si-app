import { Platform } from 'react-native';
import { supabase } from './supabase';

export type Product = {
  id: string;
  vendor_account: string;
  brand: string;
  pnp_article_no: string;
  supplier_product_code: string;
  type: string;
  article_description: string;
  measure: string;
  pack_size: number;
  source_sheet: string;
};

const CACHE_KEY = 'cached_products';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

type CacheEntry = {
  timestamp: number;
  data: Product[];
};

async function readCache(): Promise<CacheEntry | null> {
  try {
    if (Platform.OS === 'web') {
      const raw = localStorage.getItem(CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    }
    const FileSystem = require('expo-file-system');
    const path = FileSystem.documentDirectory + 'products_cache.json';
    const info = await FileSystem.getInfoAsync(path);
    if (!info.exists) return null;
    const raw = await FileSystem.readAsStringAsync(path);
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function writeCache(data: Product[]): Promise<void> {
  const entry: CacheEntry = { timestamp: Date.now(), data };
  try {
    if (Platform.OS === 'web') {
      localStorage.setItem(CACHE_KEY, JSON.stringify(entry));
      return;
    }
    const FileSystem = require('expo-file-system');
    const path = FileSystem.documentDirectory + 'products_cache.json';
    await FileSystem.writeAsStringAsync(path, JSON.stringify(entry));
  } catch {}
}

export async function getProducts(): Promise<Product[]> {
  const cache = await readCache();
  if (cache && Date.now() - cache.timestamp < CACHE_TTL_MS) {
    return cache.data;
  }

  const { data, error } = await supabase
    .from('products')
    .select('*')
    .order('brand');

  if (error || !data) {
    if (cache) return cache.data;
    throw new Error(error?.message ?? 'Failed to fetch products');
  }

  await writeCache(data);
  return data;
}
