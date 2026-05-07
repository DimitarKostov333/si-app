import { useEffect, useRef } from 'react';
import { View, Text, Animated, Easing } from 'react-native';
import { useRouter } from 'expo-router';
import AnimatedButton from '../../components/AnimatedButton';

export default function OnboardingWelcomeScreen() {
  const router = useRouter();

  const logoOpacity = useRef(new Animated.Value(0)).current;
  const logoScale = useRef(new Animated.Value(0.7)).current;
  const titleOpacity = useRef(new Animated.Value(0)).current;
  const titleY = useRef(new Animated.Value(12)).current;
  const subtitleOpacity = useRef(new Animated.Value(0)).current;
  const subtitleY = useRef(new Animated.Value(12)).current;
  const bodyOpacity = useRef(new Animated.Value(0)).current;
  const bodyY = useRef(new Animated.Value(12)).current;
  const buttonOpacity = useRef(new Animated.Value(0)).current;
  const buttonY = useRef(new Animated.Value(16)).current;
  const halo = useRef(new Animated.Value(0.3)).current;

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
      fade(logoOpacity, 1, 400),
      Animated.timing(logoScale, {
        toValue: 1,
        duration: 500,
        easing: Easing.out(Easing.back(1.4)),
        useNativeDriver: true,
      }),
      fade(titleOpacity, 1, 300, 350),
      fade(titleY, 0, 300, 350),
      fade(subtitleOpacity, 1, 300, 600),
      fade(subtitleY, 0, 300, 600),
      fade(bodyOpacity, 1, 350, 950),
      fade(bodyY, 0, 350, 950),
      fade(buttonOpacity, 1, 300, 1300),
      fade(buttonY, 0, 300, 1300),
    ]).start();

    Animated.loop(
      Animated.sequence([
        Animated.timing(halo, {
          toValue: 0.7,
          duration: 1400,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(halo, {
          toValue: 0.3,
          duration: 1400,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    ).start();
  }, []);

  return (
    <View className="flex-1 bg-gray-900 px-8 justify-between py-20">
      <View className="flex-1 justify-center items-center">
        <View className="items-center mb-12">
          <Animated.View
            style={{
              position: 'absolute',
              width: 180,
              height: 180,
              borderRadius: 90,
              backgroundColor: '#3b82f6',
              opacity: halo,
              transform: [{ scale: 1.1 }],
            }}
          />
          <Animated.View
            style={{
              opacity: logoOpacity,
              transform: [{ scale: logoScale }],
              alignItems: 'center',
            }}
          >
            <Text className="text-blue-400 text-xs tracking-[6px] font-light">SALES</Text>
            <Text className="text-white text-4xl font-bold tracking-widest">INNOVATIONS</Text>
          </Animated.View>
        </View>

        <Animated.Text
          style={{ opacity: titleOpacity, transform: [{ translateY: titleY }] }}
          className="text-white text-2xl font-bold mb-2"
        >
          Welcome aboard
        </Animated.Text>

        <Animated.Text
          style={{ opacity: subtitleOpacity, transform: [{ translateY: subtitleY }] }}
          className="text-blue-400 text-sm mb-8 text-center"
        >
          Let's get your device set up
        </Animated.Text>

        <Animated.Text
          style={{ opacity: bodyOpacity, transform: [{ translateY: bodyY }] }}
          className="text-gray-400 text-sm text-center leading-6 px-4"
        >
          On the next step we'll ask for a few permissions so the app can work for you in the field:
          {'\n\n'}• Location — for store check-ins
          {'\n'}• Camera & photos — to capture store images
          {'\n'}• Fingerprint — for one-tap sign-in next time
        </Animated.Text>
      </View>

      <Animated.View
        style={{ opacity: buttonOpacity, transform: [{ translateY: buttonY }] }}
      >
        <AnimatedButton
          className="h-12 rounded-lg items-center justify-center bg-blue-600"
          onPress={() => router.replace('/onboarding/permissions')}
        >
          <Text className="text-white text-sm font-semibold">Continue</Text>
        </AnimatedButton>
      </Animated.View>
    </View>
  );
}
