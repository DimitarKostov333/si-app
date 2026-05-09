import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import NetInfo from '@react-native-community/netinfo';
import { supabase } from './supabase';
import { uploadFile, resizePhoto } from './photos';
import { setQueueState, setPending, markSyncedNow } from './queue-state';

let flushInFlight: Promise<{ sent: number; failed: number }> | null = null;

const QUEUE_KEY = 'offline_queue';
const PHOTOS_DIR = 'pending_photos/';

export type DBInsert = {
  type: 'db_insert';
  id: string;
  table: string;
  data: Record<string, any>;
  created_at: number;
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
};

export type PendingRecord = DBInsert | PhotoSubmission;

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
    const info = await FileSystem.getInfoAsync(path);
    if (!info.exists) return [];
    const raw = await FileSystem.readAsStringAsync(path);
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
      if (path) await FileSystem.writeAsStringAsync(path, JSON.stringify(queue));
    }
  } catch {}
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
}

// Backwards-compat alias used by existing screens (store.tsx, orders.tsx).
export const enqueue = enqueueDbInsert;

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
}

export function flushQueue(): Promise<{ sent: number; failed: number }> {
  if (flushInFlight) return flushInFlight;
  flushInFlight = (async () => {
    try {
      const queue = await readQueue();
      setPending(queue.length);
      if (queue.length === 0) {
        markSyncedNow();
        return { sent: 0, failed: 0 };
      }

      setQueueState({ status: 'uploading', current: 0, total: queue.length });

      let sent = 0;
      let processed = 0;
      const remaining: PendingRecord[] = [];

      for (const record of queue) {
        try {
          if (record.type === 'db_insert') {
            const { error } = await supabase.from(record.table).insert(record.data);
            if (error) {
              console.error('[queue] db_insert supabase error', record.table, record.id, error.message);
              remaining.push(record);
            } else {
              sent++;
            }
          } else {
            const finalRecord = { ...record.recordTemplate };
            for (const photo of record.photos) {
              const remote = await uploadFile(photo.localPath, photo.bucket, photo.remotePath);
              finalRecord[photo.recordField] = remote;
            }
            const { error } = await supabase.from(record.table).insert(finalRecord);
            if (error) {
              console.error('[queue] photo_submission supabase error', record.table, record.id, error.message);
              remaining.push(record);
            } else {
              await deletePhotoFiles(record.photos);
              sent++;
            }
          }
        } catch (e: any) {
          console.error('[queue] flush exception', record.type, record.id, e?.message ?? String(e));
          remaining.push(record);
        }
        processed++;
        setQueueState({ status: 'uploading', current: processed, total: queue.length });
      }

      await writeQueue(remaining);
      if (remaining.length === 0 && sent > 0) markSyncedNow();
      return { sent, failed: remaining.length };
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
