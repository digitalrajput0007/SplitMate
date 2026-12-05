import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { SettlementData } from '../services/firestoreService';
import { formatCurrency } from '../services/currencyService';
import { formatFirestoreDateTime, parseFirestoreDate } from '../utils/dateUtils';
import { Spacing, BorderRadius, Typography, Shadows } from '../theme';
import { useTheme } from '../context/ThemeContext';

interface SettlementHistoryListProps {
  settlements: SettlementData[];
  currentUid: string;
  memberNames?: Record<string, string>;
  groupNames?: Record<string, string>;
  showGroupName?: boolean;
}

export function SettlementHistoryList({
  settlements,
  currentUid,
  memberNames = {},
  groupNames = {},
  showGroupName = false,
}: SettlementHistoryListProps) {
  const { colors } = useTheme();
  const [expanded, setExpanded] = useState(false);

  const completedHistory = useMemo(() => {
    return settlements
      .filter((s) => s.status === 'completed' || !s.status)
      .sort((a, b) => {
        const tA = parseFirestoreDate(a.confirmedAt || a.createdAt).getTime();
        const tB = parseFirestoreDate(b.confirmedAt || b.createdAt).getTime();
        return tB - tA;
      });
  }, [settlements]);

  if (completedHistory.length === 0) return null;

  const visibleItems = expanded ? completedHistory : completedHistory.slice(0, 4);

  return (
    <View style={styles.section}>
      <View style={styles.headerRow}>
        <Text style={[styles.sectionTitle, { color: colors.onBackground }]}>
          Settlement History ({completedHistory.length})
        </Text>
        {completedHistory.length > 4 && (
          <TouchableOpacity onPress={() => setExpanded((e) => !e)}>
            <Text style={[styles.toggleText, { color: colors.primary }]}>
              {expanded ? 'Show Less' : 'View All'}
            </Text>
          </TouchableOpacity>
        )}
      </View>

      <View style={[styles.listCard, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}>
        {visibleItems.map((s, idx) => {
          const isMeFrom = s.fromUserId === currentUid;
          const isMeTo = s.toUserId === currentUid;

          const fromName = isMeFrom
            ? 'You'
            : memberNames[s.fromUserId] || s.fromName || 'Member';
          const toName = isMeTo
            ? 'you'
            : memberNames[s.toUserId] || s.toName || 'Member';

          const dateStr = formatFirestoreDateTime(s.confirmedAt || s.createdAt);
          const groupLabel = showGroupName
            ? s.groupName || groupNames[s.groupId] || ''
            : '';

          return (
            <View
              key={s.settlementId || `${s.groupId}_${s.fromUserId}_${s.toUserId}_${idx}`}
              style={[
                styles.row,
                idx !== visibleItems.length - 1 && { borderBottomWidth: 1, borderBottomColor: colors.divider },
              ]}
            >
              <View style={[styles.iconCircle, { backgroundColor: colors.positiveContainer }]}>
                <Ionicons name="checkmark-done" size={16} color={colors.positiveText} />
              </View>

              <View style={styles.infoCol}>
                <Text style={[styles.titleText, { color: colors.onSurface }]} numberOfLines={1}>
                  <Text style={{ fontWeight: '700' }}>{fromName}</Text> paid{' '}
                  <Text style={{ fontWeight: '700' }}>{toName}</Text>
                </Text>
                <Text style={[styles.subText, { color: colors.onSurfaceVariant }]} numberOfLines={1}>
                  {dateStr}
                  {groupLabel ? ` • ${groupLabel}` : ''}
                </Text>
                {!!s.notes && (
                  <Text style={[styles.noteText, { color: colors.primary }]} numberOfLines={1}>
                    {s.notes}
                  </Text>
                )}
              </View>

              <View style={styles.amountCol}>
                <Text style={[styles.amountText, { color: colors.positive }]}>
                  {formatCurrency(s.amount)}
                </Text>
                <Text style={[styles.settledTag, { color: colors.onSurfaceVariant }]}>Settled</Text>
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: Spacing.sm,
    marginTop: Spacing.xs,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionTitle: {
    ...Typography.titleMd,
    fontWeight: '700',
    fontSize: 15,
  },
  toggleText: {
    ...Typography.labelMd,
    fontWeight: '700',
  },
  listCard: {
    borderRadius: BorderRadius.xl,
    borderWidth: 1,
    overflow: 'hidden',
    ...Shadows.card,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: 12,
    gap: Spacing.sm,
  },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoCol: {
    flex: 1,
    gap: 1,
  },
  titleText: {
    ...Typography.bodyMd,
    fontSize: 13.5,
  },
  subText: {
    ...Typography.bodySm,
    fontSize: 11,
  },
  noteText: {
    ...Typography.bodySm,
    fontSize: 11,
    fontWeight: '500',
    marginTop: 1,
  },
  amountCol: {
    alignItems: 'flex-end',
  },
  amountText: {
    ...Typography.titleSm,
    fontWeight: '700',
  },
  settledTag: {
    fontSize: 10,
    fontWeight: '600',
  },
});
