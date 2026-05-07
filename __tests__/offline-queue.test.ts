jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
}));

jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { addEventListener: jest.fn() },
}));

const mockInsert = jest.fn();
jest.mock('../lib/supabase', () => ({
  supabase: {
    from: jest.fn(() => ({ insert: mockInsert })),
  },
}));

jest.mock('../lib/photos', () => ({
  uploadFile: jest.fn(),
  resizePhoto: jest.fn(),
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

import { enqueueDbInsert, flushQueue, getPendingCount } from '../lib/offline-queue';

describe('offline queue (db_insert)', () => {
  beforeEach(() => {
    (globalThis as any).localStorage.clear();
    mockInsert.mockReset();
  });

  test('starts empty', async () => {
    expect(await getPendingCount()).toBe(0);
  });

  test('enqueue grows the pending count', async () => {
    await enqueueDbInsert('stock_on_hand', { foo: 1 });
    await enqueueDbInsert('stock_on_hand', { foo: 2 });
    expect(await getPendingCount()).toBe(2);
  });

  test('flush sends successful records and clears them', async () => {
    mockInsert.mockResolvedValue({ error: null });
    await enqueueDbInsert('orders', { x: 1 });
    await enqueueDbInsert('orders', { x: 2 });

    const result = await flushQueue();
    expect(result.sent).toBe(2);
    expect(result.failed).toBe(0);
    expect(await getPendingCount()).toBe(0);
  });

  test('flush keeps failed records in the queue', async () => {
    mockInsert
      .mockResolvedValueOnce({ error: { message: 'boom' } })
      .mockResolvedValueOnce({ error: null });

    await enqueueDbInsert('orders', { x: 1 });
    await enqueueDbInsert('orders', { x: 2 });

    const result = await flushQueue();
    expect(result.sent).toBe(1);
    expect(result.failed).toBe(1);
    expect(await getPendingCount()).toBe(1);
  });

  test('flush is a no-op on empty queue', async () => {
    const result = await flushQueue();
    expect(result.sent).toBe(0);
    expect(result.failed).toBe(0);
    expect(mockInsert).not.toHaveBeenCalled();
  });
});
