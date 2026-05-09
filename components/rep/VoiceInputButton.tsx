import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Text, TouchableOpacity, Alert } from 'react-native';
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from 'expo-speech-recognition';
import { T, alpha } from '../../lib/tokens';

type Props = {
  onTranscript: (text: string) => void;
  disabled?: boolean;
};

export default function VoiceInputButton({ onTranscript, disabled }: Props) {
  const [listening, setListening] = useState(false);
  const lastTranscriptRef = useRef<string>('');
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!listening) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 700, easing: Easing.out(Easing.ease), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 700, easing: Easing.in(Easing.ease), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [listening, pulse]);

  useSpeechRecognitionEvent('result', (e) => {
    const transcript = e.results?.[0]?.transcript ?? '';
    if (transcript) lastTranscriptRef.current = transcript;
  });

  useSpeechRecognitionEvent('end', () => {
    setListening(false);
    const text = lastTranscriptRef.current.trim();
    if (text) {
      onTranscript(text);
      lastTranscriptRef.current = '';
    }
  });

  useSpeechRecognitionEvent('error', (e) => {
    setListening(false);
    lastTranscriptRef.current = '';
    if (e.error && e.error !== 'no-speech' && e.error !== 'aborted') {
      Alert.alert('Voice error', e.message ?? e.error);
    }
  });

  const start = async () => {
    try {
      const result = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!result.granted) {
        Alert.alert('Permission needed', 'Allow microphone + speech recognition to dictate notes.');
        return;
      }
      lastTranscriptRef.current = '';
      ExpoSpeechRecognitionModule.start({
        lang: 'en-US',
        interimResults: true,
        continuous: false,
        maxAlternatives: 1,
      });
      setListening(true);
    } catch (e: any) {
      Alert.alert('Could not start voice', e.message ?? String(e));
    }
  };

  const stop = () => {
    ExpoSpeechRecognitionModule.stop();
  };

  const handlePress = () => {
    if (listening) stop();
    else start();
  };

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      disabled={disabled}
      onPress={handlePress}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 999,
        backgroundColor: listening ? alpha(T.red, 0.18) : alpha(T.cyan, 0.15),
        borderWidth: 1,
        borderColor: listening ? alpha(T.red, 0.4) : alpha(T.cyan, 0.35),
        opacity: disabled ? 0.5 : 1,
      }}
    >
      {listening ? (
        <Animated.View
          style={{
            width: 8,
            height: 8,
            borderRadius: 4,
            backgroundColor: T.red,
            opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }),
          }}
        />
      ) : (
        <Text style={{ color: T.cyan, fontSize: 13 }}>🎙</Text>
      )}
      <Text style={{ color: listening ? T.red : T.cyan, fontSize: 11.5, fontWeight: '700', letterSpacing: 0.3 }}>
        {listening ? 'STOP' : 'DICTATE'}
      </Text>
    </TouchableOpacity>
  );
}
