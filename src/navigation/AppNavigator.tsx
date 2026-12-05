import React from 'react';
import { View, ActivityIndicator, Text, StyleSheet, Platform, Linking, TouchableOpacity, useWindowDimensions } from 'react-native';
import { NavigationContainer, DefaultTheme, DarkTheme, useNavigation } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator, BottomTabBarProps } from '@react-navigation/bottom-tabs';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import Svg, { Path, Circle } from 'react-native-svg';
import { Spacing, BorderRadius, Typography, Shadows } from '../theme';
import { useUserGroups } from '../hooks/useUserGroups';
import { M3BottomSheet } from '../components/M3BottomSheet';
import { SmartImage } from '../components/SmartImage';
import { triggerLightHaptic } from '../utils/haptics';
import { onAuthStateChanged, User } from 'firebase/auth';
import { auth } from '../config/firebase';
import { getUserProfileFromFirestore, isProfileComplete, getPersistentProfileStatus, getPersistentProfile } from '../services/firestoreService';
import { resolveAuthenticatedUser } from '../services/authService';
import { preloadUserHomeData, clearHomeDataCache } from '../services/homeDataCache';
import { useTheme } from '../context/ThemeContext';
import { useSecurity } from '../context/SecurityContext';
import { addSentryBreadcrumb, routingInstrumentation } from '../config/sentry';

import AsyncStorage from '@react-native-async-storage/async-storage';
import SplashScreen from '../screens/SplashScreen';
import OnboardingScreen, { ONBOARDING_COMPLETED_KEY } from '../screens/OnboardingScreen';
import SignInScreen from '../screens/SignInScreen';
import HomeScreen from '../screens/HomeScreen';
import EmailVerificationScreen from '../screens/EmailVerificationScreen';
import ProfileSetupScreen from '../screens/ProfileSetupScreen';
import OTPScreen from '../screens/OTPScreen';
import EmailScreen from '../screens/EmailScreen';
import ResetPasswordScreen from '../screens/ResetPasswordScreen';
import EmailVerificationOTPScreen from '../screens/EmailVerificationOTPScreen';
import ResetPasswordOTPScreen from '../screens/ResetPasswordOTPScreen';
import ForgotPasswordScreen from '../screens/ForgotPasswordScreen';
import GroupDetailScreen from '../screens/GroupDetailScreen';
import SettleUpScreen from '../screens/SettleUpScreen';
import CreateGroupModal from '../screens/CreateGroupModal';
import SettlementCenterScreen from '../screens/SettlementCenterScreen';
import SplitwiseImportScreen from '../screens/SplitwiseImportScreen';
import AccountScreen from '../screens/AccountScreen';
import ProfileEditScreen from '../screens/ProfileEditScreen';
import PaymentMethodsScreen from '../screens/PaymentMethodsScreen';
import NotificationSettingsScreen from '../screens/NotificationSettingsScreen';
import AppSettingsScreen from '../screens/AppSettingsScreen';
import HelpSupportScreen from '../screens/HelpSupportScreen';
import ActivityScreen from '../screens/ActivityScreen';
import NotificationsScreen from '../screens/NotificationsScreen';
import GroupSettingsScreen from '../screens/GroupSettingsScreen';
import ExpenseDetailScreen from '../screens/ExpenseDetailScreen';
import RecurringExpensesScreen from '../screens/RecurringExpensesScreen';
import PrivacySecurityScreen from '../screens/PrivacySecurityScreen';
import ContactUsScreen from '../screens/ContactUsScreen';
import ContactsScreen from '../screens/ContactsScreen';
import AnalyticsScreen from '../screens/AnalyticsScreen';
import ContactSyncScreen from '../screens/ContactSyncScreen';
import AppThemeScreen from '../screens/AppThemeScreen';
import UnlockScreen from '../screens/UnlockScreen';
import SetupPinScreen from '../screens/SetupPinScreen';
import ContactsPermissionScreen from '../screens/ContactsPermissionScreen';
import AddExpenseScreen from '../screens/AddExpenseScreen';
import GroupsScreen from '../screens/GroupsScreen';
import { OfflineOverlay } from '../components/OfflineOverlay';
import { AppLoadingScreen } from '../components/AppLoadingScreen';
import { BannerAdSlot } from '../components/BannerAdSlot';

import { RootStackParamList, MainTabParamList } from './types';

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<MainTabParamList>();

// --- Tab Icons ---
function HomeSvgIcon({ color, size = 22 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <Path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <Path d="M9 22V12h6v10" />
    </Svg>
  );
}

function GroupsSvgIcon({ color, size = 22 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <Path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <Circle cx="9" cy="7" r="4" />
      <Path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <Path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </Svg>
  );
}

function AnalyticsSvgIcon({ color, size = 22 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <Path d="M18 20V10" />
      <Path d="M12 20V4" />
      <Path d="M6 20v-6" />
    </Svg>
  );
}

function ContactsSvgIcon({ color, size = 22 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <Path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" />
      <Circle cx="9" cy="11" r="3" />
      <Path d="M15 9h3" />
      <Path d="M15 13h3" />
      <Path d="M6 17c0-2 2-3 3-3s3 1 3 3" />
    </Svg>
  );
}

function ActivitySvgIcon({ color, size = 22 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <Path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <Path d="M14 2v6h6" />
      <Path d="M16 13H8" />
      <Path d="M16 17H8" />
      <Path d="M10 9H8" />
    </Svg>
  );
}

function AccountSvgIcon({ color, size = 22 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <Path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <Circle cx="12" cy="7" r="4" />
    </Svg>
  );
}

import { useSafeAreaInsets } from 'react-native-safe-area-context';

function EmptyTabPlaceholder() {
  return null;
}

const TAB_BAR_HEIGHT = 64;
const CENTER_FAB_SIZE = 62;
const NOTCH_DEPTH = 38;
const CORNER_RADIUS = 18;

interface CurvedTabBarProps extends BottomTabBarProps {
  bottomInset: number;
  onCenterAddPress: () => void;
}

function CurvedTabBar({
  state,
  descriptors,
  navigation,
  bottomInset,
  onCenterAddPress,
}: CurvedTabBarProps) {
  const { colors, isDark } = useTheme();
  const { width } = useWindowDimensions();
  const safeWidth = Math.max(width, 320);
  const totalHeight = TAB_BAR_HEIGHT + bottomInset;
  const cx = safeWidth / 2;

  const notchStart = cx - 60;
  const notchEnd = cx + 60;
  const topEdgePath = [
    `M 0,${CORNER_RADIUS}`,
    `Q 0,0 ${CORNER_RADIUS},0`,
    `L ${notchStart},0`,
    `C ${cx - 40},0 ${cx - 38},${NOTCH_DEPTH} ${cx},${NOTCH_DEPTH}`,
    `C ${cx + 38},${NOTCH_DEPTH} ${cx + 40},0 ${notchEnd},0`,
    `L ${safeWidth - CORNER_RADIUS},0`,
    `Q ${safeWidth},0 ${safeWidth},${CORNER_RADIUS}`,
  ].join(' ');

  const fillPath = `${topEdgePath} L ${safeWidth},${totalHeight} L 0,${totalHeight} Z`;

  return (
    <View
      style={[tabStyles.curvedWrapper, { height: totalHeight }]}
      pointerEvents="box-none"
    >
      <View
        style={[tabStyles.svgBackdrop, { height: totalHeight, width: safeWidth }]}
        pointerEvents="none"
      >
        <Svg width={safeWidth} height={totalHeight}>
          <Path d={fillPath} fill={colors.surfaceContainerLowest} />
          <Path
            d={topEdgePath}
            fill="none"
            stroke={colors.divider}
            strokeWidth={1.2}
          />
        </Svg>
      </View>

      <TouchableOpacity
        style={[
          tabStyles.centerFab,
          {
            left: cx - CENTER_FAB_SIZE / 2,
            bottom: bottomInset + TAB_BAR_HEIGHT - 35,
            backgroundColor: colors.primary,
            shadowColor: colors.primary,
          },
        ]}
        onPress={onCenterAddPress}
        activeOpacity={0.85}
        accessibilityRole="button"
        accessibilityLabel="Quick Add Expense"
      >
        <MaterialIcons name="add" size={34} color={colors.onPrimary} />
      </TouchableOpacity>

      <View
        style={[
          tabStyles.tabRow,
          {
            height: TAB_BAR_HEIGHT,
            marginBottom: bottomInset,
          },
        ]}
      >
        {state.routes.map((route, index) => {
          if (route.name === 'AddExpenseTab') {
            return <View key={route.key} style={tabStyles.centerSpacer} pointerEvents="none" />;
          }

          const { options } = descriptors[route.key];
          const label =
            typeof options.tabBarLabel === 'string'
              ? options.tabBarLabel
              : options.title ?? route.name;
          const isFocused = state.index === index;
          const color = isFocused ? colors.primary : colors.onSurfaceVariant;

          const onPress = () => {
            triggerLightHaptic();
            const event = navigation.emit({
              type: 'tabPress',
              target: route.key,
              canPreventDefault: true,
            });
            if (!isFocused && !event.defaultPrevented) {
              navigation.navigate(route.name, route.params);
            }
          };

          const onLongPress = () => {
            navigation.emit({
              type: 'tabLongPress',
              target: route.key,
            });
          };

          return (
            <TouchableOpacity
              key={route.key}
              accessibilityRole="button"
              accessibilityState={isFocused ? { selected: true } : {}}
              accessibilityLabel={options.tabBarAccessibilityLabel ?? label}
              onPress={onPress}
              onLongPress={onLongPress}
              activeOpacity={0.75}
              style={tabStyles.tabButton}
            >
              {isFocused && (
                <View style={[tabStyles.topIndicator, { backgroundColor: colors.primary }]} />
              )}
              <View
                style={[
                  tabStyles.unifiedPill,
                  {
                    backgroundColor: isFocused
                      ? isDark
                        ? colors.primary + '28'
                        : colors.primary + '16'
                      : 'transparent',
                    borderColor: isFocused
                      ? isDark
                        ? colors.primary + '45'
                        : colors.primary + '28'
                      : 'transparent',
                  },
                ]}
              >
                {options.tabBarIcon?.({ focused: isFocused, color, size: 22 })}
                <Text
                  style={[
                    tabStyles.tabLabel,
                    {
                      color,
                      fontWeight: isFocused ? '700' : '500',
                    },
                  ]}
                  numberOfLines={1}
                >
                  {label}
                </Text>
              </View>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

function MainTabNavigator() {
  const { colors } = useTheme();
  const dialog = useDialog();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const { groups } = useUserGroups();
  const [showQuickAddSheet, setShowQuickAddSheet] = React.useState(false);

  // Dynamically compute bottom padding to clear Android navigation bar & iOS home indicator
  const bottomInset = insets.bottom > 0 ? insets.bottom : (Platform.OS === 'android' ? 16 : 10);

  const handleCenterAddPress = React.useCallback(() => {
    triggerLightHaptic();
    if (groups.length === 0) {
      dialog.showDialog({
        title: 'Start Splitting',
        message: 'Choose a friend for a quick 1-on-1 split, or create a shared group.',
        type: 'info',
        actions: [
          {
            text: 'Split 1-on-1',
            variant: 'outline',
            onPress: () => navigation.navigate('Contacts'),
          },
          {
            text: 'Create Group',
            variant: 'primary',
            onPress: () => navigation.navigate('CreateGroup'),
          },
        ],
      });
    } else if (groups.length === 1) {
      navigation.navigate('AddExpense', {
        groupId: groups[0].groupId,
        groupName: groups[0].name,
      });
    } else {
      setShowQuickAddSheet(true);
    }
  }, [groups, navigation]);

  return (
    <>
      <Tab.Navigator
        tabBar={(props) => (
          <CurvedTabBar
            {...props}
            bottomInset={bottomInset}
            onCenterAddPress={handleCenterAddPress}
          />
        )}
        screenOptions={({ route }) => ({
          headerShown: false,
          tabBarActiveTintColor: colors.primary,
          tabBarInactiveTintColor: colors.outline,
          sceneContainerStyle: { backgroundColor: colors.background },
          tabBarIcon: ({ color, size }) => {
            if (route.name === 'HomeTab') return <HomeSvgIcon color={color} size={size} />;
            if (route.name === 'GroupsTab') return <GroupsSvgIcon color={color} size={size} />;
            if (route.name === 'AnalyticsTab') return <AnalyticsSvgIcon color={color} size={size} />;
            if (route.name === 'ActivityTab') return <ActivitySvgIcon color={color} size={size} />;
            return <HomeSvgIcon color={color} size={size} />;
          },
        })}
      >
        <Tab.Screen name="HomeTab" component={HomeScreen} options={{ title: 'Home' }} />
        <Tab.Screen name="GroupsTab" component={GroupsScreen} options={{ title: 'Groups' }} />
        <Tab.Screen
          name="AddExpenseTab"
          component={EmptyTabPlaceholder}
          options={{ title: '' }}
        />
        <Tab.Screen name="AnalyticsTab" component={AnalyticsScreen} options={{ title: 'Analytics' }} />
        <Tab.Screen name="ActivityTab" component={ActivityScreen} options={{ title: 'Activity' }} />
      </Tab.Navigator>

      <M3BottomSheet
        visible={showQuickAddSheet}
        onDismiss={() => setShowQuickAddSheet(false)}
        title="Add Expense"
      >
        <View style={tabStyles.sheetContent}>
          {groups.map((group) => (
            <TouchableOpacity
              key={group.groupId}
              style={[tabStyles.sheetItem, { borderColor: colors.divider }]}
              onPress={() => {
                setShowQuickAddSheet(false);
                navigation.navigate('AddExpense', {
                  groupId: group.groupId,
                  groupName: group.name,
                });
              }}
            >
              <View style={tabStyles.sheetItemLeft}>
                <SmartImage
                  uri={group.photoUrl}
                  thumbnailUri={group.photoThumbnailUrl}
                  name={group.name}
                  size={40}
                  mode="thumbnail"
                  fallbackIcon={
                    group.groupType === 'Trip' ? 'flight' :
                      group.groupType === 'Family' ? 'home' :
                        group.groupType === 'Couple' ? 'favorite' :
                          group.groupType === 'Flatmate' ? 'apartment' : 'groups'
                  }
                  style={{ borderRadius: 8 }}
                />
                <View style={{ flex: 1 }}>
                  <Text style={[tabStyles.sheetItemName, { color: colors.onSurface }]} numberOfLines={1}>
                    {group.name}
                  </Text>
                  <Text style={[tabStyles.sheetItemSub, { color: colors.onSurfaceVariant }]}>
                    {group.groupType || 'Group'} • {group.memberIds?.length || 0} members
                  </Text>
                </View>
                <TouchableOpacity
                  style={[tabStyles.sheetScanChip, { backgroundColor: colors.primaryContainer }]}
                  onPress={() => {
                    setShowQuickAddSheet(false);
                    navigation.navigate('AddExpense', {
                      groupId: group.groupId,
                      groupName: group.name,
                      autoScanReceipt: true,
                    });
                  }}
                >
                  <MaterialIcons name="document-scanner" size={16} color={colors.primary} />
                </TouchableOpacity>
              </View>
            </TouchableOpacity>
          ))}

          <TouchableOpacity
            style={[tabStyles.sheetAddBtn, { borderColor: colors.primary, backgroundColor: colors.surfaceContainerLow }]}
            onPress={() => {
              setShowQuickAddSheet(false);
              navigation.navigate('Contacts');
            }}
          >
            <MaterialIcons name="person-add-alt-1" size={20} color={colors.primary} />
            <Text style={[tabStyles.sheetAddText, { color: colors.primary }]}>Split 1-on-1 with a Friend</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[tabStyles.sheetAddBtn, { borderColor: colors.primary, backgroundColor: colors.surfaceContainerLow }]}
            onPress={() => {
              setShowQuickAddSheet(false);
              navigation.navigate('CreateGroup');
            }}
          >
            <MaterialIcons name="add" size={20} color={colors.primary} />
            <Text style={[tabStyles.sheetAddText, { color: colors.primary }]}>Create New Group</Text>
          </TouchableOpacity>
        </View>
      </M3BottomSheet>
    </>
  );
}

const tabStyles = StyleSheet.create({
  curvedWrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'visible',
  },
  svgBackdrop: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.08,
    shadowRadius: 10,
    elevation: 10,
  },
  tabRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: Spacing.xs,
  },
  tabButton: {
    flex: 1,
    height: TAB_BAR_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  topIndicator: {
    position: 'absolute',
    top: 0,
    width: 28,
    height: 3.5,
    borderBottomLeftRadius: 4,
    borderBottomRightRadius: 4,
  },
  unifiedPill: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    width: '86%',
    gap: 2,
  },
  tabLabel: {
    fontSize: 11,
    letterSpacing: 0.1,
  },
  centerSpacer: {
    flex: 1.05,
  },
  centerFab: {
    position: 'absolute',
    width: CENTER_FAB_SIZE,
    height: CENTER_FAB_SIZE,
    borderRadius: CENTER_FAB_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.34,
    shadowRadius: 10,
    elevation: 12,
  },
  sheetContent: {
    paddingVertical: Spacing.xs,
    paddingBottom: Spacing.md,
    gap: Spacing.sm,
  },
  sheetItem: {
    padding: Spacing.sm,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
  },
  sheetItemLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  sheetItemName: {
    ...Typography.titleSm,
    fontWeight: '600',
  },
  sheetItemSub: {
    ...Typography.bodySm,
    fontSize: 12,
  },
  sheetScanChip: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.md,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    gap: 6,
  },
  sheetAddText: {
    ...Typography.labelLg,
    fontWeight: '600',
  },
});

import {
  subscribeToUserProfile,
  extractInviteCodeFromInput,
  findGroupByInviteCode,
  joinGroupByInviteCode,
} from '../services/firestoreService';
import { globalDialog, useDialog } from '../context/DialogContext';
import { NotificationService } from '../services/NotificationService';

import { createNavigationContainerRef } from '@react-navigation/native';
export const navigationRef = createNavigationContainerRef<RootStackParamList>();

export default function AppNavigator({ onReady }: { onReady?: () => void }) {
  const { colors, isDark } = useTheme();
  const security = useSecurity();
  const [initializing, setInitializing] = React.useState(true);
  const [loadingProfile, setLoadingProfile] = React.useState(false);
  const [user, setUser] = React.useState<User | null>(null);
  const [userStatus, setUserStatus] = React.useState<{ isVerified: boolean; hasProfile: boolean } | null>(null);
  const [hasSeenOnboarding, setHasSeenOnboarding] = React.useState<boolean | null>(null);
  const pendingJoinCodeRef = React.useRef<string | null>(null);
  const handlingInviteRef = React.useRef(false);

  const tryProcessPendingInvite = React.useCallback(async () => {
    const code = pendingJoinCodeRef.current;
    if (!code || handlingInviteRef.current) return;
    if (!user || !userStatus?.hasProfile || !security.isUnlocked || !navigationRef.isReady()) return;

    handlingInviteRef.current = true;
    pendingJoinCodeRef.current = null;
    try {
      const grp = await findGroupByInviteCode(code);
      if (!grp) {
        globalDialog.showWarning('Invite Link Expired', `No active group found for code "${code}".`);
        return;
      }
      if ((grp.memberIds || []).includes(user.uid)) {
        navigationRef.navigate('GroupDetail', { groupId: grp.groupId, groupName: grp.name });
        return;
      }
      globalDialog.showConfirm(
        `Join "${grp.name}"?`,
        `Join this group (${(grp.memberIds || []).length} active member${(grp.memberIds || []).length === 1 ? '' : 's'})?`,
        async () => {
          try {
            const res = await joinGroupByInviteCode(code, false);
            navigationRef.navigate('GroupDetail', { groupId: res.groupId, groupName: res.groupName });
          } catch (err: any) {
            globalDialog.showError('Could Not Join', err?.message || 'Failed to join group.');
          }
        },
        { confirmText: 'Join Group' }
      );
    } catch {
      globalDialog.showError('Invite Error', 'Could not look up group invite link.');
    } finally {
      handlingInviteRef.current = false;
    }
  }, [user, userStatus?.hasProfile, security.isUnlocked]);

  React.useEffect(() => {
    const handleIncomingUrl = (url: string | null) => {
      if (!url || !url.toLowerCase().includes('join/')) return;
      const code = extractInviteCodeFromInput(url);
      if (code && code.length >= 6) {
        pendingJoinCodeRef.current = code;
        void tryProcessPendingInvite();
      }
    };

    Linking.getInitialURL().then(handleIncomingUrl).catch(() => { });
    const sub = Linking.addEventListener('url', ({ url }) => handleIncomingUrl(url));
    return () => sub.remove();
  }, [tryProcessPendingInvite]);

  React.useEffect(() => {
    void tryProcessPendingInvite();
  }, [tryProcessPendingInvite]);

  React.useEffect(() => {
    // Check if user has already seen first-time onboarding
    AsyncStorage.getItem(ONBOARDING_COMPLETED_KEY)
      .then((val) => {
        setHasSeenOnboarding(val === 'true');
      })
      .catch(() => {
        setHasSeenOnboarding(false);
      });
  }, []);

  React.useEffect(() => {
    // Register global notification listeners for deep-linking
    const unsubNotif = NotificationService.setupListeners({
      navigate: (name: any, params?: any) => {
        if (navigationRef.isReady()) {
          navigationRef.navigate(name, params);
        } else {
          console.warn('[Navigation] Navigation ref not ready yet');
        }
      }
    });

    return () => {
      unsubNotif();
    };
  }, []);

  React.useEffect(() => {
    let unsubProfile: (() => void) | null = null;
    let isInitialized = false;

    const unsubAuth = onAuthStateChanged(auth, async (authUser) => {
      if (authUser) {
        setLoadingProfile(true);
        const isGoogleUser = authUser.providerData.some(p => p.providerId === 'google.com');

        // Check user profile with shared canonical resolver logic
        let hasCompleteProfile = false;
        let isVerified = authUser.emailVerified || isGoogleUser || false;

        try {
          const [persistentStatus, persistentProf] = await Promise.all([
            getPersistentProfileStatus(authUser.uid, authUser.email),
            getPersistentProfile(authUser.uid, authUser.email),
          ]);
          if (persistentStatus === 'complete' || (persistentProf && isProfileComplete(persistentProf))) {
            hasCompleteProfile = true;
          } else {
            const resolveResult = await resolveAuthenticatedUser(authUser, { preventNavigation: true });
            if (resolveResult.status === 'complete') {
              hasCompleteProfile = true;
            } else if (resolveResult.status === 'unverified') {
              isVerified = false;
            }
          }

          if (hasCompleteProfile && isVerified) {
            await preloadUserHomeData(authUser.uid, { email: authUser.email, timeoutMs: 1800 });
          }
        } catch (e) {
          console.warn('[AppNavigator] Error checking user profile:', e);
        }

        console.log(`[Auth-Debug 9] Decision branch taken in AppNavigator: authUser=${authUser.uid}, hasProfile=${hasCompleteProfile}, isVerified=${isVerified}`);
        setUserStatus({
          isVerified,
          hasProfile: hasCompleteProfile,
        });
        setUser(authUser);
        setLoadingProfile(false);
        if (initializing) setInitializing(false);

        if (!isInitialized) {
          isInitialized = true;
          onReady?.();
        }

        if (!unsubProfile) {
          unsubProfile = subscribeToUserProfile(authUser.uid, (profile) => {
            if (profile) {
              const complete = isProfileComplete(profile);
              setUserStatus((prev) => {
                const nextHasProfile = complete || (prev?.hasProfile ?? false);
                return {
                  isVerified: authUser.emailVerified || isGoogleUser || (profile as any)?.emailVerified || (profile as any)?.isVerified || false,
                  hasProfile: nextHasProfile,
                };
              });
            }
          });
        }
      } else {
        if (unsubProfile) {
          unsubProfile();
          unsubProfile = null;
        }
        clearHomeDataCache();
        setUserStatus(null);
        setUser(null);
        setLoadingProfile(false);
        if (initializing) setInitializing(false);

        // Reset navigation to SignIn screen on sign out
        if (navigationRef.isReady()) {
          try {
            navigationRef.resetRoot({
              index: 0,
              routes: [{ name: 'SignIn' as any }],
            });
          } catch (e) {
            // Ignore if navigator is transitioning
          }
        }

        if (!isInitialized) {
          isInitialized = true;
          onReady?.();
        }
      }
    });

    return () => {
      unsubAuth();
      if (unsubProfile) unsubProfile();
    };
  }, []);

  if (initializing || loadingProfile || security.isLoading || hasSeenOnboarding === null) {
    return (
      <>
        <AppLoadingScreen />
        <OfflineOverlay />
      </>
    );
  }

  const showLock = user && !security.isUnlocked;

  const navTheme = {
    ...(isDark ? DarkTheme : DefaultTheme),
    colors: {
      ...(isDark ? DarkTheme.colors : DefaultTheme.colors),
      background: colors.background,
      primary: colors.primary
    },
  };

  const getInitialRouteName = () => {
    if (!user) {
      return hasSeenOnboarding ? "SignIn" : "Onboarding";
    }
    if (userStatus && !userStatus.hasProfile) return "ProfileSetup";
    return "MainTabs";
  };

  return (
    <View style={{ flex: 1 }}>
      <NavigationContainer
        ref={navigationRef}
        theme={navTheme}
        onReady={() => {
          routingInstrumentation.registerNavigationContainer(navigationRef);
          void tryProcessPendingInvite();
        }}
        onStateChange={(state) => {
          try {
            const route = navigationRef.current?.getCurrentRoute();
            if (route) {
              addSentryBreadcrumb('navigation', `Navigated to ${route.name}`, { screen: route.name, params: route.params });
            }
          } catch (e) {
            // Ignore navigation tracking errors
          }
        }}
      >
        <Stack.Navigator
          initialRouteName={getInitialRouteName()}
          screenOptions={{
            headerShown: false,
            animation: 'fade',
          }}
        >
          {!user ? (
            <>
              <Stack.Screen name="SignIn" component={SignInScreen} />
              <Stack.Screen name="Splash" component={SplashScreen} />
              <Stack.Screen name="Onboarding" component={OnboardingScreen} />
              <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} />
              <Stack.Screen name="OTPScreen" component={OTPScreen} />
              <Stack.Screen name="OTPVerification" component={OTPScreen as any} />
              <Stack.Screen name="EmailVerificationOTP" component={EmailVerificationOTPScreen} />
              <Stack.Screen name="ResetPasswordOTP" component={ResetPasswordOTPScreen} />
              <Stack.Screen name="EmailScreen" component={EmailScreen} />
              <Stack.Screen name="ProfileSetup" component={ProfileSetupScreen} />
            </>
          ) : !userStatus?.hasProfile ? (
            <>
              <Stack.Screen name="ProfileSetup" component={ProfileSetupScreen} />
            </>
          ) : (
            <>
              {/* Authenticated Flow */}
              <Stack.Screen name="MainTabs" component={MainTabNavigator} />
              <Stack.Screen name="ProfileSetup" component={ProfileSetupScreen} />
              <Stack.Screen name="ContactsPermission" component={ContactsPermissionScreen} />
              <Stack.Screen name="AddExpense" component={AddExpenseScreen} options={{ presentation: 'modal' }} />
              <Stack.Screen name="CreateGroup" component={CreateGroupModal} options={{ presentation: 'modal' }} />
              <Stack.Screen name="GroupDetail" component={GroupDetailScreen} />
              <Stack.Screen name="SettleUp" component={SettleUpScreen} options={{ presentation: 'modal' }} />
              <Stack.Screen name="SettlementCenter" component={SettlementCenterScreen} />
              <Stack.Screen name="SplitwiseImport" component={SplitwiseImportScreen} />
              <Stack.Screen name="ProfileEdit" component={ProfileEditScreen} />
              <Stack.Screen name="PaymentMethods" component={PaymentMethodsScreen} />
              <Stack.Screen name="NotificationSettings" component={NotificationSettingsScreen} />
              <Stack.Screen name="AppSettings" component={AppSettingsScreen} />
              <Stack.Screen name="AppTheme" component={AppThemeScreen as any} />
              <Stack.Screen name="HelpSupport" component={HelpSupportScreen} />
              <Stack.Screen name="Notifications" component={NotificationsScreen} />
              <Stack.Screen name="GroupSettings" component={GroupSettingsScreen} />
              <Stack.Screen name="ExpenseDetail" component={ExpenseDetailScreen} />
              <Stack.Screen name="RecurringExpenses" component={RecurringExpensesScreen} />
              <Stack.Screen name="PrivacySecurity" component={PrivacySecurityScreen} />
              <Stack.Screen name="ContactUs" component={ContactUsScreen} />
              <Stack.Screen name="ContactSync" component={ContactSyncScreen} />
              <Stack.Screen name="Contacts" component={ContactsScreen} />
              <Stack.Screen name="Analytics" component={AnalyticsScreen} />
              <Stack.Screen name="Account" component={AccountScreen} />
              <Stack.Screen name="SetupPin" component={SetupPinScreen} />
            </>
          )}
        </Stack.Navigator>
      </NavigationContainer>

      {showLock && (
        <View style={StyleSheet.absoluteFill}>
          <UnlockScreen />
        </View>
      )}

      <OfflineOverlay />
    </View>
  );
}

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  }
});
