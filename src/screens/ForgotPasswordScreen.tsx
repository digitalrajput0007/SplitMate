import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { RootStackParamList } from '../navigation/types';
import { Spacing, BorderRadius, Typography, Shadows } from '../theme';
import { useTheme } from '../context/ThemeContext';
import { useDialog } from '../context/DialogContext';
import { OutlinedInput } from '../components/OutlinedInput';
import { sendOTPEmailHTTP, resetPassword, warmUpOTPService } from '../services/authService';
import { ENABLE_OTP } from '../config/appConfig';
import { findUserByEmail, UserProfile } from '../services/firestoreService';

type Props = NativeStackScreenProps<RootStackParamList, 'ForgotPassword'>;

export default function ForgotPasswordScreen({ navigation, route }: Props) {
  const { colors } = useTheme();
  const dialog = useDialog();
  const initialEmail = (route.params?.email || '').trim().toLowerCase();
  const [email, setEmail] = useState(route.params?.email || '');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const prefetchedProfilesRef = useRef<Map<string, UserProfile | null>>(new Map());

  // Pre-warm both OTP endpoints immediately when screen opens to eliminate cold-start delay
  useEffect(() => {
    warmUpOTPService();
  }, []);

  // Silently prefetch profile lookup while user reviews/types email so Send Code has zero pre-check lag
  useEffect(() => {
    const trimmed = email.trim().toLowerCase();
    if (!trimmed || !trimmed.includes('@') || !trimmed.includes('.')) return;
    if (prefetchedProfilesRef.current.has(trimmed)) return;

    let cancelled = false;
    const delayMs = trimmed === initialEmail ? 0 : 350;
    const timerId = setTimeout(() => {
      findUserByEmail(trimmed)
        .then((prof) => {
          if (!cancelled) {
            prefetchedProfilesRef.current.set(trimmed, prof);
          }
        })
        .catch(() => {});
    }, delayMs);

    return () => {
      cancelled = true;
      clearTimeout(timerId);
    };
  }, [email, initialEmail]);

  const handleResetRequest = async () => {
    const trimmedEmail = email.trim().toLowerCase();
    setErrorMessage('');
    setSuccessMessage('');

    if (!trimmedEmail || !trimmedEmail.includes('@') || !trimmedEmail.includes('.')) {
      setErrorMessage('Please enter a valid email address.');
      return;
    }

    setLoading(true);
    try {
      // Use cached profile lookup if available; otherwise resolve cleanly
      let existingUser: UserProfile | null = null;
      if (prefetchedProfilesRef.current.has(trimmedEmail)) {
        existingUser = prefetchedProfilesRef.current.get(trimmedEmail) || null;
      } else {
        existingUser = await findUserByEmail(trimmedEmail);
        prefetchedProfilesRef.current.set(trimmedEmail, existingUser);
      }

      if (existingUser && existingUser.authProvider === 'google') {
        setLoading(false);
        dialog.showAlert(
          'Google Account',
          'This email is registered using Google Sign-In. It does not have a separate password. Please sign in using the "Continue with Google" button.'
        );
        return;
      }

      if (ENABLE_OTP) {
        // mode 'reset' verifies account existence & sends OTP
        await sendOTPEmailHTTP(trimmedEmail, 'reset');
        setLoading(false);
        navigation.navigate('ResetPasswordOTP', { email: trimmedEmail });
      } else {
        await resetPassword(trimmedEmail);
        setLoading(false);
        setSuccessMessage('Password reset email sent! Please check your inbox.');
        dialog.showSuccess('Reset Link Sent', 'Password reset email sent! Please check your inbox.');
      }
    } catch (error: any) {
      setLoading(false);
      const msg = error?.message || 'Unable to process your reset request.';
      const lower = msg.toLowerCase();

      if (lower.includes('google')) {
        dialog.showAlert('Google Account', msg);
      } else if (lower.includes('too many') || lower.includes('rate')) {
        setErrorMessage(msg);
      } else if (lower.includes('no account') || lower.includes('not found')) {
        setErrorMessage(msg);
      } else {
        setErrorMessage(msg);
      }
    }
  };

  const isSubmitDisabled = loading || !email.trim() || !email.includes('@');

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1, backgroundColor: colors.background }}
      >
        <View style={styles.topBar}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => navigation.goBack()}
            accessibilityRole="button"
            accessibilityLabel="Go back"
          >
            <MaterialIcons name="arrow-back" size={24} color={colors.onBackground} />
          </TouchableOpacity>
        </View>

        <ScrollView
          style={{ flex: 1, backgroundColor: colors.background }}
          contentContainerStyle={[styles.scroll, { backgroundColor: colors.background }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={[styles.card, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}>
            <View style={[styles.iconContainer, { backgroundColor: colors.primaryContainer }]}>
              <MaterialIcons name="lock-reset" size={48} color={colors.primary} />
            </View>

            <Text style={[styles.title, { color: colors.onSurface }]}>Reset Password</Text>
            <Text style={[styles.subtitle, { color: colors.onSurfaceVariant }]}>
              {ENABLE_OTP
                ? "Enter your email and we'll send you a 6-digit code to reset your password."
                : "Enter your email and we'll send you a link to reset your password."}
            </Text>

            {!!errorMessage && (
              <View style={[styles.errorContainer, { backgroundColor: colors.errorContainer, borderColor: colors.error }]}>
                <MaterialIcons name="error-outline" size={18} color={colors.error} />
                <Text style={[styles.errorText, { color: colors.onErrorContainer }]}>{errorMessage}</Text>
              </View>
            )}

            {!!successMessage && (
              <View style={[styles.successContainer, { backgroundColor: colors.positiveContainer }]}>
                <Text style={[styles.successText, { color: colors.positiveText }]}>{successMessage}</Text>
              </View>
            )}

            <OutlinedInput
              label="Email Address"
              value={email}
              onChangeText={(text) => {
                setEmail(text);
                if (errorMessage) setErrorMessage('');
                if (successMessage) setSuccessMessage('');
              }}
              placeholder="Enter your email"
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
              textContentType="emailAddress"
              returnKeyType="done"
              onSubmitEditing={handleResetRequest}
            />

            <TouchableOpacity
              style={[
                styles.btn,
                { backgroundColor: colors.primary },
                isSubmitDisabled && { opacity: 0.5 },
              ]}
              onPress={handleResetRequest}
              disabled={isSubmitDisabled}
              activeOpacity={0.85}
            >
              {loading ? (
                <View style={styles.loadingRow}>
                  <ActivityIndicator color={colors.onPrimary} size="small" />
                  <Text style={[styles.btnText, { color: colors.onPrimary }]}>
                    {ENABLE_OTP ? 'Sending code...' : 'Sending link...'}
                  </Text>
                </View>
              ) : (
                <Text style={[styles.btnText, { color: colors.onPrimary }]}>
                  {ENABLE_OTP ? 'Send Code' : 'Send Reset Link'}
                </Text>
              )}
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  topBar: {
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: { flexGrow: 1, paddingHorizontal: Spacing.lg, paddingBottom: Spacing.xl, justifyContent: 'center' },
  card: {
    borderRadius: BorderRadius.xl,
    padding: Spacing.xl,
    alignItems: 'center',
    ...Shadows.card,
    borderWidth: 1,
  },
  iconContainer: {
    width: 80,
    height: 80,
    borderRadius: 40,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.lg,
  },
  title: { ...Typography.headlineSm, fontWeight: '700', marginBottom: Spacing.xs },
  subtitle: { ...Typography.bodyMd, textAlign: 'center', marginBottom: Spacing.xl, lineHeight: 22 },
  errorContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: BorderRadius.md,
    padding: Spacing.sm + 2,
    marginBottom: Spacing.md,
    borderWidth: 1,
    gap: 8,
    width: '100%',
  },
  errorText: {
    ...Typography.labelMd,
    flex: 1,
    fontSize: 13,
  },
  btn: {
    width: '100%',
    height: 56,
    borderRadius: BorderRadius.lg,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: Spacing.md,
    ...Shadows.button,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  btnText: { ...Typography.titleMd, fontWeight: '700' },
  successContainer: {
    padding: 12,
    borderRadius: 8,
    marginBottom: 16,
    width: '100%',
  },
  successText: {
    textAlign: 'center',
    fontSize: 14,
    fontWeight: '500',
  },
});
