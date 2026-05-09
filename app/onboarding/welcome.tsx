import { useEffect, useRef } from 'react';
import { View, Text, Animated, Easing, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { T, alpha } from '../../lib/tokens';
import BrandMark from '../../components/rep/BrandMark';
import GradientButton from '../../components/rep/GradientButton';

const PERMS = [
  {
    icon: '⌖',
    tone: T.orange,
    title: 'Location',
    body: 'so we know which store you\'re at',
  },
  {
    icon: '⊙',
    tone: T.magenta,
    title: 'Camera & photos',
    body: 'for planogram and shelf photos',
  },
  {
    icon: '◑',
    tone: T.cyan,
    title: 'Fingerprint',
    body: 'skip the password next time',
  },
] as const;

export default function OnboardingWelcomeScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const logoOpacity = useRef(new Animated.Value(0)).current;
  const logoScale = useRef(new Animated.Value(0.8)).current;
  const titleOpacity = useRef(new Animated.Value(0)).current;
  const titleY = useRef(new Animated.Value(12)).current;
  const subtitleOpacity = useRef(new Animated.Value(0)).current;
  const subtitleY = useRef(new Animated.Value(12)).current;
  const bodyOpacity = useRef(new Animated.Value(0)).current;
  const bodyY = useRef(new Animated.Value(16)).current;
  const buttonOpacity = useRef(new Animated.Value(0)).current;
  const buttonY = useRef(new Animated.Value(16)).current;

  useEffect(() => {
    const fade = (val: Animated.Value, to: number, duration: number, delay = 0) =>
      Animated.timing(val, {
        toValue: to,
        duration,
        delay,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      });

    Animated.parallel([
      fade(logoOpacity, 1, 500),
      Animated.timing(logoScale, {
        toValue: 1,
        duration: 600,
        easing: Easing.out(Easing.back(1.2)),
        useNativeDriver: true,
      }),
      fade(titleOpacity, 1, 350, 400),
      fade(titleY, 0, 350, 400),
      fade(subtitleOpacity, 1, 350, 650),
      fade(subtitleY, 0, 350, 650),
      fade(bodyOpacity, 1, 400, 1000),
      fade(bodyY, 0, 400, 1000),
      fade(buttonOpacity, 1, 350, 1400),
      fade(buttonY, 0, 350, 1400),
    ]).start();
  }, []);

  return (
    <View style={{ flex: 1, backgroundColor: T.bg }}>
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: 24,
          paddingTop: 80,
          paddingBottom: 16,
          flexGrow: 1,
        }}
        showsVerticalScrollIndicator={false}
      >
        <View style={{ alignItems: 'center', marginBottom: 28 }}>
          <Animated.View
            style={{
              opacity: logoOpacity,
              transform: [{ scale: logoScale }],
            }}
          >
            <BrandMark size={104} />
          </Animated.View>
        </View>

        <Animated.Text
          style={{
            opacity: subtitleOpacity,
            transform: [{ translateY: subtitleY }],
            color: T.orange,
            fontSize: 12,
            fontWeight: '700',
            letterSpacing: 0.8,
            textAlign: 'center',
            textTransform: 'uppercase',
            marginBottom: 8,
          }}
        >
          Welcome aboard
        </Animated.Text>

        <Animated.Text
          style={{
            opacity: titleOpacity,
            transform: [{ translateY: titleY }],
            color: T.ink,
            fontSize: 32,
            fontWeight: '700',
            letterSpacing: -0.8,
            lineHeight: 36,
            textAlign: 'center',
            marginBottom: 14,
          }}
        >
          Let's get your{'\n'}device set up.
        </Animated.Text>

        <Animated.Text
          style={{
            opacity: subtitleOpacity,
            transform: [{ translateY: subtitleY }],
            color: T.dim,
            fontSize: 14,
            lineHeight: 22,
            textAlign: 'center',
            marginBottom: 28,
            paddingHorizontal: 12,
          }}
        >
          On the next step we'll ask for a few permissions so the app can work for you in the field.
        </Animated.Text>

        <Animated.View
          style={{
            opacity: bodyOpacity,
            transform: [{ translateY: bodyY }],
            gap: 10,
          }}
        >
          {PERMS.map((p) => (
            <View
              key={p.title}
              style={{
                backgroundColor: T.card,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: T.line,
                paddingHorizontal: 14,
                paddingVertical: 14,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 14,
              }}
            >
              <View
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 12,
                  backgroundColor: alpha(p.tone, 0.18),
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ color: p.tone, fontSize: 20 }}>{p.icon}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: T.ink, fontSize: 14.5, fontWeight: '600' }}>{p.title}</Text>
                <Text style={{ color: T.dim, fontSize: 12, marginTop: 2 }}>{p.body}</Text>
              </View>
            </View>
          ))}
        </Animated.View>

        <View style={{ flex: 1, minHeight: 16 }} />
      </ScrollView>

      <Animated.View
        style={{
          opacity: buttonOpacity,
          transform: [{ translateY: buttonY }],
          paddingHorizontal: 24,
          paddingTop: 8,
          paddingBottom: 16 + insets.bottom,
          backgroundColor: T.bg,
          borderTopWidth: 1,
          borderTopColor: T.line,
        }}
      >
        <GradientButton label="Continue →" onPress={() => router.replace('/onboarding/permissions')} />
      </Animated.View>
    </View>
  );
}
