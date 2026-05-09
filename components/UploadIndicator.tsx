import { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { getQueueState, subscribeQueueState, QueueState } from '../lib/queue-state';
import { T } from '../lib/tokens';

export default function UploadIndicator() {
  const [state, setState] = useState<QueueState>(getQueueState());

  useEffect(() => subscribeQueueState(setState), []);

  if (state.status !== 'uploading') return null;

  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        top: 60,
        left: 0,
        right: 0,
        alignItems: 'center',
        zIndex: 9999,
        elevation: 9999,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          backgroundColor: T.cyan,
          paddingHorizontal: 14,
          paddingVertical: 8,
          borderRadius: 999,
          shadowColor: '#000',
          shadowOpacity: 0.25,
          shadowOffset: { width: 0, height: 4 },
          shadowRadius: 8,
        }}
      >
        <ActivityIndicator color={T.bg} size="small" />
        <Text style={{ color: T.bg, fontSize: 12, fontWeight: '700' }}>
          Syncing {state.current} of {state.total}…
        </Text>
      </View>
    </View>
  );
}
