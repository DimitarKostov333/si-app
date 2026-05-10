import * as Crypto from 'expo-crypto';
import { supabase } from './supabase';
import { getCurrentUser } from './auth';
import { enqueueDbInsert, enqueueDbUpdate, findQueuedOpenTimeEntry } from './offline-queue';
import { log } from './log';

export type TimeEntry = {
  id: string;
  user_id: string;
  store_id: number | null;
  clocked_in_at: string;
  clocked_out_at: string | null;
  duration_seconds: number | null;
  latitude: number | null;
  longitude: number | null;
};

export async function getOpenEntry(): Promise<TimeEntry | null> {
  const user = await getCurrentUser();
  if (!user) return null;

  try {
    const { data, error } = await supabase
      .from('time_entries')
      .select('*')
      .eq('user_id', user.id)
      .is('clocked_out_at', null)
      .order('clocked_in_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (data) return data;
  } catch {
    // server unreachable — fall through to queue
  }

  // Queue fallback: if the rep clocked in offline and killed the app before
  // sync, the server still shows no open entry. Reconstruct from the queue.
  const queued = await findQueuedOpenTimeEntry();
  if (!queued) return null;
  return {
    id: queued.id,
    user_id: user.id,
    store_id: queued.storeId,
    clocked_in_at: queued.clockedInAt,
    clocked_out_at: null,
    duration_seconds: null,
    latitude: null,
    longitude: null,
  };
}

export async function clockIn(
  storeId: number,
  coords?: { latitude: number; longitude: number } | null,
): Promise<TimeEntry> {
  const user = await getCurrentUser();
  if (!user) throw new Error('Not authenticated');

  // We don't gate offline clock-in on getOpenEntry — that's an online check and
  // would block the entire feature when offline. The duplicate-shift risk is
  // small: when the queue flushes we may insert a second open entry, but the
  // same-user UPDATE RLS lets endShift close it; worst case is a no-op row.

  const record = {
    id: Crypto.randomUUID(),
    user_id: user.id,
    store_id: storeId,
    clocked_in_at: new Date().toISOString(),
    latitude: coords?.latitude ?? null,
    longitude: coords?.longitude ?? null,
  };

  try {
    const { data, error } = await supabase
      .from('time_entries')
      .insert(record)
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    log('clockIn.online', { id: record.id, store_id: storeId });
    return data;
  } catch (e: any) {
    log('clockIn.queued', { id: record.id, store_id: storeId, error: e?.message });
    await enqueueDbInsert('time_entries', record);
    return {
      ...record,
      clocked_out_at: null,
      duration_seconds: null,
    };
  }
}

export async function clockOut(entryId: string, clockedInAt: string): Promise<TimeEntry> {
  const now = new Date();
  const inAt = new Date(clockedInAt);
  const durationSeconds = Math.max(0, Math.floor((now.getTime() - inAt.getTime()) / 1000));
  const update = {
    clocked_out_at: now.toISOString(),
    duration_seconds: durationSeconds,
  };

  try {
    const { data, error } = await supabase
      .from('time_entries')
      .update(update)
      .eq('id', entryId)
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    log('clockOut.online', { id: entryId, durationSeconds });
    return data;
  } catch (e: any) {
    log('clockOut.queued', { id: entryId, durationSeconds, error: e?.message });
    await enqueueDbUpdate('time_entries', { id: entryId }, update);
    return {
      id: entryId,
      user_id: '',
      store_id: null,
      clocked_in_at: clockedInAt,
      clocked_out_at: update.clocked_out_at,
      duration_seconds: durationSeconds,
      latitude: null,
      longitude: null,
    };
  }
}

export function formatDuration(seconds: number): string {
  if (seconds < 0) seconds = 0;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}
