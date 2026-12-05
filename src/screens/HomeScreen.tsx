import React, { useEffect, useState, useMemo, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  StatusBar as RNStatusBar,
  Platform,
  ActivityIndicator,
  InteractionManager,
  Animated,
  TextInput,
  Switch,
  RefreshControl,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Colors, Spacing, BorderRadius, Typography, Shadows } from '../theme';
import { useTheme } from '../context/ThemeContext';
import { BannerAdSlot } from '../components/BannerAdSlot';
import { M3Dialog } from '../components/M3Dialog';
import { M3BottomSheet } from '../components/M3BottomSheet';
import { SmartImage } from '../components/SmartImage';
import { SmartInsight } from '../components/SmartInsight';
import { BalanceCard } from '../components/BalanceCard';
import { SectionHeader } from '../components/SectionHeader';
import { EmptyState } from '../components/EmptyState';
import { GroupCard } from '../components/GroupCard';
import AppLogo from '../components/AppLogo';
import { auth } from '../config/firebase';
import { formatCurrency } from '../services/currencyService';
import {
  acceptGroupInvitation,
  declineGroupInvitation,
  subscribeUserActivityFeed,
  subscribeToNotifications,
  subscribeToUserProfile,
  UserProfile,
  ActivityItem,
  SettlementData,
  MonthlyInsights,
  AppNotification,
  GroupInvitation,
  markNotificationAsRead,
  confirmSettlementInFirestore,
  rejectSettlementInFirestore,
  processDueRecurringExpenses,
  joinGroupByInviteCode,
  extractInviteCodeFromInput,
} from '../services/firestoreService';
import {
  getHomeCacheSnapshot,
  subscribeHomeData,
  updateHomeCacheProfile,
} from '../services/homeDataCache';
import { useUserGroups } from '../hooks/useUserGroups';
import { useHomeActions } from '../hooks/useHomeActions';
import { useDialog } from '../context/DialogContext';
import { triggerSuccessHaptic, triggerWarningHaptic, triggerLightHaptic } from '../utils/haptics';

export default function HomeScreen() {
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { colors, isDark, setThemeMode } = useTheme();
  const dialog = useDialog();

  const handleToggleTheme = () => {
    triggerLightHaptic();
    setThemeMode(isDark ? 'Light' : 'Dark');
  };

  const currentUser = auth.currentUser;
  const cachedHome = getHomeCacheSnapshot(currentUser?.uid);
  const { groups, groupBalances, loading: groupsLoading, balancesLoading: groupBalancesLoading, refreshGroups } = useUserGroups();
  const { actionState, invites, reminders, pendingConfirmations, balance, loading: balanceLoading } = useHomeActions(groups.length);

  const [firstName, setFirstName] = useState(
    cachedHome.firstName || currentUser?.displayName?.split(' ')[0] || ''
  );
  const [userPhoto, setUserPhoto] = useState(
    cachedHome.userPhoto || currentUser?.photoURL || ''
  );
  const [userPhotoThumb, setUserPhotoThumb] = useState(cachedHome.userPhotoThumb || '');

  const [allUsersMap, setAllUsersMap] = useState<Map<string, UserProfile>>(new Map());
  const [recentActivities, setRecentActivities] = useState<ActivityItem[]>([]);
  const [unreadNotifications, setUnreadNotifications] = useState<AppNotification[]>([]);

  const [monthlyInsights, setMonthlyInsights] = useState<MonthlyInsights>(cachedHome.monthlyInsights);
  const [insightsLoading, setInsightsLoading] = useState(!cachedHome.insightsReady);
  const profileUnsubsRef = useRef<Map<string, () => void>>(new Map());
  const [showSelectGroupSheet, setShowSelectGroupSheet] = useState(false);
  const [selectGroupMode, setSelectGroupMode] = useState<'add' | 'scan'>('add');
  const [showJoinSheet, setShowJoinSheet] = useState(false);
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [includePastExpenses, setIncludePastExpenses] = useState(false);
  const [joiningByCode, setJoiningByCode] = useState(false);
  const [hideBalances, setHideBalances] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [processingSettlementId, setProcessingSettlementId] = useState<string | null>(null);

  useEffect(() => {
    AsyncStorage.getItem('@splitmate_hide_balance')
      .then((val) => {
        if (val === 'true') setHideBalances(true);
      })
      .catch(() => {});
  }, []);

  const handleToggleHideBalances = () => {
    setHideBalances((prev) => {
      const next = !prev;
      AsyncStorage.setItem('@splitmate_hide_balance', next ? 'true' : 'false').catch(() => {});
      return next;
    });
  };

  // Trigger background process for due recurring expenses idempotently
  useEffect(() => {
    if (currentUser) {
      processDueRecurringExpenses().catch((e) =>
        console.warn('[Recurring] Background process error:', e)
      );
    }
  }, [currentUser?.uid]);

  useEffect(() => {
    const unsubs = profileUnsubsRef.current;
    return () => {
      unsubs.forEach((u) => u());
      unsubs.clear();
    };
  }, []);

  // Listen to needed user profiles for group members, activity feed, and alerts (subscribe once per UID)
  useEffect(() => {
    const uidsToFetch = new Set<string>();

    // 1. Group member profiles for My Groups preview
    groups.slice(0, 5).forEach((g) => {
      if (g.memberIds && Array.isArray(g.memberIds)) {
        g.memberIds.forEach((uid: string) => {
          if (uid) uidsToFetch.add(uid);
        });
      }
    });

    // 2. Activity feed profiles
    recentActivities.forEach((a) => {
      if (a.actorUid) uidsToFetch.add(a.actorUid);
      if (a.targetUid) uidsToFetch.add(a.targetUid);
    });

    // 3. Unread notification profiles
    unreadNotifications.forEach((n) => {
      if (n.senderUid) uidsToFetch.add(n.senderUid);
    });

    // 4. Pending confirmation profiles
    pendingConfirmations.forEach((s) => {
      if (s.fromUserId) uidsToFetch.add(s.fromUserId);
    });

    uidsToFetch.forEach((uid) => {
      if (!profileUnsubsRef.current.has(uid)) {
        const unsub = subscribeToUserProfile(uid, (profile) => {
          if (profile) {
            setAllUsersMap((prev) => {
              const next = new Map(prev);
              next.set(uid, profile);
              return next;
            });
          }
        });
        profileUnsubsRef.current.set(uid, unsub);
      }
    });
  }, [groups, recentActivities, unreadNotifications, pendingConfirmations]);

  // User-level Dashboard Subscriptions (Notifications, Insights, Profile)
  useEffect(() => {
    if (!currentUser?.uid) {
      setInsightsLoading(false);
      return;
    }

    const snap = getHomeCacheSnapshot(currentUser.uid);
    if (snap.insightsReady) {
      setMonthlyInsights(snap.monthlyInsights);
      setInsightsLoading(false);
    } else {
      setInsightsLoading(true);
    }

    const unsubNotifications = subscribeToNotifications(currentUser.uid, (notifList) => {
      setUnreadNotifications(notifList.filter(n => !n.isRead && !n.read));
    });

    const unsubHomeInsights = subscribeHomeData(currentUser.uid, (next) => {
      setMonthlyInsights(next.monthlyInsights);
      if (next.insightsReady) setInsightsLoading(false);
    });

    const unsubProfile = subscribeToUserProfile(currentUser.uid, (data) => {
      if (data) {
        if (data.name) setFirstName(data.name.split(' ')[0]);
        setUserPhoto(data.photoUrl || '');
        setUserPhotoThumb(data.photoThumbnailUrl || '');
        updateHomeCacheProfile(currentUser.uid, {
          name: data.name,
          photoUrl: data.photoUrl,
          photoThumbnailUrl: data.photoThumbnailUrl,
        });
        setAllUsersMap((prev) => {
          const next = new Map(prev);
          next.set(currentUser.uid, data);
          return next;
        });
      }
    });

    return () => {
      unsubNotifications();
      unsubHomeInsights();
      unsubProfile();
    };
  }, [currentUser?.uid]);

  // Activity Feed Subscription (depends on group IDs)
  const groupIdsKey = useMemo(() => groups.map(g => g.groupId).sort().join(','), [groups]);
  useEffect(() => {
    if (!currentUser?.uid) return;

    let unsubActivity: (() => void) | undefined;
    const task = InteractionManager.runAfterInteractions(() => {
      unsubActivity = subscribeUserActivityFeed(groups.map(g => g.groupId), (activities) => {
        setRecentActivities(activities.slice(0, 5));
      });
    });

    return () => {
      task.cancel();
      if (unsubActivity) unsubActivity();
    };
  }, [currentUser?.uid, groupIdsKey]);

  const sortedPreviewGroups = useMemo(() => {
    const getUpdatedMs = (g: any) => {
      const ts = g.updatedAt || g.createdAt;
      if (!ts) return 0;
      if (typeof ts?.toMillis === 'function') return ts.toMillis();
      if (typeof ts?.seconds === 'number') return ts.seconds * 1000;
      const parsed = new Date(ts).getTime();
      return isNaN(parsed) ? 0 : parsed;
    };

    return [...groups].sort((a, b) => {
      const balA = Math.abs(groupBalances[a.groupId] || 0) > 0.05 ? 1 : 0;
      const balB = Math.abs(groupBalances[b.groupId] || 0) > 0.05 ? 1 : 0;
      if (balA !== balB) return balB - balA;
      return getUpdatedMs(b) - getUpdatedMs(a);
    });
  }, [groups, groupBalances]);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    refreshGroups();
    setTimeout(() => setRefreshing(false), 650);
  }, [refreshGroups]);

  const handleJoinByCode = async () => {
    const extracted = extractInviteCodeFromInput(joinCodeInput);
    if (!extracted || extracted.length < 6) {
      dialog.showWarning('Invalid Code', 'Please enter a valid 6-character invite code or paste the invite link.');
      return;
    }

    setJoiningByCode(true);
    try {
      const result = await joinGroupByInviteCode(extracted, includePastExpenses);
      setShowJoinSheet(false);
      setJoinCodeInput('');
      setIncludePastExpenses(false);
      triggerSuccessHaptic();
      refreshGroups();
      if (result.alreadyMember) {
        dialog.showAlert('Already a Member', `You are already part of "${result.groupName}".`);
      } else {
        dialog.showSuccess('Joined Group!', `You joined "${result.groupName}".`);
      }
      navigation.navigate('GroupDetail', {
        groupId: result.groupId,
        groupName: result.groupName,
      });
    } catch (err: any) {
      dialog.showError('Could Not Join', err?.message || 'Failed to join group with that code.');
    } finally {
      setJoiningByCode(false);
    }
  };

  const openExpenseGroupFlow = (mode: 'add' | 'scan') => {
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
        ...(mode === 'scan' ? { autoScanReceipt: true } : {}),
      });
    } else {
      setSelectGroupMode(mode);
      setShowSelectGroupSheet(true);
    }
  };

  const handleAddExpensePress = () => openExpenseGroupFlow('add');
  const handleScanReceiptPress = () => openExpenseGroupFlow('scan');

  const handleConfirmPayment = async (s: SettlementData) => {
    if (!s.settlementId || processingSettlementId === s.settlementId) return;
    setProcessingSettlementId(s.settlementId);
    try {
      await confirmSettlementInFirestore(s.settlementId);
      triggerSuccessHaptic();
      dialog.showSuccess('Settlement Confirmed', 'The balance has been updated.');
    } catch (e: any) {
      if (e?.message === 'ALREADY_SETTLED') {
        dialog.showAlert('Already Settled', 'This balance has already been settled.');
      } else {
        console.log('Error confirming settlement:', e);
        dialog.showError('Error', 'Could not confirm settlement. Please try again.');
      }
    } finally {
      setProcessingSettlementId(null);
    }
  };

  const handleRejectPayment = async (s: SettlementData) => {
    if (!s.settlementId || processingSettlementId === s.settlementId) return;
    setProcessingSettlementId(s.settlementId);
    try {
      await rejectSettlementInFirestore(s.settlementId);
      triggerWarningHaptic();
    } catch (e) {
      console.error('Error rejecting settlement:', e);
      dialog.showError('Error', 'Could not decline settlement. Please try again.');
    } finally {
      setProcessingSettlementId(null);
    }
  };

  const handleDismissReminder = async (n: AppNotification) => {
    const id = n.id || n.notificationId;
    if (!id) {
      console.warn('[Home] Cannot dismiss reminder: missing ID', n);
      return;
    }
    setUnreadNotifications((prev) => prev.filter((item) => (item.id || item.notificationId) !== id));
    await markNotificationAsRead(id);
  };

  const topPadding = Math.max(insets.top, Platform.OS === 'android' ? (RNStatusBar.currentHeight || 24) : 20) + Spacing.xs;

  const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour >= 5 && hour < 12) return 'Good Morning,';
    if (hour >= 12 && hour < 17) return 'Good Afternoon,';
    return 'Good Evening,';
  };

  const hasUnreadNotifications = unreadNotifications.length > 0;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <RNStatusBar
        backgroundColor={colors.background}
        barStyle={isDark ? 'light-content' : 'dark-content'}
        translucent
      />

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingTop: topPadding }]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
      >
        {/* Clean 2-Line Header */}
        <View style={styles.header}>
          <View style={styles.userInfo}>
            <TouchableOpacity
              onPress={() => navigation.navigate('Account')}
              activeOpacity={0.8}
              accessibilityLabel="Account & Settings"
            >
              <SmartImage
                uri={userPhoto || undefined}
                thumbnailUri={userPhotoThumb || undefined}
                name={firstName || 'User'}
                size={44}
                mode="thumbnail"
                fallbackIcon="person"
                style={styles.profilePic}
              />
            </TouchableOpacity>

            <View style={{ flex: 1 }}>
              <View style={styles.brandRow}>
                <AppLogo size={15} />
                <Text style={[styles.brandTagline, { color: colors.primary }]}>SplitMate</Text>
              </View>
              <Text style={[styles.greetingTitle, { color: colors.onSurface }]} numberOfLines={1}>
                {getGreeting()} {firstName || 'Friend'}
              </Text>
            </View>
          </View>

          <View style={styles.headerActions}>
            <TouchableOpacity
              style={[styles.notifBtn, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}
              onPress={handleToggleTheme}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            >
              <MaterialIcons
                name={isDark ? 'light-mode' : 'dark-mode'}
                size={20}
                color={isDark ? '#FBBF24' : colors.onSurface}
              />
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.notifBtn, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}
              onPress={() => navigation.navigate('Notifications')}
              activeOpacity={0.7}
              accessibilityLabel="Notifications"
            >
              <Ionicons name="notifications-outline" size={22} color={colors.onSurface} />
              {hasUnreadNotifications && (
                <View style={[styles.notifBadge, { backgroundColor: colors.error }]}>
                  <Text style={styles.notifBadgeText}>
                    {unreadNotifications.length > 9 ? '9+' : unreadNotifications.length}
                  </Text>
                </View>
              )}
            </TouchableOpacity>
          </View>
        </View>

        {/* Financial Overview Card */}
        <BalanceCard
          totalBalance={balance.totalBalance}
          youAreOwed={balance.youAreOwed}
          youOwe={balance.youOwe}
          loading={balanceLoading}
          hideBalance={hideBalances}
          onToggleHideBalance={handleToggleHideBalances}
          onSettlePress={() => navigation.navigate('SettlementCenter')}
          onAddExpensePress={handleAddExpensePress}
          onWalletPress={() => navigation.navigate('PaymentMethods')}
          onOwedPress={() => navigation.navigate('SettlementCenter')}
          onOwePress={() => navigation.navigate('SettlementCenter')}
        />

        {/* Focused Quick Actions Row (Center '+' in Bottom Bar Handles Add Expense) */}
        <View style={styles.quickActionsRow}>
          <TouchableOpacity
            style={[
              styles.quickActionCard,
              {
                backgroundColor: colors.surfaceContainerLowest,
                borderColor: colors.primary + '35',
              },
            ]}
            onPress={() => navigation.navigate('Contacts')}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="Split 1-on-1, Quick friend split"
          >
            <View style={[styles.quickActionIconCircle, { backgroundColor: colors.primary + '18' }]}>
              <MaterialIcons name="person-add-alt-1" size={23} color={colors.primary} />
            </View>
            <View style={styles.quickActionTextContainer}>
              <Text style={[styles.quickActionTitle, { color: colors.onSurface }]} numberOfLines={1} adjustsFontSizeToFit>
                Split 1-on-1
              </Text>
              <Text style={[styles.quickActionSubtitle, { color: colors.onSurfaceVariant }]} numberOfLines={1}>
                With a friend
              </Text>
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.quickActionCard,
              {
                backgroundColor: colors.surfaceContainerLowest,
                borderColor: colors.divider,
              },
            ]}
            onPress={handleScanReceiptPress}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="Scan Receipt, Auto-fill total"
          >
            <View style={[styles.quickActionIconCircle, { backgroundColor: colors.secondary + '18' }]}>
              <MaterialIcons name="document-scanner" size={23} color={colors.secondary} />
            </View>
            <View style={styles.quickActionTextContainer}>
              <Text style={[styles.quickActionTitle, { color: colors.onSurface }]} numberOfLines={1} adjustsFontSizeToFit>
                Scan Receipt
              </Text>
              <Text style={[styles.quickActionSubtitle, { color: colors.onSurfaceVariant }]} numberOfLines={1}>
                Quick OCR fill
              </Text>
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.quickActionCard,
              {
                backgroundColor: colors.surfaceContainerLowest,
                borderColor: colors.divider,
              },
            ]}
            onPress={() => setShowJoinSheet(true)}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="Join Code, Join via WhatsApp link"
          >
            <View style={[styles.quickActionIconCircle, { backgroundColor: (colors.accentTeal || colors.primary) + '18' }]}>
              <MaterialIcons name="link" size={23} color={colors.accentTeal || colors.primary} />
            </View>
            <View style={styles.quickActionTextContainer}>
              <Text style={[styles.quickActionTitle, { color: colors.onSurface }]} numberOfLines={1} adjustsFontSizeToFit>
                Join Code
              </Text>
              <Text style={[styles.quickActionSubtitle, { color: colors.onSurfaceVariant }]} numberOfLines={1}>
                Trip invite link
              </Text>
            </View>
          </TouchableOpacity>
        </View>

        {/* Actionable Alerts (Invitations, Reminders, Confirmations) */}
        {invites.length > 0 && (
          <View style={styles.sectionContainer}>
            <SectionHeader title="Pending Invitations" subtitle={`${invites.length} pending`} />
            <View style={{ gap: Spacing.sm }}>
              {invites.map((inv) => (
                <View
                  key={inv.invitationId}
                  style={[
                    styles.alertCard,
                    { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider },
                  ]}
                >
                  <SmartImage
                    uri={inv.groupPhotoUrl}
                    thumbnailUri={inv.groupPhotoThumbnailUrl}
                    name={inv.groupName}
                    size={42}
                    mode="thumbnail"
                    fallbackIcon={
                      inv.groupType === 'Trip' ? 'flight' :
                        inv.groupType === 'Family' ? 'home' :
                          inv.groupType === 'Couple' ? 'favorite' :
                            inv.groupType === 'Flatmate' ? 'apartment' : 'groups'
                    }
                    style={{ borderRadius: 21 }}
                  />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.alertTitle, { color: colors.onSurface }]} numberOfLines={1}>
                      {inv.groupName}
                    </Text>
                    <Text style={[styles.alertSub, { color: colors.onSurfaceVariant }]}>
                      Invited by {inv.invitedByName}
                    </Text>
                  </View>
                  <View style={styles.alertActions}>
                    <TouchableOpacity
                      style={[styles.alertPillBtnOutline, { borderColor: colors.outlineVariant }]}
                      onPress={() => declineGroupInvitation(inv.invitationId!, inv.groupId)}
                    >
                      <Text style={[styles.alertPillText, { color: colors.onSurfaceVariant }]}>Decline</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.alertPillBtn, { backgroundColor: colors.primary }]}
                      onPress={() => acceptGroupInvitation(inv.invitationId!, inv.groupId)}
                    >
                      <Text style={[styles.alertPillText, { color: '#FFFFFF' }]}>Join</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))}
            </View>
          </View>
        )}

        {reminders.length > 0 && (
          <View style={styles.sectionContainer}>
            <SectionHeader title="Settlement Reminders" subtitle={`${reminders.length} reminder(s)`} />
            <View style={{ gap: Spacing.sm }}>
              {reminders.map((rem) => {
                const senderUid = rem.data?.senderUid || (rem as any).senderUid;
                const sender = senderUid ? allUsersMap.get(senderUid) : undefined;
                const senderName = sender?.name || (rem as any).senderName || rem.data?.senderName || 'A friend';
                const senderPhoto = sender?.photoUrl || rem.data?.senderPhotoUrl;
                const displayAmount = (rem as any).amount || rem.data?.amount || 0;
                const displayGroupName = (rem as any).groupName || rem.data?.groupName || 'a group';

                return (
                  <View
                    key={rem.id || rem.notificationId}
                    style={[
                      styles.alertCard,
                      { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider },
                    ]}
                  >
                    <SmartImage
                      uri={senderPhoto}
                      name={senderName}
                      size={42}
                      mode="thumbnail"
                      style={{ borderRadius: 21 }}
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.alertTitle, { color: colors.onSurface }]}>
                        <Text style={{ fontWeight: 'bold' }}>{senderName}</Text> sent reminder
                      </Text>
                      <Text style={[styles.alertSub, { color: colors.onSurfaceVariant }]}>
                        To settle {formatCurrency(displayAmount)} in {displayGroupName}
                      </Text>
                    </View>
                    <View style={styles.alertActions}>
                      <TouchableOpacity
                        style={[styles.alertPillBtnOutline, { borderColor: colors.outlineVariant }]}
                        onPress={() => handleDismissReminder(rem)}
                      >
                        <Text style={[styles.alertPillText, { color: colors.onSurfaceVariant }]}>Dismiss</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.alertPillBtn, { backgroundColor: colors.primary }]}
                        onPress={() => {
                          handleDismissReminder(rem);
                          navigation.navigate('SettleUp', { groupId: rem.groupId || rem.data?.groupId });
                        }}
                      >
                        <Text style={[styles.alertPillText, { color: '#FFFFFF' }]}>Pay</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })}
            </View>
          </View>
        )}

        {pendingConfirmations.length > 0 && (
          <View style={styles.sectionContainer}>
            <SectionHeader title="Needs Attention" subtitle="Confirm payments received" />
            <View style={{ gap: Spacing.sm }}>
              {pendingConfirmations.map((s) => {
                const fromUser = allUsersMap.get(s.fromUserId);
                const fromName = fromUser?.name || s.fromName || 'A friend';
                const fromPhoto = fromUser?.photoUrl;
                const fromPhotoThumb = fromUser?.photoThumbnailUrl;
                const isProcessing = processingSettlementId === s.settlementId;

                return (
                  <View
                    key={s.settlementId}
                    style={[
                      styles.alertCard,
                      { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.primary + '55' },
                    ]}
                  >
                    <SmartImage
                      uri={fromPhoto}
                      thumbnailUri={fromPhotoThumb}
                      name={fromName}
                      size={42}
                      mode="thumbnail"
                      fallbackIcon="person"
                      style={{ borderRadius: 21 }}
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.alertTitle, { color: colors.onSurface }]}>Payment Received</Text>
                      <Text style={[styles.alertSub, { color: colors.onSurfaceVariant }]}>
                        <Text style={{ fontWeight: 'bold', color: colors.onSurface }}>{fromName}</Text> paid you{' '}
                        {formatCurrency(s.amount)}
                      </Text>
                    </View>
                    <View style={styles.alertActions}>
                      <TouchableOpacity
                        style={[styles.alertPillBtnOutline, { borderColor: colors.error + '66', opacity: isProcessing ? 0.6 : 1 }]}
                        disabled={isProcessing}
                        onPress={() => handleRejectPayment(s)}
                      >
                        <Text style={[styles.alertPillText, { color: colors.error }]}>Decline</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.alertPillBtn, { backgroundColor: colors.positive, opacity: isProcessing ? 0.6 : 1 }]}
                        disabled={isProcessing}
                        onPress={() => handleConfirmPayment(s)}
                      >
                        {isProcessing ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : (
                          <Text style={[styles.alertPillText, { color: '#FFFFFF' }]}>Confirm</Text>
                        )}
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })}
            </View>
          </View>
        )}

        {/* Groups Preview Section (Moved Above Monthly Pulse for Immediate Access) */}
        <View style={styles.sectionContainer}>
          <SectionHeader
            title="My Groups"
            actionText={groups.length > 0 ? 'See All' : undefined}
            onActionPress={() => navigation.navigate('MainTabs', { screen: 'GroupsTab' })}
          />

          {groupsLoading ? (
            <ActivityIndicator color={colors.primary} style={{ marginVertical: Spacing.md }} />
          ) : groups.length === 0 ? (
            <EmptyState
              icon="group-add"
              title="No Groups Yet"
              description="Create a group with flatmates, travel buddies, or friends to start sharing expenses seamlessly."
              actionLabel="Create a Group"
              onActionPress={() => navigation.navigate('CreateGroup')}
            />
          ) : (
            <View style={{ gap: Spacing.xs }}>
              {sortedPreviewGroups.slice(0, 3).map((group) => {
                const bal = groupBalances[group.groupId] || 0;
                const balLabel = bal > 0 ? 'owed' : bal < 0 ? 'owe' : 'settled';
                const balFormatted = hideBalances ? '₹ •••••' : formatCurrency(Math.abs(bal));

                return (
                  <GroupCard
                    key={group.groupId}
                    name={group.name}
                    groupPhotoUrl={group.photoUrl}
                    groupPhotoThumbnailUrl={group.photoThumbnailUrl}
                    groupType={group.groupType as any}
                    members={(group.memberIds || []).map((uid: string) => {
                      const u = allUsersMap.get(uid);
                      const isMe = uid === currentUser?.uid;
                      const name = u?.name || (isMe ? (currentUser?.displayName || firstName || 'You') : '');
                      const uri = u?.photoUrl || (isMe ? (userPhoto || currentUser?.photoURL || undefined) : undefined);
                      const thumbnailUri = u?.photoThumbnailUrl || (isMe ? (userPhotoThumb || undefined) : undefined);
                      return { name, uri, thumbnailUri };
                    })}
                    balanceLabel={balLabel}
                    balanceAmount={balFormatted}
                    balanceLoading={groupBalancesLoading}
                    onPress={() =>
                      navigation.navigate('GroupDetail', {
                        groupId: group.groupId,
                        groupName: group.name,
                      })
                    }
                    role={group.createdBy === currentUser?.uid ? 'owner' : 'member'}
                  />
                );
              })}
            </View>
          )}
        </View>

        {/* Banner Ad blended under My Groups */}
        <BannerAdSlot style={{ marginVertical: 2 }} />

        {/* Monthly Spending Pulse */}
        <View style={styles.sectionContainer}>
          <SmartInsight
            insights={monthlyInsights}
            loading={insightsLoading}
            hideAmounts={hideBalances}
            onPress={() => navigation.navigate('MainTabs', { screen: 'AnalyticsTab' })}
          />
        </View>

        {/* Recent Activity Section */}
        <View style={styles.sectionContainer}>
          <SectionHeader
            title="Recent Activity"
            actionText={recentActivities.length > 0 ? 'See All' : undefined}
            onActionPress={() => navigation.navigate('MainTabs', { screen: 'ActivityTab' })}
          />

          {recentActivities.length === 0 ? (
            <EmptyState
              icon="receipt"
              title="No Recent Activity"
              description="When you or your group members add expenses or settlements, they will appear here in real time."
              actionLabel="Add Expense"
              onActionPress={handleAddExpensePress}
            />
          ) : (
            <View style={{ gap: Spacing.xs }}>
              {recentActivities.map((item) => {
                const actor = allUsersMap.get(item.actorUid);
                const target = item.targetUid ? allUsersMap.get(item.targetUid) : null;
                const actorName = item.actorUid === currentUser?.uid ? 'You' : actor?.name || 'Member';
                const targetName = item.targetUid === currentUser?.uid ? 'you' : target?.name || 'Member';

                let actionText = '';
                if (item.type === 'expense') actionText = 'added';
                else if (item.type === 'settlement') actionText = 'recorded settlement for';
                else if (item.type === 'group') actionText = 'created';
                else if (item.type === 'reminder') actionText = `sent a reminder to ${targetName} for`;

                const displayTitle = item.type === 'group' ? item.title.replace(/\s+created$/i, '') : item.title;

                const handleActivityPress = () => {
                  if (item.type === 'expense' && item.id) {
                    navigation.navigate('ExpenseDetail', { expenseId: item.id });
                  } else if (item.type === 'group' && item.id) {
                    navigation.navigate('GroupDetail', { groupId: item.id, groupName: displayTitle });
                  } else if ((item.type === 'settlement' || item.type === 'reminder') && item.groupId) {
                    navigation.navigate('SettleUp', { groupId: item.groupId });
                  } else if (item.groupId) {
                    navigation.navigate('GroupDetail', { groupId: item.groupId, groupName: item.groupName || 'Group' });
                  }
                };

                return (
                  <TouchableOpacity
                    key={item.id}
                    style={[
                      styles.activityRowCard,
                      { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider },
                    ]}
                    onPress={handleActivityPress}
                    activeOpacity={0.7}
                  >
                    <View
                      style={[
                        styles.activityDot,
                        {
                          backgroundColor:
                            item.type === 'expense'
                              ? colors.primary
                              : item.type === 'reminder'
                                ? colors.warning
                                : colors.positive,
                        },
                      ]}
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.activityTitle, { color: colors.onSurface }]}>
                        <Text style={{ fontWeight: '700' }}>{actorName}</Text> {actionText}{' '}
                        <Text style={{ fontWeight: '700' }}>{displayTitle}</Text>
                      </Text>
                      <Text style={[styles.activitySub, { color: colors.onSurfaceVariant }]}>
                        {item.date} {item.groupName ? `• ${item.groupName}` : ''}
                      </Text>
                    </View>
                    {item.amount > 0 && item.type !== 'reminder' && (
                      <Text
                        style={[
                          styles.activityAmount,
                          {
                            color:
                              item.type === 'settlement'
                                ? colors.positive
                                : colors.onSurface,
                          },
                        ]}
                      >
                        {hideBalances ? '₹ ••••' : formatCurrency(item.amount)}
                      </Text>
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        </View>
      </ScrollView>

      {/* Select Group Bottom Sheet */}
      <M3BottomSheet
        visible={showSelectGroupSheet}
        onDismiss={() => setShowSelectGroupSheet(false)}
        title={selectGroupMode === 'scan' ? 'Scan Receipt for Group' : 'Select a Group'}
      >
        <View style={styles.sheetContent}>
          {groups.map((group) => (
            <TouchableOpacity
              key={group.groupId}
              style={[styles.sheetItem, { borderColor: colors.divider }]}
              onPress={() => {
                setShowSelectGroupSheet(false);
                navigation.navigate('AddExpense', {
                  groupId: group.groupId,
                  groupName: group.name,
                  ...(selectGroupMode === 'scan' ? { autoScanReceipt: true } : {}),
                });
              }}
            >
              <View style={styles.sheetItemLeft}>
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
                <View>
                  <Text style={[styles.sheetItemName, { color: colors.onSurface }]}>{group.name}</Text>
                  <Text style={[styles.sheetItemSub, { color: colors.onSurfaceVariant }]}>
                    {group.groupType} • {group.memberIds?.length || 0} members
                  </Text>
                </View>
              </View>
            </TouchableOpacity>
          ))}

          <TouchableOpacity
            style={[styles.sheetAddBtn, { borderColor: colors.primary, backgroundColor: colors.surfaceContainerLow }]}
            onPress={() => {
              setShowSelectGroupSheet(false);
              navigation.navigate('Contacts');
            }}
          >
            <MaterialIcons name="person-add-alt-1" size={20} color={colors.primary} />
            <Text style={[styles.sheetAddText, { color: colors.primary }]}>Split 1-on-1 with a Friend</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.sheetAddBtn, { borderColor: colors.primary, backgroundColor: colors.surfaceContainerLow }]}
            onPress={() => {
              setShowSelectGroupSheet(false);
              navigation.navigate('CreateGroup');
            }}
          >
            <MaterialIcons name="add" size={20} color={colors.primary} />
            <Text style={[styles.sheetAddText, { color: colors.primary }]}>Create New Group</Text>
          </TouchableOpacity>
        </View>
      </M3BottomSheet>

      {/* Join Group via Code / Link Sheet */}
      <M3BottomSheet
        visible={showJoinSheet}
        onDismiss={() => setShowJoinSheet(false)}
        title="Join Group by Code or Link"
      >
        <View style={styles.joinSheetContent}>
          <Text style={[styles.joinSheetHint, { color: colors.onSurfaceVariant }]}>
            Paste a 6-character code (e.g. M9K4PQ) or a WhatsApp invite link.
          </Text>
          <TextInput
            style={[
              styles.joinCodeInput,
              {
                color: colors.onSurface,
                borderColor: colors.outlineVariant,
                backgroundColor: colors.surfaceContainerLow,
              },
            ]}
            value={joinCodeInput}
            onChangeText={setJoinCodeInput}
            placeholder="Enter code or paste link"
            placeholderTextColor={colors.outline}
            autoCapitalize="characters"
            autoCorrect={false}
          />
          <View style={styles.joinPrefRow}>
            <View style={{ flex: 1, paddingRight: 10 }}>
              <Text style={[styles.joinPrefTitle, { color: colors.onSurface }]}>Include past expenses?</Text>
              <Text style={[styles.joinPrefSub, { color: colors.onSurfaceVariant }]}>
                Turn on only if you should share bills added before joining
              </Text>
            </View>
            <Switch
              value={includePastExpenses}
              onValueChange={setIncludePastExpenses}
              trackColor={{ false: colors.outlineVariant, true: colors.primary }}
              thumbColor="#FFFFFF"
            />
          </View>
          <TouchableOpacity
            style={[
              styles.joinSubmitBtn,
              { backgroundColor: colors.primary },
              (joiningByCode || !joinCodeInput.trim()) && { opacity: 0.6 },
            ]}
            onPress={handleJoinByCode}
            disabled={joiningByCode || !joinCodeInput.trim()}
            activeOpacity={0.85}
          >
            {joiningByCode ? (
              <ActivityIndicator size="small" color={colors.onPrimary} />
            ) : (
              <Text style={[styles.joinSubmitText, { color: colors.onPrimary }]}>Join Group</Text>
            )}
          </TouchableOpacity>
        </View>
      </M3BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scroll: {
    paddingHorizontal: Spacing.containerMargin,
    paddingBottom: 100,
    gap: Spacing.lg,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: Spacing.xs,
  },
  userInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    flex: 1,
  },
  profilePic: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 2,
    borderColor: '#38BDF8',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginBottom: 2,
  },
  brandTagline: {
    ...Typography.bodySm,
    fontSize: 11,
    fontFamily: Typography.fontFamilySemiBold,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  greetingTitle: {
    ...Typography.titleMd,
    fontWeight: '700',
    lineHeight: 20,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  statusText: {
    ...Typography.bodySm,
    fontSize: 11,
    maxWidth: 200,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  notifBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    ...Shadows.card,
  },
  notifBadge: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notifBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
  quickActionsRow: {
    flexDirection: 'row',
    gap: Spacing.xs + 2,
  },
  quickActionCard: {
    flex: 1,
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: Spacing.sm + 2,
    paddingHorizontal: 4,
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
    minHeight: 88,
    gap: 6,
    ...Shadows.card,
  },
  quickActionIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    justifyContent: 'center',
    alignItems: 'center',
  },
  quickActionTextContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
  quickActionTitle: {
    ...Typography.titleSm,
    fontWeight: '700',
    fontSize: 12,
    lineHeight: 15,
    textAlign: 'center',
  },
  quickActionSubtitle: {
    ...Typography.bodySm,
    fontSize: 10.5,
    lineHeight: 13,
    marginTop: 2,
    textAlign: 'center',
  },
  sectionContainer: {
    gap: Spacing.xs,
  },
  alertCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: Spacing.sm,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    gap: Spacing.sm,
    ...Shadows.card,
  },
  alertTitle: {
    ...Typography.titleSm,
    fontWeight: '600',
  },
  alertSub: {
    ...Typography.bodySm,
    fontSize: 12,
    marginTop: 1,
  },
  alertActions: {
    flexDirection: 'row',
    gap: 6,
  },
  alertActionBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  alertPillBtn: {
    paddingHorizontal: 12,
    height: 36,
    borderRadius: BorderRadius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  alertPillBtnOutline: {
    paddingHorizontal: 10,
    height: 36,
    borderRadius: BorderRadius.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  alertPillText: {
    ...Typography.labelMd,
    fontSize: 12,
    fontWeight: '700',
  },
  activityRowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: Spacing.md,
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
    gap: Spacing.sm,
    marginBottom: Spacing.xs,
  },
  activityDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  activityTitle: {
    ...Typography.bodyMd,
    fontSize: 13,
  },
  activitySub: {
    ...Typography.bodySm,
    fontSize: 11,
    marginTop: 2,
  },
  activityAmount: {
    ...Typography.titleSm,
    fontWeight: '700',
  },
  sheetContent: {
    padding: Spacing.md,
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
  sheetAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.md,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    gap: 6,
    marginTop: Spacing.xs,
  },
  sheetAddText: {
    ...Typography.labelLg,
    fontWeight: '600',
  },
  joinSheetContent: {
    gap: 14,
    paddingBottom: 20,
  },
  joinSheetHint: {
    ...Typography.bodySm,
  },
  joinCodeInput: {
    borderWidth: 1,
    borderRadius: BorderRadius.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: 12,
    ...Typography.bodyLg,
    fontWeight: '600',
  },
  joinPrefRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
  joinPrefTitle: {
    ...Typography.titleSm,
    fontWeight: '600',
  },
  joinPrefSub: {
    ...Typography.bodySm,
    fontSize: 12,
    marginTop: 2,
  },
  joinSubmitBtn: {
    height: 48,
    borderRadius: BorderRadius.lg,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  joinSubmitText: {
    ...Typography.titleSm,
    fontWeight: '700',
  },
});
