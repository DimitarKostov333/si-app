import { supabase } from './supabase';

export type AuditHandle = {
  id: number;
  started_at: string;
};

export async function startAudit(
  storeId: number,
  coords?: { latitude: number; longitude: number } | null,
): Promise<AuditHandle> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not authenticated');

  const startedAt = new Date().toISOString();
  const { data, error } = await supabase
    .from('audits')
    .insert({
      user_id: user.id,
      store_id: storeId,
      started_at: startedAt,
      latitude: coords?.latitude ?? null,
      longitude: coords?.longitude ?? null,
    })
    .select('id, started_at')
    .single();

  if (error) throw new Error(error.message);
  return { id: data.id, started_at: data.started_at };
}

export async function endAudit(auditId: number, startedAt: string): Promise<number> {
  const now = new Date();
  const start = new Date(startedAt);
  const durationSeconds = Math.max(0, Math.floor((now.getTime() - start.getTime()) / 1000));

  const { error } = await supabase
    .from('audits')
    .update({
      ended_at: now.toISOString(),
      duration_seconds: durationSeconds,
    })
    .eq('id', auditId);

  if (error) throw new Error(error.message);
  return durationSeconds;
}
