import * as FileSystem from 'expo-file-system/legacy';
import { atomicWriteString, readStringWithRecovery } from './atomic-fs';
import { log } from './log';

// Persistent log of records that were lost — either because they hit
// MAX_ATTEMPTS in flushQueue and got dropped, or because a disk write
// failed and the in-memory state could not be saved. Visible to the user
// via a banner on /home so silent loss becomes visible loss.

const FILE = FileSystem.documentDirectory ? FileSystem.documentDirectory + 'failures.json' : null;

export type FailureKind = 'drop' | 'persist';

export type FailureRecord = {
  id: string;
  kind: FailureKind;
  summary: string; // short rep-readable description
  reason: string; // last error string
  at: number; // ms epoch
};

function newId(): string {
  return `${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

async function read(): Promise<FailureRecord[]> {
  if (!FILE) return [];
  try {
    const raw = await readStringWithRecovery(FILE);
    if (raw === null) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function write(list: FailureRecord[]): Promise<void> {
  if (!FILE) return;
  try {
    await atomicWriteString(FILE, JSON.stringify(list));
  } catch {
    // best effort — nothing useful to do if even failures.json won't persist
  }
}

export async function recordFailure(args: {
  kind: FailureKind;
  summary: string;
  reason: string;
}): Promise<void> {
  const list = await read();
  list.push({
    id: newId(),
    kind: args.kind,
    summary: args.summary,
    reason: args.reason,
    at: Date.now(),
  });
  // Cap to avoid unbounded growth — only the most recent 50 are useful.
  while (list.length > 50) list.shift();
  await write(list);
  log('failure.recorded', { kind: args.kind, summary: args.summary });
}

export async function getFailures(): Promise<FailureRecord[]> {
  return read();
}

export async function clearFailures(): Promise<void> {
  await write([]);
  log('failure.cleared');
}
