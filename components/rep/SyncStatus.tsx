import { useEffect, useState } from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';
import { getQueueState, subscribeQueueState, QueueState } from '../../lib/queue-state';
import { flushQueue } from '../../lib/offline-queue';
import { T, alpha } from '../../lib/tokens';

function relativeTime(ts: number, now: number): string {
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  if (diffSec < 5) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

export default function SyncStatus() {
  const [state, setState] = useState<QueueState>(getQueueState());
  const [now, setNow] = useState(Date.now());

  useEffect(() => subscribeQueueState(setState), []);

  // Re-render once a minute so "5m ago" stays current.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  let tone: string = T.dim;
  let dot: string = T.dimmer;
  let label: string;

  if (state.status === 'uploading') {
    tone = T.cyan;
    dot = T.cyan;
    label = `Syncing ${state.current} / ${state.total}…`;
  } else if (state.pending > 0) {
    tone = T.gold;
    dot = T.gold;
    label = `${state.pending} pending`;
  } else if (state.lastSyncedAt) {
    tone = T.lime;
    dot = T.lime;
    label = `All synced · ${relativeTime(state.lastSyncedAt, now)}`;
  } else {
    label = 'Not yet synced';
  }

  const handleTap = () => {
    if (state.status === 'uploading') return;
    flushQueue().catch(() => {});
  };

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={handleTap}
      disabled={state.status === 'uploading'}
      style={{
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        backgroundColor: alpha(tone, 0.12),
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 999,
      }}
    >
      {state.status === 'uploading' ? (
        <ActivityIndicator color={tone} size="small" />
      ) : (
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: dot }} />
      )}
      <Text style={{ color: tone, fontSize: 11, fontWeight: '600', letterSpacing: 0.2 }}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}
