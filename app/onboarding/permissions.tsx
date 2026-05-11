import { useState } from 'react';
import {
  View,
  Text,
  ActivityIndicator,
  Alert,
  Platform,
  TouchableOpacity,
  ScrollView,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Location from 'expo-location';
import * as ImagePicker from 'expo-image-picker';
import { Camera } from 'expo-camera';
import * as LocalAuthentication from 'expo-local-authentication';
import { markOnboardingComplete, setBiometricEnabled } from '../../lib/onboarding';
import { T, alpha } from '../../lib/tokens';
import GradientButton from '../../components/rep/GradientButton';

type RowState = 'idle' | 'busy' | 'granted' | 'denied';

type PermDef = {
  title: string;
  body: string;
  icon: string;
  tone: string;
};

export default function OnboardingPermissionsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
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
    const cam = await Camera.requestCameraPermissionsAsync();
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
          : 'No fingerprint or face is enrolled in your device settings.',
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

  const grantedCount = [locationState, mediaState, biometricState].filter((s) => s === 'granted').length;
  const allGranted = grantedCount === 3;

  return (
    <View style={{ flex: 1, backgroundColor: T.bg }}>
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: 24,
          paddingTop: 72,
          paddingBottom: 16,
          flexGrow: 1,
        }}
      >
        {/* Step indicator */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 36 }}>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: T.orange }} />
            <View style={{ width: 22, height: 6, borderRadius: 3, backgroundColor: T.orange }} />
          </View>
          <TouchableOpacity onPress={finish} hitSlop={8}>
            <Text style={{ fontSize: 13, color: T.dim, fontWeight: '600' }}>Skip</Text>
          </TouchableOpacity>
        </View>

        <Text style={{ fontSize: 12, color: T.orange, textTransform: 'uppercase', letterSpacing: 0.8, fontWeight: '700', marginBottom: 8 }}>
          Step 2 of 2
        </Text>
        <Text style={{ color: T.ink, fontSize: 30, fontWeight: '700', letterSpacing: -0.6, lineHeight: 34 }}>
          Turn on the basics.
        </Text>
        <Text style={{ color: T.dim, fontSize: 14.5, marginTop: 10, lineHeight: 22 }}>
          We need a few permissions to clock you into stores and capture audits. Tap each, then your device will pop a confirmation.
        </Text>

        <View style={{ marginTop: 24, gap: 10 }}>
          <PermissionCard
            def={{ title: 'Location', body: "so we know which store you're at", icon: '⌖', tone: T.orange }}
            state={locationState}
            onRequest={requestLocation}
          />
          <PermissionCard
            def={{ title: 'Camera & Photos', body: 'for planogram + shelf photos', icon: '⊙', tone: T.magenta }}
            state={mediaState}
            onRequest={requestMedia}
          />
          <PermissionCard
            def={{ title: 'Fingerprint sign-in', body: 'skip the password next time', icon: '◑', tone: T.cyan }}
            state={biometricState}
            onRequest={enableBiometric}
          />
        </View>

        <View style={{ marginTop: 18, paddingHorizontal: 4 }}>
          <Text style={{ color: T.dimmer, fontSize: 11.5, lineHeight: 16, textAlign: 'center' }}>
            You can change any of these later in your device's Settings.
          </Text>
        </View>

        <View style={{ flex: 1, minHeight: 12 }} />
      </ScrollView>

      <View
        style={{
          paddingHorizontal: 24,
          paddingTop: 8,
          paddingBottom: 16 + insets.bottom,
          backgroundColor: T.bg,
          borderTopWidth: 1,
          borderTopColor: T.line,
          gap: 6,
        }}
      >
        {grantedCount > 0 && grantedCount < 3 && (
          <Text style={{ color: T.dim, fontSize: 11, textAlign: 'center' }}>
            {grantedCount} of 3 enabled
          </Text>
        )}
        <GradientButton
          label={finishing ? 'Continuing…' : allGranted ? 'All set · continue →' : 'Continue →'}
          loading={finishing}
          disabled={finishing}
          tone={allGranted ? T.lime : T.orange}
          onPress={finish}
        />
      </View>
    </View>
  );
}

function PermissionCard({
  def,
  state,
  onRequest,
}: {
  def: PermDef;
  state: RowState;
  onRequest: () => void;
}) {
  const granted = state === 'granted';
  const busy = state === 'busy';
  const denied = state === 'denied';

  let borderColor: string = T.line;
  if (granted) borderColor = alpha(T.lime, 0.5);
  else if (denied) borderColor = alpha(T.red, 0.4);

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      disabled={busy || granted}
      onPress={onRequest}
      style={{
        backgroundColor: T.card,
        borderRadius: 18,
        borderWidth: 1,
        borderColor,
        paddingHorizontal: 14,
        paddingVertical: 14,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
      }}
    >
      <View
        style={{
          width: 44,
          height: 44,
          borderRadius: 12,
          backgroundColor: alpha(def.tone, 0.18),
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ color: def.tone, fontSize: 20 }}>{def.icon}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: T.ink, fontSize: 14.5, fontWeight: '600' }}>{def.title}</Text>
        <Text style={{ color: T.dim, fontSize: 12, marginTop: 2 }}>{def.body}</Text>
      </View>

      {busy ? (
        <View style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, backgroundColor: alpha(T.orange, 0.18) }}>
          <ActivityIndicator color={T.orange} size="small" />
        </View>
      ) : granted ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            backgroundColor: alpha(T.lime, 0.18),
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: 999,
          }}
        >
          <Text style={{ color: T.lime, fontSize: 11, fontWeight: '700' }}>✓ Granted</Text>
        </View>
      ) : denied ? (
        <View
          style={{
            backgroundColor: alpha(T.red, 0.18),
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: 999,
          }}
        >
          <Text style={{ color: T.red, fontSize: 11, fontWeight: '700' }}>Try again</Text>
        </View>
      ) : (
        <View
          style={{
            backgroundColor: alpha(def.tone, 0.18),
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: 999,
          }}
        >
          <Text style={{ color: def.tone, fontSize: 11, fontWeight: '700' }}>Enable</Text>
        </View>
      )}
    </TouchableOpacity>
  );
}
