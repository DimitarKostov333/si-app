import { supabase } from './supabase';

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
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  const { data, error } = await supabase
    .from('time_entries')
    .select('*')
    .eq('user_id', user.id)
    .is('clocked_out_at', null)
    .order('clocked_in_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return data ?? null;
}

export async function clockIn(
  storeId: number,
  coords?: { latitude: number; longitude: number } | null,
): Promise<TimeEntry> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not authenticated');

  const open = await getOpenEntry();
  if (open) return open;

  const { data, error } = await supabase
    .from('time_entries')
    .insert({
      user_id: user.id,
      store_id: storeId,
      clocked_in_at: new Date().toISOString(),
      latitude: coords?.latitude ?? null,
      longitude: coords?.longitude ?? null,
    })
    .select('*')
    .single();

  if (error) throw new Error(error.message);
  return data;
}

export async function clockOut(entryId: string, clockedInAt: string): Promise<TimeEntry> {
  const now = new Date();
  const inAt = new Date(clockedInAt);
  const durationSeconds = Math.max(0, Math.floor((now.getTime() - inAt.getTime()) / 1000));

  const { data, error } = await supabase
    .from('time_entries')
    .update({
      clocked_out_at: now.toISOString(),
      duration_seconds: durationSeconds,
    })
    .eq('id', entryId)
    .select('*')
    .single();

  if (error) throw new Error(error.message);
  return data;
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
