jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
}));

const mockOrder = jest.fn();
jest.mock('../lib/supabase', () => ({
  supabase: {
    from: jest.fn(() => ({
      select: jest.fn(() => ({ order: mockOrder })),
    })),
  },
}));

const memoryStore: Record<string, string> = {};
(globalThis as any).localStorage = {
  getItem: (k: string) => memoryStore[k] ?? null,
  setItem: (k: string, v: string) => {
    memoryStore[k] = v;
  },
  removeItem: (k: string) => {
    delete memoryStore[k];
  },
  clear: () => {
    for (const k of Object.keys(memoryStore)) delete memoryStore[k];
  },
};

import { getProducts, refreshProducts, unitForBarcodeKind } from '../lib/products';

const CACHE_KEY = 'cached_products';
const SERVER: any[] = [{ id: 'p1', brand: 'KALAHARI' }, { id: 'p2', brand: 'EAGLE' }];

/** Seed a cache entry as if an earlier build had written it. */
function seedCache(entry: Record<string, unknown>) {
  memoryStore[CACHE_KEY] = JSON.stringify(entry);
}

function readCacheRaw(): any {
  return JSON.parse(memoryStore[CACHE_KEY]);
}

describe('product catalogue cache', () => {
  beforeEach(() => {
    (globalThis as any).localStorage.clear();
    mockOrder.mockReset();
    mockOrder.mockResolvedValue({ data: SERVER, error: null });
  });

  test('cold start fetches and stamps the cache with a version', async () => {
    const products = await getProducts();
    expect(products).toEqual(SERVER);
    expect(mockOrder).toHaveBeenCalledTimes(1);
    expect(readCacheRaw().version).toBe(2);
  });

  test('a fresh same-version cache is served without a refetch', async () => {
    await getProducts();
    mockOrder.mockClear();

    const products = await getProducts();
    expect(products).toEqual(SERVER);
    expect(mockOrder).not.toHaveBeenCalled();
  });

  test('a legacy cache with no version refetches even while still inside the TTL', async () => {
    // What every rep on 1.6.24 and earlier has on disk: fresh by timestamp,
    // but written before CACHE_VERSION existed. This is the case that made
    // newly-imported products invisible for up to 24h.
    seedCache({ timestamp: Date.now(), data: [{ id: 'stale', brand: 'OLD' }] });

    const products = await getProducts();
    expect(mockOrder).toHaveBeenCalledTimes(1);
    expect(products).toEqual(SERVER);
    expect(readCacheRaw().version).toBe(2);
  });

  test('a superseded version refetches even while still inside the TTL', async () => {
    seedCache({ timestamp: Date.now(), version: 1, data: [{ id: 'stale', brand: 'OLD' }] });

    const products = await getProducts();
    expect(mockOrder).toHaveBeenCalledTimes(1);
    expect(products).toEqual(SERVER);
  });

  test('offline with a wrong-version cache still serves the stale catalogue', async () => {
    const stale = [{ id: 'stale', brand: 'OLD' }];
    seedCache({ timestamp: Date.now(), version: 1, data: stale });
    mockOrder.mockResolvedValue({ data: null, error: { message: 'offline' } });

    // A rep mid-visit needs a catalogue more than it needs a current one.
    const products = await getProducts();
    expect(products).toEqual(stale);
  });

  test('refreshProducts bypasses an otherwise-valid cache', async () => {
    await getProducts();
    mockOrder.mockClear();
    mockOrder.mockResolvedValue({ data: SERVER, error: null });

    const products = await refreshProducts();
    expect(mockOrder).toHaveBeenCalledTimes(1);
    expect(products).toEqual(SERVER);
  });

  test('refreshProducts throws when offline so callers can fall back', async () => {
    mockOrder.mockResolvedValue({ data: null, error: { message: 'offline' } });
    await expect(refreshProducts()).rejects.toThrow('offline');
  });
});

describe('unitForBarcodeKind', () => {
  test('a carton/case barcode implies cases', () => {
    expect(unitForBarcodeKind('case')).toBe('cases');
  });

  test('a shrink-wrapped pack implies shrinks', () => {
    expect(unitForBarcodeKind('pack')).toBe('shrinks');
  });

  test('a single-unit barcode falls back to shrinks', () => {
    // There is no single-item option on the Unit toggle, so `unit` lands on
    // the screen's default rather than inventing a third choice.
    expect(unitForBarcodeKind('unit')).toBe('shrinks');
  });

  test('an unknown or missing kind never yields cases', () => {
    // Defaulting to `cases` on bad data would inflate counts tenfold, so the
    // fallback deliberately errs toward the smaller unit.
    expect(unitForBarcodeKind(null)).toBe('shrinks');
    expect(unitForBarcodeKind(undefined)).toBe('shrinks');
    expect(unitForBarcodeKind('')).toBe('shrinks');
    expect(unitForBarcodeKind('carton')).toBe('shrinks');
  });
});
