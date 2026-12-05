import React, { useEffect, useState, useMemo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import Ionicons from '@expo/vector-icons/Ionicons';
import { RootStackParamList } from '../navigation/types';
import { Colors, Spacing, BorderRadius, Typography, Shadows } from '../theme';
import { auth, db } from '../config/firebase';
import { useTheme } from '../context/ThemeContext';
import { useDialog } from '../context/DialogContext';
import { formatCurrency } from '../services/currencyService';
import { SmartImage } from '../components/SmartImage';
import { BannerAdSlot } from '../components/BannerAdSlot';
import {
  SettlementActionSheet,
  SettlementTarget,
  openUpiPaymentApp,
} from '../components/SettlementActionSheet';
import { SettlementHistoryList } from '../components/SettlementHistoryList';
import {
  subscribeToUserGroups,
  subscribeToUserProfile,
  GroupData,
  ExpenseData,
  SettlementData,
  UserProfile,
  addSettlementToFirestore,
  confirmSettlementInFirestore,
  rejectSettlementInFirestore,
  sendPaymentReminder,
  canSendReminder,
} from '../services/firestoreService';
import { simplifyDebts, SimplifiedDebt } from '../services/debtSimplifier';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { triggerSuccessHaptic, triggerWarningHaptic, triggerLightHaptic } from '../utils/haptics';

type Props = NativeStackScreenProps<RootStackParamList, 'SettlementCenter'>;

interface GroupDebt extends SimplifiedDebt {
  groupId: string;
  groupName: string;
}

interface PersonNetDebt {
  otherUserId: string;
  otherName: string;
  otherPhotoUrl?: string;
  otherPhotoThumbnailUrl?: string;
  otherPaymentHandle?: string;
  netSigned: number; // > 0 means other owes currentUid, < 0 means currentUid owes other
  items: GroupDebt[];
  hasPending: boolean;
}

export default function SettlementCenterScreen({ navigation }: Props) {
  const { colors } = useTheme();
  const currentUser = auth.currentUser;
  const currentUid = currentUser?.uid || '';

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [activeGroups, setActiveGroups] = useState<GroupData[]>([]);
  const [expensesMap, setExpensesMap] = useState<Record<string, ExpenseData[]>>({});
  const [settlementsMap, setSettlementsMap] = useState<Record<string, SettlementData[]>>({});
  const [memberProfiles, setMemberProfiles] = useState<Record<string, UserProfile>>({});
  const [processingKey, setProcessingKey] = useState<string | null>(null);
  const [actionSheetTarget, setActionSheetTarget] = useState<SettlementTarget | null>(null);
  const [actionSheetMode, setActionSheetMode] = useState<'settle' | 'qr'>('settle');
  const [viewMode, setViewMode] = useState<'group' | 'person'>('group');

  const profileUnsubsRef = useRef<Record<string, () => void>>({});

  // Subscribe to active groups & member profiles
  useEffect(() => {
    if (!currentUid) {
      setLoading(false);
      return;
    }

    const unsubGroups = subscribeToUserGroups(currentUid, (groups) => {
      const nonArchived = groups.filter((g) => !g.isArchived);
      setActiveGroups(nonArchived);

      if (nonArchived.length === 0) {
        setExpensesMap({});
        setSettlementsMap({});
        setLoading(false);
        setRefreshing(false);
        return;
      }

      const neededUids = new Set<string>();
      nonArchived.forEach((g) => {
        (g.memberIds || []).forEach((uid: string) => {
          if (uid) neededUids.add(uid);
        });
      });

      neededUids.forEach((uid) => {
        if (!profileUnsubsRef.current[uid]) {
          profileUnsubsRef.current[uid] = subscribeToUserProfile(uid, (profile) => {
            setMemberProfiles((prev) => ({
              ...prev,
              [uid]: profile || { uid, name: 'User', email: '' },
            }));
          });
        }
      });
    });

    return () => {
      unsubGroups();
      Object.values(profileUnsubsRef.current).forEach((u) => u());
      profileUnsubsRef.current = {};
    };
  }, [currentUid, refreshKey]);

  // Subscribe in real time to expenses and settlements for all active groups
  const groupIdsKey = useMemo(
    () => activeGroups.map((g) => g.groupId).sort().join(','),
    [activeGroups]
  );

  useEffect(() => {
    if (!currentUid || activeGroups.length === 0) {
      return;
    }

    const gIds = activeGroups.map((g) => g.groupId);
    const chunks: string[][] = [];
    for (let i = 0; i < gIds.length; i += 30) {
      chunks.push(gIds.slice(i, i + 30));
    }

    const unsubs: (() => void)[] = [];
    let pendingInitialSnapshots = chunks.length * 2;
    const markSnapshotReady = () => {
      pendingInitialSnapshots -= 1;
      if (pendingInitialSnapshots <= 0) {
        setLoading(false);
        setRefreshing(false);
      }
    };

    chunks.forEach((chunk) => {
      const expQ = query(collection(db, 'expenses'), where('groupId', 'in', chunk));
      const setQ = query(collection(db, 'settlements'), where('groupId', 'in', chunk));

      let expFirst = true;
      const unsubExp = onSnapshot(
        expQ,
        (snap) => {
          const exps = snap.docs.map((d) => d.data() as ExpenseData);
          setExpensesMap((prev) => {
            const next = { ...prev };
            chunk.forEach((gId) => {
              next[gId] = exps.filter((e) => e.groupId === gId);
            });
            return next;
          });
          if (expFirst) {
            expFirst = false;
            markSnapshotReady();
          }
        },
        (err) => {
          console.error('Error listening to global expenses:', err);
          if (expFirst) {
            expFirst = false;
            markSnapshotReady();
          }
        }
      );

      let setFirst = true;
      const unsubSet = onSnapshot(
        setQ,
        (snap) => {
          const sets = snap.docs.map((d) => ({
            ...d.data(),
            settlementId: d.id,
          } as SettlementData));
          setSettlementsMap((prev) => {
            const next = { ...prev };
            chunk.forEach((gId) => {
              next[gId] = sets.filter((s) => s.groupId === gId);
            });
            return next;
          });
          if (setFirst) {
            setFirst = false;
            markSnapshotReady();
          }
        },
        (err) => {
          console.error('Error listening to global settlements:', err);
          if (setFirst) {
            setFirst = false;
            markSnapshotReady();
          }
        }
      );

      unsubs.push(unsubExp, unsubSet);
    });

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [currentUid, groupIdsKey, refreshKey]);

  const allDebts = useMemo(() => {
    if (!currentUid || activeGroups.length === 0) return [];

    const aggregated: GroupDebt[] = [];

    activeGroups.forEach((group) => {
      const groupExps = expensesMap[group.groupId] || [];
      const groupSets = settlementsMap[group.groupId] || [];

      const profiles: Record<string, { name: string; paymentHandle?: string; photoUrl?: string }> = {};
      (group.memberIds || []).forEach((id) => {
        const u = memberProfiles[id];
        profiles[id] = {
          name: id === currentUid ? 'You' : (u?.name || 'Member'),
          paymentHandle: u?.paymentHandle || '',
          photoUrl: u?.photoUrl || '',
        };
      });

      const groupDebts = simplifyDebts(
        groupExps,
        groupSets,
        profiles,
        group.memberExistingExpensesPreference
      );

      const activeMemberIds = group.memberIds || [];
      groupDebts.forEach((debt) => {
        if (
          (debt.fromUserId === currentUid || debt.toUserId === currentUid) &&
          activeMemberIds.includes(debt.fromUserId) &&
          activeMemberIds.includes(debt.toUserId)
        ) {
          aggregated.push({
            ...debt,
            id: `${group.groupId}_${debt.id}`,
            fromPhotoThumbnailUrl: memberProfiles[debt.fromUserId]?.photoThumbnailUrl,
            toPhotoThumbnailUrl: memberProfiles[debt.toUserId]?.photoThumbnailUrl,
            groupId: group.groupId,
            groupName: group.name,
          });
        }
      });
    });

    return aggregated;
  }, [currentUid, activeGroups, expensesMap, settlementsMap, memberProfiles]);

  const onRefresh = () => {
    setRefreshing(true);
    setRefreshKey((k) => k + 1);
  };

  const youOwe = useMemo(() => allDebts.filter(d => d.fromUserId === currentUid), [allDebts, currentUid]);
  const youAreOwed = useMemo(() => allDebts.filter(d => d.toUserId === currentUid), [allDebts, currentUid]);

  const personNetDebts = useMemo((): PersonNetDebt[] => {
    const byPerson = new Map<string, PersonNetDebt>();

    allDebts.forEach((debt) => {
      const isOwedToMe = debt.toUserId === currentUid;
      const otherUid = isOwedToMe ? debt.fromUserId : debt.toUserId;
      const profile = memberProfiles[otherUid];
      const otherName = isOwedToMe ? debt.fromName : debt.toName;
      const groupSets = settlementsMap[debt.groupId] || [];
      const hasPendingInGroup = groupSets.some(
        (s) => s.status === 'pending' && s.fromUserId === debt.fromUserId && s.toUserId === debt.toUserId
      );

      const existing = byPerson.get(otherUid);
      const signed = isOwedToMe ? debt.amount : -debt.amount;

      if (!existing) {
        byPerson.set(otherUid, {
          otherUserId: otherUid,
          otherName: profile?.name || otherName || 'Member',
          otherPhotoUrl: profile?.photoUrl || (isOwedToMe ? debt.fromPhotoUrl : debt.toPhotoUrl),
          otherPhotoThumbnailUrl:
            profile?.photoThumbnailUrl || (isOwedToMe ? debt.fromPhotoThumbnailUrl : debt.toPhotoThumbnailUrl),
          otherPaymentHandle: profile?.paymentHandle || (!isOwedToMe ? debt.toPaymentHandle : ''),
          netSigned: signed,
          items: [debt],
          hasPending: hasPendingInGroup,
        });
      } else {
        existing.netSigned = Math.round((existing.netSigned + signed) * 100) / 100;
        existing.items.push(debt);
        if (hasPendingInGroup) existing.hasPending = true;
      }
    });

    return Array.from(byPerson.values())
      .filter((p) => Math.abs(p.netSigned) > 0.05)
      .sort((a, b) => Math.abs(b.netSigned) - Math.abs(a.netSigned));
  }, [allDebts, currentUid, memberProfiles, settlementsMap]);

  const personYouOwe = useMemo(() => personNetDebts.filter((p) => p.netSigned < -0.05), [personNetDebts]);
  const personYouAreOwed = useMemo(() => personNetDebts.filter((p) => p.netSigned > 0.05), [personNetDebts]);

  const totalOwe = useMemo(
    () =>
      viewMode === 'person'
        ? personYouOwe.reduce((sum, p) => sum + Math.abs(p.netSigned), 0)
        : youOwe.reduce((sum, d) => sum + d.amount, 0),
    [viewMode, personYouOwe, youOwe]
  );
  const totalOwed = useMemo(
    () =>
      viewMode === 'person'
        ? personYouAreOwed.reduce((sum, p) => sum + p.netSigned, 0)
        : youAreOwed.reduce((sum, d) => sum + d.amount, 0),
    [viewMode, personYouAreOwed, youAreOwed]
  );
  const netBalance = totalOwed - totalOwe;

  const dialog = useDialog();

  const memberNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    Object.entries(memberProfiles).forEach(([uid, u]) => {
      if (u?.name) map[uid] = u.name;
    });
    return map;
  }, [memberProfiles]);

  const groupNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    activeGroups.forEach((g) => {
      map[g.groupId] = g.name;
    });
    return map;
  }, [activeGroups]);

  const userSettlementHistory = useMemo(() => {
    return Object.values(settlementsMap)
      .flat()
      .filter((s) => s.fromUserId === currentUid || s.toUserId === currentUid);
  }, [settlementsMap, currentUid]);

  const openSettlementSheet = (debt: GroupDebt, mode: 'settle' | 'qr') => {
    setActionSheetTarget({
      id: debt.id,
      groupId: debt.groupId,
      groupName: debt.groupName,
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

    setProcessingKey(target.id);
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
      });

      setActionSheetTarget(null);
      triggerSuccessHaptic();
      if (isOtherOwesMe) {
        dialog.showSuccess(
          isPartial ? 'Partial Settlement Recorded' : 'Settled Successfully',
          `${formatCurrency(settledAmount)} with ${target.fromName} in ${target.groupName || 'Group'} has been marked as settled.`
        );
      } else {
        dialog.showSuccess(
          'Settlement Request Sent',
          `A ${isPartial ? 'partial ' : ''}settlement request for ${formatCurrency(settledAmount)} has been sent to ${target.toName}.`
        );
      }
    } catch (e: any) {
      if (e?.message === 'ALREADY_SETTLED') {
        setActionSheetTarget(null);
        dialog.showAlert('Already Settled', 'This balance has already been settled.');
      } else if (e?.message === 'PENDING_SETTLEMENT_EXISTS') {
        setActionSheetTarget(null);
        dialog.showWarning('Pending Request Exists', 'Please confirm or decline the existing pending settlement first.');
      } else {
        dialog.showError('Error', 'Failed to record settlement.');
      }
    } finally {
      setProcessingKey(null);
    }
  };

  const handleConfirmPending = async (debt: GroupDebt, pending: SettlementData) => {
    if (!pending.settlementId) return;
    setProcessingKey(debt.id);
    try {
      await confirmSettlementInFirestore(pending.settlementId);
      triggerSuccessHaptic();
      dialog.showSuccess(
        'Settled Successfully',
        `Balance with ${debt.fromName} in ${debt.groupName} has been marked as settled.`
      );
    } catch (e: any) {
      if (e?.message === 'ALREADY_SETTLED') {
        dialog.showAlert('Already Settled', 'This balance has already been settled.');
      } else {
        dialog.showError('Error', 'Failed to confirm settlement.');
      }
    } finally {
      setProcessingKey(null);
    }
  };

  const handleRejectPending = async (debt: GroupDebt, pending: SettlementData, isCancellingOwn: boolean) => {
    if (!pending.settlementId) return;
    setProcessingKey(debt.id);
    try {
      await rejectSettlementInFirestore(pending.settlementId);
      triggerWarningHaptic();
      if (isCancellingOwn) {
        dialog.showAlert('Request Cancelled', 'Your pending settlement request was cancelled.');
      }
    } catch (e) {
      dialog.showError('Error', isCancellingOwn ? 'Failed to cancel request.' : 'Failed to decline settlement.');
    } finally {
      setProcessingKey(null);
    }
  };

  const handleReminder = async (debt: GroupDebt) => {
    try {
      const allowed = await canSendReminder(debt.fromUserId, debt.groupId);
      if (!allowed) {
        dialog.showWarning('Reminder Sent', 'Next reminder available in 24 hours.');
        return;
      }
      await sendPaymentReminder(debt.fromUserId, debt.groupId, debt.groupName, debt.amount);
      dialog.showSuccess('Success', `Reminder sent to ${debt.fromName}`);
    } catch (e) {
      dialog.showError('Error', 'Failed to send reminder.');
    }
  };

  const handleSettlePersonNet = (person: PersonNetDebt) => {
    if (person.items.length === 1) {
      openSettlementSheet(person.items[0], 'settle');
      return;
    }

    if (person.hasPending) {
      dialog.showWarning(
        'Pending Confirmation Exists',
        `There is already a pending settlement request with ${person.otherName} in one of your groups. Switch to "By Group" view to confirm or cancel it first.`
      );
      return;
    }

    const netAmt = Math.abs(person.netSigned);
    const allOwedToMe = person.items.every((d) => d.toUserId === currentUid);

    dialog.showConfirm(
      'Settle Cross-Group Balances',
      `Record settlement across ${person.items.length} groups with ${person.otherName} (Net: ${formatCurrency(netAmt)})?${
        allOwedToMe ? '' : '\n\nAny groups where you owe will require confirmation from your friend.'
      }`,
      async () => {
        setProcessingKey(`person_${person.otherUserId}`);
        try {
          for (const d of person.items) {
            const isOtherOwesMe = d.toUserId === currentUid;
            await addSettlementToFirestore({
              groupId: d.groupId,
              fromUserId: d.fromUserId,
              fromName: memberProfiles[d.fromUserId]?.name || d.fromName || 'Member',
              toUserId: d.toUserId,
              toName: memberProfiles[d.toUserId]?.name || d.toName || 'Member',
              amount: d.amount,
              notes: 'Cross-group net settlement',
              status: isOtherOwesMe ? 'completed' : 'pending',
            });
          }
          triggerSuccessHaptic();
          dialog.showSuccess(
            allOwedToMe ? 'All Balances Settled' : 'Cross-Group Settlement Recorded',
            `Processed ${person.items.length} group balances with ${person.otherName}.`
          );
        } catch (err: any) {
          dialog.showError('Error', 'Could not settle all group balances. Please try by group.');
        } finally {
          setProcessingKey(null);
        }
      },
      { confirmText: 'Settle All' }
    );
  };

  const renderPersonNetCard = (person: PersonNetDebt) => {
    const isOwedToMe = person.netSigned > 0;
    const netAbs = Math.round(Math.abs(person.netSigned) * 100) / 100;
    const isProcessing = processingKey === `person_${person.otherUserId}`;
    const breakdownText = person.items
      .map((d) => `${d.groupName} (${d.toUserId === currentUid ? '+' : '-'}${formatCurrency(d.amount)})`)
      .join(' • ');

    return (
      <View
        key={person.otherUserId}
        style={[styles.card, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}
      >
        <View style={styles.cardHeader}>
          <SmartImage
            uri={person.otherPhotoUrl || undefined}
            thumbnailUri={person.otherPhotoThumbnailUrl || undefined}
            name={person.otherName}
            mode="thumbnail"
            size={44}
            fallbackIcon="person"
            style={styles.avatar}
          />
          <View style={{ flex: 1 }}>
            <Text style={[styles.name, { color: colors.onSurface }]}>{person.otherName}</Text>
            <Text style={[styles.groupName, { color: colors.onSurfaceVariant }]} numberOfLines={2}>
              {breakdownText}
            </Text>
          </View>
          <Text style={[styles.amount, { color: isOwedToMe ? colors.positive : colors.error }]}>
            {formatCurrency(netAbs)}
          </Text>
        </View>

        <View style={styles.actions}>
          {!isOwedToMe ? (
            person.otherPaymentHandle ? (
              <>
                <TouchableOpacity
                  style={[styles.primaryAction, { backgroundColor: colors.primary }]}
                  onPress={() => openUpiPaymentApp(person.otherPaymentHandle, person.otherName, netAbs, dialog)}
                >
                  <MaterialIcons name="account-balance-wallet" size={16} color={colors.onPrimary} />
                  <Text style={[styles.actionTxt, { color: colors.onPrimary }]}>Pay Net UPI</Text>
                </TouchableOpacity>
                {person.items.length === 1 && (
                  <TouchableOpacity
                    style={[styles.qrIconBtn, { backgroundColor: colors.primaryContainer, borderColor: colors.primary + '40' }]}
                    onPress={() => openSettlementSheet(person.items[0], 'qr')}
                  >
                    <MaterialIcons name="qr-code-2" size={20} color={colors.primary} />
                  </TouchableOpacity>
                )}
              </>
            ) : (
              <View style={[styles.disabledAction, { backgroundColor: colors.surfaceContainerLow }]}>
                <Text style={[styles.actionTxt, { color: colors.outline }]}>No UPI Available</Text>
              </View>
            )
          ) : (
            <TouchableOpacity
              style={[styles.primaryAction, { backgroundColor: colors.secondaryContainer }]}
              onPress={() => handleReminder(person.items[0])}
            >
              <MaterialIcons name="notifications-active" size={16} color={colors.onSecondaryContainer} />
              <Text style={[styles.actionTxt, { color: colors.onSecondaryContainer }]}>Send Reminder</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={[styles.secondaryAction, { borderColor: colors.outlineVariant }]}
            onPress={() => handleSettlePersonNet(person)}
            disabled={isProcessing}
          >
            {isProcessing ? (
              <ActivityIndicator color={colors.primary} size="small" />
            ) : (
              <Text style={[styles.secondaryActionTxt, { color: colors.onSurface }]}>
                {person.items.length > 1 ? `Settle (${person.items.length})` : 'Mark Settled'}
              </Text>
            )}
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  const renderDebtCard = (debt: GroupDebt, type: 'owe' | 'owed') => {
    const otherUser = type === 'owe'
      ? { name: debt.toName, photo: debt.toPhotoUrl, thumb: debt.toPhotoThumbnailUrl, handle: debt.toPaymentHandle }
      : { name: debt.fromName, photo: debt.fromPhotoUrl, thumb: debt.fromPhotoThumbnailUrl, handle: null };

    const groupSets = settlementsMap[debt.groupId] || [];
    const pendingSettlement = groupSets.find(
      (s) => s.status === 'pending' && s.fromUserId === debt.fromUserId && s.toUserId === debt.toUserId
    );
    const isProcessing = processingKey === debt.id;

    return (
      <TouchableOpacity
        key={debt.id}
        style={[styles.card, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}
        onPress={() => navigation.navigate('SettleUp', { groupId: debt.groupId })}
        activeOpacity={0.7}
      >
        <View style={styles.cardHeader}>
          <SmartImage
            uri={otherUser.photo || undefined}
            thumbnailUri={otherUser.thumb || undefined}
            name={otherUser.name}
            mode="thumbnail"
            size={44}
            fallbackIcon="person"
            style={styles.avatar}
          />
          <View style={{ flex: 1 }}>
            <Text style={[styles.name, { color: colors.onSurface }]}>{otherUser.name}</Text>
            <Text style={[styles.groupName, { color: colors.onSurfaceVariant }]}>{debt.groupName}</Text>
          </View>
          <Text style={[styles.amount, { color: type === 'owed' ? colors.positive : colors.error }]}>
            {formatCurrency(debt.amount)}
          </Text>
        </View>

        {pendingSettlement && (
          <View style={[styles.pendingNotice, { backgroundColor: colors.surfaceContainerLow, borderColor: colors.outlineVariant }]}>
            <Ionicons name="time-outline" size={16} color={colors.primary} />
            <Text style={[styles.pendingNoticeText, { color: colors.onSurfaceVariant }]}>
              {type === 'owe'
                ? `Settlement of ${formatCurrency(pendingSettlement.amount)} awaiting confirmation from ${debt.toName}.`
                : `${debt.fromName} marked ${formatCurrency(pendingSettlement.amount)} as paid. Confirm receipt?`}
            </Text>
          </View>
        )}

        <View style={styles.actions}>
          {pendingSettlement ? (
            type === 'owe' ? (
              <>
                <View style={[styles.disabledAction, { backgroundColor: colors.surfaceContainerLow, flexDirection: 'row', gap: 6 }]}>
                  <Ionicons name="hourglass-outline" size={15} color={colors.outline} />
                  <Text style={[styles.actionTxt, { color: colors.outline }]}>Awaiting Confirmation</Text>
                </View>
                <TouchableOpacity
                  style={[styles.secondaryAction, { borderColor: colors.outlineVariant }]}
                  onPress={() => handleRejectPending(debt, pendingSettlement, true)}
                  disabled={isProcessing}
                >
                  {isProcessing ? <ActivityIndicator color={colors.primary} size="small" /> : (
                    <Text style={[styles.secondaryActionTxt, { color: colors.error }]}>Cancel Request</Text>
                  )}
                </TouchableOpacity>
              </>
            ) : (
              <>
                <TouchableOpacity
                  style={[styles.secondaryAction, { borderColor: colors.error }]}
                  onPress={() => handleRejectPending(debt, pendingSettlement, false)}
                  disabled={isProcessing}
                >
                  <Text style={[styles.secondaryActionTxt, { color: colors.error }]}>Decline</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.primaryAction, { backgroundColor: colors.positive }]}
                  onPress={() => handleConfirmPending(debt, pendingSettlement)}
                  disabled={isProcessing}
                >
                  {isProcessing ? <ActivityIndicator color="#fff" size="small" /> : (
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
              {type === 'owe' ? (
                <>
                  {otherUser.handle ? (
                    <>
                      <TouchableOpacity
                        style={[styles.primaryAction, { backgroundColor: colors.primary }]}
                        onPress={() => openUpiPaymentApp(otherUser.handle || undefined, otherUser.name, debt.amount, dialog)}
                      >
                        <MaterialIcons name="account-balance-wallet" size={16} color={colors.onPrimary} />
                        <Text style={[styles.actionTxt, { color: colors.onPrimary }]}>Pay via UPI</Text>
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
                  )}
                </>
              ) : (
                <TouchableOpacity
                  style={[styles.primaryAction, { backgroundColor: colors.secondaryContainer }]}
                  onPress={() => handleReminder(debt)}
                >
                  <MaterialIcons name="notifications-active" size={16} color={colors.onSecondaryContainer} />
                  <Text style={[styles.actionTxt, { color: colors.onSecondaryContainer }]}>Send Reminder</Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={[styles.secondaryAction, { borderColor: colors.outlineVariant }]}
                onPress={() => openSettlementSheet(debt, 'settle')}
                disabled={isProcessing}
              >
                {isProcessing ? <ActivityIndicator color={colors.primary} size="small" /> : (
                  <Text style={[styles.secondaryActionTxt, { color: colors.onSurface }]}>Mark Settled</Text>
                )}
              </TouchableOpacity>
            </>
          )}
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <MaterialIcons name="arrow-back" size={24} color={colors.onBackground} />
        </TouchableOpacity>
        <Text style={[styles.title, { color: colors.onBackground }]}>Settlement Center</Text>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
      >
        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text style={{ marginTop: 12, color: colors.onSurfaceVariant }}>Calculating global balances...</Text>
          </View>
        ) : (
          <>
            {allDebts.length === 0 ? (
              <View style={styles.empty}>
                <Text style={styles.emoji}>🎉</Text>
                <Text style={[styles.emptyTitle, { color: colors.onBackground }]}>You're all settled!</Text>
                <Text style={[styles.emptySub, { color: colors.onSurfaceVariant }]}>No pending settlements across your groups.</Text>
              </View>
            ) : (
              <>
                <View style={[styles.summaryCard, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}>
                  <View style={styles.summaryTopRow}>
                    <View>
                      <Text style={[styles.summaryLabel, { color: colors.onSurfaceVariant }]}>Net Settlement Position</Text>
                      <Text style={[
                        styles.summaryNetValue,
                        { color: netBalance > 0 ? colors.positive : netBalance < 0 ? colors.error : colors.onSurface }
                      ]}>
                        {netBalance > 0 ? `+${formatCurrency(netBalance)}` : netBalance < 0 ? `-${formatCurrency(Math.abs(netBalance))}` : formatCurrency(0)}
                      </Text>
                    </View>
                    <View style={[
                      styles.badgePill,
                      { backgroundColor: netBalance >= 0 ? colors.positiveContainer : colors.errorContainer }
                    ]}>
                      <MaterialIcons
                        name={netBalance >= 0 ? "arrow-downward" : "arrow-upward"}
                        size={14}
                        color={netBalance >= 0 ? colors.positiveText : colors.error}
                      />
                      <Text style={[styles.badgePillText, { color: netBalance >= 0 ? colors.positiveText : colors.error }]}>
                        {netBalance > 0 ? "You're Owed Net" : netBalance < 0 ? "You Owe Net" : "All Clear"}
                      </Text>
                    </View>
                  </View>

                  <View style={[styles.summaryDivider, { backgroundColor: colors.outlineVariant }]} />

                  <View style={styles.summaryStatsRow}>
                    <View style={styles.summaryStatItem}>
                      <Text style={[styles.statLabel, { color: colors.onSurfaceVariant }]}>Total you are owed</Text>
                      <Text style={[styles.statValue, { color: colors.positive }]}>+{formatCurrency(totalOwed)}</Text>
                    </View>
                    <View style={[styles.statDivider, { backgroundColor: colors.outlineVariant }]} />
                    <View style={styles.summaryStatItem}>
                      <Text style={[styles.statLabel, { color: colors.onSurfaceVariant }]}>Total you owe</Text>
                      <Text style={[styles.statValue, { color: colors.error }]}>-{formatCurrency(totalOwe)}</Text>
                    </View>
                  </View>
                </View>

                {/* View Mode Toggle: By Group vs Net by Person */}
                <View style={[styles.viewToggle, { backgroundColor: colors.surfaceContainer }]}>
                  <TouchableOpacity
                    style={[
                      styles.viewToggleBtn,
                      viewMode === 'group' && { backgroundColor: colors.surfaceContainerLowest },
                    ]}
                    onPress={() => {
                      triggerLightHaptic();
                      setViewMode('group');
                    }}
                  >
                    <Text
                      style={[
                        styles.viewToggleText,
                        { color: viewMode === 'group' ? colors.primary : colors.onSurfaceVariant },
                      ]}
                    >
                      By Group
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[
                      styles.viewToggleBtn,
                      viewMode === 'person' && { backgroundColor: colors.surfaceContainerLowest },
                    ]}
                    onPress={() => {
                      triggerLightHaptic();
                      setViewMode('person');
                    }}
                  >
                    <Text
                      style={[
                        styles.viewToggleText,
                        { color: viewMode === 'person' ? colors.primary : colors.onSurfaceVariant },
                      ]}
                    >
                      Net by Person
                    </Text>
                  </TouchableOpacity>
                </View>

                {viewMode === 'group' ? (
                  <>
                    {youOwe.length > 0 && (
                      <View style={styles.section}>
                        <Text style={[styles.sectionTitle, { color: colors.error }]}>YOU OWE</Text>
                        {youOwe.map(d => renderDebtCard(d, 'owe'))}
                      </View>
                    )}

                    {youAreOwed.length > 0 && (
                      <View style={styles.section}>
                        <Text style={[styles.sectionTitle, { color: colors.positive }]}>YOU ARE OWED</Text>
                        {youAreOwed.map(d => renderDebtCard(d, 'owed'))}
                      </View>
                    )}
                  </>
                ) : personNetDebts.length === 0 ? (
                  <View style={styles.empty}>
                    <Text style={styles.emoji}>⚖️</Text>
                    <Text style={[styles.emptyTitle, { color: colors.onBackground }]}>Cross-group balances cancel out!</Text>
                    <Text style={[styles.emptySub, { color: colors.onSurfaceVariant }]}>
                      Switch to "By Group" to clear individual group entries if needed.
                    </Text>
                  </View>
                ) : (
                  <>
                    {personYouOwe.length > 0 && (
                      <View style={styles.section}>
                        <Text style={[styles.sectionTitle, { color: colors.error }]}>YOU OWE (NET)</Text>
                        {personYouOwe.map(renderPersonNetCard)}
                      </View>
                    )}

                    {personYouAreOwed.length > 0 && (
                      <View style={styles.section}>
                        <Text style={[styles.sectionTitle, { color: colors.positive }]}>YOU ARE OWED (NET)</Text>
                        {personYouAreOwed.map(renderPersonNetCard)}
                      </View>
                    )}
                  </>
                )}

                {/* Banner ad blended just below the settlement entries */}
                <BannerAdSlot style={{ marginVertical: 12 }} />
              </>
            )}

            <SettlementHistoryList
              settlements={userSettlementHistory}
              currentUid={currentUid}
              memberNames={memberNameMap}
              groupNames={groupNameMap}
              showGroupName
            />
          </>
        )}
      </ScrollView>

      <SettlementActionSheet
        visible={!!actionSheetTarget}
        target={actionSheetTarget}
        initialMode={actionSheetMode}
        currentUid={currentUid}
        submitting={!!actionSheetTarget && processingKey === actionSheetTarget.id}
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
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.containerMargin,
    paddingVertical: Spacing.md,
  },
  backBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  title: { ...Typography.titleMd, fontWeight: '700' },
  scroll: { paddingHorizontal: Spacing.containerMargin, paddingBottom: 40, gap: Spacing.xl },
  center: { marginTop: 100, alignItems: 'center' },
  empty: { marginTop: 100, alignItems: 'center', gap: 8 },
  emoji: { fontSize: 64 },
  emptyTitle: { ...Typography.headlineSm, fontWeight: '700' },
  emptySub: { ...Typography.bodyMd, textAlign: 'center' },
  section: { gap: Spacing.md },
  sectionTitle: { ...Typography.labelLg, fontWeight: '800', letterSpacing: 1 },
  summaryCard: {
    borderRadius: BorderRadius.xl,
    padding: Spacing.lg,
    borderWidth: 1,
    gap: Spacing.md,
    ...Shadows.card,
  },
  summaryTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  summaryLabel: {
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  summaryNetValue: {
    fontSize: 26,
    fontWeight: '800',
    marginTop: 2,
  },
  badgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: Spacing.sm,
    paddingVertical: 6,
    borderRadius: BorderRadius.full,
  },
  badgePillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  summaryDivider: {
    height: 1,
    width: '100%',
  },
  summaryStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  summaryStatItem: {
    flex: 1,
    gap: 2,
  },
  statLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  statValue: {
    fontSize: 16,
    fontWeight: '700',
  },
  statDivider: {
    width: 1,
    height: 32,
    marginHorizontal: Spacing.md,
  },
  card: {
    borderRadius: BorderRadius.xl,
    padding: Spacing.md,
    borderWidth: 1,
    gap: Spacing.md,
    ...Shadows.card,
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
  avatarBox: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  avatar: { width: '100%', height: '100%' },
  avatarTxt: { ...Typography.titleMd, fontWeight: '700' },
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
  viewToggle: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: BorderRadius.lg,
    gap: 4,
  },
  viewToggleBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: BorderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewToggleText: {
    ...Typography.labelMd,
    fontWeight: '700',
  },
});
