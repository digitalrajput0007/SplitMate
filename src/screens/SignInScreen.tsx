import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { RootStackParamList } from '../navigation/types';
import { Spacing, BorderRadius, Typography, Shadows } from '../constants/theme';
import { OutlinedInput } from '../components/OutlinedInput';
import { useTheme } from '../context/ThemeContext';
import { useDialog } from '../context/DialogContext';
import { useSecurity } from '../context/SecurityContext';
import {
  signUpWithEmail,
  signInWithEmail,
  signInWithGoogle,
  resetPassword,
  sendOTPEmailHTTP,
  linkGoogleCredentialToExistingAccount,
  resolveAuthenticatedUser,
  signOutUser,
  warmUpOTPService,
} from '../services/authService';
import {
  getUserProfileFromFirestore,
  setUserEmailVerifiedInFirestore,
  findUserByEmail,
} from '../services/firestoreService';
import AppLogo from '../components/AppLogo';
import { Modal } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { ENABLE_OTP } from '../config/appConfig';
import { AuthCredential } from 'firebase/auth';

function GoogleLogoSvg({ size = 20 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
      />
      <Path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.26v3.15C3.25 21.3 7.31 24 12 24z"
      />
      <Path
        fill="#FBBC05"
        d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.26C.46 8.17 0 9.99 0 12s.46 3.83 1.26 5.42l4.02-3.15z"
      />
      <Path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.25 2.7 1.26 6.58l4.02 3.15c.95-2.83 3.6-4.98 6.72-4.98z"
      />
    </Svg>
  );
}

type Props = NativeStackScreenProps<RootStackParamList, 'SignIn'>;

export default function SignInScreen({ navigation }: Props) {
  const { colors } = useTheme();
  const dialog = useDialog();
  const { setIsUnlocked } = useSecurity();
  const [isSignUp, setIsSignUp] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [emailLoading, setEmailLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const isBusy = emailLoading || googleLoading;

  // Pre-warm OTP endpoints when auth screen opens so Sign Up / Forgot Password transitions are fast
  useEffect(() => {
    warmUpOTPService();
  }, []);

  const [resetModalVisible, setResetModalVisible] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetLoading, setResetLoading] = useState(false);
  const [resetSuccessMessage, setResetSuccessMessage] = useState('');

  // Account Linking Modal State
  const [linkModalVisible, setLinkModalVisible] = useState(false);
  const [linkEmail, setLinkEmail] = useState('');
  const [linkPassword, setLinkPassword] = useState('');
  const [linkPendingCredential, setLinkPendingCredential] = useState<AuthCredential | null>(null);
  const [linkGoogleName, setLinkGoogleName] = useState<string | undefined>();
  const [linkGooglePhoto, setLinkGooglePhoto] = useState<string | undefined>();
  const [linkLoading, setLinkLoading] = useState(false);
  const [linkError, setLinkError] = useState('');

  const isPasswordValid = (pass: string) => {
    return (
      pass.length >= 8 &&
      /[0-9]/.test(pass) &&
      /[A-Za-z]/.test(pass) &&
      /[^A-Za-z0-9]/.test(pass)
    );
  };

  const getPasswordStrength = (pass: string) => {
    let score = 0;
    if (pass.length >= 8) score++;
    if (/[0-9]/.test(pass)) score++;
    if (/[A-Za-z]/.test(pass)) score++;
    if (/[^A-Za-z0-9]/.test(pass)) score++;
    return score; // 0 to 4
  };

  const handleContinueWithEmail = async () => {
    if (isBusy) return;
    setErrorMessage('');
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !password) {
      setErrorMessage('Please enter both email and password.');
      return;
    }

    if (isSignUp) {
      if (!isPasswordValid(password)) {
        setErrorMessage(
          'Password must be at least 8 characters long and include numbers, letters, and special characters.'
        );
        return;
      }

      if (password !== confirmPassword) {
        setErrorMessage('Passwords do not match.');
        return;
      }
    }

    setEmailLoading(true);
    try {
      if (isSignUp) {
        // Prevent signing up if already registered with Google
        const existingUser = await findUserByEmail(trimmedEmail);
        if (existingUser && existingUser.authProvider === 'google') {
          setEmailLoading(false);
          setErrorMessage('This email is already registered using Google Sign-In. Please sign in using "Continue with Google".');
          return;
        }

        if (ENABLE_OTP) {
          await sendOTPEmailHTTP(trimmedEmail, 'signup');
          setEmailLoading(false);
          navigation.navigate('EmailVerificationOTP', {
            email: trimmedEmail,
            password: password
          });
          return;
        }

        // Direct Firebase Sign-up Fallback (If ENABLE_OTP is false)
        const user = await signUpWithEmail(trimmedEmail, password);
        setIsUnlocked(true);
        const resolveRes = await resolveAuthenticatedUser(user, { preventNavigation: true });
        if (resolveRes.status === 'error') {
          setErrorMessage(resolveRes.message || 'Unable to connect to SplitMate. Please check your connection.');
        }
        setEmailLoading(false);
      } else {
        const user = await signInWithEmail(trimmedEmail, password);
        setIsUnlocked(true);
        const resolveRes = await resolveAuthenticatedUser(user, { preventNavigation: true });
        if (resolveRes.status === 'error') {
          setErrorMessage(resolveRes.message || 'Unable to connect to SplitMate. Please check your connection.');
        }
        setEmailLoading(false);
      }
    } catch (err: any) {
      setEmailLoading(false);
      console.log('Firebase Auth Error:', err);
      let message = err.message || 'An error occurred during authentication.';
      if (
        err.code === 'auth/email-already-in-use' ||
        message.toLowerCase().includes('already exists') ||
        message.toLowerCase().includes('bad request')
      ) {
        message = 'An account with this email already exists. Please sign in instead.';
      } else if (err.code === 'auth/invalid-credential' || err.code === 'auth/user-not-found' || err.code === 'auth/wrong-password') {
        if (!isSignUp) {
          const existingUser = await findUserByEmail(trimmedEmail).catch(() => null);
          if (existingUser && existingUser.authProvider === 'google') {
            message = 'You created this account using Google Sign-In. Please use the "Continue with Google" button to sign in.';
          } else {
            message = 'Invalid email or password.';
          }
        } else {
          message = 'Invalid email or password.';
        }
      } else if (err.code === 'auth/weak-password') {
        message = 'Password should be at least 6 characters.';
      } else if (err.code === 'auth/invalid-email') {
        message = 'Please enter a valid email address.';
      }
      setErrorMessage(message);
    }
  };

  const handleGoogleSignIn = async () => {
    if (isBusy) return;
    setErrorMessage('');
    setGoogleLoading(true);
    try {
      console.log('[Auth-Debug 1] Google Sign-In initiated');
      const result = await signInWithGoogle();
      
      if (!result || result.status === 'cancelled') {
        setGoogleLoading(false);
        return;
      }

      if (result.status === 'account_exists_with_different_credential') {
        setGoogleLoading(false);
        setLinkEmail(result.email || '');
        setLinkPassword('');
        setLinkError('');
        setLinkPendingCredential(result.pendingCredential);
        setLinkGoogleName(result.googleName);
        setLinkGooglePhoto(result.googlePhoto);
        setLinkModalVisible(true);
        return;
      }

      if (result.status === 'success') {
        console.log(`[Auth-Debug 4] Current user UID after sign-in: ${result.user.uid}, email: ${result.user.email}`);
        const userEmail = result.user.email?.toLowerCase().trim();
        const hasGoogleProvider = result.user.providerData.some((p) => p.providerId === 'google.com');
        if (userEmail && !hasGoogleProvider) {
          // Only block if user has NOT actually linked Google provider on this account
          const profile = await getUserProfileFromFirestore(result.user.uid);
          if (profile && profile.uid === result.user.uid && profile.authProvider === 'password') {
            console.log('[Auth-Debug 12] Automatic sign-out triggered: Registered with password credential');
            await signOutUser();
            setGoogleLoading(false);
            setErrorMessage(
              'You registered this account using Email & Password. Please sign in using your email and password.'
            );
            return;
          }
        }

        setIsUnlocked(true);

        const resolveRes = await resolveAuthenticatedUser(result.user, {
          preventNavigation: true,
          fromGoogle: true,
          googleName: result.googleName,
          googlePhoto: result.googlePhoto,
        });

        // Fire Firestore profile verification sync asynchronously in background after profile is resolved
        setUserEmailVerifiedInFirestore(result.user.uid).catch((e) => {
          console.warn('Background Google user verification/profile sync error:', e);
        });

        if (resolveRes.status === 'error') {
          setErrorMessage(resolveRes.message || 'Unable to connect to SplitMate. Please check your connection.');
        } else if (resolveRes.status === 'needs_setup') {
          console.log(`[Auth-Debug 10] Navigation action dispatched: SignIn -> ProfileSetup for UID: ${result.user.uid}`);
          try {
            navigation.navigate('ProfileSetup', {
              displayName: result.googleName || result.user.displayName || undefined,
              photoURL: result.googlePhoto || result.user.photoURL || undefined,
              fromGoogle: true,
            });
          } catch (navErr) {
            console.warn('[SignIn] Could not navigate directly to ProfileSetup (AppNavigator will render it):', navErr);
          }
        }
        setGoogleLoading(false);
      }
    } catch (err: any) {
      setGoogleLoading(false);
      console.log('Google Auth Error:', err);
      if (err.code === 'auth/popup-closed-by-user' || err.code === 'auth/cancelled') {
        return;
      }
      setErrorMessage(err.message || 'Failed to authenticate with Google. Please try again.');
    }
  };

  const handleLinkAccountSubmit = async () => {
    if (!linkPassword) {
      setLinkError('Please enter your account password.');
      return;
    }
    if (!linkPendingCredential) {
      setLinkError('Missing pending Google credential. Please try signing in again.');
      return;
    }

    setLinkLoading(true);
    setLinkError('');
    try {
      const { user } = await linkGoogleCredentialToExistingAccount(
        linkEmail,
        linkPassword,
        linkPendingCredential
      );
      setIsUnlocked(true);
      setLinkModalVisible(false);

      const resolveRes = await resolveAuthenticatedUser(user, {
        preventNavigation: true,
        fromGoogle: true,
        googleName: linkGoogleName,
        googlePhoto: linkGooglePhoto,
      });

      if (resolveRes.status === 'error') {
        setErrorMessage(resolveRes.message || 'Unable to connect to SplitMate servers.');
      }
      setLinkLoading(false);
    } catch (err: any) {
      setLinkLoading(false);
      console.error('[Auth] Account linking error:', err);
      if (err.code === 'auth/wrong-password' || err.code === 'auth/invalid-credential') {
        setLinkError('Incorrect password. Please enter the password you used when creating your account.');
      } else if (err.code === 'auth/credential-already-in-use') {
        setLinkError('This Google account is already linked to another SplitMate account.');
      } else {
        setLinkError(err.message || 'Failed to link Google account. Please try again.');
      }
    }
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: colors.background }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          style={{ flex: 1, backgroundColor: colors.background }}
          contentContainerStyle={[styles.scroll, { backgroundColor: colors.background }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Card */}
          <View style={[styles.card, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}>
            {/* Brand Section */}
            <View style={styles.brandSection}>
              <View style={[styles.logoBox, { backgroundColor: colors.primaryContainer }]}>
                <AppLogo size={44} />
              </View>
              <View style={[styles.brandTag, { backgroundColor: colors.primaryContainer }]}>
                <Text style={[styles.brandTagText, { color: colors.primary }]}>FYNDRA LABS</Text>
                <Text style={[styles.brandDot, { color: colors.primary }]}>•</Text>
                <Text style={[styles.brandTagSub, { color: colors.primary }]}>Spend, Split, Settle.</Text>
              </View>
              <Text style={[styles.heading, { color: colors.onSurface }]}>
                {isSignUp ? 'Create account' : 'Welcome back'}
              </Text>
              <Text style={[styles.subheading, { color: colors.onSurfaceVariant }]}>
                {isSignUp
                  ? 'Start splitting smarter with your friends today.'
                  : 'Sign in to manage your group expenses.'}
              </Text>
            </View>

            {/* Error Banner */}
            {!!errorMessage && (
              <View style={[styles.errorContainer, { backgroundColor: colors.errorContainer, borderColor: colors.error }]}>
                <MaterialIcons name="error-outline" size={18} color={colors.error} />
                <Text style={[styles.errorText, { color: colors.onErrorContainer }]}>{errorMessage}</Text>
              </View>
            )}

            {/* Google Sign-In Button */}
            <TouchableOpacity
              style={[
                styles.googleButton,
                { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.outlineVariant },
                isBusy && { opacity: 0.7 },
              ]}
              onPress={handleGoogleSignIn}
              activeOpacity={0.85}
              disabled={isBusy}
            >
              {googleLoading ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <GoogleLogoSvg size={20} />
              )}
              <Text style={[styles.googleButtonText, { color: colors.onSurface }]}>
                {googleLoading ? 'Connecting with Google...' : 'Continue with Google'}
              </Text>
            </TouchableOpacity>

            {/* Divider */}
            <View style={styles.divider}>
              <View style={[styles.dividerLine, { backgroundColor: colors.outlineVariant }]} />
              <Text style={[styles.dividerText, { color: colors.outline }]}>or</Text>
              <View style={[styles.dividerLine, { backgroundColor: colors.outlineVariant }]} />
            </View>

            {/* Inputs */}
            <OutlinedInput
              label="Email Address"
              value={email}
              onChangeText={(text) => {
                setEmail(text);
                if (errorMessage) setErrorMessage('');
              }}
              placeholder="Enter your email"
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
              textContentType="emailAddress"
              returnKeyType="next"
            />
            <OutlinedInput
              label="Password"
              value={password}
              onChangeText={(text) => {
                setPassword(text);
                if (errorMessage) setErrorMessage('');
              }}
              placeholder="••••••••"
              secureTextEntry
              autoComplete={isSignUp ? 'new-password' : 'password'}
              textContentType={isSignUp ? 'newPassword' : 'password'}
              returnKeyType={isSignUp ? 'next' : 'done'}
              onSubmitEditing={!isSignUp ? handleContinueWithEmail : undefined}
            />

            {isSignUp && password.length > 0 && (() => {
              const score = getPasswordStrength(password);
              const hasMinLen = password.length >= 8;
              const hasNum = /[0-9]/.test(password);
              const hasAlpha = /[A-Za-z]/.test(password);
              const hasSpec = /[^A-Za-z0-9]/.test(password);

              const getBarColor = () => {
                if (score <= 1) return colors.error || '#EF4444';
                if (score <= 3) return colors.tertiary || '#F59E0B';
                return colors.primary || '#10B981';
              };

              return (
                <View style={styles.passwordStrengthContainer}>
                  {/* Progress Bar */}
                  <View style={[styles.progressBarTrack, { backgroundColor: colors.surfaceContainerHigh || '#E5E7EB' }]}>
                    <View
                      style={[
                        styles.progressBarFill,
                        {
                          width: `${(score / 4) * 100}%`,
                          backgroundColor: getBarColor(),
                        },
                      ]}
                    />
                  </View>

                  {/* Requirements checklist */}
                  <View style={styles.requirementsContainer}>
                    <Text style={[styles.reqText, { color: hasMinLen ? (colors.primary || '#10B981') : colors.onSurfaceVariant }]}>
                      {hasMinLen ? '✓' : '•'} At least 8 characters
                    </Text>
                    <Text style={[styles.reqText, { color: hasAlpha ? (colors.primary || '#10B981') : colors.onSurfaceVariant }]}>
                      {hasAlpha ? '✓' : '•'} Contains a letter
                    </Text>
                    <Text style={[styles.reqText, { color: hasNum ? (colors.primary || '#10B981') : colors.onSurfaceVariant }]}>
                      {hasNum ? '✓' : '•'} Contains a number
                    </Text>
                    <Text style={[styles.reqText, { color: hasSpec ? (colors.primary || '#10B981') : colors.onSurfaceVariant }]}>
                      {hasSpec ? '✓' : '•'} Contains a special character
                    </Text>
                  </View>
                </View>
              );
            })()}

            {!isSignUp && (
              <TouchableOpacity
                style={styles.forgotBtn}
                onPress={() => {
                  if (ENABLE_OTP) {
                    navigation.navigate('ForgotPassword', { email });
                  } else {
                    setResetEmail(email);
                    setResetSuccessMessage('');
                    setResetModalVisible(true);
                  }
                }}
              >
                <Text style={[styles.forgotText, { color: colors.primary }]}>Forgot Password?</Text>
              </TouchableOpacity>
            )}

            {isSignUp && (
              <OutlinedInput
                label="Confirm Password"
                value={confirmPassword}
                onChangeText={(text) => {
                  setConfirmPassword(text);
                  if (errorMessage) setErrorMessage('');
                }}
                placeholder="••••••••"
                secureTextEntry
                autoComplete="new-password"
                textContentType="newPassword"
                returnKeyType="done"
                onSubmitEditing={handleContinueWithEmail}
                error={
                  confirmPassword.length > 0 && confirmPassword !== password
                    ? 'Passwords do not match'
                    : undefined
                }
              />
            )}

            {/* Primary Action Button */}
            {(() => {
              const isSubmitDisabled = isBusy || !email.trim() || !password || (isSignUp && !confirmPassword);
              return (
                <TouchableOpacity
                  style={[
                    styles.primaryButton,
                    { backgroundColor: colors.primary },
                    isSubmitDisabled && styles.disabledButton,
                  ]}
                  onPress={handleContinueWithEmail}
                  activeOpacity={0.85}
                  disabled={isSubmitDisabled}
                >
                  {emailLoading ? (
                    <ActivityIndicator color={colors.onPrimary} size="small" />
                  ) : (
                    <Text style={[styles.primaryButtonText, { color: colors.onPrimary }]}>
                      {isSignUp ? 'Create Account' : 'Login'}
                    </Text>
                  )}
                </TouchableOpacity>
              );
            })()}

            {/* Toggle Sign-In / Sign-Up */}
            <TouchableOpacity
              style={styles.toggleRow}
              onPress={() => {
                setIsSignUp(!isSignUp);
                setPassword('');
                setConfirmPassword('');
                setErrorMessage('');
              }}
            >
              <Text style={[styles.toggleText, { color: colors.onSurfaceVariant }]}>
                {isSignUp ? 'Already have an account? ' : "Don't have an account? "}
                <Text style={[styles.toggleLink, { color: colors.primary }]}>
                  {isSignUp ? 'Sign In' : 'Sign Up'}
                </Text>
              </Text>
            </TouchableOpacity>

            {/* Legal Footnote */}
            <Text style={[styles.legal, { color: colors.outline }]}>
              By continuing, you agree to our{' '}
              <Text
                style={[styles.legalLink, { color: colors.primary }]}
                onPress={() => Linking.openURL('https://www.fyndralabs.com/products/splitmate/terms')}
              >
                Terms
              </Text>
              {' & '}
              <Text
                style={[styles.legalLink, { color: colors.primary }]}
                onPress={() => Linking.openURL('https://www.fyndralabs.com/products/splitmate/privacy')}
              >
                Privacy Policy
              </Text>
            </Text>
          </View>
        </ScrollView>

        {/* Forgot Password Modal */}
        <Modal visible={resetModalVisible} transparent animationType="fade" onRequestClose={() => setResetModalVisible(false)}>
          <TouchableOpacity style={styles.modalBackdrop} activeOpacity={1} onPress={() => setResetModalVisible(false)}>
            <TouchableOpacity activeOpacity={1} style={[styles.resetCard, { backgroundColor: colors.surfaceContainerLowest }]}>
              <Text style={[styles.resetTitle, { color: colors.onSurface }]}>Reset Password</Text>
              <Text style={[styles.resetSub, { color: colors.onSurfaceVariant }]}>Enter your registered email address to receive a password reset link.</Text>

              {!!resetSuccessMessage && (
                <View style={[styles.resetSuccessBox, { backgroundColor: colors.positiveContainer, borderColor: colors.positive }]}>
                  <Text style={[styles.resetSuccessText, { color: colors.positiveText }]}>{resetSuccessMessage}</Text>
                </View>
              )}

              <OutlinedInput
                label="Email Address"
                value={resetEmail}
                onChangeText={setResetEmail}
                placeholder="Enter your email"
                keyboardType="email-address"
                autoCapitalize="none"
              />

              <View style={styles.modalActions}>
                <TouchableOpacity style={styles.cancelBtn} onPress={() => setResetModalVisible(false)}>
                  <Text style={[styles.cancelText, { color: colors.onSurfaceVariant }]}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.sendBtn,
                    { backgroundColor: colors.primary },
                    (resetLoading || !resetEmail.trim() || !resetEmail.includes('@')) && styles.disabledButton,
                  ]}
                  disabled={resetLoading || !resetEmail.trim() || !resetEmail.includes('@')}
                  onPress={async () => {
                    if (!resetEmail.trim()) {
                      dialog.showWarning('Email Required', 'Please enter your email address.');
                      return;
                    }
                    setResetLoading(true);
                    try {
                      const existingUser = await findUserByEmail(resetEmail.trim());
                      if (existingUser && existingUser.authProvider === 'google') {
                        setResetLoading(false);
                        dialog.showAlert(
                          'Google Account',
                          'This email is registered using Google Sign-In. It does not have a separate password. Please sign in using the "Continue with Google" button.'
                        );
                        return;
                      }

                      await resetPassword(resetEmail.trim());
                      setResetSuccessMessage('Password reset email sent! Please check your inbox.');
                    } catch (e: any) {
                      dialog.showError('Reset Failed', e.message || 'Unable to send reset link.');
                    } finally {
                      setResetLoading(false);
                    }
                  }}
                >
                  {resetLoading ? (
                    <ActivityIndicator color={colors.onPrimary} size="small" />
                  ) : (
                    <Text style={[styles.sendText, { color: colors.onPrimary }]}>Send Link</Text>
                  )}
                </TouchableOpacity>
              </View>
            </TouchableOpacity>
          </TouchableOpacity>
        </Modal>

        {/* Link Account Modal */}
        <Modal visible={linkModalVisible} transparent animationType="fade" onRequestClose={() => setLinkModalVisible(false)}>
          <TouchableOpacity style={styles.modalBackdrop} activeOpacity={1} onPress={() => setLinkModalVisible(false)}>
            <TouchableOpacity activeOpacity={1} style={[styles.resetCard, { backgroundColor: colors.surfaceContainerLowest }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 4 }}>
                <MaterialIcons name="link" size={24} color={colors.primary} />
                <Text style={[styles.resetTitle, { color: colors.onSurface, flex: 1 }]}>Link Google Account</Text>
              </View>
              <Text style={[styles.resetSub, { color: colors.onSurfaceVariant }]}>
                An account with <Text style={{ fontWeight: '700', color: colors.onSurface }}>{linkEmail}</Text> already exists using Email & Password. Enter your password to securely link Google Sign-In to your existing SplitMate account.
              </Text>

              {!!linkError && (
                <View style={[styles.errorContainer, { backgroundColor: colors.errorContainer, borderColor: colors.error, marginVertical: 4 }]}>
                  <MaterialIcons name="error-outline" size={18} color={colors.error} />
                  <Text style={[styles.errorText, { color: colors.onErrorContainer }]}>{linkError}</Text>
                </View>
              )}

              <OutlinedInput
                label="Account Password"
                value={linkPassword}
                onChangeText={setLinkPassword}
                placeholder="Enter your password"
                secureTextEntry
              />

              <View style={styles.modalActions}>
                <TouchableOpacity style={styles.cancelBtn} onPress={() => setLinkModalVisible(false)}>
                  <Text style={[styles.cancelText, { color: colors.onSurfaceVariant }]}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.sendBtn,
                    { backgroundColor: colors.primary },
                    (linkLoading || !linkPassword) && styles.disabledButton,
                  ]}
                  disabled={linkLoading || !linkPassword}
                  onPress={handleLinkAccountSubmit}
                >
                  {linkLoading ? (
                    <ActivityIndicator color={colors.onPrimary} size="small" />
                  ) : (
                    <Text style={[styles.sendText, { color: colors.onPrimary }]}>Link & Sign In</Text>
                  )}
                </TouchableOpacity>
              </View>
            </TouchableOpacity>
          </TouchableOpacity>
        </Modal>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scroll: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.containerMargin,
    paddingVertical: Spacing.xxl,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    borderRadius: BorderRadius.xl,
    padding: Spacing.lg,
    borderWidth: 1,
    ...Shadows.card,
  },
  brandSection: {
    alignItems: 'center',
    marginBottom: Spacing.lg,
    marginTop: Spacing.sm,
  },
  logoBox: {
    width: 64,
    height: 64,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.sm,
  },
  brandTag: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.sm,
    paddingVertical: 4,
    borderRadius: BorderRadius.full,
    marginBottom: Spacing.md,
    gap: 6,
  },
  brandTagText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  brandDot: {
    fontSize: 10,
    fontWeight: '700',
  },
  brandTagSub: {
    fontSize: 11,
    fontWeight: '600',
  },
  logoIcon: {
    fontSize: 32,
  },
  heading: {
    ...Typography.headlineLgMobile,
  },
  subheading: {
    ...Typography.bodyMd,
    marginTop: Spacing.xs,
    textAlign: 'center',
  },
  errorContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: BorderRadius.md,
    padding: Spacing.md,
    marginBottom: Spacing.md,
    borderWidth: 1,
    gap: 10,
  },
  errorText: {
    ...Typography.labelMd,
    flex: 1,
  },
  googleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.md,
    minHeight: 48,
    paddingVertical: Spacing.gutter,
    paddingHorizontal: Spacing.md,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    marginBottom: Spacing.lg,
    ...Shadows.card,
  },
  googleIconBox: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#4285F4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  googleIconText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
  },
  googleButtonText: {
    ...Typography.titleMd,
    fontWeight: '600',
  },
  divider: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: Spacing.lg,
    gap: Spacing.sm,
  },
  dividerLine: {
    flex: 1,
    height: 1,
  },
  dividerText: {
    ...Typography.bodyMd,
  },
  primaryButton: {
    width: '100%',
    borderRadius: BorderRadius.md,
    paddingVertical: 14,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: Spacing.xs,
    ...Shadows.button,
  },
  disabledButton: {
    opacity: 0.7,
  },
  primaryButtonText: {
    ...Typography.titleMd,
    fontWeight: '700',
  },
  toggleRow: {
    alignItems: 'center',
    marginTop: Spacing.md,
    paddingVertical: 4,
  },
  toggleText: {
    ...Typography.bodyMd,
    textAlign: 'center',
  },
  toggleLink: {
    ...Typography.bodyMd,
    fontWeight: '700',
  },
  legalLink: {
    textDecorationLine: 'underline',
  },
  legal: {
    ...Typography.labelMd,
    textAlign: 'center',
    marginTop: Spacing.xl,
  },
  forgotBtn: {
    alignSelf: 'flex-end',
    marginBottom: Spacing.sm,
    marginTop: -Spacing.xs,
    paddingVertical: 4,
    paddingHorizontal: 4,
  },
  forgotText: {
    ...Typography.titleSm,
    fontWeight: '600',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.containerMargin,
  },
  resetCard: {
    width: '100%',
    maxWidth: 400,
    borderRadius: BorderRadius.xl,
    padding: Spacing.lg,
    gap: Spacing.sm,
    ...Shadows.dialog,
  },
  resetTitle: {
    ...Typography.headlineLgMobile,
    fontWeight: '700',
  },
  resetSub: {
    ...Typography.bodyMd,
    marginBottom: Spacing.xs,
  },
  resetSuccessBox: {
    borderRadius: BorderRadius.md,
    padding: Spacing.sm,
    borderWidth: 1,
  },
  resetSuccessText: {
    ...Typography.bodyMd,
    fontWeight: '500',
  },
  modalActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: Spacing.sm,
    marginTop: Spacing.md,
  },
  cancelBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  cancelText: {
    ...Typography.titleSm,
    fontWeight: '600',
  },
  sendBtn: {
    borderRadius: BorderRadius.md,
    paddingHorizontal: 20,
    paddingVertical: 10,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendText: {
    ...Typography.titleSm,
    fontWeight: '600',
  },
  passwordStrengthContainer: {
    marginTop: -Spacing.xs,
    marginBottom: Spacing.md,
    width: '100%',
  },
  progressBarTrack: {
    height: 6,
    borderRadius: 3,
    width: '100%',
    overflow: 'hidden',
    marginBottom: Spacing.xs,
  },
  progressBarFill: {
    height: '100%',
    borderRadius: 3,
  },
  requirementsContainer: {
    flexDirection: 'column',
    gap: 2,
    marginTop: 4,
  },
  reqText: {
    ...Typography.labelMd,
    fontSize: 12,
  },
});
