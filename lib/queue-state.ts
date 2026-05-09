export type QueueState = {
  status: 'idle' | 'uploading';
  current: number;
  total: number;
  pending: number;
  lastSyncedAt: number | null;
};

let state: QueueState = {
  status: 'idle',
  current: 0,
  total: 0,
  pending: 0,
  lastSyncedAt: null,
};

let listeners: Array<(s: QueueState) => void> = [];

function emit() {
  for (const fn of listeners) fn(state);
}

export function getQueueState(): QueueState {
  return state;
}

export function setQueueState(next: Partial<QueueState>): void {
  state = { ...state, ...next };
  emit();
}

export function setPending(pending: number): void {
  if (state.pending === pending) return;
  state = { ...state, pending };
  emit();
}

export function markSyncedNow(): void {
  state = { ...state, lastSyncedAt: Date.now() };
  emit();
}

export function subscribeQueueState(fn: (s: QueueState) => void): () => void {
  listeners.push(fn);
  fn(state);
  return () => {
    listeners = listeners.filter((l) => l !== fn);
  };
}
