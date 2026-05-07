import { useState } from 'react';
import { View, Text, ActivityIndicator, Alert, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import * as Location from 'expo-location';
import * as ImagePicker from 'expo-image-picker';
import * as LocalAuthentication from 'expo-local-authentication';
import { markOnboardingComplete, setBiometricEnabled } from '../../lib/onboarding';
import AnimatedButton from '../../components/AnimatedButton';

type RowState = 'idle' | 'busy' | 'granted' | 'denied';

export default function OnboardingPermissionsScreen() {
  const router = useRouter();
  const [locationState, setLocationState] = useState<RowState>('idle');
  const [mediaState, setMediaState] = useState<RowState>('idle');
  const [biometricState, setBiometricState] = useState<RowState>('idle');
  const [finishing, setFinishing] = useState(false);

  const requestLocation = async () => {
    setLocationState('busy');
    const { status } = await Location.requestForegroundPermissionsAsync();
    setLocationState(status === 'granted' ? 'granted' : 'denied');
  };

  const requestMedia = async () => {
    setMediaState('busy');
    const cam = await ImagePicker.requestCameraPermissionsAsync();
    const lib = await ImagePicker.requestMediaLibraryPermissionsAsync();
    const ok = cam.status === 'granted' && lib.status === 'granted';
    setMediaState(ok ? 'granted' : 'denied');
  };

  const enableBiometric = async () => {
    setBiometricState('busy');
    if (Platform.OS === 'web') {
      await setBiometricEnabled(false);
      setBiometricState('denied');
      Alert.alert('Not supported', 'Fingerprint sign-in is only available on mobile.');
      return;
    }
    const hasHardware = await LocalAuthentication.hasHardwareAsync();
    const isEnrolled = await LocalAuthentication.isEnrolledAsync();
    if (!hasHardware || !isEnrolled) {
      setBiometricState('denied');
      Alert.alert(
        'Not available',
        !hasHardware
          ? 'This device does not support biometric authentication.'
          : 'No fingerprint or face is enrolled in your device settings.'
      );
      return;
    }
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: 'Confirm to enable fingerprint sign-in',
      fallbackLabel: 'Use password',
      disableDeviceFallback: false,
    });
    if (result.success) {
      await setBiometricEnabled(true);
      setBiometricState('granted');
    } else {
      setBiometricState('denied');
    }
  };

  const finish = async () => {
    setFinishing(true);
    await markOnboardingComplete();
    router.replace('/home');
  };

  return (
    <View className="flex-1 bg-gray-900 px-8 pt-20 pb-10">
      <Text className="text-white text-2xl font-bold mb-2">Permissions</Text>
      <Text className="text-gray-400 text-sm mb-8">
        Tap each row to grant. You can change these later in your device settings.
      </Text>

      <PermissionRow
        title="Location"
        body="Required to record store check-ins and audits."
        state={locationState}
        onRequest={requestLocation}
      />
      <PermissionRow
        title="Camera & Photos"
        body="Required to capture and attach store photos."
        state={mediaState}
        onRequest={requestMedia}
      />
      <PermissionRow
        title="Fingerprint sign-in"
        body="Skip the password on future logins."
        state={biometricState}
        onRequest={enableBiometric}
      />

      <View className="flex-1" />

      <AnimatedButton
        className={`h-12 rounded-lg items-center justify-center ${
          finishing ? 'bg-blue-800/50' : 'bg-blue-600'
        }`}
        onPress={finish}
        disabled={finishing}
      >
        {finishing ? (
          <ActivityIndicator color="#fff" size="small" />
        ) : (
          <Text className="text-white text-sm font-semibold">Continue</Text>
        )}
      </AnimatedButton>
    </View>
  );
}

function PermissionRow({
  title,
  body,
  state,
  onRequest,
}: {
  title: string;
  body: string;
  state: RowState;
  onRequest: () => void;
}) {
  const granted = state === 'granted';
  const denied = state === 'denied';
  const busy = state === 'busy';
  return (
    <View className="bg-gray-800 border border-gray-700 rounded-lg p-4 mb-3">
      <View className="flex-row items-center justify-between mb-1">
        <Text className="text-white text-sm font-semibold">{title}</Text>
        {granted ? (
          <Text className="text-emerald-400 text-xs font-semibold">Granted</Text>
        ) : denied ? (
          <Text className="text-amber-400 text-xs">Skipped</Text>
        ) : null}
      </View>
      <Text className="text-gray-400 text-xs mb-3">{body}</Text>
      {!granted && (
        <AnimatedButton
          className={`h-9 rounded-md items-center justify-center ${
            busy ? 'bg-blue-800/50' : denied ? 'bg-gray-700' : 'bg-blue-600'
          }`}
          onPress={onRequest}
          disabled={busy}
        >
          {busy ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <Text className="text-white text-xs font-semibold">
              {denied ? 'Try again' : 'Enable'}
            </Text>
          )}
        </AnimatedButton>
      )}
    </View>
  );
}
