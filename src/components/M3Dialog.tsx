import React, { useEffect, useRef } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TouchableWithoutFeedback,
  Animated,
  Easing,
} from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Typography, BorderRadius, Shadows } from '../constants/theme';
import { useTheme } from '../context/ThemeContext';

export interface M3DialogProps {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onDismiss: () => void;
  destructive?: boolean;
  type?: 'info' | 'success' | 'warning' | 'error' | 'confirm';
  icon?: keyof typeof MaterialIcons.glyphMap;
}

export function M3Dialog({
  visible,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  onConfirm,
  onDismiss,
  destructive = false,
  type,
  icon,
}: M3DialogProps) {
  const { colors, isDark } = useTheme();

  const backdropOpacity = useRef(new Animated.Value(0)).current;
  const dialogScale = useRef(new Animated.Value(0.96)).current;
  const dialogOpacity = useRef(new Animated.Value(0)).current;
  const isClosingRef = useRef(false);
  const hasAnimatedInRef = useRef(false);
  const showFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearShowFallbackTimer = () => {
    if (showFallbackTimerRef.current) {
      clearTimeout(showFallbackTimerRef.current);
      showFallbackTimerRef.current = null;
    }
  };

  const animateIn = () => {
    clearShowFallbackTimer();
    if (isClosingRef.current || hasAnimatedInRef.current) return;
    hasAnimatedInRef.current = true;

    Animated.parallel([
      Animated.timing(backdropOpacity, {
        toValue: 1,
        duration: 150,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(dialogScale, {
        toValue: 1,
        duration: 160,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(dialogOpacity, {
        toValue: 1,
        duration: 140,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  };

  useEffect(() => {
    if (visible) {
      isClosingRef.current = false;
      hasAnimatedInRef.current = false;
      clearShowFallbackTimer();
      showFallbackTimerRef.current = setTimeout(animateIn, 60);
    } else {
      clearShowFallbackTimer();
      backdropOpacity.stopAnimation();
      dialogScale.stopAnimation();
      dialogOpacity.stopAnimation();
      backdropOpacity.setValue(0);
      dialogScale.setValue(0.96);
      dialogOpacity.setValue(0);
      hasAnimatedInRef.current = false;
      isClosingRef.current = false;
    }
    return clearShowFallbackTimer;
  }, [visible]);

  if (!visible) return null;

  const resolvedType = type || (destructive ? 'error' : 'info');

  const getBadgeConfig = () => {
    if (resolvedType === 'error') {
      return {
        icon: icon || ('error-outline' as const),
        color: isDark ? '#F87171' : '#DC2626',
        bg: isDark ? 'rgba(220, 38, 38, 0.2)' : '#FEE2E2',
        border: isDark ? '#DC2626' : '#FECACA',
      };
    }
    if (resolvedType === 'success') {
      return {
        icon: icon || ('check-circle' as const),
        color: isDark ? '#34D399' : '#059669',
        bg: isDark ? 'rgba(5, 150, 105, 0.2)' : '#DCFCE7',
        border: isDark ? '#059669' : '#BBF7D0',
      };
    }
    if (resolvedType === 'warning') {
      return {
        icon: icon || ('warning' as const),
        color: isDark ? '#FBBF24' : '#D97706',
        bg: isDark ? 'rgba(217, 119, 6, 0.2)' : '#FEF3C7',
        border: isDark ? '#D97706' : '#FDE68A',
      };
    }
    return {
      icon: icon || ('info-outline' as const),
      color: colors.primary,
      bg: isDark ? 'rgba(56, 189, 248, 0.2)' : '#E0F2FE',
      border: isDark ? colors.primary : '#BAE6FD',
    };
  };

  const badgeConfig = getBadgeConfig();

  const runCloseAnimation = (done: () => void) => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;

    backdropOpacity.stopAnimation();
    dialogScale.stopAnimation();
    dialogOpacity.stopAnimation();

    Animated.parallel([
      Animated.timing(backdropOpacity, {
        toValue: 0,
        duration: 110,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
      Animated.timing(dialogScale, {
        toValue: 0.96,
        duration: 110,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
      Animated.timing(dialogOpacity, {
        toValue: 0,
        duration: 110,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
    ]).start(({ finished }) => {
      isClosingRef.current = false;
      if (finished) {
        backdropOpacity.setValue(0);
        dialogScale.setValue(0.96);
        dialogOpacity.setValue(0);
        hasAnimatedInRef.current = false;
        done();
      }
    });
  };

  const handleDismiss = () => runCloseAnimation(onDismiss);
  const handleConfirm = () => runCloseAnimation(onConfirm);

  return (
    <Modal visible={visible} transparent animationType="none" onShow={animateIn} onRequestClose={handleDismiss} statusBarTranslucent>
      <View style={styles.root} collapsable={false}>
        <TouchableWithoutFeedback onPress={handleDismiss}>
          <Animated.View style={[styles.backdropOverlay, { opacity: backdropOpacity }]} />
        </TouchableWithoutFeedback>
        <Animated.View
          style={[
            styles.card,
            {
              backgroundColor: colors.surfaceContainerLowest,
              borderColor: colors.divider,
              opacity: dialogOpacity,
              transform: [{ scale: dialogScale }],
            },
          ]}
        >
              {/* Animated Visual Brand Badge */}
              <View
                style={[
                  styles.iconBadge,
                  {
                    backgroundColor: badgeConfig.bg,
                    borderColor: badgeConfig.border,
                  },
                ]}
              >
                <MaterialIcons name={badgeConfig.icon} size={32} color={badgeConfig.color} />
              </View>

              <Text style={[styles.title, { color: colors.onSurface }]}>{title}</Text>
              <Text style={[styles.message, { color: colors.onSurfaceVariant }]}>{message}</Text>

              <View style={styles.actions}>
                {cancelLabel ? (
                  <TouchableOpacity
                    style={[styles.btn, { backgroundColor: isDark ? colors.surfaceContainerHigh : colors.surfaceContainerLow }]}
                    onPress={handleDismiss}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.btnText, { color: colors.onSurface }]}>{cancelLabel}</Text>
                  </TouchableOpacity>
                ) : null}

                <TouchableOpacity
                  style={[
                    styles.btn,
                    {
                      backgroundColor: destructive ? colors.error : colors.primary,
                      flex: cancelLabel ? 1 : 0,
                      minWidth: cancelLabel ? undefined : 120,
                    },
                  ]}
                  onPress={handleConfirm}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.btnText, { color: destructive ? colors.onError : colors.onPrimary }]}>
                    {confirmLabel}
                  </Text>
                </TouchableOpacity>
              </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  backdropOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
  },
  card: {
    width: '100%',
    maxWidth: 340,
    borderRadius: BorderRadius.xxl,
    paddingHorizontal: 24,
    paddingTop: 24,
    paddingBottom: 20,
    alignItems: 'center',
    borderWidth: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.16,
    shadowRadius: 20,
    elevation: 0,
  },
  iconBadge: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
    borderWidth: 1.5,
  },
  title: {
    ...Typography.titleLg,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 8,
    letterSpacing: -0.3,
  },
  message: {
    ...Typography.bodyMd,
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 20,
    paddingHorizontal: 4,
  },
  actions: {
    flexDirection: 'row',
    width: '100%',
    justifyContent: 'center',
    gap: 10,
    marginTop: 4,
  },
  btn: {
    flex: 1,
    height: 48,
    borderRadius: BorderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    elevation: 0,
  },
  btnText: {
    ...Typography.titleSm,
    fontWeight: '700',
  },
});
