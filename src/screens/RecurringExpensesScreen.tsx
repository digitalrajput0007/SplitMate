import React, { useState, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Switch,
  Modal,
  TextInput,
  ActivityIndicator,
  StatusBar as RNStatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Spacing, BorderRadius, Typography, Shadows } from '../constants/theme';
import { useTheme } from '../context/ThemeContext';
import { useDialog } from '../context/DialogContext';
import { useUserGroups } from '../hooks/useUserGroups';
import { RootStackParamList } from '../navigation/types';
import {
  RecurringExpenseData,
  GroupData,
  formatCurrency,
  subscribeToRecurringExpenses,
  updateRecurringExpenseInFirestore,
  deleteRecurringExpenseInFirestore,
} from '../services/firestoreService';
import { M3BottomSheet } from '../components/M3BottomSheet';
import { SmartImage } from '../components/SmartImage';

type NavProp = NativeStackNavigationProp<RootStackParamList>;

const FREQUENCIES: Array<{ id: 'weekly' | 'monthly' | 'yearly'; label: string }> = [
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' },
  { id: 'yearly', label: 'Yearly' },
];

function formatScheduleDate(dateStr?: string | null): string {
  if (!dateStr) return '—';
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const dateObj = new Date(y, m - 1, d);
  return dateObj.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function getFrequencyLabel(freq: RecurringExpenseData['frequency']): string {
  if (freq === 'weekly') return 'Weekly';
  if (freq === 'yearly') return 'Yearly';
  return 'Monthly';
}

export default function RecurringExpensesScreen() {
  const navigation = useNavigation<NavProp>();
  const { colors, isDark } = useTheme();
  const dialog = useDialog();
  const { activeGroups, loading: groupsLoading } = useUserGroups();

  const [recurringItems, setRecurringItems] = useState<RecurringExpenseData[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showGroupPicker, setShowGroupPicker] = useState(false);

  // Edit modal state
  const [editingItem, setEditingItem] = useState<RecurringExpenseData | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editFrequency, setEditFrequency] = useState<'weekly' | 'monthly' | 'yearly'>('monthly');
  const [editNotes, setEditNotes] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const groupMap = useMemo(() => {
    const map = new Map<string, GroupData>();
    activeGroups.forEach((g) => {
      if (g.groupId) map.set(g.groupId, g);
    });
    return map;
  }, [activeGroups]);

  const activeGroupIds = useMemo(
    () => activeGroups.map((g) => g.groupId).filter((id): id is string => Boolean(id)),
    [activeGroups]
  );

  useEffect(() => {
    if (groupsLoading) return;

    if (activeGroupIds.length === 0) {
      setRecurringItems([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    const unsub = subscribeToRecurringExpenses(activeGroupIds, (items) => {
      setRecurringItems(items);
      setLoading(false);
    });
    return () => unsub();
  }, [activeGroupIds, groupsLoading]);

  const handleCreateNewPress = () => {
    if (activeGroups.length === 0) {
      dialog.showConfirm(
        'No Active Groups',
        'Create a group first so you can schedule recurring shared expenses with members.',
        () => navigation.navigate('CreateGroup'),
        { confirmText: 'Create Group', cancelText: 'Cancel' }
      );
      return;
    }

    if (activeGroups.length === 1) {
      const onlyGroup = activeGroups[0];
      navigation.navigate('AddExpense', {
        groupId: onlyGroup.groupId,
        groupName: onlyGroup.name || 'Group',
        initialRecurring: true,
      });
      return;
    }

    setShowGroupPicker(true);
  };

  const handleOpenEdit = (item: RecurringExpenseData) => {
    setEditingItem(item);
    setEditTitle(item.title || '');
    setEditAmount(String(item.amount ?? ''));
    setEditFrequency(item.frequency || 'monthly');
    setEditNotes(item.notes || '');
  };

  const handleSaveEdit = async () => {
    if (!editingItem?.recurringExpenseId || savingEdit) return;
    const trimmedTitle = editTitle.trim();
    const parsedAmount = parseFloat(editAmount);

    if (!trimmedTitle) {
      dialog.showWarning('Required', 'Please enter an expense title.');
      return;
    }
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      dialog.showWarning('Invalid Amount', 'Please enter a valid positive amount.');
      return;
    }

    setSavingEdit(true);
    try {
      await updateRecurringExpenseInFirestore(editingItem.recurringExpenseId, {
        title: trimmedTitle,
        amount: Math.round(parsedAmount * 100) / 100,
        frequency: editFrequency,
        notes: editNotes.trim(),
      });
      setEditingItem(null);
    } catch (err: any) {
      dialog.showError('Update Failed', err?.message || 'Could not update recurring expense.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleActive = async (item: RecurringExpenseData) => {
    const id = item.recurringExpenseId;
    if (!id || busyId === id) return;

    setBusyId(id);
    try {
      await updateRecurringExpenseInFirestore(id, { active: !item.active });
    } catch (err: any) {
      dialog.showError('Update Failed', err?.message || 'Could not update recurring status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeletePress = (item: RecurringExpenseData) => {
    const id = item.recurringExpenseId;
    if (!id || busyId === id) return;

    dialog.showConfirm(
      'Delete Recurring Expense?',
      `Stop "${item.title}" from repeating in the future? Previously added expenses in your group will not be deleted.`,
      async () => {
        setBusyId(id);
        try {
          await deleteRecurringExpenseInFirestore(id);
        } catch (err: any) {
          dialog.showError('Delete Failed', err?.message || 'Could not delete recurring expense.');
        } finally {
          setBusyId(null);
        }
      },
      { confirmText: 'Delete', cancelText: 'Cancel', destructive: true }
    );
  };

  const activeCount = useMemo(
    () => recurringItems.filter((item) => item.active).length,
    [recurringItems]
  );

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <RNStatusBar backgroundColor={colors.background} barStyle={isDark ? 'light-content' : 'dark-content'} translucent />

      <View style={styles.topBar}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn} accessibilityLabel="Go back">
          <MaterialIcons name="arrow-back" size={24} color={colors.onBackground} />
        </TouchableOpacity>
        <Text style={[styles.topBarTitle, { color: colors.onBackground }]}>Recurring Expenses</Text>
        {recurringItems.length > 0 ? (
          <TouchableOpacity
            onPress={handleCreateNewPress}
            style={[styles.headerAddPill, { backgroundColor: colors.primary + '16' }]}
            activeOpacity={0.75}
            accessibilityLabel="Add recurring expense"
          >
            <MaterialIcons name="add" size={18} color={colors.primary} />
            <Text style={[styles.headerAddText, { color: colors.primary }]}>New</Text>
          </TouchableOpacity>
        ) : (
          <View style={styles.backBtn} />
        )}
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={[styles.bannerCard, { backgroundColor: colors.primaryFixed }]}>
          <View style={[styles.bannerIconBox, { backgroundColor: colors.surfaceContainerLowest }]}>
            <MaterialIcons name="autorenew" size={24} color={colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.bannerTitle, { color: colors.onPrimaryFixed }]}>
              Auto-Split Scheduled Bills
            </Text>
            <Text style={[styles.bannerSub, { color: colors.onPrimaryFixedVariant }]}>
              Expenses marked recurring in any group appear here so you can pause, edit, or delete them anytime.
            </Text>
          </View>
        </View>

        <View style={styles.headerRow}>
          <Text style={[styles.sectionHeader, { color: colors.onBackground }]}>
            Scheduled ({activeCount} active{recurringItems.length > activeCount ? `, ${recurringItems.length - activeCount} paused` : ''})
          </Text>
        </View>

        {groupsLoading || loading ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text style={[styles.loadingText, { color: colors.onSurfaceVariant }]}>
              Loading recurring expenses...
            </Text>
          </View>
        ) : recurringItems.length === 0 ? (
          <View style={[styles.emptyCard, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}>
            <View style={[styles.emptyIconCircle, { backgroundColor: colors.primary + '16' }]}>
              <MaterialIcons name="event-repeat" size={32} color={colors.primary} />
            </View>
            <Text style={[styles.emptyTitle, { color: colors.onSurface }]}>
              No recurring expenses yet
            </Text>
            <Text style={[styles.emptySub, { color: colors.onSurfaceVariant }]}>
              Toggle "Make this a recurring expense" when adding a group expense—or tap below to schedule rent, Wi-Fi, or subscriptions now.
            </Text>
            <TouchableOpacity
              style={[styles.addBtn, { backgroundColor: colors.primary }]}
              onPress={handleCreateNewPress}
              activeOpacity={0.85}
            >
              <Text style={[styles.addBtnText, { color: colors.onPrimary }]}>+ Add Recurring Expense</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            {recurringItems.map((item) => {
              const id = item.recurringExpenseId || '';
              const groupName = groupMap.get(item.groupId)?.name || 'Shared Group';
              const participantCount = item.splitBetween?.length || Object.keys(item.splitDetails || {}).length || 0;
              const isBusy = busyId === id;

              return (
                <View
                  key={id}
                  style={[
                    styles.recurringCard,
                    {
                      backgroundColor: colors.surfaceContainerLowest,
                      borderColor: item.active ? colors.divider : colors.outlineVariant,
                      opacity: item.active ? 1 : 0.78,
                    },
                  ]}
                >
                  <View style={styles.cardHeader}>
                    <View style={[styles.categoryIcon, { backgroundColor: colors.surfaceContainerLow }]}>
                      <MaterialIcons name="event-repeat" size={22} color={item.active ? colors.primary : colors.outline} />
                    </View>

                    <View style={{ flex: 1 }}>
                      <View style={styles.titleLine}>
                        <Text style={[styles.itemTitle, { color: colors.onSurface }]} numberOfLines={1}>
                          {item.title}
                        </Text>
                        {!item.active && (
                          <View style={[styles.pausedBadge, { backgroundColor: colors.surfaceContainerHigh }]}>
                            <Text style={[styles.pausedBadgeText, { color: colors.onSurfaceVariant }]}>Paused</Text>
                          </View>
                        )}
                      </View>
                      <Text style={[styles.itemMeta, { color: colors.onSurfaceVariant }]} numberOfLines={1}>
                        {getFrequencyLabel(item.frequency)} • Next: {formatScheduleDate(item.nextRun)}
                        {item.endDate ? ` • Ends: ${formatScheduleDate(item.endDate)}` : ''}
                      </Text>
                    </View>

                    <Text style={[styles.itemAmount, { color: item.active ? colors.primary : colors.onSurfaceVariant }]}>
                      {formatCurrency(item.amount)}
                    </Text>
                  </View>

                  <View style={[styles.cardFooter, { borderTopColor: colors.divider }]}>
                    <View style={{ flex: 1, marginRight: Spacing.sm }}>
                      <Text style={[styles.footerText, { color: colors.onSurfaceVariant }]} numberOfLines={1}>
                        Group: <Text style={{ color: colors.onSurface, fontWeight: '600' }}>{groupName}</Text>
                        {participantCount > 0 ? ` (${participantCount})` : ''}
                      </Text>
                    </View>

                    <View style={styles.actionsRow}>
                      <TouchableOpacity
                        style={[styles.iconActionBtn, { backgroundColor: colors.surfaceContainerLow }]}
                        onPress={() => handleOpenEdit(item)}
                        disabled={isBusy}
                        accessibilityLabel={`Edit ${item.title}`}
                      >
                        <MaterialIcons name="edit" size={18} color={colors.primary} />
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[styles.iconActionBtn, { backgroundColor: colors.error + '14' }]}
                        onPress={() => handleDeletePress(item)}
                        disabled={isBusy}
                        accessibilityLabel={`Delete ${item.title}`}
                      >
                        {isBusy ? (
                          <ActivityIndicator size="small" color={colors.error} />
                        ) : (
                          <MaterialIcons name="delete-outline" size={18} color={colors.error} />
                        )}
                      </TouchableOpacity>

                      <Switch
                        value={item.active}
                        onValueChange={() => handleToggleActive(item)}
                        disabled={isBusy}
                        trackColor={{ false: colors.surfaceContainerHigh, true: colors.primaryContainer }}
                        thumbColor={item.active ? colors.primary : colors.outline}
                      />
                    </View>
                  </View>
                </View>
              );
            })}
          </>
        )}
      </ScrollView>

      {/* Edit Recurring Expense Modal */}
      <Modal
        visible={Boolean(editingItem)}
        transparent
        animationType="fade"
        onRequestClose={() => !savingEdit && setEditingItem(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}>
            <Text style={[styles.modalTitle, { color: colors.onSurface }]}>Edit Recurring Expense</Text>

            <Text style={[styles.inputLabel, { color: colors.onSurfaceVariant }]}>Title</Text>
            <TextInput
              style={[styles.modalInput, { backgroundColor: colors.surfaceContainerLow, borderColor: colors.outlineVariant, color: colors.onSurface }]}
              placeholder="Expense title"
              placeholderTextColor={colors.outline}
              value={editTitle}
              onChangeText={setEditTitle}
            />

            <Text style={[styles.inputLabel, { color: colors.onSurfaceVariant }]}>Amount (₹)</Text>
            <TextInput
              style={[styles.modalInput, { backgroundColor: colors.surfaceContainerLow, borderColor: colors.outlineVariant, color: colors.onSurface }]}
              placeholder="0"
              placeholderTextColor={colors.outline}
              keyboardType="decimal-pad"
              value={editAmount}
              onChangeText={setEditAmount}
            />

            <Text style={[styles.inputLabel, { color: colors.onSurfaceVariant }]}>Repeat Frequency</Text>
            <View style={styles.freqRow}>
              {FREQUENCIES.map((freq) => {
                const isSelected = editFrequency === freq.id;
                return (
                  <TouchableOpacity
                    key={freq.id}
                    style={[
                      styles.freqChip,
                      {
                        borderColor: isSelected ? colors.primary : colors.outlineVariant,
                        backgroundColor: isSelected ? colors.primary : colors.surfaceContainerLow,
                      },
                    ]}
                    onPress={() => setEditFrequency(freq.id)}
                    activeOpacity={0.75}
                  >
                    <Text
                      style={[
                        styles.freqChipText,
                        { color: isSelected ? colors.onPrimary : colors.onSurface },
                      ]}
                    >
                      {freq.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={[styles.inputLabel, { color: colors.onSurfaceVariant }]}>Notes (optional)</Text>
            <TextInput
              style={[styles.modalInput, { backgroundColor: colors.surfaceContainerLow, borderColor: colors.outlineVariant, color: colors.onSurface }]}
              placeholder="Add a note"
              placeholderTextColor={colors.outline}
              value={editNotes}
              onChangeText={setEditNotes}
            />

            <View style={styles.modalActionRow}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setEditingItem(null)}
                disabled={savingEdit}
              >
                <Text style={[styles.modalCancelText, { color: colors.onSurfaceVariant }]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalSaveBtn, { backgroundColor: colors.primary }]}
                onPress={handleSaveEdit}
                disabled={savingEdit}
              >
                {savingEdit ? (
                  <ActivityIndicator size="small" color={colors.onPrimary} />
                ) : (
                  <Text style={[styles.modalSaveText, { color: colors.onPrimary }]}>Save</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Choose Group Sheet for Scheduling New Recurring Expense */}
      <M3BottomSheet
        visible={showGroupPicker}
        onDismiss={() => setShowGroupPicker(false)}
        title="Schedule Recurring Expense"
      >
        <View style={styles.sheetContent}>
          <Text style={[styles.sheetSubtitle, { color: colors.onSurfaceVariant }]}>
            Choose a group for this recurring expense
          </Text>
          {activeGroups.map((group) => (
            <TouchableOpacity
              key={group.groupId}
              style={[
                styles.sheetItem,
                {
                  backgroundColor: colors.surfaceContainerLow,
                  borderColor: colors.divider,
                },
              ]}
              onPress={() => {
                setShowGroupPicker(false);
                navigation.navigate('AddExpense', {
                  groupId: group.groupId,
                  groupName: group.name || 'Group',
                  initialRecurring: true,
                });
              }}
              activeOpacity={0.75}
            >
              <SmartImage
                uri={group.photoUrl}
                thumbnailUri={group.photoThumbnailUrl}
                name={group.name || 'G'}
                size={36}
                fallbackIcon="groups"
              />
              <View style={{ flex: 1 }}>
                <Text style={[styles.sheetGroupName, { color: colors.onSurface }]} numberOfLines={1}>
                  {group.name || 'Unnamed Group'}
                </Text>
                <Text style={[styles.sheetGroupMeta, { color: colors.onSurfaceVariant }]}>
                  {group.memberIds?.length || 1} members
                </Text>
              </View>
              <MaterialIcons name="chevron-right" size={22} color={colors.outlineVariant} />
            </TouchableOpacity>
          ))}
        </View>
      </M3BottomSheet>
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
    paddingTop: Spacing.md,
    paddingBottom: Spacing.sm,
  },
  backBtn: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  headerAddPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: BorderRadius.full,
  },
  headerAddText: { fontSize: 13, fontWeight: '700' },
  topBarTitle: { ...Typography.titleMd, fontWeight: '600' },
  scroll: { paddingHorizontal: Spacing.containerMargin, paddingBottom: Spacing.xxl, gap: Spacing.md },
  bannerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: BorderRadius.lg,
    padding: Spacing.md,
    gap: Spacing.md,
  },
  bannerIconBox: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerTitle: { ...Typography.titleSm, fontWeight: '600' },
  bannerSub: { ...Typography.bodyMd, fontSize: 12, marginTop: 2, lineHeight: 17 },
  headerRow: { flexDirection: 'row', justifyContent: 'flex-start', alignItems: 'center', marginTop: Spacing.xs },
  sectionHeader: { ...Typography.titleMd, fontWeight: '600' },
  loadingWrap: { paddingVertical: 48, alignItems: 'center', gap: Spacing.sm },
  loadingText: { ...Typography.bodySm },
  emptyCard: {
    borderRadius: BorderRadius.xl,
    padding: Spacing.xl,
    borderWidth: 1,
    alignItems: 'center',
    gap: Spacing.sm,
    ...Shadows.card,
  },
  emptyIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.xs,
  },
  emptyTitle: { ...Typography.titleMd, fontWeight: '700', textAlign: 'center' },
  emptySub: { ...Typography.bodyMd, fontSize: 13, textAlign: 'center', lineHeight: 19 },
  recurringCard: {
    borderRadius: BorderRadius.lg,
    padding: Spacing.md,
    borderWidth: 1,
    ...Shadows.card,
    gap: Spacing.sm,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  categoryIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  itemTitle: { ...Typography.titleSm, fontWeight: '600', flexShrink: 1 },
  pausedBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10 },
  pausedBadgeText: { fontSize: 10, fontWeight: '700' },
  itemMeta: { ...Typography.labelMd, marginTop: 2 },
  itemAmount: { ...Typography.titleMd, fontWeight: '700' },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    paddingTop: Spacing.xs + 2,
  },
  footerText: { ...Typography.labelMd },
  actionsRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  iconActionBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addBtn: {
    width: '100%',
    borderRadius: BorderRadius.md,
    paddingVertical: 14,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: Spacing.xs,
    ...Shadows.button,
  },
  addBtnText: { ...Typography.titleMd, fontWeight: '600' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 380,
    borderRadius: BorderRadius.xl,
    padding: 20,
    borderWidth: 1,
    gap: 8,
    ...Shadows.dialog,
  },
  modalTitle: { ...Typography.titleLg, fontWeight: '700', marginBottom: 4 },
  inputLabel: { fontSize: 12, fontWeight: '600', marginTop: 4 },
  modalInput: {
    borderRadius: BorderRadius.md,
    paddingHorizontal: 14,
    paddingVertical: 10,
    ...Typography.bodyMd,
    borderWidth: 1,
  },
  freqRow: { flexDirection: 'row', gap: 8, marginVertical: 2 },
  freqChip: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    alignItems: 'center',
  },
  freqChipText: { fontSize: 12, fontWeight: '600' },
  modalActionRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: 12, marginTop: 10 },
  modalCancelBtn: { paddingVertical: 10, paddingHorizontal: 16 },
  modalCancelText: { ...Typography.titleSm },
  modalSaveBtn: { paddingVertical: 10, paddingHorizontal: 22, borderRadius: BorderRadius.md, minWidth: 80, alignItems: 'center' },
  modalSaveText: { ...Typography.titleSm, fontWeight: '700' },
  sheetContent: { gap: Spacing.xs + 2, paddingBottom: Spacing.md },
  sheetSubtitle: { ...Typography.bodySm, marginBottom: 4 },
  sheetItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.sm,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
  },
  sheetGroupName: { fontSize: 14, fontWeight: '600' },
  sheetGroupMeta: { fontSize: 12, marginTop: 1 },
});
