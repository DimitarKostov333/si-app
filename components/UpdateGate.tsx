import { useEffect, useState, useRef } from 'react';
import { View, Text, TouchableOpacity, Linking, Alert } from 'react-native';
import Constants from 'expo-constants';
import { checkVersion, VersionStatus } from '../lib/version-check';

export default function UpdateGate({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<VersionStatus | null>(null);
  const softShown = useRef(false);

  useEffect(() => {
    checkVersion().then(setStatus);
  }, []);

  useEffect(() => {
    if (status?.state === 'soft' && !softShown.current) {
      softShown.current = true;
      const url = status.downloadUrl;
      Alert.alert(
        'Update available',
        `A newer version (${status.latest}) is available. You're on ${Constants.expoConfig?.version ?? 'an older version'}.`,
        url
          ? [
              { text: 'Later', style: 'cancel' },
              { text: 'Update', onPress: () => Linking.openURL(url) },
            ]
          : [{ text: 'OK' }]
      );
    }
  }, [status]);

  if (status?.state === 'force') {
    const url = status.downloadUrl;
    return (
      <View className="flex-1 bg-gray-900 px-8 justify-center items-center">
        <View className="mb-10 items-center">
          <Text className="text-blue-400 text-xs tracking-[4px] font-light">SALES</Text>
          <Text className="text-white text-3xl font-bold tracking-widest">INNOVATIONS</Text>
        </View>
        <Text className="text-white text-xl font-bold mb-3">Update Required</Text>
        <Text className="text-gray-400 text-sm text-center mb-6">
          You're on version {Constants.expoConfig?.version ?? '?'}. Minimum supported is {status.minimum}.
        </Text>
        {url ? (
          <TouchableOpacity
            className="h-12 px-8 bg-blue-600 rounded-lg items-center justify-center"
            onPress={() => Linking.openURL(url)}
          >
            <Text className="text-white text-sm font-semibold">Download Update</Text>
          </TouchableOpacity>
        ) : (
          <Text className="text-gray-500 text-xs text-center">
            Please contact your administrator for a new build.
          </Text>
        )}
      </View>
    );
  }

  return <>{children}</>;
}
