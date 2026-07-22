import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { supabase } from './supabase';

/**
 * Competitor catalogue for the cigarette shelf-share screen.
 *
 * Deliberately a separate module and a separate cache file from `products.ts`.
 * These are not our SKUs: they carry no vendor account or article number, they
 * must never leak into the ordering or stock cascades, and they are refreshed
 * on a different cadence. Keeping the two catalogues apart makes that
 * structural rather than a filter someone can forget to apply.
 */
export type CompetitorProduct = {
  id: string;
  brand: string;
  article_description: string;
  measure: string | null;
  pack_size: number | null;
  active: boolean;
};

const CACHE_KEY = 'cached_competitor_products';
const CACHE_FILE = 'competitor_products_cache.json';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

// Bump when the competitor catalogue changes server-side and reps need it
// before the 24h TTL expires. 1 — 2026-07-22: initial placeholder seed.
const CACHE_VERSION = 1;

type CacheEntry = {
  timestamp: number;
  version?: number;
  data: CompetitorProduct[];
};

async function readCache(): Promise<CacheEntry | null> {
  try {
    if (Platform.OS === 'web') {
      const raw = localStorage.getItem(CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    }
    const path = FileSystem.documentDirectory + CACHE_FILE;
    const info = await FileSystem.getInfoAsync(path);
    if (!info.exists) return null;
    return JSON.parse(await FileSystem.readAsStringAsync(path));
  } catch {
    return null;
  }
}

async function writeCache(data: CompetitorProduct[]): Promise<void> {
  const entry: CacheEntry = { timestamp: Date.now(), version: CACHE_VERSION, data };
  try {
    if (Platform.OS === 'web') {
      localStorage.setItem(CACHE_KEY, JSON.stringify(entry));
      return;
    }
    await FileSystem.writeAsStringAsync(
      FileSystem.documentDirectory + CACHE_FILE,
      JSON.stringify(entry),
    );
  } catch {}
}

async function fetchAll(): Promise<CompetitorProduct[]> {
  const { data, error } = await supabase
    .from('competitor_products')
    .select('id, brand, article_description, measure, pack_size, active')
    .eq('active', true)
    .order('brand');
  if (error || !data) throw new Error(error?.message ?? 'Failed to fetch competitor products');
  return data as CompetitorProduct[];
}

export async function getCompetitorProducts(): Promise<CompetitorProduct[]> {
  const cache = await readCache();
  const fresh = cache && Date.now() - cache.timestamp < CACHE_TTL_MS;
  if (cache && fresh && cache.version === CACHE_VERSION) return cache.data;

  try {
    const data = await fetchAll();
    await writeCache(data);
    return data;
  } catch (e) {
    // Offline with a stale cache beats no catalogue at all — a rep mid-visit
    // needs to record the shelf more than they need the newest brand list.
    // Unlike getProducts this returns [] rather than throwing on a cold cache:
    // an empty competitor list degrades the screen to our-products-only, which
    // is still a usable capture, whereas throwing would block the whole step.
    if (cache) return cache.data;
    return [];
  }
}

/** Force a refetch, bypassing the cache. Mirrors refreshProducts(); throws offline. */
export async function refreshCompetitorProducts(): Promise<CompetitorProduct[]> {
  const data = await fetchAll();
  await writeCache(data);
  return data;
}

/** Brands present in the catalogue, deduped and ordered. */
export function competitorBrands(items: CompetitorProduct[]): string[] {
  return Array.from(new Set(items.map((p) => p.brand).filter(Boolean))).sort();
}

/** Descriptions for one brand. The competitor cascade is only two levels deep. */
export function competitorDescriptions(items: CompetitorProduct[], brand: string): string[] {
  if (!brand) return [];
  return Array.from(
    new Set(items.filter((p) => p.brand === brand).map((p) => p.article_description)),
  ).sort();
}

/** Exact catalogue match, or undefined when the pair isn't in the list. */
export function findCompetitorProduct(
  items: CompetitorProduct[],
  brand: string,
  description: string,
): CompetitorProduct | undefined {
  return items.find((p) => p.brand === brand && p.article_description === description);
}
