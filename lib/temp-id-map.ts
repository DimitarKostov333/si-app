import * as FileSystem from 'expo-file-system/legacy';
import { atomicWriteString, readStringWithRecovery } from './atomic-fs';

// Maps a client-generated negative temp audit_id to the real server-assigned id
// that flushQueue obtained. Persists across app launches so subsequent captures
// with the same temp id still resolve, even if the user kept capturing after
// the original flush completed.
const FILE = FileSystem.documentDirectory ? FileSystem.documentDirectory + 'audit_id_map.json' : null;

type MapShape = Record<string, number>;

async function read(): Promise<MapShape> {
  if (!FILE) return {};
  try {
    const raw = await readStringWithRecovery(FILE);
    if (raw === null) return {};
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

async function write(m: MapShape): Promise<void> {
  if (!FILE) return;
  try {
    await atomicWriteString(FILE, JSON.stringify(m));
  } catch {}
}

export async function setRealAuditId(temp: number, real: number): Promise<void> {
  const m = await read();
  m[String(temp)] = real;
  await write(m);
}

export async function getRealAuditId(id: number): Promise<number | null> {
  if (id >= 0) return id; // already a real server id
  const m = await read();
  const real = m[String(id)];
  return typeof real === 'number' ? real : null;
}

export async function loadAllMappings(): Promise<Map<number, number>> {
  const m = await read();
  const out = new Map<number, number>();
  for (const [k, v] of Object.entries(m)) {
    const n = Number(k);
    if (!Number.isNaN(n) && typeof v === 'number') out.set(n, v);
  }
  return out;
}

// Raw object form for diagnostics dumps.
export async function getAllMappingsRaw(): Promise<Record<string, number>> {
  return read();
}
