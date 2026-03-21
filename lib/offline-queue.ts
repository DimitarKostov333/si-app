import { Platform } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { supabase } from './supabase';

export type PendingRecord = {
  id: string;
  table: string;
  data: Record<string, any>;
  created_at: number;
};

const QUEUE_KEY = 'offline_queue';

async function readQueue(): Promise<PendingRecord[]> {
  try {
    if (Platform.OS === 'web') {
      const raw = localStorage.getItem(QUEUE_KEY);
      return raw ? JSON.parse(raw) : [];
    }
    const FileSystem = require('expo-file-system');
    const path = FileSystem.documentDirectory + 'offline_queue.json';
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
      return;
    }
    const FileSystem = require('expo-file-system');
    const path = FileSystem.documentDirectory + 'offline_queue.json';
    await FileSystem.writeAsStringAsync(path, JSON.stringify(queue));
  } catch {}
}

export async function enqueue(table: string, data: Record<string, any>): Promise<void> {
  const queue = await readQueue();
  queue.push({
    id: `${Date.now()}_${Math.random().toString(36).slice(2)}`,
    table,
    data,
    created_at: Date.now(),
  });
  await writeQueue(queue);
}

export async function flushQueue(): Promise<{ sent: number; failed: number }> {
  const queue = await readQueue();
  if (queue.length === 0) return { sent: 0, failed: 0 };

  let sent = 0;
  const remaining: PendingRecord[] = [];

  for (const record of queue) {
    const { error } = await supabase.from(record.table).insert(record.data);
    if (error) {
      remaining.push(record);
    } else {
      sent++;
    }
  }

  await writeQueue(remaining);
  return { sent, failed: remaining.length };
}

export async function getPendingCount(): Promise<number> {
  const queue = await readQueue();
  return queue.length;
}

let listenerStarted = false;

export function startQueueListener(): void {
  if (listenerStarted) return;
  listenerStarted = true;

  NetInfo.addEventListener((state) => {
    if (state.isConnected) {
      flushQueue();
    }
  });
}
