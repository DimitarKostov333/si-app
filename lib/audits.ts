import { supabase } from './supabase';
import { getCurrentUser } from './auth';
import { enqueueAuditInsert, enqueueDbUpdate } from './offline-queue';
import { log } from './log';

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
  const user = await getCurrentUser();
  if (!user) throw new Error('Not authenticated');

  const startedAt = new Date().toISOString();
  const payload = {
    user_id: user.id,
    store_id: storeId,
    started_at: startedAt,
    latitude: coords?.latitude ?? null,
    longitude: coords?.longitude ?? null,
  };

  try {
    const { data, error } = await supabase
      .from('audits')
      .insert(payload)
      .select('id, started_at')
      .single();
    if (error) throw new Error(error.message);
    log('startAudit.online', { id: data.id, store_id: storeId });
    return { id: data.id, started_at: data.started_at };
  } catch (e: any) {
    // Offline: assign a negative temp id used by child rows. flushQueue
    // replays the audit_insert first and rewrites every queued record's
    // audit_id (or match.id, for endAudit) from temp to real before insert.
    const localId = -Date.now();
    log('startAudit.queued', { local_audit_id: localId, store_id: storeId, error: e?.message });
    await enqueueAuditInsert(localId, payload);
    return { id: localId, started_at: startedAt };
  }
}

export async function setAuditOrderNumber(auditId: number, orderNumber: string): Promise<void> {
  const update = { order_number: orderNumber || null };
  try {
    const { error } = await supabase.from('audits').update(update).eq('id', auditId);
    if (error) throw new Error(error.message);
    log('setAuditOrderNumber.online', { id: auditId });
  } catch (e: any) {
    log('setAuditOrderNumber.queued', { id: auditId, error: e?.message });
    await enqueueDbUpdate('audits', { id: auditId }, update);
  }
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
    log('endAudit.online', { id: auditId, durationSeconds });
    return { durationSeconds, queued: false };
  } catch (e: any) {
    // Network/server failure: persist the close so the visit is reliably
    // marked done once connectivity returns.
    log('endAudit.queued', { id: auditId, durationSeconds, error: e?.message });
    await enqueueDbUpdate('audits', { id: auditId }, update);
    return { durationSeconds, queued: true };
  }
}
