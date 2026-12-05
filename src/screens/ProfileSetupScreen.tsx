import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  Image,
  ActivityIndicator,
  Platform,
  Modal,
  TextInput,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import DateTimePicker from '@react-native-community/datetimepicker';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/types';
import { Colors, Spacing, BorderRadius, Typography, Shadows } from '../theme';
import { useTheme } from '../context/ThemeContext';
import { useDialog } from '../context/DialogContext';
import { OutlinedInput } from '../components/OutlinedInput';
import { auth } from '../config/firebase';
import { updateUserProfile, signOutUser } from '../services/authService';
import {
  saveUserProfileToFirestore,
  getUserProfileFromFirestore,
  isMobileNumberRegistered,
  isProfileComplete,
  getPersistentProfileStatus,
  getPersistentProfile,
} from '../services/firestoreService';
import { useMediaManager } from '../hooks/useMediaManager';
import { MediaPickerSheet } from '../components/MediaPickerSheet';
import { SmartImage } from '../components/SmartImage';

type Props = NativeStackScreenProps<RootStackParamList, 'ProfileSetup'>;

export default function ProfileSetupScreen({ navigation, route }: Props) {
  const { colors, isDark } = useTheme();
  const dialog = useDialog();
  const currentUser = auth.currentUser;

  const [name, setName] = useState('');
  const [dobDate, setDobDate] = useState<Date | null>(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [mobileNumber, setMobileNumber] = useState('');
  const [paymentHandle, setPaymentHandle] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [photoThumbnailUrl, setPhotoThumbnailUrl] = useState('');
  const [photoMetadata, setPhotoMetadata] = useState<any>(null);
  const [saving, setSaving] = useState(false);

  const {
    isUploading,
    progress,
    isPickerVisible,
    setIsPickerVisible,
    takePhoto,
    pickFromGallery,
    browseFiles,
    removeMedia,
  } = useMediaManager({
    purpose: 'profile',
    id: currentUser?.uid || 'temp',
    onSuccess: (urls) => {
      setPhotoUrl(urls.original);
      if (urls.thumbnail !== undefined) setPhotoThumbnailUrl(urls.thumbnail);
      if (urls.metadata) setPhotoMetadata(urls.metadata);
    },
  });

  useEffect(() => {
    async function loadInitialData() {
      const activeUser = auth.currentUser;
      if (!activeUser) {
        setName('');
        setDobDate(null);
        setMobileNumber('');
        setPaymentHandle('');
        setPhotoUrl('');
        return;
      }

      // Fast check persistent storage: If user profile is already known to be complete, redirect to MainTabs immediately
      try {
        const persistentStatus = await getPersistentProfileStatus(activeUser.uid, activeUser.email);
        const persistentProf = await getPersistentProfile(activeUser.uid, activeUser.email);
        if (persistentStatus === 'complete' || (persistentProf && isProfileComplete(persistentProf))) {
          navigation.replace('MainTabs');
          return;
        }
      } catch (cacheErr) {}

      let resolvedName = route.params?.displayName || activeUser.displayName || '';
      let resolvedPhoto = route.params?.photoURL || activeUser.photoURL || '';
      let resolvedThumb = '';
      let resolvedHandle = '';
      let resolvedDob = '';
      let resolvedMobile = '';

      try {
        const firestoreProf = await getUserProfileFromFirestore(activeUser.uid);
        if (firestoreProf) {
          if (firestoreProf.name) resolvedName = firestoreProf.name;
          if (firestoreProf.photoUrl) resolvedPhoto = firestoreProf.photoUrl;
          if (firestoreProf.photoThumbnailUrl) resolvedThumb = firestoreProf.photoThumbnailUrl;
          if (firestoreProf.paymentHandle) resolvedHandle = firestoreProf.paymentHandle;
          if (firestoreProf.dob) resolvedDob = firestoreProf.dob;
          if (firestoreProf.mobile) resolvedMobile = firestoreProf.mobile;

          if (isProfileComplete(firestoreProf)) {
            // Already has a complete profile, redirect to MainTabs
            navigation.replace('MainTabs');
            return;
          }
        }
      } catch (e) {
        console.log('Firestore offline / cache read mode');
      }

      setName(resolvedName || '');
      setPhotoUrl(resolvedPhoto);
      setPhotoThumbnailUrl(resolvedThumb);
      setDobDate(resolvedDob ? new Date(resolvedDob) : null);
      if (resolvedMobile) {
        const digits = resolvedMobile.replace(/[^0-9]/g, '').slice(-10);
        setMobileNumber(digits);
      } else {
        setMobileNumber('');
      }
      setPaymentHandle(resolvedHandle || '');
    }

    loadInitialData();
  }, [route.params]);

  const isValidName = (val: string) => {
    // Only letters (A-Z, a-z) and single spaces between names allowed
    return /^[A-Za-z]+(?:\s[A-Za-z]+)*$/.test(val.trim());
  };

  const handleCompleteProfile = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      dialog.showWarning('Required Field', 'Please enter your Full Name.');
      return;
    }

    if (!isValidName(trimmedName)) {
      dialog.showWarning(
        'Invalid Name',
        'Name can only contain letters and spaces. Numbers, dots, and special characters are not allowed.'
      );
      return;
    }

    if (!dobDate) {
      dialog.showWarning('Required Field', 'Please select your Date of Birth.');
      return;
    }

    const cleanedMobile = mobileNumber.trim().replace(/[^0-9]/g, '');
    if (!cleanedMobile || cleanedMobile.length !== 10) {
      dialog.showWarning('Required Field', 'Please enter a valid 10-digit Indian mobile number.');
      return;
    }

    setSaving(true);
    const fullMobile = `+91 ${cleanedMobile}`;
    const formattedDob = dobDate.toISOString().split('T')[0];

    try {
      const activeUser = auth.currentUser;
      if (!activeUser) throw new Error('User not authenticated');

      const isDuplicate = await isMobileNumberRegistered(cleanedMobile, activeUser?.uid, activeUser?.email);
      if (isDuplicate) {
        setSaving(false);
        dialog.showWarning(
          'Mobile Number Already Registered',
          `The mobile number +91 ${cleanedMobile} is already associated with another SplitMate account. Please use a different mobile number.`
        );
        return;
      }

      // 2. Update Auth Profile
      await updateUserProfile(name.trim(), photoUrl || undefined);

      // 3. Save to Firestore
      if (activeUser?.uid) {
        const isGoogle = activeUser.providerData.some((p: any) => p.providerId === 'google.com') || route.params?.fromGoogle;
        await saveUserProfileToFirestore({
          uid: activeUser.uid,
          name: name.trim(),
          email: activeUser?.email || '',
          photoUrl: photoUrl || activeUser?.photoURL || '',
          photoThumbnailUrl: photoThumbnailUrl,
          photoMetadata: photoMetadata,
          paymentHandle: paymentHandle ? paymentHandle.trim() : '',
          dob: formattedDob,
          mobile: fullMobile,
          profileCompleted: true,
          authProvider: isGoogle ? 'google' : 'password',
        });
      }
      setSaving(false);

      // Redirect to MainTabs (HomeScreen) cleanly with reset
      try {
        navigation.reset({
          index: 0,
          routes: [{ name: 'MainTabs' }],
        });
      } catch (e) {
        navigation.navigate('MainTabs');
      }
    } catch (err: any) {
      setSaving(false);
      console.log('Error saving profile:', err);
      dialog.showError('Error', err?.message || 'Failed to save profile. Please try again.');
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
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <Text style={[styles.title, { color: colors.onBackground, marginBottom: 0 }]}>Setup Profile</Text>
            <TouchableOpacity
              onPress={async () => {
                await signOutUser();
              }}
              style={{ paddingVertical: 6, paddingHorizontal: 12 }}
              activeOpacity={0.7}
            >
              <Text style={{ color: colors.error, fontSize: 14, fontWeight: '600' }}>Sign Out</Text>
            </TouchableOpacity>
          </View>

          {/* Avatar Section matching initials placeholder & camera badge */}
          <View style={styles.avatarContainer}>
            <TouchableOpacity 
              style={styles.avatarWrapper} 
              onPress={() => setIsPickerVisible(true)} 
              activeOpacity={0.8}
              disabled={isUploading}
            >
              <View style={[styles.avatarCircle, { backgroundColor: colors.surfaceContainerHigh, opacity: isUploading ? 0.7 : 1 }]}>
                <SmartImage
                  uri={photoUrl || undefined}
                  thumbnailUri={photoThumbnailUrl || undefined}
                  name={name}
                  size={120}
                  fallbackIcon="person"
                />
                {isUploading && (
                  <View style={[StyleSheet.absoluteFillObject, { backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 60, alignItems: 'center', justifyContent: 'center' }]}>
                    <ActivityIndicator size="small" color="#FFFFFF" />
                    <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '700', marginTop: 4 }}>{Math.round(progress)}%</Text>
                  </View>
                )}
              </View>
              <View style={[styles.cameraBadge, { backgroundColor: isUploading ? colors.outline : colors.primary, borderColor: colors.background }]}>
                <MaterialIcons name="camera-alt" size={18} color={colors.onPrimary} />
              </View>
            </TouchableOpacity>

            {photoUrl ? (
              <TouchableOpacity 
                onPress={() => { setPhotoUrl(''); setPhotoThumbnailUrl(''); }} 
                style={styles.removePhotoBtn}
                disabled={isUploading}
              >
                <Text style={[styles.removePhotoText, { color: isUploading ? colors.outline : colors.error }]}>Remove Photo</Text>
              </TouchableOpacity>
            ) : null}
          </View>

          {/* Form Container */}
          <View style={styles.formContainer}>
            {/* Full Name */}
            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: colors.onSurfaceVariant }]}>
                Full Name <Text style={{ color: colors.error }}>*</Text>
              </Text>
              <View style={[styles.inputBox, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.outlineVariant }]}>
                <TextInput
                  style={[styles.inputText, { color: colors.onSurface }]}
                  value={name}
                  onChangeText={(val) => {
                    const cleaned = val.replace(/[^A-Za-z\s]/g, '');
                    setName(cleaned);
                  }}
                  placeholder="e.g. Rahul Sharma"
                  placeholderTextColor={colors.outline}
                />
              </View>
            </View>

            {/* Date of Birth */}
            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: colors.onSurfaceVariant }]}>
                Date of Birth <Text style={{ color: colors.error }}>*</Text>
              </Text>
              <TouchableOpacity
                style={[styles.inputBoxRow, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.outlineVariant }]}
                onPress={() => setShowDatePicker(true)}
                activeOpacity={0.85}
              >
                <Text style={[styles.inputText, { color: dobDate ? colors.onSurface : colors.outline }]}>
                  {dobDate
                    ? `${String(dobDate.getDate()).padStart(2, '0')}-${String(dobDate.getMonth() + 1).padStart(2, '0')}-${dobDate.getFullYear()}`
                    : 'DD-MM-YYYY'}
                </Text>
                <MaterialIcons name="calendar-today" size={20} color={colors.onSurfaceVariant} />
              </TouchableOpacity>

              {showDatePicker && typeof DateTimePicker === 'function' && (
                <DateTimePicker
                  value={dobDate || new Date(1998, 0, 1)}
                  mode="date"
                  display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                  maximumDate={new Date()}
                  onChange={(event: any, selectedDate?: Date) => {
                    setShowDatePicker(false);
                    if (selectedDate) setDobDate(selectedDate);
                  }}
                />
              )}
            </View>

            {/* Mobile Number */}
            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: colors.onSurfaceVariant }]}>
                Mobile Number (10 digits) <Text style={{ color: colors.error }}>*</Text>
              </Text>
              <View style={[styles.inputBoxRow, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.outlineVariant }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', marginRight: Spacing.sm }}>
                  <Text style={{ fontSize: 16, marginRight: 4 }}>🇮🇳</Text>
                  <Text style={[styles.inputText, { color: colors.onSurface, fontWeight: '600' }]}>+91</Text>
                </View>
                <TextInput
                  style={[styles.inputText, { flex: 1, color: colors.onSurface }]}
                  value={mobileNumber}
                  onChangeText={(val) => {
                    const cleaned = val.replace(/[^0-9]/g, '').slice(0, 10);
                    setMobileNumber(cleaned);
                  }}
                  placeholder="9876543210"
                  placeholderTextColor={colors.outline}
                  keyboardType="number-pad"
                  maxLength={10}
                />
              </View>
            </View>

            {/* UPI ID (Optional) */}
            <View style={styles.fieldGroup}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={[styles.fieldLabel, { color: colors.onSurfaceVariant }]}>UPI ID / Payment Handle</Text>
                <Text style={{ fontSize: 12, color: colors.outline, fontWeight: '500' }}>(Optional)</Text>
              </View>
              <View style={[styles.inputBox, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.outlineVariant }]}>
                <TextInput
                  style={[styles.inputText, { color: colors.onSurface }]}
                  value={paymentHandle}
                  onChangeText={(val) => setPaymentHandle(val.replace(/\s+/g, ''))}
                  placeholder="user@okhdfcbank"
                  placeholderTextColor={colors.outline}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
              <View style={[styles.upiInfoCard, { backgroundColor: colors.primaryContainer }]}>
                <MaterialIcons name="info-outline" size={18} color={colors.primary} />
                <Text style={[styles.upiInfoText, { color: colors.onPrimaryContainer }]}>
                  Your UPI ID lets group members settle up debts directly to your Google Pay, PhonePe, or Paytm account with one tap!
                </Text>
              </View>
            </View>

            {/* Primary Continue Button */}
            <TouchableOpacity
              style={[styles.continueButton, { backgroundColor: colors.primary }, (saving || isUploading) && styles.disabledButton]}
              onPress={handleCompleteProfile}
              activeOpacity={0.85}
              disabled={saving || isUploading}
            >
              {saving ? (
                <ActivityIndicator color={colors.onPrimary} size="small" />
              ) : (
                <Text style={[styles.continueButtonText, { color: colors.onPrimary }]}>
                  {isUploading ? 'Uploading Image...' : 'Continue'}
                </Text>
              )}
            </TouchableOpacity>
          </View>
        </ScrollView>

        <MediaPickerSheet
          visible={isPickerVisible}
          onDismiss={() => setIsPickerVisible(false)}
          onCamera={takePhoto}
          onGallery={pickFromGallery}
          onFiles={browseFiles}
          onRemove={photoUrl ? removeMedia : undefined}
        />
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
    paddingHorizontal: 24,
    paddingTop: 24,
    paddingBottom: 40,
    alignItems: 'center',
  },
  title: {
    fontSize: 26,
    fontWeight: '700',
    color: '#1A1C1C',
    textAlign: 'center',
    marginBottom: 24,
  },
  avatarContainer: {
    alignItems: 'center',
    marginBottom: 32,
  },
  avatarWrapper: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarCircle: {
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: '#E5E7EB',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImage: {
    width: 120,
    height: 120,
    borderRadius: 60,
  },
  avatarInitialsText: {
    fontSize: 40,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  cameraBadge: {
    position: 'absolute',
    bottom: 2,
    right: 2,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    elevation: 3,
  },
  removePhotoBtn: {
    marginTop: 12,
  },
  removePhotoText: {
    fontSize: 14,
    color: Colors.error,
    fontWeight: '600',
  },
  formContainer: {
    width: '100%',
    maxWidth: 400,
    gap: 20,
  },
  fieldGroup: {
    width: '100%',
    gap: 6,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.secondaryText,
  },
  inputBox: {
    width: '100%',
    height: 52,
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  inputBoxRow: {
    width: '100%',
    height: 52,
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  inputText: {
    fontSize: 15,
    color: Colors.primaryText,
    fontWeight: '400',
  },
  continueButton: {
    width: '100%',
    height: 52,
    borderRadius: BorderRadius.lg,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
    ...Shadows.card,
  },
  disabledButton: {
    opacity: 0.6,
  },
  continueButtonText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  upiInfoCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: Colors.primaryContainer,
    padding: 12,
    borderRadius: BorderRadius.md,
    marginTop: 6,
    borderWidth: 1,
    borderColor: Colors.outlineVariant,
  },
  upiInfoText: {
    flex: 1,
    fontSize: 12,
    color: Colors.primaryDark,
    lineHeight: 18,
    fontWeight: '500',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  dropdownModalCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 24,
    gap: 12,
  },
  modalHeaderTitle: {
    fontSize: 20,
    color: '#1A1C1C',
    fontWeight: '700',
    marginBottom: 8,
  },
  modalItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 8,
    gap: 12,
  },
  modalItemRowSelected: {
    backgroundColor: '#F3F4F6',
  },
  modalItemFlag: {
    fontSize: 20,
  },
  modalItemText: {
    fontSize: 16,
    color: '#1F2937',
    flex: 1,
  },
  currencyModalLeft: {
    flex: 1,
  },
  modalItemTextBold: {
    fontSize: 16,
    color: '#1F2937',
    fontWeight: '600',
  },
  modalItemSub: {
    fontSize: 12,
    color: '#6B7280',
  },
});
