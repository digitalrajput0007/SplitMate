import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Modal,
  StatusBar as RNStatusBar,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Colors, Spacing, BorderRadius, Typography, Shadows } from '../constants/theme';
import { auth } from '../config/firebase';
import { signOutUser } from '../services/authService';
import {
  getUserProfileFromFirestore,
  findUserByPhone,
  subscribeToUserProfile,
  addContactToUserFirestore,
  Contact,
} from '../services/firestoreService';
import { getCurrencyConfig } from '../services/currencyService';
import { useTheme } from '../context/ThemeContext';
import { useDialog } from '../context/DialogContext';
import { useSecurity } from '../context/SecurityContext';
import { RootStackParamList } from '../navigation/types';
import { shareApp, openPlayStoreRating, APP_VERSION } from '../config/appConfig';
import Constants from 'expo-constants';
import packageJson from '../../package.json';
import { M3Skeleton } from '../components/M3Skeleton';
import { SmartImage } from '../components/SmartImage';
import QRCode from 'react-native-qrcode-svg';

let CameraView: any = View;
let useCameraPermissions: any = () => [{ granted: false }, () => { }];
if (Platform.OS !== 'web') {
  try {
    const cameraModule = require('expo-camera');
    CameraView = cameraModule.CameraView;
    useCameraPermissions = cameraModule.useCameraPermissions;
  } catch (e) {
    console.log('Camera native module notice:', e);
  }
}

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

export default function AccountScreen() {
  const navigation = useNavigation<NavigationProp>();
  const currencyConfig = getCurrencyConfig();
  const { themeMode, colors, isDark } = useTheme();
  const { lockSettings } = useSecurity();
  const currentUser = auth.currentUser;
  const appVersion = Constants.expoConfig?.version || packageJson.version || APP_VERSION || '1.2.1';

  const [permission, requestPermission] = useCameraPermissions();
  const [displayName, setDisplayName] = useState(currentUser?.displayName || 'User');
  const [displayEmail, setDisplayEmail] = useState(currentUser?.email || '');
  const [paymentHandle, setPaymentHandle] = useState('');
  const [photoUrl, setPhotoUrl] = useState(currentUser?.photoURL || '');
  const [photoThumbnailUrl, setPhotoThumbnailUrl] = useState('');
  const [profileLoading, setProfileLoading] = useState(true);

  const [qrModalVisible, setQrModalVisible] = useState(false);
  const [activeQrTab, setActiveQrTab] = useState<'my' | 'scan'>('my');
  const [scannedUser, setScannedUser] = useState<any | null>(null);
  const [scannedNotFound, setScannedNotFound] = useState(false);
  const [addingContact, setAddingContact] = useState(false);
  const [scannedLock, setScannedLock] = useState(false);

  const securityStatusLabel = lockSettings.isBiometricEnabled && lockSettings.isPinEnabled
    ? 'PIN & Biometric Active'
    : lockSettings.isBiometricEnabled
    ? 'Biometric Lock Active'
    : lockSettings.isPinEnabled
    ? 'PIN Lock Active'
    : 'Standard Lock';

  useEffect(() => {
    const activeUser = auth.currentUser;
    if (!activeUser?.uid) {
      setDisplayName('User');
      setDisplayEmail('');
      setPaymentHandle('');
      setPhotoUrl('');
      setPhotoThumbnailUrl('');
      setProfileLoading(false);
      return;
    }

    // Initial sync from Auth
    setDisplayName(activeUser.displayName || activeUser.email?.split('@')[0] || 'User');
    setDisplayEmail(activeUser.email || '');
    setPhotoUrl(activeUser.photoURL || '');

    // Listen for real-time Firestore updates
    const unsubscribe = subscribeToUserProfile(activeUser.uid, (prof) => {
      if (prof) {
        if (prof.name !== undefined) setDisplayName(prof.name);
        if (prof.email !== undefined) setDisplayEmail(prof.email);
        if (prof.paymentHandle !== undefined) setPaymentHandle(prof.paymentHandle);
        if (prof.photoUrl !== undefined) setPhotoUrl(prof.photoUrl);
        if (prof.photoThumbnailUrl !== undefined) setPhotoThumbnailUrl(prof.photoThumbnailUrl);
      }
      setProfileLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const handleBarcodeScanned = async ({ data }: { data: string }) => {
    if (scannedLock || scannedUser || scannedNotFound) return;
    setScannedLock(true);

    try {
      const cleanedData = data.trim();
      let matchedUser: any = null;

      if (cleanedData.startsWith('splitmate:uid:')) {
        const uid = cleanedData.slice('splitmate:uid:'.length).trim();
        if (uid) {
          matchedUser = await getUserProfileFromFirestore(uid);
        }
      } else {
        if (cleanedData.length >= 20 && !/\s/.test(cleanedData) && !/^\d+$/.test(cleanedData)) {
          matchedUser = await getUserProfileFromFirestore(cleanedData);
        }
        if (!matchedUser) {
          const digits = cleanedData.replace(/[^0-9]/g, '');
          if (digits.length >= 10) {
            matchedUser = await findUserByPhone(cleanedData);
          }
        }
      }

      if (matchedUser && matchedUser.uid === currentUser?.uid) {
        setQrModalVisible(false);
        setScannedLock(false);
        dialog.showAlert('Your QR Code', 'This is your own SplitMate QR code.');
        return;
      }

      if (matchedUser) {
        setScannedUser(matchedUser);
        setScannedNotFound(false);
      } else {
        setScannedNotFound(true);
      }
    } catch (e) {
      setScannedNotFound(true);
    }
  };

  const dialog = useDialog();

  const handleAddScannedContact = async () => {
    if (!scannedUser || !currentUser?.uid) return;
    setAddingContact(true);

    try {
      const contactData: Contact = {
        name: scannedUser.name,
        phone: scannedUser.mobile || '',
        email: scannedUser.email,
        uid: scannedUser.uid,
        photoUrl: scannedUser.photoUrl,
      };

      await addContactToUserFirestore(currentUser.uid, contactData);

      setAddingContact(false);
      dialog.showSuccess('Contact Added', `${scannedUser.name} has been added to your SplitMate contacts!`);
      setScannedUser(null);
      setScannedLock(false);
      setQrModalVisible(false);
    } catch (e) {
      console.error('Error adding scanned contact:', e);
      setAddingContact(false);
      dialog.showError('Error', 'Failed to add contact. Please try again.');
    }
  };

  const handleSignOutPress = () => {
    dialog.showConfirm(
      'Sign Out?',
      "Are you sure you want to sign out? You'll need to sign in again to access your shared expenses.",
      async () => {
        try {
          await signOutUser();
          setDisplayName('User');
          setDisplayEmail('');
          setPaymentHandle('');
          setPhotoUrl('');
        } catch (e: any) {
          dialog.showError('Logout Error', "Couldn't sign out, please try again.");
        }
      },
      {
        confirmText: 'Sign Out',
        cancelText: 'Cancel',
        destructive: true,
      }
    );
  };

  const handleShareApp = () => {
    shareApp();
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <RNStatusBar backgroundColor={colors.background} barStyle={isDark ? "light-content" : "dark-content"} translucent />

      {/* Header */}
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.topHeader}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.sm }}>
            {navigation.canGoBack() && (
              <TouchableOpacity
                style={styles.backHeaderBtn}
                onPress={() => navigation.goBack()}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel="Go back"
              >
                <MaterialIcons name="arrow-back" size={24} color={colors.onBackground} />
              </TouchableOpacity>
            )}
            <Text style={[styles.headerTitle, { color: colors.onBackground }]}>Account</Text>
          </View>
          <TouchableOpacity
            style={[styles.qrBtn, { backgroundColor: isDark ? '#1E293B' : colors.surfaceContainerLow, borderColor: colors.divider }]}
            onPress={() => { setActiveQrTab('my'); setScannedUser(null); setScannedLock(false); setQrModalVisible(true); }}
            activeOpacity={0.7}
          >
            <MaterialIcons name="qr-code-2" size={24} color={colors.primary} />
          </TouchableOpacity>
        </View>

        {profileLoading ? (
          <View style={[styles.userCard, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}>
            <M3Skeleton width={56} height={56} style={{ borderRadius: 28 }} />
            <View style={{ flex: 1, gap: 8 }}>
              <M3Skeleton width="60%" height={18} />
              <M3Skeleton width="80%" height={14} />
              <M3Skeleton width="40%" height={14} />
            </View>
          </View>
        ) : (
          <TouchableOpacity
            style={[styles.userCard, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}
            onPress={() => navigation.navigate('ProfileEdit')}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Edit Profile"
          >
            <SmartImage
              uri={photoUrl || undefined}
              thumbnailUri={photoThumbnailUrl || undefined}
              name={displayName}
              size={56}
              mode="thumbnail"
              fallbackIcon="person"
            />
            <View style={styles.userInfo}>
              <Text style={[styles.userName, { color: colors.onSurface }]}>{displayName}</Text>
              <Text style={[styles.userEmail, { color: colors.onSurfaceVariant }]}>{displayEmail}</Text>
              <Text style={[styles.userHandle, { color: paymentHandle ? colors.primary : colors.onSurfaceVariant }]}>
                {paymentHandle ? `${currencyConfig.paymentHandleLabel.split(' ')[0]}: ${paymentHandle}` : 'No UPI handle added'}
              </Text>
            </View>
            <View style={[styles.editProfileBtn, { backgroundColor: colors.surfaceContainerLow }]}>
              <MaterialIcons name="edit" size={18} color={colors.primary} />
            </View>
          </TouchableOpacity>
        )}

        <View style={styles.section}>
          <Text style={[styles.sectionHeader, { color: colors.onSurfaceVariant }]}>Account Settings</Text>
          <View style={[styles.menuGroup, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}>
            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => navigation.navigate('ProfileEdit')}
              activeOpacity={0.7}
            >
              <View style={[styles.iconCircle, { backgroundColor: colors.surfaceContainerLow }]}>
                <MaterialIcons name="person-outline" size={24} color={colors.primary} />
              </View>
              <Text style={[styles.menuText, { color: colors.onSurface }]}>Personal Information</Text>
              <MaterialIcons name="chevron-right" size={24} color={colors.outlineVariant} />
            </TouchableOpacity>

            <View style={[styles.menuDivider, { backgroundColor: colors.divider }]} />

            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => navigation.navigate('PaymentMethods')}
              activeOpacity={0.7}
            >
              <View style={[styles.iconCircle, { backgroundColor: colors.surfaceContainerLow }]}>
                <MaterialIcons name="account-balance-wallet" size={24} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.menuText, { color: colors.onSurface }]}>Payment Methods & UPI</Text>
                <Text style={{ color: colors.onSurfaceVariant, fontSize: 12, marginTop: 1 }} numberOfLines={1}>
                  {paymentHandle || 'Not set'}
                </Text>
              </View>
              <MaterialIcons name="chevron-right" size={24} color={colors.outlineVariant} />
            </TouchableOpacity>

            <View style={[styles.menuDivider, { backgroundColor: colors.divider }]} />

            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => navigation.navigate('Contacts')}
              activeOpacity={0.7}
            >
              <View style={[styles.iconCircle, { backgroundColor: colors.surfaceContainerLow }]}>
                <MaterialIcons name="contacts" size={22} color={colors.primary} />
              </View>
              <Text style={[styles.menuText, { color: colors.onSurface }]}>Friends & Contacts</Text>
              <MaterialIcons name="chevron-right" size={24} color={colors.outlineVariant} />
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={[styles.sectionHeader, { color: colors.onSurfaceVariant }]}>Preferences & Tools</Text>
          <View style={[styles.menuGroup, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}>
            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => navigation.navigate('AppTheme')}
              activeOpacity={0.7}
            >
              <View style={[styles.iconCircle, { backgroundColor: colors.surfaceContainerLow }]}>
                <MaterialIcons name="palette" size={24} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.menuText, { color: colors.onSurface }]}>App Theme</Text>
                <Text style={{ color: colors.onSurfaceVariant, fontSize: 12, marginTop: 1 }}>
                  {themeMode === 'System' ? 'System Default' : themeMode === 'Dark' ? 'Dark Theme' : 'Light Theme'}
                </Text>
              </View>
              <MaterialIcons name="chevron-right" size={24} color={colors.outlineVariant} />
            </TouchableOpacity>

            <View style={[styles.menuDivider, { backgroundColor: colors.divider }]} />

            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => navigation.navigate('NotificationSettings')}
              activeOpacity={0.7}
            >
              <View style={[styles.iconCircle, { backgroundColor: colors.surfaceContainerLow }]}>
                <MaterialIcons name="notifications-none" size={24} color={colors.primary} />
              </View>
              <Text style={[styles.menuText, { color: colors.onSurface }]}>Notifications</Text>
              <MaterialIcons name="chevron-right" size={24} color={colors.outlineVariant} />
            </TouchableOpacity>

            <View style={[styles.menuDivider, { backgroundColor: colors.divider }]} />

            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => navigation.navigate('PrivacySecurity')}
              activeOpacity={0.7}
            >
              <View style={[styles.iconCircle, { backgroundColor: colors.surfaceContainerLow }]}>
                <MaterialIcons name="security" size={24} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.menuText, { color: colors.onSurface }]}>Privacy & Security</Text>
                <Text style={{ color: colors.onSurfaceVariant, fontSize: 12, marginTop: 1 }}>
                  {securityStatusLabel}
                </Text>
              </View>
              <MaterialIcons name="chevron-right" size={24} color={colors.outlineVariant} />
            </TouchableOpacity>

            <View style={[styles.menuDivider, { backgroundColor: colors.divider }]} />

            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => navigation.navigate('RecurringExpenses')}
              activeOpacity={0.7}
            >
              <View style={[styles.iconCircle, { backgroundColor: colors.surfaceContainerLow }]}>
                <MaterialIcons name="autorenew" size={23} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.menuText, { color: colors.onSurface }]}>Recurring Expenses</Text>
                <Text style={{ color: colors.onSurfaceVariant, fontSize: 12, marginTop: 1 }}>
                  Manage scheduled bills & rent
                </Text>
              </View>
              <MaterialIcons name="chevron-right" size={24} color={colors.outlineVariant} />
            </TouchableOpacity>

            <View style={[styles.menuDivider, { backgroundColor: colors.divider }]} />

            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => navigation.navigate('SplitwiseImport')}
              activeOpacity={0.7}
            >
              <View style={[styles.iconCircle, { backgroundColor: colors.surfaceContainerLow }]}>
                <MaterialIcons name="upload-file" size={24} color={colors.primary} />
              </View>
              <Text style={[styles.menuText, { color: colors.onSurface }]}>Import from Splitwise</Text>
              <MaterialIcons name="chevron-right" size={24} color={colors.outlineVariant} />
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={[styles.sectionHeader, { color: colors.onSurfaceVariant }]}>Support</Text>
          <View style={[styles.menuGroup, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}>
            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => navigation.navigate('HelpSupport')}
              activeOpacity={0.7}
            >
              <View style={[styles.iconCircle, { backgroundColor: colors.surfaceContainerLow }]}>
                <MaterialIcons name="help-outline" size={24} color={colors.primary} />
              </View>
              <Text style={[styles.menuText, { color: colors.onSurface }]}>Help Center & FAQ</Text>
              <MaterialIcons name="chevron-right" size={24} color={colors.outlineVariant} />
            </TouchableOpacity>

            <View style={[styles.menuDivider, { backgroundColor: colors.divider }]} />

            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => navigation.navigate('ContactUs')}
              activeOpacity={0.7}
            >
              <View style={[styles.iconCircle, { backgroundColor: colors.surfaceContainerLow }]}>
                <MaterialIcons name="mail-outline" size={24} color={colors.primary} />
              </View>
              <Text style={[styles.menuText, { color: colors.onSurface }]}>Contact Us</Text>
              <MaterialIcons name="chevron-right" size={24} color={colors.outlineVariant} />
            </TouchableOpacity>

            <View style={[styles.menuDivider, { backgroundColor: colors.divider }]} />

            <TouchableOpacity
              style={styles.menuItem}
              onPress={handleShareApp}
              activeOpacity={0.7}
            >
              <View style={[styles.iconCircle, { backgroundColor: colors.surfaceContainerLow }]}>
                <MaterialIcons name="share" size={24} color={colors.primary} />
              </View>
              <Text style={[styles.menuText, { color: colors.onSurface }]}>Share App</Text>
              <MaterialIcons name="chevron-right" size={24} color={colors.outlineVariant} />
            </TouchableOpacity>

            <View style={[styles.menuDivider, { backgroundColor: colors.divider }]} />

            <TouchableOpacity
              style={styles.menuItem}
              onPress={openPlayStoreRating}
              activeOpacity={0.7}
            >
              <View style={[styles.iconCircle, { backgroundColor: colors.surfaceContainerLow }]}>
                <MaterialIcons name="star-outline" size={24} color={colors.primary} />
              </View>
              <Text style={[styles.menuText, { color: colors.onSurface }]}>Rate My App</Text>
              <MaterialIcons name="chevron-right" size={24} color={colors.outlineVariant} />
            </TouchableOpacity>
          </View>
        </View>

        <TouchableOpacity style={[styles.logoutBtn, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]} onPress={handleSignOutPress} activeOpacity={0.85}>
          <MaterialIcons name="logout" size={24} color={colors.error} />
          <Text style={[styles.logoutText, { color: colors.error }]}>Sign Out</Text>
        </TouchableOpacity>

        <Text style={[styles.footerText, { color: colors.onSurfaceVariant }]}>
          Made with ❤️ in India • v{appVersion}
        </Text>
      </ScrollView>

      <Modal visible={qrModalVisible} transparent animationType="fade" onRequestClose={() => setQrModalVisible(false)}>
        <TouchableOpacity style={styles.modalBackdrop} activeOpacity={1} onPress={() => setQrModalVisible(false)}>
          <TouchableOpacity activeOpacity={1} style={[styles.qrCardExpanded, { backgroundColor: colors.surfaceContainerLowest }]}>
            <View style={[styles.tabHeader, { backgroundColor: isDark ? '#1E293B' : colors.surfaceContainerLow }]}>
              <TouchableOpacity
                style={[
                  styles.tabButton,
                  activeQrTab === 'scan' && [styles.tabButtonActive, { backgroundColor: isDark ? '#334155' : colors.surfaceContainerLowest }]
                ]}
                onPress={() => { setActiveQrTab('scan'); setScannedUser(null); setScannedNotFound(false); setScannedLock(false); }}
                activeOpacity={0.8}
              >
                <MaterialIcons name="qr-code-scanner" size={20} color={activeQrTab === 'scan' ? colors.primary : colors.onSurfaceVariant} />
                <Text style={[styles.tabText, { color: activeQrTab === 'scan' ? colors.primary : colors.onSurfaceVariant, fontWeight: activeQrTab === 'scan' ? '700' : '500' }]}>
                  Scan QR
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.tabButton,
                  activeQrTab === 'my' && [styles.tabButtonActive, { backgroundColor: isDark ? '#334155' : colors.surfaceContainerLowest }]
                ]}
                onPress={() => setActiveQrTab('my')}
                activeOpacity={0.8}
              >
                <MaterialIcons name="qr-code-2" size={20} color={activeQrTab === 'my' ? colors.primary : colors.onSurfaceVariant} />
                <Text style={[styles.tabText, { color: activeQrTab === 'my' ? colors.primary : colors.onSurfaceVariant, fontWeight: activeQrTab === 'my' ? '700' : '500' }]}>
                  My QR
                </Text>
              </TouchableOpacity>
            </View>

            {activeQrTab === 'my' ? (
              <View style={styles.tabContent}>
                <Text style={[styles.qrTitle, { color: colors.onSurface }]}>{displayName}</Text>
                <View style={[styles.qrBoxLarge, { backgroundColor: '#FFFFFF' }]}>
                  <QRCode
                    value={currentUser?.uid ? `splitmate:uid:${currentUser.uid}` : 'SPLITMATE_USER'}
                    size={210}
                    color="#0B132B"
                    backgroundColor="#FFFFFF"
                    logo={require('../../assets/icon.png')}
                    logoSize={48}
                    logoMargin={4}
                    logoBackgroundColor="#FFFFFF"
                    logoBorderRadius={12}
                  />
                </View>
                <Text style={[styles.qrNote, { color: colors.onSurfaceVariant }]}>Scan this QR code using SplitMate to add me directly to your contacts.</Text>
              </View>
            ) : (
              <View style={styles.tabContent}>
                {!scannedUser && !scannedNotFound ? (
                  !permission?.granted ? (
                    <View style={styles.permissionBox}>
                      <MaterialIcons name="photo-camera" size={64} color={colors.primary} />
                      <Text style={[styles.scanInstruction, { color: colors.onSurfaceVariant }]}>Camera permission is required to scan SplitMate friend QR codes</Text>
                      <TouchableOpacity style={[styles.grantCameraBtn, { backgroundColor: colors.primary }]} onPress={requestPermission}>
                        <Text style={[styles.grantCameraText, { color: colors.onPrimary }]}>Grant Camera Access</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <View style={styles.realtimeCameraFrameLarge}>
                      <CameraView
                        style={styles.cameraViewStyle}
                        facing="back"
                        onBarcodeScanned={scannedLock ? undefined : handleBarcodeScanned}
                      />
                      <View style={styles.cameraOverlayFrame}>
                        <View style={[styles.cameraCornerTL, { borderColor: colors.primary }]} />
                        <View style={[styles.cameraCornerTR, { borderColor: colors.primary }]} />
                        <View style={[styles.cameraCornerBL, { borderColor: colors.primary }]} />
                        <View style={[styles.cameraCornerBR, { borderColor: colors.primary }]} />
                      </View>
                      <Text style={[styles.realtimeScanPrompt, { color: '#FFFFFF' }]}>Point camera at SplitMate QR</Text>
                    </View>
                  )
                ) : scannedNotFound ? (
                  <View style={[styles.scannedUserCard, { backgroundColor: colors.surfaceContainerLow }]}>
                    <View style={[styles.scannedAvatarCircle, { backgroundColor: colors.errorContainer }]}>
                      <MaterialIcons name="person-off" size={36} color={colors.error} />
                    </View>
                    <Text style={[styles.scannedName, { color: colors.onSurface }]}>User Not Found</Text>
                    <Text style={[styles.scannedEmail, { textAlign: 'center', color: colors.onSurfaceVariant }]}>
                      This QR code is not registered with an active SplitMate user account.
                    </Text>
                    <TouchableOpacity
                      style={[styles.rescanBtn, { backgroundColor: colors.surfaceContainerHigh }]}
                      onPress={() => { setScannedNotFound(false); setScannedLock(false); }}
                    >
                      <Text style={[styles.rescanBtnText, { color: colors.onSurface }]}>Scan Again</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <View style={[styles.scannedUserCard, { backgroundColor: colors.surfaceContainerLow }]}>
                    <SmartImage
                      uri={scannedUser.photoUrl}
                      thumbnailUri={scannedUser.photoThumbnailUrl}
                      name={scannedUser.name || 'User'}
                      size={80}
                      fallbackIcon="person"
                      style={{ marginBottom: 8 }}
                    />
                    <Text style={[styles.scannedNameLarge, { color: colors.onSurface }]}>{scannedUser.name}</Text>
                    <Text style={[styles.scannedMobileText, { color: colors.onSurfaceVariant }]}>{scannedUser.email}</Text>

                    <TouchableOpacity
                      style={[styles.addContactActionBtnLarge, { backgroundColor: colors.primary }]}
                      onPress={handleAddScannedContact}
                      disabled={addingContact}
                    >
                      <Text style={[styles.addContactActionText, { color: colors.onPrimary }]}>
                        {addingContact ? 'Adding Friend...' : 'Confirm & Add as Friend'}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={styles.cancelScanBtn}
                      onPress={() => { setScannedUser(null); setScannedLock(false); }}
                    >
                      <Text style={[styles.cancelScanText, { color: colors.onSurfaceVariant }]}>Cancel</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            )}

            <TouchableOpacity style={[styles.closeQrBtn, { backgroundColor: colors.primary }]} onPress={() => setQrModalVisible(false)}>
              <Text style={[styles.closeQrText, { color: colors.onPrimary }]}>Close Window</Text>
            </TouchableOpacity>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  scroll: {
    paddingHorizontal: Spacing.containerMargin,
    paddingBottom: 100,
    gap: Spacing.md,
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: Spacing.md,
    paddingBottom: Spacing.xs,
  },
  headerTitle: { ...Typography.headlineLgMobile, color: Colors.onBackground, fontWeight: '700' },
  backHeaderBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: -6,
  },
  qrBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  userCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: Spacing.md,
    backgroundColor: Colors.surfaceContainerLowest,
    borderRadius: BorderRadius.xl,
    gap: Spacing.md,
    borderWidth: 1,
    borderColor: Colors.divider,
    ...Shadows.card,
  },
  avatarCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: Colors.primaryContainer,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImg: { width: 56, height: 56, borderRadius: 28 },
  avatarText: { ...Typography.headlineLgMobile, color: Colors.onPrimaryContainer },
  userInfo: { flex: 1 },
  userName: { ...Typography.titleMd, color: Colors.onSurface, fontWeight: '600' },
  userEmail: { ...Typography.bodyMd, color: Colors.onSurfaceVariant, fontSize: 13 },
  userHandle: { ...Typography.labelMd, color: Colors.primary, marginTop: 2, fontWeight: '600' },
  editProfileBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Colors.surfaceContainerLow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  section: { gap: Spacing.xs },
  sectionHeader: {
    ...Typography.labelMd,
    color: Colors.onSurfaceVariant,
    textTransform: 'uppercase',
    letterSpacing: 1,
    fontWeight: '600',
    paddingLeft: Spacing.xs,
    marginTop: Spacing.xs,
  },
  menuGroup: {
    backgroundColor: Colors.surfaceContainerLowest,
    borderRadius: BorderRadius.lg,
    padding: Spacing.xs,
    borderWidth: 1,
    borderColor: Colors.divider,
    ...Shadows.card,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: Spacing.sm,
    minHeight: 48,
    gap: Spacing.md,
  },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Colors.surfaceContainerLow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuText: { ...Typography.titleSm, color: Colors.onSurface, flex: 1, fontWeight: '500' },
  rightValueRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
  rightValue: { ...Typography.bodyMd, color: Colors.onSurfaceVariant, fontWeight: '500' },
  menuDivider: { height: 1, backgroundColor: Colors.divider, marginLeft: 56 },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs,
    paddingVertical: 14,
    borderRadius: BorderRadius.md,
    backgroundColor: Colors.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: Colors.errorContainer,
    marginTop: Spacing.sm,
  },
  logoutText: { ...Typography.titleMd, color: Colors.error, fontWeight: '600' },
  footerText: { ...Typography.labelMd, color: Colors.onSurfaceVariant, textAlign: 'center', opacity: 0.7, marginBottom: Spacing.md },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  qrCard: {
    width: '100%',
    backgroundColor: Colors.surfaceContainerLowest,
    borderRadius: BorderRadius.xl,
    padding: 24,
    alignItems: 'center',
    gap: 12,
    ...Shadows.dialog,
  },
  qrTitle: { ...Typography.titleMd, color: Colors.onSurface, fontWeight: '700' },
  qrHandle: { ...Typography.bodyMd, color: Colors.primary, fontWeight: '600' },
  qrBox: {
    padding: 16,
    backgroundColor: Colors.surfaceContainerLow,
    borderRadius: BorderRadius.lg,
    marginVertical: 8,
  },
  qrNote: { ...Typography.labelMd, color: Colors.onSurfaceVariant, textAlign: 'center' },
  closeQrBtn: {
    width: '100%',
    backgroundColor: Colors.primary,
    borderRadius: BorderRadius.md,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 8,
  },
  closeQrText: { ...Typography.titleSm, color: Colors.onPrimary },
  tabHeader: {
    flexDirection: 'row',
    backgroundColor: Colors.surfaceContainerLow,
    borderRadius: BorderRadius.lg,
    padding: 4,
    width: '100%',
    marginBottom: 12,
  },
  tabButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: BorderRadius.md,
    gap: 6,
  },
  tabButtonActive: {
    backgroundColor: Colors.surfaceContainerLowest,
    ...Shadows.card,
  },
  tabText: {
    ...Typography.titleSm,
    color: Colors.onSurfaceVariant,
  },
  tabTextActive: {
    color: Colors.primary,
    fontWeight: '700',
  },
  tabContent: {
    width: '100%',
    alignItems: 'center',
    gap: 10,
  },
  scannerBox: {
    width: '100%',
    alignItems: 'center',
    paddingVertical: 16,
    gap: 12,
  },
  scanTargetFrame: {
    width: 140,
    height: 140,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: Colors.primary,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.surfaceContainerLow,
  },
  scanInstruction: {
    ...Typography.bodyMd,
    color: Colors.onSurfaceVariant,
    textAlign: 'center',
  },
  simulateScanBtn: {
    backgroundColor: Colors.primaryFixed,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: BorderRadius.md,
    marginTop: 4,
  },
  simulateScanText: {
    ...Typography.labelLg,
    color: Colors.primary,
  },
  scannedUserCard: {
    width: '100%',
    alignItems: 'center',
    backgroundColor: Colors.surfaceContainerLow,
    borderRadius: BorderRadius.lg,
    padding: 16,
    gap: 6,
    marginVertical: 8,
  },
  scannedAvatarCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: Colors.primaryContainer,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  scannedAvatarImg: {
    width: 64,
    height: 64,
    borderRadius: 32,
  },
  scannedAvatarText: {
    ...Typography.headlineSm,
    color: Colors.onPrimaryContainer,
  },
  scannedName: {
    ...Typography.titleMd,
    color: Colors.onSurface,
    fontWeight: '700',
  },
  scannedEmail: {
    ...Typography.bodySm,
    color: Colors.onSurfaceVariant,
  },
  handleBadge: {
    backgroundColor: Colors.accentTealContainer,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: BorderRadius.sm,
    marginTop: 2,
  },
  handleBadgeText: {
    ...Typography.labelMd,
    color: Colors.accentTeal,
  },
  addContactActionBtn: {
    backgroundColor: Colors.primary,
    width: '100%',
    paddingVertical: 12,
    borderRadius: BorderRadius.md,
    alignItems: 'center',
    marginTop: 10,
  },
  addContactActionText: {
    ...Typography.titleSm,
    color: Colors.onPrimary,
    fontWeight: '700',
  },
  qrCardExpanded: {
    width: '100%',
    maxWidth: 420,
    minHeight: 520,
    backgroundColor: Colors.surfaceContainerLowest,
    borderRadius: BorderRadius.xl + 4,
    padding: 24,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    ...Shadows.dialog,
  },
  qrBoxLarge: {
    padding: 20,
    backgroundColor: Colors.surfaceContainerLow,
    borderRadius: BorderRadius.xl,
    marginVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  realtimeCameraFrameLarge: {
    width: 270,
    height: 270,
    borderRadius: 24,
    overflow: 'hidden',
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 12,
  },
  scannedAvatarCircleLarge: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: Colors.primaryContainer,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  scannedAvatarImgLarge: {
    width: 80,
    height: 80,
    borderRadius: 40,
  },
  scannedAvatarTextLarge: {
    ...Typography.headlineLgMobile,
    color: Colors.onPrimaryContainer,
  },
  scannedNameLarge: {
    ...Typography.headlineSm,
    color: Colors.onSurface,
    fontWeight: '700',
  },
  scannedMobileText: {
    ...Typography.titleSm,
    color: Colors.primary,
    fontWeight: '600',
    marginTop: 2,
  },
  addContactActionBtnLarge: {
    backgroundColor: Colors.primary,
    width: '100%',
    paddingVertical: 14,
    borderRadius: BorderRadius.lg,
    alignItems: 'center',
    marginTop: 14,
  },
  rescanBtn: {
    backgroundColor: Colors.primaryFixed,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: BorderRadius.md,
    marginTop: 12,
  },
  rescanBtnText: {
    ...Typography.titleSm,
    color: Colors.primary,
  },
  cancelScanBtn: {
    paddingVertical: 8,
    marginTop: 4,
  },
  cancelScanText: {
    ...Typography.bodyMd,
    color: Colors.onSurfaceVariant,
  },
  permissionBox: {
    width: '100%',
    alignItems: 'center',
    paddingVertical: 24,
    gap: 12,
  },
  grantCameraBtn: {
    backgroundColor: Colors.primary,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: BorderRadius.md,
    marginTop: 8,
  },
  grantCameraText: {
    ...Typography.titleSm,
    color: Colors.onPrimary,
  },
  realtimeCameraFrame: {
    width: 220,
    height: 220,
    borderRadius: 20,
    overflow: 'hidden',
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 12,
  },
  cameraViewStyle: {
    width: '100%',
    height: '100%',
  },
  cameraOverlayFrame: {
    ...StyleSheet.absoluteFillObject,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.4)',
    borderRadius: 20,
  },
  cameraCornerTL: { position: 'absolute', top: 12, left: 12, width: 24, height: 24, borderTopWidth: 3, borderLeftWidth: 3, borderColor: Colors.primary },
  cameraCornerTR: { position: 'absolute', top: 12, right: 12, width: 24, height: 24, borderTopWidth: 3, borderRightWidth: 3, borderColor: Colors.primary },
  cameraCornerBL: { position: 'absolute', bottom: 12, left: 12, width: 24, height: 24, borderBottomWidth: 3, borderLeftWidth: 3, borderColor: Colors.primary },
  cameraCornerBR: { position: 'absolute', bottom: 12, right: 12, width: 24, height: 24, borderBottomWidth: 3, borderRightWidth: 3, borderColor: Colors.primary },
  realtimeScanPrompt: {
    position: 'absolute',
    bottom: 8,
    backgroundColor: 'rgba(0,0,0,0.6)',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 12,
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '600',
  },
  avatarEditOverlay: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  confirmDialog: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: Colors.surfaceContainerLowest,
    borderRadius: BorderRadius.xl,
    padding: 20,
    ...Shadows.dialog,
  },
  confirmTitle: {
    ...Typography.titleLg,
    color: Colors.onSurface,
    fontWeight: '700',
    textAlign: 'center',
  },
  confirmSub: {
    ...Typography.bodyMd,
    color: Colors.onSurfaceVariant,
    textAlign: 'center',
    marginTop: 6,
    marginBottom: 20,
  },
  confirmBtnRow: {
    flexDirection: 'row',
    gap: 12,
  },
  cancelDialogBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: BorderRadius.md,
    backgroundColor: Colors.surfaceContainerLow,
    alignItems: 'center',
  },
  cancelDialogText: {
    ...Typography.titleSm,
    color: Colors.onSurface,
    fontWeight: '600',
  },
  confirmLogoutBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: BorderRadius.md,
    backgroundColor: Colors.error,
    alignItems: 'center',
  },
  confirmLogoutText: {
    ...Typography.titleSm,
    color: Colors.onError,
    fontWeight: '600',
  },
  lazyModalContainer: {
    flex: 1,
    marginTop: 80,
    backgroundColor: Colors.surfaceContainerLowest,
    borderTopLeftRadius: BorderRadius.xl,
    borderTopRightRadius: BorderRadius.xl,
    ...Shadows.dialog,
  },
  lazyModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: Colors.divider,
  },
  lazyModalTitle: {
    ...Typography.titleMd,
    color: Colors.onSurface,
    fontWeight: '700',
  },
  faqTitle: {
    ...Typography.titleSm,
    color: Colors.onSurface,
    fontWeight: '600',
  },
  faqBody: {
    ...Typography.bodyMd,
    color: Colors.onSurfaceVariant,
    marginTop: 4,
    lineHeight: 20,
  },
  fullHelpBtn: {
    backgroundColor: Colors.primaryFixed,
    paddingVertical: 12,
    borderRadius: BorderRadius.md,
    alignItems: 'center',
    marginTop: 24,
  },
  fullHelpText: {
    ...Typography.titleSm,
    color: Colors.primary,
    fontWeight: '600',
  },
});
