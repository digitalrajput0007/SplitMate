import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Animated, TouchableOpacity } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Spacing, Typography, BorderRadius, Shadows } from '../theme';
import { useTheme } from '../context/ThemeContext';

/**
 * Non-blocking network status banner.
 * Allows users to continue browsing cached groups/expenses and queuing writes while offline.
 */
export const OfflineOverlay = () => {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [isOffline, setIsOffline] = useState(false);
  const [showBackOnline, setShowBackOnline] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  const wasOfflineRef = useRef(false);
  const slideAnim = useRef(new Animated.Value(-96)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;
  const backOnlineTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const showBanner = () => {
      Animated.parallel([
        Animated.spring(slideAnim, {
          toValue: 0,
          friction: 9,
          tension: 65,
          useNativeDriver: true,
        }),
        Animated.timing(opacityAnim, {
          toValue: 1,
          duration: 200,
          useNativeDriver: true,
        }),
      ]).start();
    };

    const hideBanner = (onDone?: () => void) => {
      Animated.parallel([
        Animated.timing(slideAnim, {
          toValue: -96,
          duration: 220,
          useNativeDriver: true,
        }),
        Animated.timing(opacityAnim, {
          toValue: 0,
          duration: 200,
          useNativeDriver: true,
        }),
      ]).start(() => onDone?.());
    };

    const unsubscribe = NetInfo.addEventListener((state) => {
      const offlineNow = state.isConnected === false;

      if (offlineNow) {
        if (backOnlineTimerRef.current) {
          clearTimeout(backOnlineTimerRef.current);
          backOnlineTimerRef.current = null;
        }
        wasOfflineRef.current = true;
        setShowBackOnline(false);
        setDismissed(false);
        setIsOffline(true);
        showBanner();
      } else {
        setIsOffline(false);
        if (wasOfflineRef.current) {
          wasOfflineRef.current = false;
          setShowBackOnline(true);
          setDismissed(false);
          showBanner();
          backOnlineTimerRef.current = setTimeout(() => {
            hideBanner(() => setShowBackOnline(false));
          }, 2200);
        } else {
          hideBanner();
        }
      }
    });

    return () => {
      unsubscribe();
      if (backOnlineTimerRef.current) clearTimeout(backOnlineTimerRef.current);
    };
  }, [slideAnim, opacityAnim]);

  if ((!isOffline && !showBackOnline) || dismissed) return null;

  const isSuccess = showBackOnline && !isOffline;

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.wrapper,
        { top: Math.max(insets.top, 12) + 8 },
      ]}
    >
      <Animated.View
        style={[
          styles.banner,
          {
            opacity: opacityAnim,
            transform: [{ translateY: slideAnim }],
            backgroundColor: isSuccess ? colors.positiveContainer : colors.errorContainer,
            borderColor: isSuccess ? colors.positive : colors.error,
          },
        ]}
      >
        <MaterialIcons
          name={isSuccess ? 'wifi' : 'wifi-off'}
          size={18}
          color={isSuccess ? colors.positiveText : colors.error}
        />
        <View style={styles.textCol}>
          <Text
            style={[
              styles.title,
              { color: isSuccess ? colors.positiveText : colors.onErrorContainer },
            ]}
          >
            {isSuccess ? 'Back online' : "You're offline"}
          </Text>
          <Text
            style={[
              styles.subtitle,
              { color: isSuccess ? colors.positiveText : colors.onErrorContainer },
            ]}
            numberOfLines={1}
          >
            {isSuccess
              ? 'Syncing latest changes...'
              : 'Viewing cached data • Changes sync automatically'}
          </Text>
        </View>
        {!isSuccess && (
          <TouchableOpacity
            onPress={() => setDismissed(true)}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            style={styles.closeBtn}
          >
            <MaterialIcons name="close" size={18} color={colors.onErrorContainer} />
          </TouchableOpacity>
        )}
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: Spacing.containerMargin,
    right: Spacing.containerMargin,
    zIndex: 9999,
    elevation: 9999,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: 10,
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
    ...Shadows.cardElevated,
  },
  textCol: {
    flex: 1,
  },
  title: {
    ...Typography.labelMd,
    fontWeight: '700',
    fontSize: 12.5,
  },
  subtitle: {
    ...Typography.bodySm,
    fontSize: 11,
    opacity: 0.9,
  },
  closeBtn: {
    padding: 2,
  },
});
