jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
}));

jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { addEventListener: jest.fn() },
}));

const mockInsert = jest.fn();
// `audits` inserts go through .insert().select('id').single(); every other
// table awaits .insert() directly, so the mock dispatches on table name.
const mockAuditInsert = jest.fn();
jest.mock('../lib/supabase', () => ({
  supabase: {
    from: jest.fn((table: string) =>
      table === 'audits'
        ? {
            insert: (data: any) => ({
              select: () => ({ single: () => mockAuditInsert(data) }),
            }),
          }
        : { insert: mockInsert },
    ),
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

import {
  enqueueAuditInsert,
  enqueueDbInsert,
  flushQueue,
  getPendingCount,
} from '../lib/offline-queue';

describe('offline queue (db_insert)', () => {
  beforeEach(() => {
    (globalThis as any).localStorage.clear();
    mockInsert.mockReset();
    mockAuditInsert.mockReset();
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

describe('offline queue (temp audit id cascade)', () => {
  const TEMP = -1700000000000;

  beforeEach(() => {
    (globalThis as any).localStorage.clear();
    mockInsert.mockReset();
    mockAuditInsert.mockReset();
  });

  test('dependents defer without burning attempts while the audit is unresolved', async () => {
    mockAuditInsert.mockResolvedValue({ data: null, error: { message: 'offline' } });
    await enqueueAuditInsert(TEMP, { store_id: 7 });
    await enqueueDbInsert('stock_on_hand', { audit_id: TEMP, brand: 'A' });

    const result = await flushQueue();

    expect(result.sent).toBe(0);
    expect(result.dropped).toBe(0);
    // The dependent must not be attempted against a temp audit_id.
    expect(mockInsert).not.toHaveBeenCalled();
    expect(await getPendingCount()).toBe(2);
  });

  test('a dropped audit takes its dependents with it instead of stranding them', async () => {
    mockAuditInsert.mockResolvedValue({ data: null, error: { message: 'boom' } });
    await enqueueAuditInsert(TEMP, { store_id: 7 });
    await enqueueDbInsert('stock_on_hand', { audit_id: TEMP, brand: 'A' });
    await enqueueDbInsert('stock_on_hand', { audit_id: TEMP, brand: 'B' });

    // MAX_ATTEMPTS is 5: the first four flushes only increment attempts.
    for (let i = 0; i < 4; i++) {
      const r = await flushQueue();
      expect(r.dropped).toBe(0);
      expect(await getPendingCount()).toBe(3);
    }

    const final = await flushQueue();

    // Audit + both dependents go together on the fifth failure.
    expect(final.dropped).toBe(3);
    expect(await getPendingCount()).toBe(0);
    // Regression guard: before the cascade fix the dependents stayed in the
    // defer branch forever, so the queue never drained and the pending badge
    // never cleared.
    expect(mockInsert).not.toHaveBeenCalled();
  });

  test('dependents resolve to the real audit id once the audit lands', async () => {
    mockAuditInsert.mockResolvedValue({ data: { id: 42 }, error: null });
    mockInsert.mockResolvedValue({ error: null });
    await enqueueAuditInsert(TEMP, { store_id: 7 });
    await enqueueDbInsert('stock_on_hand', { audit_id: TEMP, brand: 'A' });

    const result = await flushQueue();

    expect(result.sent).toBe(2);
    expect(mockInsert).toHaveBeenCalledWith(expect.objectContaining({ audit_id: 42 }));
    expect(await getPendingCount()).toBe(0);
  });
});
