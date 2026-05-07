import { useEffect, useState } from 'react';
import { View, Text, ActivityIndicator } from 'react-native';
import { getQueueState, subscribeQueueState, QueueState } from '../lib/queue-state';

export default function UploadIndicator() {
  const [state, setState] = useState<QueueState>(getQueueState());

  useEffect(() => subscribeQueueState(setState), []);

  if (state.status === 'idle') return null;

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
      <View className="flex-row items-center bg-blue-600 rounded-full px-4 py-2 shadow-lg">
        <ActivityIndicator color="#fff" size="small" />
        <Text className="text-white text-xs font-semibold ml-2">
          Uploading {state.current} of {state.total}…
        </Text>
      </View>
    </View>
  );
}
