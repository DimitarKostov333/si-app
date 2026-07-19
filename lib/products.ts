import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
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

/** Tier recorded on each row in `product_barcodes`. */
export type BarcodeKind = 'unit' | 'pack' | 'case';

/** The Unit toggle on the capture screens. */
export type CaptureUnit = 'shrinks' | 'cases';

/**
 * Which Unit a scanned barcode implies.
 *
 * The barcode tells us what the rep physically scanned, so it should drive the
 * Unit toggle — otherwise scanning a carton and typing "5" silently records 5
 * shrinks instead of 5 cartons.
 *
 * `case` is the outer tier (for the cigarette SKUs, a carton of 10 packets).
 * `pack` is a shrink-wrapped multipack, which is what "shrinks" means here.
 * `unit` is a single item; there is no single-item option on the toggle, so it
 * falls back to the screen's default of shrinks.
 */
export function unitForBarcodeKind(kind: BarcodeKind | string | null | undefined): CaptureUnit {
  return kind === 'case' ? 'cases' : 'shrinks';
}

const CACHE_KEY = 'cached_products';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

// Bump whenever the catalogue changes server-side and reps need it before the
// 24h TTL would expire on its own. A cache written under a different version
// (or an older build, which wrote none) is treated as a miss, so the first
// launch after upgrading refetches instead of serving a stale catalogue.
//
// 2 — 2026-07-19: 14 cigarette SKUs imported from PRODUCTBARCODES.csv.
const CACHE_VERSION = 2;

type CacheEntry = {
  timestamp: number;
  version?: number;
  data: Product[];
};

async function readCache(): Promise<CacheEntry | null> {
  try {
    if (Platform.OS === 'web') {
      const raw = localStorage.getItem(CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    }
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
  const entry: CacheEntry = { timestamp: Date.now(), version: CACHE_VERSION, data };
  try {
    if (Platform.OS === 'web') {
      localStorage.setItem(CACHE_KEY, JSON.stringify(entry));
      return;
    }
    const path = FileSystem.documentDirectory + 'products_cache.json';
    await FileSystem.writeAsStringAsync(path, JSON.stringify(entry));
  } catch {}
}

export async function getProducts(): Promise<Product[]> {
  const cache = await readCache();
  const fresh = cache && Date.now() - cache.timestamp < CACHE_TTL_MS;
  if (cache && fresh && cache.version === CACHE_VERSION) {
    return cache.data;
  }

  const { data, error } = await supabase
    .from('products')
    .select('*')
    .order('brand');

  if (error || !data) {
    // Offline with a stale or wrong-version cache is still better than
    // nothing — a rep mid-visit needs the catalogue more than it needs to be
    // current. The refetch will land on the next launch with signal.
    if (cache) return cache.data;
    throw new Error(error?.message ?? 'Failed to fetch products');
  }

  await writeCache(data);
  return data;
}

/**
 * Force a catalogue refetch, bypassing the cache entirely.
 *
 * Used by the barcode scanner as a self-heal: `product_barcodes` is queried
 * live, so a scan can resolve to a product_id that the cached catalogue has
 * never heard of (any SKU added server-side since the cache was written).
 * Rather than telling the rep "No match" for a product that demonstrably
 * exists, refetch and retry.
 *
 * Throws if offline — callers should fall back to the cached list.
 */
export async function refreshProducts(): Promise<Product[]> {
  const { data, error } = await supabase
    .from('products')
    .select('*')
    .order('brand');

  if (error || !data) {
    throw new Error(error?.message ?? 'Failed to refresh products');
  }

  await writeCache(data);
  return data;
}
