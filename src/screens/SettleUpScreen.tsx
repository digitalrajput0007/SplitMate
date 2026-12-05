import React, { useEffect, useState, useMemo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Share,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import Ionicons from '@expo/vector-icons/Ionicons';
import { RootStackParamList } from '../navigation/types';
import { Colors, Spacing, BorderRadius, Typography, Shadows } from '../theme';
import { auth, db } from '../config/firebase';
import { PLAY_STORE_URL } from '../config/appConfig';
import { getCurrencyConfig, formatCurrency } from '../services/currencyService';
import {
  subscribeToGroupExpenses,
  subscribeToGroupSettlements,
  addSettlementToFirestore,
  confirmSettlementInFirestore,
  rejectSettlementInFirestore,
  subscribeToGroupDetail,
  subscribeToUserProfile,
  getEffectiveSplitDetails,
  sendPaymentReminder,
  canSendReminder,
  ExpenseData,
  SettlementData,
  GroupData,
  UserProfile,
} from '../services/firestoreService';
import { simplifyDebts, SimplifiedDebt, getEffectivePayers } from '../services/debtSimplifier';
import { useTheme } from '../context/ThemeContext';
import { useDialog } from '../context/DialogContext';
import { triggerSuccessHaptic, triggerWarningHaptic } from '../utils/haptics';
import { SmartImage } from '../components/SmartImage';
import {
  SettlementActionSheet,
  SettlementTarget,
  openUpiPaymentApp,
} from '../components/SettlementActionSheet';
import { SettlementHistoryList } from '../components/SettlementHistoryList';
import { collection, query, where, getDocs } from 'firebase/firestore';
import {
  getExpenseBillingMonth,
  formatBillingMonthLabel,
  getCurrentBillingMonth,
  parseFirestoreDate,
} from '../utils/dateUtils';

type Props = NativeStackScreenProps<RootStackParamList, 'SettleUp'>;

export default function SettleUpScreen({ navigation, route }: Props) {
  const { colors, isDark } = useTheme();
  const dialog = useDialog();
  const currentUser = auth.currentUser;
  const currentUid = currentUser?.uid || 'user_current';

  const groupId = route.params?.groupId || '';
  const billingMonth = route.params?.billingMonth;

  const [group, setGroup] = useState<GroupData | null>(null);
  const [expenses, setExpenses] = useState<ExpenseData[]>([]);
  const [settlements, setSettlements] = useState<SettlementData[]>([]);
  const [memberProfiles, setMemberProfiles] = useState<Record<string, { name: string; paymentHandle?: string; photoUrl?: string; photoThumbnailUrl?: string }>>({});
  const [loading, setLoading] = useState(true);
  const [settlingId, setSettlingId] = useState<string | null>(null);
  const [remindingId, setRemindingId] = useState<string | null>(null);
  const [actionSheetTarget, setActionSheetTarget] = useState<SettlementTarget | null>(null);
  const [actionSheetMode, setActionSheetMode] = useState<'settle' | 'qr'>('settle');
  const groupOwnerRef = useRef<string | null>(null);

  useEffect(() => {
    if (!groupId) {
      setLoading(false);
      return;
    }

    // 1. Subscribe to Group Detail (for Photo and Name)
    const unsubGroup = subscribeToGroupDetail(groupId, (data) => {
      if (data) {
        setGroup(data);
        if (data.createdBy) groupOwnerRef.current = data.createdBy;
      } else {
        const isOwner = groupOwnerRef.current === currentUid;
        if (isOwner) {
          navigation.navigate('MainTabs', { screen: 'GroupsTab' } as any);
        } else {
          dialog.showError(
            'Group Deleted',
            'The group owner has deleted this group.',
            () => {
              navigation.navigate('MainTabs', { screen: 'GroupsTab' } as any);
            }
          );
        }
      }
    });

    const unsubExp = subscribeToGroupExpenses(groupId, (data) => setExpenses(data));
    const unsubSet = subscribeToGroupSettlements(groupId, (data) => {
      setSettlements(data);
      setLoading(false);
    });

    return () => {
      unsubGroup();
      unsubExp();
      unsubSet();
    };
  }, [groupId]);

  useEffect(() => {
    if (!group?.memberIds || group.memberIds.length === 0) return;

    const unsubs: (() => void)[] = [];
    group.memberIds.forEach(uid => {
      const unsub = subscribeToUserProfile(uid, (user) => {
        if (user) {
          setMemberProfiles(prev => ({
            ...prev,
            [uid]: {
              name: uid === currentUid ? 'You' : user.name,
              paymentHandle: user.paymentHandle || '',
              photoUrl: user.photoUrl || '',
              photoThumbnailUrl: user.photoThumbnailUrl || '',
            }
          }));
        }
      });
      unsubs.push(unsub);
    });

    // Ensure current user is in profiles even if not in group yet
    setMemberProfiles(prev => {
      if (prev[currentUid]) return prev;
      return {
        ...prev,
        [currentUid]: { name: 'You', paymentHandle: '', photoUrl: '', photoThumbnailUrl: '' }
      };
    });

    return () => {
      unsubs.forEach(u => u());
    };
  }, [group?.memberIds.join(','), currentUid]);

  const filteredExpenses = useMemo(() => {
    if (!billingMonth || billingMonth === 'ALL') return expenses;
    return expenses.filter((e) => getExpenseBillingMonth(e) === billingMonth);
  }, [expenses, billingMonth]);

  const filteredSettlements = useMemo(() => {
    if (!billingMonth || billingMonth === 'ALL') return settlements;
    return settlements.filter((s) => (s.billingMonth || getExpenseBillingMonth(s)) === billingMonth);
  }, [settlements, billingMonth]);

  const simplifiedDebts = useMemo(() => {
    const raw = simplifyDebts(filteredExpenses, filteredSettlements, memberProfiles, group?.memberExistingExpensesPreference);
    const activeMemberIds = group?.memberIds || [];
    if (activeMemberIds.length === 0) return [];
    return raw.filter(
      (d) => activeMemberIds.includes(d.fromUserId) && activeMemberIds.includes(d.toUserId)
    );
  }, [filteredExpenses, filteredSettlements, memberProfiles, group?.memberIds, group?.memberExistingExpensesPreference]);

  const totalGroupExpense = filteredExpenses.reduce((acc, exp) => acc + exp.amount, 0);
  const userTotalPaid = filteredExpenses.reduce(
    (acc, e) => acc + (getEffectivePayers(e)[currentUid] || 0),
    0
  );
  const userTotalShare = filteredExpenses.reduce((acc, e) => {
    const joinedAt = group?.membersJoinedAt?.[currentUid];
    const includeExisting = group?.memberExistingExpensesPreference?.[currentUid] ?? true;
    if (!includeExisting && joinedAt) {
      const expTime = e.createdAt?.seconds
        ? e.createdAt.seconds * 1000
        : parseFirestoreDate(e.createdAt, e.date).getTime();
      if (expTime < joinedAt) return acc;
    }
    const effectiveSplits = getEffectiveSplitDetails(e, group || undefined);
    return acc + (Number(effectiveSplits[currentUid]) || 0);
  }, 0);

  const userReceived = filteredSettlements
    .filter((s) => s.toUserId === currentUid && (s.status === 'completed' || !s.status))
    .reduce((acc, s) => acc + s.amount, 0);
  const userSent = filteredSettlements
    .filter((s) => s.fromUserId === currentUid && (s.status === 'completed' || !s.status))
    .reduce((acc, s) => acc + s.amount, 0);

  const netBalance = Math.round((userTotalPaid - userTotalShare + userSent - userReceived) * 100) / 100;

  const memberNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    Object.entries(memberProfiles).forEach(([uid, p]) => {
      map[uid] = p.name;
    });
    return map;
  }, [memberProfiles]);

  const handlePayViaUPI = (debt: SimplifiedDebt) => {
    openUpiPaymentApp(debt.toPaymentHandle, debt.toName, debt.amount, dialog);
  };

  const openSettlementSheet = (debt: SimplifiedDebt, mode: 'settle' | 'qr') => {
    setActionSheetTarget({
      id: debt.id,
      groupId,
      groupName: group?.name || 'Group',
      fromUserId: debt.fromUserId,
      fromName: memberProfiles[debt.fromUserId]?.name || debt.fromName || 'Member',
      toUserId: debt.toUserId,
      toName: memberProfiles[debt.toUserId]?.name || debt.toName || 'Member',
      toPaymentHandle: debt.toPaymentHandle,
      amount: debt.amount,
    });
    setActionSheetMode(mode);
  };

  const handleSubmitSheetSettlement = async (settledAmount: number, notes: string) => {
    if (!actionSheetTarget) return;
    const target = actionSheetTarget;
    const isOtherOwesMe = target.toUserId === currentUid;
    const isPartial = settledAmount < target.amount - 0.01;

    setSettlingId(target.id);
    try {
      await addSettlementToFirestore({
        groupId: target.groupId,
        fromUserId: target.fromUserId,
        fromName: target.fromName,
        toUserId: target.toUserId,
        toName: target.toName,
        amount: settledAmount,
        ...(notes ? { notes } : {}),
        status: isOtherOwesMe ? 'completed' : 'pending',
        billingMonth: billingMonth && billingMonth !== 'ALL' ? billingMonth : getCurrentBillingMonth(),
      });

      setActionSheetTarget(null);
      triggerSuccessHaptic();
      if (isOtherOwesMe) {
        dialog.showSuccess(
          isPartial ? 'Partial Settlement Recorded' : 'Settled Successfully',
          `${formatCurrency(settledAmount)} with ${target.fromName} has been marked as settled.`
        );
      } else {
        dialog.showSuccess(
          'Settlement Request Sent',
          `A ${isPartial ? 'partial ' : ''}settlement request for ${formatCurrency(settledAmount)} has been sent to ${target.toName}.`
        );
      }
    } catch (error: any) {
      if (error?.message === 'ALREADY_SETTLED') {
        setActionSheetTarget(null);
        dialog.showAlert('Already Settled', 'This balance has already been settled.');
      } else if (error?.message === 'PENDING_SETTLEMENT_EXISTS') {
        setActionSheetTarget(null);
        dialog.showWarning('Pending Request Exists', 'Please confirm or decline the existing pending settlement first.');
      } else {
        dialog.showError('Error', 'Failed to record settlement.');
      }
    } finally {
      setSettlingId(null);
    }
  };

  const handleConfirmPending = async (debt: SimplifiedDebt, pending: SettlementData) => {
    if (!pending.settlementId) return;
    setSettlingId(debt.id);
    try {
      await confirmSettlementInFirestore(pending.settlementId);
      triggerSuccessHaptic();
      dialog.showSuccess(
        'Settled Successfully',
        `Balance with ${debt.fromName} has been marked as settled.`
      );
    } catch (error: any) {
      if (error?.message === 'ALREADY_SETTLED') {
        dialog.showAlert('Already Settled', 'This balance has already been settled.');
      } else {
        dialog.showError('Error', 'Failed to confirm settlement.');
      }
    } finally {
      setSettlingId(null);
    }
  };

  const handleRejectPending = async (debt: SimplifiedDebt, pending: SettlementData, isCancellingOwn: boolean) => {
    if (!pending.settlementId) return;
    setSettlingId(debt.id);
    try {
      await rejectSettlementInFirestore(pending.settlementId);
      triggerWarningHaptic();
      if (isCancellingOwn) {
        dialog.showAlert('Request Cancelled', 'Your pending settlement request was cancelled.');
      }
    } catch (error: any) {
      dialog.showError('Error', isCancellingOwn ? 'Failed to cancel request.' : 'Failed to decline settlement.');
    } finally {
      setSettlingId(null);
    }
  };

  const handleSendReminder = async (debt: SimplifiedDebt) => {
    setRemindingId(debt.id);
    try {
      const allowed = await canSendReminder(debt.fromUserId, groupId);
      if (!allowed) {
        dialog.showWarning('Reminder Sent', 'Next reminder available in 24 hours.');
        return;
      }

      await sendPaymentReminder(debt.fromUserId, groupId, group?.name || 'Group', debt.amount);
      dialog.showSuccess('Reminder Sent', `Notification sent to ${debt.fromName}.`);
    } catch (error: any) {
      dialog.showError('Error', 'Could not send reminder.');
    } finally {
      setRemindingId(null);
    }
  };

  const handleWhatsAppReminder = async (debt: SimplifiedDebt) => {
    const myUpi = memberProfiles[currentUid]?.paymentHandle?.trim();
    const grpName = group?.name || 'SplitMate';
    const lines = [
      `Hi ${debt.fromName}, quick SplitMate reminder!`,
      `Pending balance for *${grpName}*: *${formatCurrency(debt.amount)}*`,
    ];
    if (myUpi) {
      lines.push(`Pay via UPI: ${myUpi}`);
    }
    lines.push(`Open SplitMate to settle up: ${PLAY_STORE_URL}`);

    try {
      await Share.share({ message: lines.join('\n') });
    } catch {}
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Top Header with Group Photo */}
      <View style={[styles.topBar, { borderBottomColor: colors.divider }]}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <MaterialIcons name="arrow-back" size={24} color={colors.onBackground} />
        </TouchableOpacity>
        <View style={styles.headerInfo}>
          <SmartImage
            uri={group?.photoUrl || undefined}
            thumbnailUri={group?.photoThumbnailUrl || undefined}
            name={group?.name}
            size={40}
            mode="full"
            fallbackIcon={
              group?.groupType === 'Trip' ? 'flight' :
              group?.groupType === 'Family' ? 'home' :
              group?.groupType === 'Couple' ? 'favorite' :
              group?.groupType === 'Flatmate' ? 'apartment' : 'groups'
            }
            style={styles.headerGroupAvatar}
          />
          <View style={{ flex: 1 }}>
            <Text style={[styles.topBarTitle, { color: colors.onBackground }]}>Settle Up</Text>
            <Text style={[styles.groupSubtitle, { color: colors.onSurfaceVariant }]} numberOfLines={1}>
              {group?.name || 'Loading...'}
            </Text>
            {billingMonth && billingMonth !== 'ALL' && (
              <View style={[styles.monthBadgeHeader, { backgroundColor: colors.primaryContainer }]}>
                <Ionicons name="calendar-outline" size={11} color={colors.primary} />
                <Text style={[styles.monthBadgeHeaderText, { color: colors.primary }]}>
                  Settling balances for {formatBillingMonthLabel(billingMonth)}
                </Text>
              </View>
            )}
          </View>
        </View>
        <View style={{ width: 48 }} />
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* Settlement Summary Card */}
        <View style={[styles.summaryCard, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={[styles.summaryTitle, { color: colors.onSurfaceVariant }]}>
              {billingMonth && billingMonth !== 'ALL' ? `${formatBillingMonthLabel(billingMonth)} Summary` : 'Group Summary'}
            </Text>
            {billingMonth && billingMonth !== 'ALL' && (
              <View style={[styles.monthBadge, { backgroundColor: colors.primaryContainer }]}>
                <Text style={[styles.monthBadgeText, { color: colors.primary }]}>{formatBillingMonthLabel(billingMonth)}</Text>
              </View>
            )}
          </View>
          <View style={styles.summaryGrid}>
            <View style={styles.summaryItem}>
              <Text style={[styles.summaryLabel, { color: colors.onSurfaceVariant }]}>Total Expense</Text>
              <Text style={[styles.summaryValue, { color: colors.onSurface }]}>{formatCurrency(totalGroupExpense)}</Text>
            </View>
            <View style={styles.summaryItem}>
              <Text style={[styles.summaryLabel, { color: colors.onSurfaceVariant }]}>You Paid</Text>
              <Text style={[styles.summaryValue, { color: colors.positive }]}>{formatCurrency(userTotalPaid)}</Text>
            </View>
            <View style={styles.summaryItem}>
              <Text style={[styles.summaryLabel, { color: colors.onSurfaceVariant }]}>Your Share</Text>
              <Text style={[styles.summaryValue, { color: colors.error }]}>{formatCurrency(userTotalShare)}</Text>
            </View>
          </View>

          <View style={[styles.netPositionBox, { backgroundColor: netBalance >= 0 ? colors.positiveContainer : colors.errorContainer }]}>
            <Ionicons
              name={netBalance >= 0 ? "trending-up" : "trending-down"}
              size={20}
              color={netBalance >= 0 ? colors.positiveText : colors.onErrorContainer}
            />
            <Text style={[styles.netPositionText, { color: netBalance >= 0 ? colors.positiveText : colors.onErrorContainer }]}>
              {netBalance > 0.05
                ? `You should receive ${formatCurrency(Math.abs(netBalance))}`
                : netBalance < -0.05
                  ? `You owe ${formatCurrency(Math.abs(netBalance))}`
                  : 'You are all settled up!'}
            </Text>
          </View>
        </View>

        <Text style={[styles.sectionTitle, { color: colors.onBackground }]}>Calculated Group Balances</Text>

        {loading ? (
          <ActivityIndicator size="large" color={colors.primary} style={{ marginTop: 40 }} />
        ) : simplifiedDebts.length === 0 ? (
          <View style={[styles.settledCard, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}>
            <Text style={styles.settledEmoji}>🎉</Text>
            <Text style={[styles.settledTitle, { color: colors.onBackground }]}>All Settled Up!</Text>
            <Text style={[styles.settledSub, { color: colors.onSurfaceVariant }]}>No outstanding debts in this group.</Text>
          </View>
        ) : (
          simplifiedDebts.map((debt) => {
            const isSettling = settlingId === debt.id;
            const isReminding = remindingId === debt.id;
            const isIowe = debt.fromUserId === currentUid;
            const isOtherOwesMe = debt.toUserId === currentUid;

            if ((!isIowe && !isOtherOwesMe) || debt.amount <= 0.05) return null;

            const otherUser = isIowe
              ? { name: debt.toName, photo: debt.toPhotoUrl, thumb: debt.toPhotoThumbnailUrl, handle: debt.toPaymentHandle }
              : { name: debt.fromName, photo: debt.fromPhotoUrl, thumb: debt.fromPhotoThumbnailUrl, handle: null };

            const pendingSettlement = filteredSettlements.find(
              (s) => s.status === 'pending' && s.fromUserId === debt.fromUserId && s.toUserId === debt.toUserId
            );

            return (
              <View
                key={debt.id}
                style={[styles.card, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}
              >
                <View style={styles.cardHeader}>
                  <SmartImage
                    uri={otherUser.photo || undefined}
                    thumbnailUri={otherUser.thumb || undefined}
                    name={otherUser.name}
                    mode="thumbnail"
                    size={44}
                    fallbackIcon="person"
                    style={styles.avatarBox}
                  />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.name, { color: colors.onSurface }]}>{otherUser.name}</Text>
                    {!!(isIowe && otherUser.handle) ? (
                      <Text style={[styles.groupName, { color: colors.primary, fontWeight: '600' }]}>
                        UPI: {otherUser.handle}
                      </Text>
                    ) : (
                      <Text style={[styles.groupName, { color: colors.onSurfaceVariant }]}>
                        {group?.name || 'Group'}
                      </Text>
                    )}
                  </View>
                  <Text style={[styles.amount, { color: isOtherOwesMe ? colors.positive : colors.error }]}>
                    {formatCurrency(debt.amount)}
                  </Text>
                </View>

                {pendingSettlement && (
                  <View style={[styles.pendingNotice, { backgroundColor: colors.surfaceContainerLow, borderColor: colors.outlineVariant }]}>
                    <Ionicons name="time-outline" size={16} color={colors.primary} />
                    <Text style={[styles.pendingNoticeText, { color: colors.onSurfaceVariant }]}>
                      {isIowe
                        ? `Settlement of ${formatCurrency(pendingSettlement.amount)} awaiting confirmation from ${debt.toName}.`
                        : `${debt.fromName} marked ${formatCurrency(pendingSettlement.amount)} as paid. Confirm receipt?`}
                    </Text>
                  </View>
                )}

                <View style={styles.actions}>
                  {pendingSettlement ? (
                    isIowe ? (
                      <>
                        <View style={[styles.disabledAction, { backgroundColor: colors.surfaceContainerLow, flexDirection: 'row', gap: 6 }]}>
                          <Ionicons name="hourglass-outline" size={15} color={colors.outline} />
                          <Text style={[styles.actionTxt, { color: colors.outline }]}>Awaiting Confirmation</Text>
                        </View>
                        <TouchableOpacity
                          style={[styles.secondaryAction, { borderColor: colors.outlineVariant }]}
                          onPress={() => handleRejectPending(debt, pendingSettlement, true)}
                          disabled={isSettling}
                        >
                          {isSettling ? <ActivityIndicator color={colors.primary} size="small" /> : (
                            <Text style={[styles.secondaryActionTxt, { color: colors.error }]}>Cancel Request</Text>
                          )}
                        </TouchableOpacity>
                      </>
                    ) : (
                      <>
                        <TouchableOpacity
                          style={[styles.secondaryAction, { borderColor: colors.error }]}
                          onPress={() => handleRejectPending(debt, pendingSettlement, false)}
                          disabled={isSettling}
                        >
                          <Text style={[styles.secondaryActionTxt, { color: colors.error }]}>Decline</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.primaryAction, { backgroundColor: colors.positive }]}
                          onPress={() => handleConfirmPending(debt, pendingSettlement)}
                          disabled={isSettling}
                        >
                          {isSettling ? <ActivityIndicator color="#fff" size="small" /> : (
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                              <Ionicons name="checkmark" size={16} color="#fff" />
                              <Text style={[styles.actionTxt, { color: '#fff' }]}>Confirm Receipt</Text>
                            </View>
                          )}
                        </TouchableOpacity>
                      </>
                    )
                  ) : (
                    <>
                      {isIowe ? (
                        otherUser.handle ? (
                          <>
                            <TouchableOpacity
                              style={[styles.primaryAction, { backgroundColor: colors.primary }]}
                              onPress={() => handlePayViaUPI(debt)}
                            >
                              <MaterialIcons name="account-balance-wallet" size={16} color="#fff" />
                              <Text style={[styles.actionTxt, { color: '#fff' }]}>Pay via UPI</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={[styles.qrIconBtn, { backgroundColor: colors.primaryContainer, borderColor: colors.primary + '40' }]}
                              onPress={() => openSettlementSheet(debt, 'qr')}
                              accessibilityLabel="Show UPI QR Code"
                            >
                              <MaterialIcons name="qr-code-2" size={20} color={colors.primary} />
                            </TouchableOpacity>
                          </>
                        ) : (
                          <View style={[styles.disabledAction, { backgroundColor: colors.surfaceContainerLow }]}>
                            <Text style={[styles.actionTxt, { color: colors.outline }]}>No UPI Available</Text>
                          </View>
                        )
                      ) : isOtherOwesMe ? (
                        <>
                          <TouchableOpacity
                            style={[styles.primaryAction, { backgroundColor: colors.secondaryContainer }]}
                            onPress={() => handleSendReminder(debt)}
                            disabled={isReminding}
                          >
                            {isReminding ? <ActivityIndicator size="small" color={colors.onSecondaryContainer} /> : (
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                <MaterialIcons name="notifications-active" size={16} color={colors.onSecondaryContainer} />
                                <Text style={[styles.actionTxt, { color: colors.onSecondaryContainer }]}>Remind</Text>
                              </View>
                            )}
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[styles.qrIconBtn, { backgroundColor: '#16A34A14', borderColor: '#16A34A55' }]}
                            onPress={() => handleWhatsAppReminder(debt)}
                            accessibilityLabel="Send Reminder via WhatsApp"
                          >
                            <Ionicons name="logo-whatsapp" size={18} color="#16A34A" />
                          </TouchableOpacity>
                        </>
                      ) : null}

                      <TouchableOpacity
                        style={[styles.secondaryAction, { borderColor: colors.outlineVariant }]}
                        onPress={() => openSettlementSheet(debt, 'settle')}
                        disabled={isSettling}
                      >
                        {isSettling ? <ActivityIndicator color={colors.primary} size="small" /> : (
                          <Text style={[styles.secondaryActionTxt, { color: colors.onSurface }]}>Mark Settled</Text>
                        )}
                      </TouchableOpacity>
                    </>
                  )}
                </View>
              </View>
            );
          })
        )}

        {!loading && (
          <SettlementHistoryList
            settlements={filteredSettlements}
            currentUid={currentUid}
            memberNames={memberNameMap}
          />
        )}
      </ScrollView>

      <SettlementActionSheet
        visible={!!actionSheetTarget}
        target={actionSheetTarget}
        initialMode={actionSheetMode}
        currentUid={currentUid}
        submitting={!!actionSheetTarget && settlingId === actionSheetTarget.id}
        onClose={() => setActionSheetTarget(null)}
        onSubmitSettlement={handleSubmitSheetSettlement}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.containerMargin,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.sm,
    borderBottomWidth: 1,
  },
  backBtn: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  headerInfo: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  headerGroupAvatar: { width: 40, height: 40, borderRadius: 8, overflow: 'hidden' },
  topBarTitle: { ...Typography.titleMd, fontWeight: '700' },
  groupSubtitle: { ...Typography.bodySm, marginTop: -2 },
  scroll: { paddingHorizontal: Spacing.containerMargin, paddingBottom: Spacing.xxl, gap: Spacing.md },
  summaryCard: {
    borderRadius: BorderRadius.xl,
    padding: Spacing.lg,
    borderWidth: 1,
    gap: Spacing.md,
    ...Shadows.card,
    marginTop: Spacing.md,
  },
  summaryTitle: { ...Typography.labelMd, textTransform: 'uppercase', letterSpacing: 1 },
  summaryGrid: { flexDirection: 'row', justifyContent: 'space-between' },
  summaryItem: { gap: 4 },
  summaryLabel: { ...Typography.bodySm, fontSize: 10 },
  summaryValue: { ...Typography.titleSm, fontWeight: '700' },
  netPositionBox: { flexDirection: 'row', alignItems: 'center', padding: Spacing.md, borderRadius: BorderRadius.lg, gap: 8 },
  netPositionText: { ...Typography.titleSm, fontWeight: '700' },
  sectionTitle: { ...Typography.titleMd, fontWeight: '600', marginTop: Spacing.xs },
  settledCard: { borderRadius: BorderRadius.lg, padding: Spacing.xl, alignItems: 'center', gap: Spacing.xs, borderWidth: 1 },
  settledEmoji: { fontSize: 36 },
  settledTitle: { ...Typography.titleMd },
  settledSub: { ...Typography.bodyMd },
  card: {
    borderRadius: BorderRadius.xl,
    padding: Spacing.md,
    borderWidth: 1,
    gap: Spacing.md,
    ...Shadows.card,
    marginBottom: Spacing.md,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  pendingNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: Spacing.sm,
    paddingVertical: 8,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
  },
  pendingNoticeText: { ...Typography.bodySm, flex: 1, fontSize: 12 },
  avatarBox: { width: 44, height: 44, borderRadius: 22, overflow: 'hidden' },
  name: { ...Typography.titleSm, fontWeight: '700' },
  groupName: { ...Typography.bodySm, fontSize: 11 },
  amount: { ...Typography.titleMd, fontWeight: '800' },
  actions: { flexDirection: 'row', gap: Spacing.sm },
  primaryAction: { flex: 1.2, height: 40, borderRadius: BorderRadius.lg, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  qrIconBtn: { width: 40, height: 40, borderRadius: BorderRadius.lg, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  disabledAction: { flex: 1.2, height: 40, borderRadius: BorderRadius.lg, alignItems: 'center', justifyContent: 'center' },
  secondaryAction: { flex: 1, height: 40, borderRadius: BorderRadius.lg, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  actionTxt: { ...Typography.labelMd, fontWeight: '700' },
  secondaryActionTxt: { ...Typography.labelMd, fontWeight: '600' },
  monthBadgeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: BorderRadius.xs,
    marginTop: 2,
    alignSelf: 'flex-start',
  },
  monthBadgeHeaderText: {
    ...Typography.bodySm,
    fontSize: 10,
    fontWeight: '600',
  },
  monthBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: BorderRadius.sm,
  },
  monthBadgeText: {
    ...Typography.labelMd,
    fontSize: 11,
    fontWeight: '700',
  },
});
