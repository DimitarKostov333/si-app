jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
}));

jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: {
    addEventListener: jest.fn(),
    fetch: jest.fn(() => Promise.resolve({ isConnected: true })),
  },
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
  getQueueSnapshot,
  removeQueueItemById,
  scheduleFlush,
  resetFlushPacing,
  setConnectivityForTests,
  FLUSH_PACING,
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

describe('offline queue (concurrent access)', () => {
  beforeEach(() => {
    (globalThis as any).localStorage.clear();
    mockInsert.mockReset();
    mockAuditInsert.mockReset();
  });

  // Parks the flush inside its first insert so the test can mutate the queue
  // while the flush is mid-pass, then release it.
  function gatedInsert() {
    let openGate!: () => void;
    let reached!: () => void;
    const gate = new Promise<void>((r) => {
      openGate = r;
    });
    const atFirstInsert = new Promise<void>((r) => {
      reached = r;
    });
    let first = true;
    mockInsert.mockImplementation(async () => {
      if (first) {
        first = false;
        reached();
        await gate;
      }
      return { error: null };
    });
    return { openGate, atFirstInsert };
  }

  test('a capture made during a flush survives it', async () => {
    const { openGate, atFirstInsert } = gatedInsert();
    await enqueueDbInsert('orders', { x: 1 });

    const flush = flushQueue();
    await atFirstInsert;

    // Rep taps "Add SKU" while the flush is still uploading. Before the fix,
    // the flush's next persist wrote its stale snapshot back over this record
    // and the capture vanished with no error shown to anyone.
    await enqueueDbInsert('stock_on_hand', { brand: 'captured mid-flush' });

    openGate();
    const result = await flush;

    expect(result.sent).toBe(1);
    expect(await getPendingCount()).toBe(1);
    const snapshot = await getQueueSnapshot();
    expect(snapshot).toHaveLength(1);
    expect((snapshot[0] as any).data.brand).toBe('captured mid-flush');
  });

  test('a row deleted during a flush is not resurrected by it', async () => {
    // The deleted row must FAIL to send for this to test anything: on success
    // the flush removes it regardless, so both the old and fixed code end with
    // an empty queue. Failing it means the old code writes the record back
    // (with attempts=1) from its stale snapshot — resurrecting a row the rep
    // explicitly deleted.
    let openGate!: () => void;
    let reached!: () => void;
    const gate = new Promise<void>((r) => {
      openGate = r;
    });
    const atFirstInsert = new Promise<void>((r) => {
      reached = r;
    });
    let first = true;
    mockInsert.mockImplementation(async () => {
      if (first) {
        first = false;
        reached();
        await gate;
        return { error: null };
      }
      return { error: { message: 'still offline' } };
    });

    await enqueueDbInsert('orders', { x: 1 });
    await enqueueDbInsert('stock_on_hand', { brand: 'to be deleted' });

    const before = await getQueueSnapshot();
    const doomed = before.find((r) => (r as any).table === 'stock_on_hand')!;

    const flush = flushQueue();
    await atFirstInsert;

    // Rep hits ✕ on a staged row mid-flush. The flush still holds it in its
    // snapshot; the merge must not write it back.
    await removeQueueItemById(doomed.id);

    openGate();
    await flush;

    const after = await getQueueSnapshot();
    expect(after.map((r) => r.id)).not.toContain(doomed.id);
    expect(after).toHaveLength(0);
  });

  test('concurrent enqueues do not clobber each other', async () => {
    // Both calls read the queue, both push onto their own copy, both write.
    // Without serialization the later write wins and the earlier capture is
    // silently lost.
    await Promise.all([
      enqueueDbInsert('stock_on_hand', { brand: 'A' }),
      enqueueDbInsert('stock_on_hand', { brand: 'B' }),
      enqueueDbInsert('stock_on_hand', { brand: 'C' }),
    ]);

    expect(await getPendingCount()).toBe(3);
    const brands = (await getQueueSnapshot()).map((r) => (r as any).data.brand).sort();
    expect(brands).toEqual(['A', 'B', 'C']);
  });

  test('flush does not hold the queue lock across uploads', async () => {
    // Captures must stay responsive during a long photo flush. If the lock
    // were held for the whole pass this would deadlock until the gate opened,
    // and the test would time out rather than fail cleanly.
    const { openGate, atFirstInsert } = gatedInsert();
    await enqueueDbInsert('orders', { x: 1 });

    const flush = flushQueue();
    await atFirstInsert;

    await expect(
      Promise.race([
        enqueueDbInsert('stock_on_hand', { brand: 'fast' }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('enqueue blocked')), 1000)),
      ]),
    ).resolves.toBeUndefined();

    openGate();
    await flush;
  });
});

describe('offline queue (automatic flush pacing)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    (globalThis as any).localStorage.clear();
    mockInsert.mockReset();
    mockAuditInsert.mockReset();
    resetFlushPacing();
  });

  afterEach(() => {
    resetFlushPacing();
    jest.useRealTimers();
  });

  test('the hazard is real: five unpaced flushes drop a record outright', async () => {
    // This is what the old NetInfo listener did — flushQueue() per connectivity
    // transition, no pacing. It documents why the scheduler exists: five events
    // in a bad-signal burst is enough to hit MAX_ATTEMPTS and poison-pill a
    // capture whose only problem was a flaky minute of cellular.
    mockInsert.mockResolvedValue({ error: { message: 'network down' } });
    await enqueueDbInsert('orders', { x: 1 });

    for (let i = 0; i < 5; i++) await flushQueue();

    expect(mockInsert).toHaveBeenCalledTimes(5);
    expect(await getPendingCount()).toBe(0); // gone — dropped, not retried
  });

  test('a reconnect storm costs one flush, not one per event', async () => {
    // The bug this guards: NetInfo fired a flush per connectivity transition,
    // so a record failing on bad signal could burn all five attempts within
    // seconds and be dropped as a poison pill.
    mockInsert.mockResolvedValue({ error: { message: 'network down' } });
    await enqueueDbInsert('orders', { x: 1 });

    for (let i = 0; i < 12; i++) scheduleFlush('netinfo.change');

    await jest.advanceTimersByTimeAsync(FLUSH_PACING.debounceMs + 100);

    expect(mockInsert).toHaveBeenCalledTimes(1);
    // One attempt burned, not twelve — the record is still recoverable.
    expect(await getPendingCount()).toBe(1);
  });

  test('five attempts span minutes, so a record survives a bad-signal spell', async () => {
    mockInsert.mockResolvedValue({ error: { message: 'network down' } });
    await enqueueDbInsert('orders', { x: 1 });

    // Hammer the scheduler for a simulated two minutes of flapping.
    for (let tick = 0; tick < 120; tick++) {
      scheduleFlush('netinfo.change');
      await jest.advanceTimersByTimeAsync(1_000);
    }

    // Backoff means far fewer than five attempts land in that window, so the
    // capture is still queued rather than dropped.
    expect(mockInsert.mock.calls.length).toBeLessThan(5);
    expect(await getPendingCount()).toBe(1);
  });

  test('backoff grows after a failing flush and clears after a clean one', async () => {
    mockInsert.mockResolvedValue({ error: { message: 'network down' } });
    await enqueueDbInsert('orders', { x: 1 });

    await jest.advanceTimersByTimeAsync(0);
    scheduleFlush('netinfo.change');
    await jest.advanceTimersByTimeAsync(FLUSH_PACING.debounceMs + 100);
    expect(mockInsert).toHaveBeenCalledTimes(1);

    // Immediately after a failure the next automatic flush is held off.
    scheduleFlush('netinfo.change');
    await jest.advanceTimersByTimeAsync(FLUSH_PACING.debounceMs + 100);
    expect(mockInsert).toHaveBeenCalledTimes(1);

    // Once the backoff elapses it runs.
    await jest.advanceTimersByTimeAsync(FLUSH_PACING.backoffBaseMs);
    expect(mockInsert).toHaveBeenCalledTimes(2);

    // A clean pass resets the penalty so the next capture syncs promptly.
    mockInsert.mockResolvedValue({ error: null });
    await jest.advanceTimersByTimeAsync(FLUSH_PACING.backoffMaxMs);
    scheduleFlush('netinfo.change');
    await jest.advanceTimersByTimeAsync(FLUSH_PACING.debounceMs + 100);
    const afterClean = mockInsert.mock.calls.length;
    expect(await getPendingCount()).toBe(0);

    await enqueueDbInsert('orders', { x: 2 });
    await jest.advanceTimersByTimeAsync(FLUSH_PACING.minIntervalMs);
    scheduleFlush('netinfo.change');
    await jest.advanceTimersByTimeAsync(FLUSH_PACING.debounceMs + 100);
    expect(mockInsert.mock.calls.length).toBeGreaterThan(afterClean);
  });

  test('an explicit flush is never throttled', async () => {
    // The rep tapping the sync chip must get an immediate attempt even while
    // the automatic scheduler is backing off.
    mockInsert.mockResolvedValue({ error: null });
    await enqueueDbInsert('orders', { x: 1 });

    for (let i = 0; i < 5; i++) scheduleFlush('netinfo.change');

    const result = await flushQueue();
    expect(result.sent).toBe(1);
    expect(await getPendingCount()).toBe(0);
  });
});

describe('offline queue (pacing respects connectivity)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    (globalThis as any).localStorage.clear();
    mockInsert.mockReset();
    mockAuditInsert.mockReset();
    resetFlushPacing();
  });

  afterEach(() => {
    resetFlushPacing();
    jest.useRealTimers();
  });

  test('a flush scheduled before connectivity drops is abandoned, not attempted', async () => {
    // Connectivity can die during the debounce window. Firing anyway would burn
    // an attempt on every queued record against a network we know is gone.
    mockInsert.mockResolvedValue({ error: { message: 'network down' } });
    await enqueueDbInsert('orders', { x: 1 });

    scheduleFlush('netinfo.change');
    setConnectivityForTests(false);
    await jest.advanceTimersByTimeAsync(FLUSH_PACING.debounceMs + 100);

    expect(mockInsert).not.toHaveBeenCalled();
    expect(await getPendingCount()).toBe(1);
  });

  test('scheduling while offline is a no-op', async () => {
    mockInsert.mockResolvedValue({ error: { message: 'network down' } });
    await enqueueDbInsert('orders', { x: 1 });

    setConnectivityForTests(false);
    for (let i = 0; i < 10; i++) scheduleFlush('app.foreground');
    await jest.advanceTimersByTimeAsync(FLUSH_PACING.backoffMaxMs);

    expect(mockInsert).not.toHaveBeenCalled();
    expect(await getPendingCount()).toBe(1);
  });
});
