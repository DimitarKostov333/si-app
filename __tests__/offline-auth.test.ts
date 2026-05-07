jest.mock('react-native', () => ({ Platform: { OS: 'web' } }));

const memoryStore: Record<string, string> = {};
(globalThis as any).localStorage = {
  getItem: (k: string) => memoryStore[k] ?? null,
  setItem: (k: string, v: string) => {
    memoryStore[k] = v;
  },
  removeItem: (k: string) => {
    delete memoryStore[k];
  },
};

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

jest.mock('expo-crypto', () => {
  const crypto = require('crypto');
  return {
    CryptoDigestAlgorithm: { SHA256: 'SHA256' },
    CryptoEncoding: { HEX: 'hex' },
    digestStringAsync: jest.fn(async (_alg, value) =>
      crypto.createHash('sha256').update(value).digest('hex')
    ),
    getRandomBytesAsync: jest.fn(async (n) => Buffer.from(crypto.randomBytes(n))),
  };
});

const mockSetSession = jest.fn();
const mockGetSession = jest.fn();
jest.mock('../lib/supabase', () => ({
  supabase: {
    auth: {
      setSession: (...args: unknown[]) => mockSetSession(...args),
      getSession: (...args: unknown[]) => mockGetSession(...args),
    },
  },
}));

import {
  cacheCredentials,
  cacheSession,
  clearCachedCredentials,
  getCachedEmail,
  getCachedSession,
  hasCachedCredentials,
  restoreCachedSession,
  verifyOfflineCredentials,
} from '../lib/offline-auth';

beforeEach(async () => {
  for (const k of Object.keys(memoryStore)) delete memoryStore[k];
  mockSetSession.mockReset();
  mockGetSession.mockReset();
});

describe('offline-auth credentials', () => {
  test('hasCachedCredentials starts false', async () => {
    expect(await hasCachedCredentials()).toBe(false);
  });

  test('caching and verifying a password round-trips', async () => {
    await cacheCredentials('rep@example.com', 'hunter2');
    expect(await hasCachedCredentials()).toBe(true);
    expect(await getCachedEmail()).toBe('rep@example.com');
    expect(await verifyOfflineCredentials('rep@example.com', 'hunter2')).toBe(true);
  });

  test('verifyOfflineCredentials is case-insensitive on email', async () => {
    await cacheCredentials('Rep@Example.com', 'hunter2');
    expect(await verifyOfflineCredentials('rep@example.com', 'hunter2')).toBe(true);
    expect(await verifyOfflineCredentials('REP@EXAMPLE.COM', 'hunter2')).toBe(true);
  });

  test('verifyOfflineCredentials rejects wrong password', async () => {
    await cacheCredentials('rep@example.com', 'hunter2');
    expect(await verifyOfflineCredentials('rep@example.com', 'wrong')).toBe(false);
  });

  test('verifyOfflineCredentials rejects wrong email', async () => {
    await cacheCredentials('rep@example.com', 'hunter2');
    expect(await verifyOfflineCredentials('other@example.com', 'hunter2')).toBe(false);
  });

  test('clearCachedCredentials wipes everything', async () => {
    await cacheCredentials('rep@example.com', 'hunter2');
    await cacheSession({
      access_token: 'a',
      refresh_token: 'r',
      expires_at: 1,
      user: { id: 'u', email: 'rep@example.com' },
    });
    await clearCachedCredentials();
    expect(await hasCachedCredentials()).toBe(false);
    expect(await getCachedEmail()).toBeNull();
    expect(await getCachedSession()).toBeNull();
  });
});

describe('offline-auth session restore', () => {
  test('restoreCachedSession returns false when nothing cached', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null } });
    expect(await restoreCachedSession()).toBe(false);
  });

  test('restoreCachedSession calls setSession with cached tokens', async () => {
    await cacheSession({
      access_token: 'access-1',
      refresh_token: 'refresh-1',
      expires_at: 100,
      user: { id: 'u1', email: 'rep@example.com' },
    });
    mockSetSession.mockResolvedValue({});
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'u1' } } } });

    const ok = await restoreCachedSession();
    expect(ok).toBe(true);
    expect(mockSetSession).toHaveBeenCalledWith({
      access_token: 'access-1',
      refresh_token: 'refresh-1',
    });
  });

  test('restoreCachedSession tolerates setSession throwing if getSession still has data', async () => {
    await cacheSession({
      access_token: 'access-1',
      refresh_token: 'refresh-1',
      expires_at: 100,
      user: { id: 'u1', email: 'rep@example.com' },
    });
    mockSetSession.mockRejectedValue(new Error('offline'));
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'u1' } } } });

    expect(await restoreCachedSession()).toBe(true);
  });
});
