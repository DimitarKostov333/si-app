import * as FileSystem from 'expo-file-system/legacy';
import { atomicWriteString, readStringWithRecovery } from './atomic-fs';

const FILE_PATH = FileSystem.documentDirectory ? FileSystem.documentDirectory + 'audit_progress.json' : null;
const DRAFTS_PATH = FileSystem.documentDirectory ? FileSystem.documentDirectory + 'audit_drafts.json' : null;

type Progress = { auditId: number; step: string; updatedAt: string };

type DraftStore = {
  [auditId: string]: {
    [step: string]: { data: any; updatedAt: string };
  };
};

async function read(): Promise<Progress | null> {
  if (!FILE_PATH) return null;
  try {
    const raw = await readStringWithRecovery(FILE_PATH);
    if (raw === null) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function write(p: Progress | null): Promise<void> {
  if (!FILE_PATH) return;
  try {
    if (!p) {
      await FileSystem.deleteAsync(FILE_PATH, { idempotent: true });
      await FileSystem.deleteAsync(FILE_PATH + '.tmp', { idempotent: true });
      return;
    }
    await atomicWriteString(FILE_PATH, JSON.stringify(p));
  } catch {}
}

export async function setAuditStep(auditId: number, step: string): Promise<void> {
  await write({ auditId, step, updatedAt: new Date().toISOString() });
}

export async function getAuditStep(auditId: number): Promise<string | null> {
  const p = await read();
  if (!p || p.auditId !== auditId) return null;
  return p.step;
}

export async function clearAuditStep(): Promise<void> {
  await write(null);
}

async function readDrafts(): Promise<DraftStore> {
  if (!DRAFTS_PATH) return {};
  try {
    const raw = await readStringWithRecovery(DRAFTS_PATH);
    if (raw === null) return {};
    return JSON.parse(raw) as DraftStore;
  } catch {
    return {};
  }
}

async function writeDrafts(store: DraftStore): Promise<void> {
  if (!DRAFTS_PATH) return;
  try {
    await atomicWriteString(DRAFTS_PATH, JSON.stringify(store));
  } catch {}
}

export async function setFormDraft(auditId: number, step: string, data: any): Promise<void> {
  const store = await readDrafts();
  const key = String(auditId);
  if (!store[key]) store[key] = {};
  store[key][step] = { data, updatedAt: new Date().toISOString() };
  await writeDrafts(store);
}

export async function getFormDraft<T = any>(auditId: number, step: string): Promise<T | null> {
  const store = await readDrafts();
  const key = String(auditId);
  return (store[key]?.[step]?.data as T) ?? null;
}

export async function clearFormDraft(auditId: number, step: string): Promise<void> {
  const store = await readDrafts();
  const key = String(auditId);
  if (!store[key]) return;
  delete store[key][step];
  if (Object.keys(store[key]).length === 0) delete store[key];
  await writeDrafts(store);
}

export async function clearAllDrafts(auditId: number): Promise<void> {
  const store = await readDrafts();
  const key = String(auditId);
  if (!store[key]) return;
  delete store[key];
  await writeDrafts(store);
}

// Snapshot of every persisted draft and the last step, for diagnostics.
export async function getProgressSnapshot(): Promise<{ progress: Progress | null; drafts: DraftStore }> {
  const [progress, drafts] = await Promise.all([read(), readDrafts()]);
  return { progress, drafts };
}
