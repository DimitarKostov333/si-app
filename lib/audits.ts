import { supabase } from './supabase';
import { enqueueDbUpdate } from './offline-queue';

export type AuditHandle = {
  id: number;
  started_at: string;
};

export type EndAuditResult = {
  durationSeconds: number;
  queued: boolean;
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

export async function endAudit(auditId: number, startedAt: string): Promise<EndAuditResult> {
  const now = new Date();
  const start = new Date(startedAt);
  const durationSeconds = Math.max(0, Math.floor((now.getTime() - start.getTime()) / 1000));
  const update = {
    ended_at: now.toISOString(),
    duration_seconds: durationSeconds,
  };

  try {
    const { error } = await supabase
      .from('audits')
      .update(update)
      .eq('id', auditId);

    if (error) throw new Error(error.message);
    return { durationSeconds, queued: false };
  } catch (e) {
    // Network/server failure: persist the close so the visit is reliably
    // marked done once connectivity returns.
    await enqueueDbUpdate('audits', { id: auditId }, update);
    return { durationSeconds, queued: true };
  }
}
