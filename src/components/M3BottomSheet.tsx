import React, { useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ScrollView,
  Animated,
  Easing,
  PanResponder,
  Dimensions,
} from 'react-native';
import { Typography, BorderRadius } from '../theme';
import { useTheme } from '../context/ThemeContext';

const SCREEN_HEIGHT = Math.max(Dimensions.get('screen').height, Dimensions.get('window').height);

export interface M3BottomSheetProps {
  visible: boolean;
  onDismiss?: () => void;
  onClose?: () => void;
  title?: string;
  children: React.ReactNode;
}

export function M3BottomSheet({ visible, onDismiss, onClose, title, children }: M3BottomSheetProps) {
  const { colors } = useTheme();
  const handleClose = onClose || onDismiss || (() => {});

  const translateY = useRef(new Animated.Value(SCREEN_HEIGHT)).current;
  const backdropOpacity = useRef(new Animated.Value(0)).current;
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
        duration: 180,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: 210,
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
      translateY.stopAnimation();
      backdropOpacity.stopAnimation();
      translateY.setValue(SCREEN_HEIGHT);
      backdropOpacity.setValue(0);
      hasAnimatedInRef.current = false;
      isClosingRef.current = false;
    }
    return clearShowFallbackTimer;
  }, [visible]);

  const dismissWithAnimation = () => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;
    Animated.parallel([
      Animated.timing(backdropOpacity, {
        toValue: 0,
        duration: 160,
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: SCREEN_HEIGHT,
        duration: 180,
        useNativeDriver: true,
      }),
    ]).start(() => {
      isClosingRef.current = false;
      handleClose();
    });
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, gestureState) => {
        return gestureState.dy > 5;
      },
      onPanResponderMove: (_, gestureState) => {
        if (gestureState.dy > 0) {
          translateY.setValue(gestureState.dy);
        }
      },
      onPanResponderRelease: (_, gestureState) => {
        if (gestureState.dy > 120 || gestureState.vy > 0.5) {
          dismissWithAnimation();
        } else {
          Animated.spring(translateY, {
            toValue: 0,
            useNativeDriver: true,
            bounciness: 4,
          }).start();
        }
      },
    })
  ).current;

  if (!visible) return null;

  return (
    <Modal visible={visible} transparent animationType="none" onShow={animateIn} onRequestClose={dismissWithAnimation} statusBarTranslucent>
      <View style={styles.root} collapsable={false}>
        <TouchableOpacity
          style={StyleSheet.absoluteFill}
          activeOpacity={1}
          onPress={dismissWithAnimation}
        >
          <Animated.View style={[styles.backdropOverlay, { opacity: backdropOpacity }]} />
        </TouchableOpacity>
        <Animated.View
          style={[
            styles.sheet,
            { backgroundColor: colors.surfaceContainerLowest, transform: [{ translateY }] },
          ]}
          onStartShouldSetResponder={() => true}
        >
          {/* Premium Drag Header */}
          <View style={styles.dragHeaderArea} {...panResponder.panHandlers}>
            <View style={[styles.handle, { backgroundColor: colors.outlineVariant }]} />
            {title && <Text style={[styles.title, { color: colors.onSurface }]}>{title}</Text>}
          </View>

          <ScrollView
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
            bounces={false}
          >
            {children}
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdropOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  sheet: {
    borderTopLeftRadius: BorderRadius.xl,
    borderTopRightRadius: BorderRadius.xl,
    paddingTop: 12,
    paddingHorizontal: 20,
    paddingBottom: 34,
    maxHeight: '82%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.14,
    shadowRadius: 16,
    elevation: 0,
  },
  dragHeaderArea: {
    width: '100%',
    paddingBottom: 8,
    alignItems: 'center',
  },
  handle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 14,
  },
  title: { ...Typography.titleMd, fontWeight: '700', alignSelf: 'flex-start', marginBottom: 8 },
  content: { gap: 16 },
});
