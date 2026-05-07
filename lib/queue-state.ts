export type QueueState =
  | { status: 'idle' }
  | { status: 'uploading'; current: number; total: number };

let state: QueueState = { status: 'idle' };
let listeners: Array<(s: QueueState) => void> = [];

export function getQueueState(): QueueState {
  return state;
}

export function setQueueState(next: QueueState): void {
  state = next;
  for (const fn of listeners) fn(state);
}

export function subscribeQueueState(fn: (s: QueueState) => void): () => void {
  listeners.push(fn);
  fn(state);
  return () => {
    listeners = listeners.filter((l) => l !== fn);
  };
}
