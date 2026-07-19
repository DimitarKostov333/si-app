import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import NetInfo from '@react-native-community/netinfo';
import { supabase } from './supabase';
import { uploadFile, resizePhoto } from './photos';
import { setQueueState, setPending, markSyncedNow } from './queue-state';
import { setRealAuditId, loadAllMappings } from './temp-id-map';
import { atomicWriteString, readStringWithRecovery } from './atomic-fs';
import { recordFailure } from './failures';
import { log } from './log';

let flushInFlight: Promise<{ sent: number; failed: number; dropped: number }> | null = null;

function summarizeRecord(record: PendingRecord): string {
  if (record.type === 'audit_insert') {
    return `Audit start (store ${record.data?.store_id ?? '?'})`;
  }
  if (record.type === 'db_insert') {
    const d = record.data ?? {};
    if (record.table === 'stock_on_hand' || record.table === 'orders') {
      const label = record.table === 'stock_on_hand' ? 'Stock' : 'Order';
      return `${label}: ${d.brand ?? '?'} ${d.article_description ?? ''} ${d.quantity ?? '?'} ${d.unit ?? ''}`.trim();
    }
    if (record.table === 'check_ins') return `Check-in (store ${d.store_id ?? '?'})`;
    if (record.table === 'time_entries') return `Clock-in (store ${d.store_id ?? '?'})`;
    if (record.table === 'trade_evaluation') return 'Trade evaluation';
    return `${record.table} entry`;
  }
  if (record.type === 'db_update') {
    if (record.table === 'audits') return `Visit submission (audit ${record.match?.id ?? '?'})`;
    if (record.table === 'time_entries') return `Clock-out (entry ${record.match?.id ?? '?'})`;
    return `${record.table} update`;
  }
  if (record.type === 'photo_submission') {
    return `${record.table === 'competitor_activity' ? 'Competitor' : 'In-store'} photos (${record.photos.length})`;
  }
  return 'Unknown record';
}

async function poolMap<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  if (items.length === 0) return [];
  const results: R[] = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await worker(items[i]);
    }
  });
  await Promise.all(runners);
  return results;
}

const QUEUE_KEY = 'offline_queue';
const PHOTOS_DIR = 'pending_photos/';
const MAX_ATTEMPTS = 5;

export type DBInsert = {
  type: 'db_insert';
  id: string;
  table: string;
  data: Record<string, any>;
  created_at: number;
  attempts?: number;
};

export type DBUpdate = {
  type: 'db_update';
  id: string;
  table: string;
  match: Record<string, any>;
  data: Record<string, any>;
  created_at: number;
  attempts?: number;
};

export type AuditInsert = {
  type: 'audit_insert';
  id: string;
  local_audit_id: number; // negative temp id; flushQueue rewrites every queued record's audit_id reference to the real id once this insert lands
  data: Record<string, any>;
  created_at: number;
  attempts?: number;
};

export type PhotoSpec = {
  localPath: string;
  bucket: string;
  remotePath: string;
  recordField: string;
};

export type PhotoSubmission = {
  type: 'photo_submission';
  id: string;
  table: string;
  photos: PhotoSpec[];
  recordTemplate: Record<string, any>;
  created_at: number;
  attempts?: number;
};

export type PendingRecord = DBInsert | DBUpdate | AuditInsert | PhotoSubmission;

const queueFilePath = (): string | null =>
  FileSystem.documentDirectory ? FileSystem.documentDirectory + 'offline_queue.json' : null;

const photosDirPath = (): string | null =>
  FileSystem.documentDirectory ? FileSystem.documentDirectory + PHOTOS_DIR : null;

function newId(): string {
  return `${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

async function readQueue(): Promise<PendingRecord[]> {
  try {
    if (Platform.OS === 'web') {
      const raw = localStorage.getItem(QUEUE_KEY);
      return raw ? JSON.parse(raw) : [];
    }
    const path = queueFilePath();
    if (!path) return [];
    const raw = await readStringWithRecovery(path);
    if (raw === null) return [];
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

async function writeQueue(queue: PendingRecord[]): Promise<void> {
  try {
    if (Platform.OS === 'web') {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
    } else {
      const path = queueFilePath();
      if (path) await atomicWriteString(path, JSON.stringify(queue));
    }
  } catch (e: any) {
    // Surface to the rep — otherwise the in-memory state diverges silently
    // from disk and any captures since the last successful write disappear
    // on app restart.
    recordFailure({
      kind: 'persist',
      summary: 'Offline queue could not be saved to device storage',
      reason: e?.message ?? String(e),
    }).catch(() => {});
  }
  setPending(queue.length);
}

async function ensurePhotosDir(): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  const dir = photosDirPath();
  if (!dir) return null;
  const info = await FileSystem.getInfoAsync(dir);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  }
  return dir;
}

export async function persistPhoto(originalUri: string): Promise<string> {
  if (Platform.OS === 'web') return originalUri;
  const dir = await ensurePhotosDir();
  if (!dir) return originalUri;
  const resized = await resizePhoto(originalUri);
  const dest = `${dir}${newId()}.jpg`;
  await FileSystem.copyAsync({ from: resized, to: dest });
  return dest;
}

async function deletePhotoFiles(specs: PhotoSpec[]): Promise<void> {
  if (Platform.OS === 'web') return;
  for (const s of specs) {
    try {
      await FileSystem.deleteAsync(s.localPath, { idempotent: true });
    } catch {}
  }
}

export async function enqueueDbInsert(table: string, data: Record<string, any>): Promise<void> {
  const queue = await readQueue();
  queue.push({
    type: 'db_insert',
    id: newId(),
    table,
    data,
    created_at: Date.now(),
  });
  await writeQueue(queue);
  log('enqueue.db_insert', { table, audit_id: data?.audit_id ?? null, queueSize: queue.length });
}

// Backwards-compat alias used by existing screens (store.tsx, orders.tsx).
export const enqueue = enqueueDbInsert;

export async function enqueueDbUpdate(
  table: string,
  match: Record<string, any>,
  data: Record<string, any>,
): Promise<void> {
  const queue = await readQueue();
  queue.push({
    type: 'db_update',
    id: newId(),
    table,
    match,
    data,
    created_at: Date.now(),
  });
  await writeQueue(queue);
  log('enqueue.db_update', { table, match, queueSize: queue.length });
}

export async function enqueueAuditInsert(
  localAuditId: number,
  data: Record<string, any>,
): Promise<void> {
  const queue = await readQueue();
  queue.push({
    type: 'audit_insert',
    id: newId(),
    local_audit_id: localAuditId,
    data,
    created_at: Date.now(),
  });
  await writeQueue(queue);
  log('enqueue.audit_insert', { local_audit_id: localAuditId, queueSize: queue.length });
}

export async function enqueuePhotoSubmission(args: {
  table: string;
  photos: PhotoSpec[];
  recordTemplate: Record<string, any>;
}): Promise<void> {
  const queue = await readQueue();
  queue.push({
    type: 'photo_submission',
    id: newId(),
    table: args.table,
    photos: args.photos,
    recordTemplate: args.recordTemplate,
    created_at: Date.now(),
  });
  await writeQueue(queue);
  log('enqueue.photo_submission', {
    table: args.table,
    audit_id: args.recordTemplate?.audit_id ?? null,
    photos: args.photos.length,
    queueSize: queue.length,
  });
}

export function flushQueue(): Promise<{ sent: number; failed: number; dropped: number }> {
  if (flushInFlight) return flushInFlight;
  flushInFlight = (async () => {
    try {
      const queue = await readQueue();
      setPending(queue.length);
      log('flush.start', { queueSize: queue.length });
      if (queue.length === 0) {
        markSyncedNow();
        log('flush.end', { sent: 0, failed: 0, dropped: 0, reason: 'empty' });
        return { sent: 0, failed: 0, dropped: 0 };
      }

      setQueueState({ status: 'uploading', current: 0, total: queue.length });

      let sent = 0;
      let dropped = 0;
      let processed = 0;
      // `remaining` starts as a shallow copy of the incoming queue and is
      // mutated per record: success removes the entry, defer leaves it in
      // place, fail updates the attempt count, MAX_ATTEMPTS drops it. We
      // persist `remaining` after every iteration so a crash mid-flush
      // never leaves a stale queue on disk that would replay records that
      // have already landed server-side.
      const remaining: PendingRecord[] = [...queue];
      const persistRemaining = async () => {
        try {
          await writeQueue(remaining);
        } catch {
          // disk failures swallowed here — already best-effort
        }
      };

      // Temp-id swap state for offline-started audits. Audit ids are bigint
      // identity, so the client uses a negative sentinel locally and we patch
      // every queued record that references it once the audit lands. The map
      // is seeded from disk so mappings learned in earlier flushes still apply
      // to records the user enqueued AFTER that flush ran (e.g. captured more
      // SKUs on the store screen while the audit was already on the server).
      const tempIdMap = await loadAllMappings();
      const unresolvedTemps = new Set<number>();
      for (const r of queue) {
        if (r.type === 'audit_insert' && !tempIdMap.has(r.local_audit_id)) {
          unresolvedTemps.add(r.local_audit_id);
        }
      }

      const tempAuditIdOf = (record: PendingRecord): number | null => {
        if (record.type === 'db_insert' && typeof record.data?.audit_id === 'number' && record.data.audit_id < 0) {
          return record.data.audit_id;
        }
        if (record.type === 'db_update' && record.table === 'audits' && typeof record.match?.id === 'number' && record.match.id < 0) {
          return record.match.id;
        }
        if (record.type === 'photo_submission' && typeof record.recordTemplate?.audit_id === 'number' && record.recordTemplate.audit_id < 0) {
          return record.recordTemplate.audit_id;
        }
        return null;
      };

      const applyRealAuditId = (record: PendingRecord, real: number) => {
        if (record.type === 'db_insert' && record.data) record.data.audit_id = real;
        else if (record.type === 'db_update' && record.match) record.match.id = real;
        else if (record.type === 'photo_submission' && record.recordTemplate) record.recordTemplate.audit_id = real;
      };

      const removeFromRemaining = (recordId: string) => {
        const i = remaining.findIndex((r) => r.id === recordId);
        if (i !== -1) remaining.splice(i, 1);
      };

      const updateInRemaining = (record: PendingRecord, attempts: number) => {
        const i = remaining.findIndex((r) => r.id === record.id);
        if (i !== -1) remaining[i] = { ...record, attempts };
      };

      // Records discarded by a cascade drop because their parent audit was
      // dropped. The main loop iterates the original `queue` snapshot, so it
      // has to skip anything a cascade already removed from `remaining`.
      const cascadeDropped = new Set<string>();

      const cascadeDropDependents = (temp: number, reason: string) => {
        // The parent audit_insert is gone for good, so every record still
        // referencing its temp id can never resolve to a real audit_id. Drop
        // them as a group with a single failure entry. Without this they sit
        // in the defer branch forever — unresolvedTemps still holds the temp,
        // so they never burn an attempt and never leave the queue, leaving the
        // rep with a pending count that can't reach zero and no idea that N
        // captures were stranded.
        const dependents = remaining.filter((r) => tempAuditIdOf(r) === temp);
        if (dependents.length === 0) return;
        for (const dep of dependents) {
          if (dep.type === 'photo_submission') {
            deletePhotoFiles(dep.photos).catch(() => {});
          }
          cascadeDropped.add(dep.id);
          removeFromRemaining(dep.id);
          dropped++;
        }
        recordFailure({
          kind: 'drop',
          summary: `${dependents.length} capture${dependents.length === 1 ? '' : 's'} lost with that audit`,
          reason,
        }).catch(() => {});
        log('flush.cascade_drop', { temp, count: dependents.length });
      };

      const recordFailed = (record: PendingRecord, reason: string) => {
        const attempts = (record.attempts ?? 0) + 1;
        if (attempts >= MAX_ATTEMPTS) {
          console.error(
            '[queue] dropping poison record',
            record.type,
            record.id,
            'after',
            attempts,
            'attempts:',
            reason,
          );
          // Persist the drop so the rep can see what was lost — otherwise
          // this is silent data loss after 5 transient errors.
          recordFailure({
            kind: 'drop',
            summary: summarizeRecord(record),
            reason,
          }).catch(() => {});
          if (record.type === 'photo_submission') {
            // best-effort cleanup of orphaned local files
            deletePhotoFiles(record.photos).catch(() => {});
          }
          removeFromRemaining(record.id);
          dropped++;
          if (record.type === 'audit_insert') {
            // Release the temp so dependents stop deferring against a parent
            // that will never land, then discard them together.
            unresolvedTemps.delete(record.local_audit_id);
            cascadeDropDependents(record.local_audit_id, `Audit could not be synced: ${reason}`);
          }
        } else {
          updateInRemaining(record, attempts);
        }
      };

      for (const record of queue) {
        if (cascadeDropped.has(record.id)) {
          // Parent audit was dropped earlier this pass and took this record
          // with it — already removed from `remaining` and counted.
          processed++;
          setQueueState({ status: 'uploading', current: processed, total: queue.length });
          continue;
        }
        // Resolve any temp audit_id reference before processing.
        const temp = tempAuditIdOf(record);
        if (temp !== null) {
          if (tempIdMap.has(temp)) {
            applyRealAuditId(record, tempIdMap.get(temp)!);
            // Persist the rewritten payload too — if we crash between the
            // rewrite and the server insert, the next flush should retry
            // with the real id, not the temp.
            updateInRemaining(record, record.attempts ?? 0);
          } else if (unresolvedTemps.has(temp)) {
            // The parent audit_insert hasn't landed this pass. Defer the
            // dependent record without burning an attempt — otherwise a
            // multi-day offline batch would hit MAX_ATTEMPTS and get dropped
            // before the audit ever syncs.
            log('flush.defer.unresolved_temp', { type: record.type, temp });
            processed++;
            setQueueState({ status: 'uploading', current: processed, total: queue.length });
            await persistRemaining();
            continue;
          }
        }

        try {
          if (record.type === 'audit_insert') {
            const { data, error } = await supabase
              .from('audits')
              .insert(record.data)
              .select('id')
              .single();
            if (error) {
              log('flush.audit_insert.fail', { local_audit_id: record.local_audit_id, error: error.message });
              recordFailed(record, error.message);
            } else {
              tempIdMap.set(record.local_audit_id, data.id);
              unresolvedTemps.delete(record.local_audit_id);
              await setRealAuditId(record.local_audit_id, data.id).catch(() => {});
              log('flush.audit_insert.ok', { local_audit_id: record.local_audit_id, real_id: data.id });
              removeFromRemaining(record.id);
              sent++;
            }
          } else if (record.type === 'db_insert') {
            const { error } = await supabase.from(record.table).insert(record.data);
            if (error) {
              log('flush.db_insert.fail', { table: record.table, audit_id: record.data?.audit_id, error: error.message });
              recordFailed(record, error.message);
            } else {
              log('flush.db_insert.ok', { table: record.table, audit_id: record.data?.audit_id });
              removeFromRemaining(record.id);
              sent++;
            }
          } else if (record.type === 'db_update') {
            let q = supabase.from(record.table).update(record.data);
            for (const [k, v] of Object.entries(record.match)) q = q.eq(k, v);
            const { error } = await q;
            if (error) {
              log('flush.db_update.fail', { table: record.table, match: record.match, error: error.message });
              recordFailed(record, error.message);
            } else {
              log('flush.db_update.ok', { table: record.table, match: record.match });
              removeFromRemaining(record.id);
              sent++;
            }
          } else {
            log('flush.photo_submission.start', {
              table: record.table,
              audit_id: record.recordTemplate?.audit_id,
              photos: record.photos.length,
            });
            const finalRecord = { ...record.recordTemplate };
            // Pool upload of the photos in this submission. A typical
            // in_store_activity has 4 slots; with a pool of 3 the upload
            // wall-time roughly halves on cellular.
            const uploaded = await poolMap(record.photos, 3, (p) =>
              uploadFile(p.localPath, p.bucket, p.remotePath).then((remote) => ({
                field: p.recordField,
                remote,
              })),
            );
            for (const u of uploaded) finalRecord[u.field] = u.remote;
            const { error } = await supabase.from(record.table).insert(finalRecord);
            if (error) {
              log('flush.photo_submission.fail', { table: record.table, error: error.message });
              recordFailed(record, error.message);
            } else {
              await deletePhotoFiles(record.photos);
              log('flush.photo_submission.ok', { table: record.table, audit_id: finalRecord.audit_id });
              removeFromRemaining(record.id);
              sent++;
            }
          }
        } catch (e: any) {
          recordFailed(record, e?.message ?? String(e));
        }
        processed++;
        setQueueState({ status: 'uploading', current: processed, total: queue.length });
        await persistRemaining();
      }

      if (remaining.length === 0 && sent > 0) markSyncedNow();
      log('flush.end', { sent, failed: remaining.length, dropped });
      return { sent, failed: remaining.length, dropped };
    } finally {
      setQueueState({ status: 'idle', current: 0, total: 0 });
      flushInFlight = null;
    }
  })();
  return flushInFlight;
}

export async function getPendingCount(): Promise<number> {
  const queue = await readQueue();
  return queue.length;
}

// Full queue snapshot for diagnostics. Heavy — only call from debug dumps.
export async function getQueueSnapshot(): Promise<PendingRecord[]> {
  return readQueue();
}

// Looks up the most recent queued audit_insert whose audit has not yet been
// closed by a queued db_update. Used by /home to restore "Resume audit"
// after the app is killed mid-offline-visit.
export async function findQueuedActiveAudit(
  storeId?: number,
): Promise<{ localAuditId: number; startedAt: string; storeId: number | null } | null> {
  const queue = await readQueue();
  const candidates = queue.filter((r): r is AuditInsert =>
    r.type === 'audit_insert' && (storeId === undefined || r.data?.store_id === storeId)
  );
  for (let i = candidates.length - 1; i >= 0; i--) {
    const a = candidates[i];
    const closed = queue.some(
      (r) => r.type === 'db_update' && r.table === 'audits' && r.match?.id === a.local_audit_id,
    );
    if (!closed) {
      return {
        localAuditId: a.local_audit_id,
        startedAt: a.data?.started_at ?? new Date(a.created_at).toISOString(),
        storeId: a.data?.store_id ?? null,
      };
    }
  }
  return null;
}

// Most recent queued check_in for today (any store) used to restore the
// "checked in" home state when the app is launched offline mid-visit.
export async function findQueuedCheckInToday(): Promise<{
  queueId: string;
  storeId: number | null;
  checkedInAt: string;
  latitude: number | null;
  longitude: number | null;
} | null> {
  const queue = await readQueue();
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayMs = todayStart.getTime();
  for (let i = queue.length - 1; i >= 0; i--) {
    const r = queue[i];
    if (r.type !== 'db_insert' || r.table !== 'check_ins') continue;
    if (r.created_at < todayMs) continue;
    return {
      queueId: r.id,
      storeId: r.data?.store_id ?? null,
      checkedInAt: r.data?.checked_in_at ?? new Date(r.created_at).toISOString(),
      latitude: typeof r.data?.latitude === 'number' ? r.data.latitude : null,
      longitude: typeof r.data?.longitude === 'number' ? r.data.longitude : null,
    };
  }
  return null;
}

// Most recent queued time_entries insert with no queued closing update.
// Used by getOpenEntry to fall back to the queue when the server is
// unreachable.
export async function findQueuedOpenTimeEntry(): Promise<{
  id: string;
  clockedInAt: string;
  storeId: number | null;
} | null> {
  const queue = await readQueue();
  const entries = queue.filter(
    (r): r is DBInsert => r.type === 'db_insert' && r.table === 'time_entries',
  );
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    const entryId = e.data?.id;
    if (!entryId) continue;
    const closed = queue.some(
      (r) => r.type === 'db_update' && r.table === 'time_entries' && r.match?.id === entryId,
    );
    if (!closed) {
      return {
        id: entryId,
        clockedInAt: e.data?.clocked_in_at ?? new Date(e.created_at).toISOString(),
        storeId: e.data?.store_id ?? null,
      };
    }
  }
  return null;
}

// Returns the queued db_insert payloads for a specific table+audit. Used by
// capture screens so reps can see what they already submitted for the
// in-progress visit when they navigate back.
export async function getQueuedRowsForAudit<T = any>(table: string, auditId: number): Promise<T[]> {
  const queue = await readQueue();
  const rows: T[] = [];
  for (const r of queue) {
    if (r.type === 'db_insert' && r.table === table && r.data?.audit_id === auditId) {
      rows.push(r.data as T);
    }
  }
  return rows;
}

// Same as getQueuedRowsForAudit but also returns the queue entry id so the
// caller can edit or remove the entry before it flushes.
export async function getQueuedRowsForAuditWithIds<T = any>(
  table: string,
  auditId: number,
): Promise<Array<{ queueId: string; data: T }>> {
  const queue = await readQueue();
  const out: Array<{ queueId: string; data: T }> = [];
  for (const r of queue) {
    if (r.type === 'db_insert' && r.table === table && r.data?.audit_id === auditId) {
      out.push({ queueId: r.id, data: r.data as T });
    }
  }
  return out;
}

export async function removeQueueItemById(queueId: string): Promise<boolean> {
  const queue = await readQueue();
  const idx = queue.findIndex((r) => r.id === queueId);
  if (idx === -1) return false;
  queue.splice(idx, 1);
  await writeQueue(queue);
  log('queue.remove', { queueId, queueSize: queue.length });
  return true;
}

export type QueuedAuditSummary = {
  stock: number;
  orders: number;
  competitorPhotos: number;
  inStorePhotos: number;
  competitor: boolean;
  inStore: boolean;
  trade: boolean;
  auditEnded: boolean;
};

// Counts records in the offline queue that target this audit. Used by the
// visit summary so offline-captured rows aren't reported as "skipped" while
// they wait to flush.
export async function getQueuedAuditSummary(auditId: number): Promise<QueuedAuditSummary> {
  const queue = await readQueue();
  const summary: QueuedAuditSummary = {
    stock: 0,
    orders: 0,
    competitorPhotos: 0,
    inStorePhotos: 0,
    competitor: false,
    inStore: false,
    trade: false,
    auditEnded: false,
  };
  for (const r of queue) {
    if (r.type === 'db_insert' && r.data?.audit_id === auditId) {
      if (r.table === 'stock_on_hand') summary.stock++;
      else if (r.table === 'orders') summary.orders++;
      else if (r.table === 'trade_evaluation') summary.trade = true;
    } else if (r.type === 'photo_submission' && r.recordTemplate?.audit_id === auditId) {
      const photoCount = r.photos.length;
      if (r.table === 'competitor_activity') {
        summary.competitor = true;
        summary.competitorPhotos += photoCount;
      } else if (r.table === 'in_store_activity') {
        summary.inStore = true;
        summary.inStorePhotos += photoCount;
      }
    } else if (r.type === 'db_update' && r.table === 'audits' && r.match?.id === auditId) {
      summary.auditEnded = true;
    }
  }
  return summary;
}

let listenerStarted = false;

export function startQueueListener(): void {
  if (listenerStarted) return;
  listenerStarted = true;

  // Seed the initial pending count so the UI can render it immediately.
  getPendingCount()
    .then((n) => setPending(n))
    .catch(() => {});

  NetInfo.addEventListener((state) => {
    if (state.isConnected) {
      flushQueue();
    }
  });
}
