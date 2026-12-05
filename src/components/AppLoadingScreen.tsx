import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Animated, Easing, StatusBar } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle, Defs, RadialGradient as SVGRadialGradient, Stop } from 'react-native-svg';
import AppLogo from './AppLogo';
import { Typography, Spacing, BorderRadius } from '../theme';
import { useTheme } from '../context/ThemeContext';

const STATUS_MESSAGES = [
  'Loading your groups...',
  'Syncing expenses & balances...',
  'Preparing your dashboard...',
];

export const AppLoadingScreen = () => {
  const { isDark } = useTheme();
  const [statusIndex, setStatusIndex] = useState(0);

  const pulseAnim = useRef(new Animated.Value(0.96)).current;
  const orbitAnim = useRef(new Animated.Value(0)).current;
  const barAnim = useRef(new Animated.Value(0)).current;
  const fadeAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(fadeAnim, {
      toValue: 1,
      duration: 350,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();

    const pulseLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1.04,
          duration: 1100,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 0.96,
          duration: 1100,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );

    const orbitLoop = Animated.loop(
      Animated.timing(orbitAnim, {
        toValue: 1,
        duration: 2200,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );

    const barLoop = Animated.loop(
      Animated.timing(barAnim, {
        toValue: 1,
        duration: 1500,
        easing: Easing.inOut(Easing.cubic),
        useNativeDriver: true,
      })
    );

    pulseLoop.start();
    orbitLoop.start();
    barLoop.start();

    const statusTimer = setInterval(() => {
      setStatusIndex((prev) => (prev + 1) % STATUS_MESSAGES.length);
    }, 1800);

    return () => {
      pulseLoop.stop();
      orbitLoop.stop();
      barLoop.stop();
      clearInterval(statusTimer);
    };
  }, [fadeAnim, pulseAnim, orbitAnim, barAnim]);

  const orbitRotate = orbitAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  const barTranslateX = barAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-72, 168],
  });

  const gradientColors: [string, string, string] = isDark
    ? ['#090D16', '#0C4A6E', '#075985']
    : ['#075985', '#0284C7', '#0369A1'];

  return (
    <LinearGradient
      colors={gradientColors}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={styles.container}
    >
      <StatusBar barStyle="light-content" backgroundColor="transparent" translucent />

      {/* Ambient radial sky circles matching BalanceCard */}
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Svg height="100%" width="100%">
          <Defs>
            <SVGRadialGradient id="loadGlow1" cx="85%" cy="18%" rx="55%" ry="45%">
              <Stop offset="0%" stopColor="#38BDF8" stopOpacity={isDark ? '0.28' : '0.45'} />
              <Stop offset="100%" stopColor="#0284C7" stopOpacity="0" />
            </SVGRadialGradient>
            <SVGRadialGradient id="loadGlow2" cx="15%" cy="85%" rx="55%" ry="45%">
              <Stop offset="0%" stopColor="#BAE6FD" stopOpacity={isDark ? '0.16' : '0.28'} />
              <Stop offset="100%" stopColor="#0369A1" stopOpacity="0" />
            </SVGRadialGradient>
          </Defs>
          <Circle cx="85%" cy="18%" r="220" fill="url(#loadGlow1)" />
          <Circle cx="15%" cy="85%" r="210" fill="url(#loadGlow2)" />
        </Svg>
      </View>

      {/* Center Frosted Emblem + Brand Wordmark */}
      <Animated.View style={[styles.centerContent, { opacity: fadeAnim }]}>
        <View style={styles.emblemWrapper}>
          <View style={styles.orbitTrack} />
          <Animated.View
            style={[
              styles.orbitSpinner,
              { transform: [{ rotate: orbitRotate }] },
            ]}
          />
          <Animated.View
            style={[
              styles.logoGlassCard,
              { transform: [{ scale: pulseAnim }] },
            ]}
          >
            <AppLogo size={58} />
          </Animated.View>
        </View>

        <Text style={styles.brandTitle}>SplitMate</Text>
        <Text style={styles.brandTagline}>Split bills effortlessly</Text>
      </Animated.View>

      {/* Bottom Progress Bar + Status Message */}
      <Animated.View style={[styles.footer, { opacity: fadeAnim }]}>
        <View style={styles.progressTrack}>
          <Animated.View
            style={[
              styles.progressThumb,
              { transform: [{ translateX: barTranslateX }] },
            ]}
          />
        </View>
        <Text style={styles.statusText}>{STATUS_MESSAGES[statusIndex]}</Text>
      </Animated.View>
    </LinearGradient>
  );
};

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 72,
    paddingHorizontal: Spacing.xl,
    zIndex: 10000,
  },
  centerContent: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  emblemWrapper: {
    width: 116,
    height: 116,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.lg,
  },
  orbitTrack: {
    position: 'absolute',
    width: 116,
    height: 116,
    borderRadius: 58,
    borderWidth: 2,
    borderColor: 'rgba(186, 230, 253, 0.2)',
  },
  orbitSpinner: {
    position: 'absolute',
    width: 116,
    height: 116,
    borderRadius: 58,
    borderWidth: 2.5,
    borderColor: 'transparent',
    borderTopColor: '#E0F2FE',
    borderRightColor: 'rgba(125, 211, 252, 0.65)',
  },
  logoGlassCard: {
    width: 86,
    height: 86,
    borderRadius: BorderRadius.xl,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.28)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: {
    ...Typography.headlineLg,
    color: '#FFFFFF',
    fontSize: 32,
    fontFamily: Typography.fontFamilyBold,
    letterSpacing: -0.5,
  },
  brandTagline: {
    ...Typography.bodyMd,
    color: 'rgba(224, 242, 254, 0.85)',
    marginTop: 4,
    fontFamily: Typography.fontFamilyMedium,
  },
  footer: {
    alignItems: 'center',
    gap: 12,
  },
  progressTrack: {
    width: 168,
    height: 5,
    borderRadius: BorderRadius.full,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    overflow: 'hidden',
  },
  progressThumb: {
    width: 72,
    height: '100%',
    borderRadius: BorderRadius.full,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
  },
  statusText: {
    ...Typography.bodySm,
    color: '#E0F2FE',
    fontSize: 13,
    fontFamily: Typography.fontFamilyMedium,
    letterSpacing: 0.2,
  },
});
