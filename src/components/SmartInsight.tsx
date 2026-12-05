import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Typography, Spacing, BorderRadius, Shadows } from '../theme';
import { useTheme } from '../context/ThemeContext';
import { MonthlyInsights, ExpenseData, SettlementData } from '../services/firestoreService';
import { formatCurrency } from '../services/currencyService';
import { M3Skeleton } from './M3Skeleton';

export interface SmartInsightProps {
  insights: MonthlyInsights;
  loading?: boolean;
  hideAmounts?: boolean;
  expenses?: ExpenseData[];
  settlements?: SettlementData[];
  onPress?: () => void;
}

export function SmartInsight({ insights, loading = false, hideAmounts = false, onPress }: SmartInsightProps) {
  const { colors } = useTheme();

  const currentMonthName = new Date().toLocaleString('default', { month: 'long' });
  const hasSpending = (insights?.totalPaid || 0) > 0;
  const hasReceived = (insights?.totalReceived || 0) > 0;
  const largest = insights?.largestExpense;
  const hasLargest = !!(largest && largest.amount > 0 && largest.title && largest.title !== 'None');

  const displayAmt = (amt: number) => (hideAmounts ? '₹ •••••' : formatCurrency(amt));

  // Generate dynamic contextual insight text
  let insightText = `No shared expenses recorded for ${currentMonthName} yet.`;
  if (hasLargest) {
    insightText = `Largest spend: "${largest.title}" (${displayAmt(largest.amount)})`;
  } else if (hasSpending && hasReceived) {
    insightText = `You've paid ${displayAmt(insights.totalPaid)} and recovered ${displayAmt(insights.totalReceived)} this month.`;
  } else if (hasSpending) {
    insightText = `You've contributed ${displayAmt(insights.totalPaid)} across your groups this month.`;
  } else if (hasReceived) {
    insightText = `You've received ${displayAmt(insights.totalReceived)} in settlements this month.`;
  }

  const activeGroupsLabel = insights?.activeGroupsCount
    ? `${insights.activeGroupsCount} active group${insights.activeGroupsCount !== 1 ? 's' : ''}`
    : 'No active groups';

  return (
    <TouchableOpacity
      style={[
        styles.card,
        {
          backgroundColor: colors.surfaceContainerLowest,
          borderColor: colors.divider,
        },
      ]}
      onPress={onPress}
      activeOpacity={onPress ? 0.75 : 1}
      accessibilityRole="button"
      accessibilityLabel={`${currentMonthName} spending pulse`}
    >
      {/* Header Row */}
      <View style={styles.headerRow}>
        <View style={styles.titleContainer}>
          <View style={[styles.iconCircle, { backgroundColor: colors.primaryFixed }]}>
            <MaterialIcons name="insights" size={18} color={colors.primary} />
          </View>
          <Text style={[styles.headerTitle, { color: colors.onSurface }]}>
            {currentMonthName} Spending Pulse
          </Text>
        </View>

        {onPress && (
          <View style={styles.actionLink}>
            <Text style={[styles.actionText, { color: colors.primary }]}>Analytics</Text>
            <Ionicons name="chevron-forward" size={14} color={colors.primary} />
          </View>
        )}
      </View>

      {/* Metrics Row */}
      <View style={styles.metricsRow}>
        {/* Paid / Outflow Metric */}
        <View style={styles.metricCol}>
          <Text style={[styles.metricLabel, { color: colors.onSurfaceVariant }]}>YOU PAID</Text>
          {loading ? (
            <>
              <M3Skeleton width={88} height={22} style={{ marginVertical: 2 }} />
              <M3Skeleton width={76} height={12} />
            </>
          ) : (
            <>
              <Text style={[styles.metricValue, { color: colors.onSurface }]} numberOfLines={1} adjustsFontSizeToFit>
                {hideAmounts ? '₹ •••••' : formatCurrency(insights?.totalPaid || 0)}
              </Text>
              <Text style={[styles.metricSub, { color: colors.onSurfaceVariant }]} numberOfLines={1}>
                {activeGroupsLabel}
              </Text>
            </>
          )}
        </View>

        {/* Divider */}
        <View style={[styles.metricDivider, { backgroundColor: colors.divider }]} />

        {/* Received / Recovered Metric */}
        <View style={styles.metricCol}>
          <Text style={[styles.metricLabel, { color: colors.onSurfaceVariant }]}>SETTLED / RECEIVED</Text>
          {loading ? (
            <>
              <M3Skeleton width={88} height={22} style={{ marginVertical: 2 }} />
              <M3Skeleton width={64} height={12} />
            </>
          ) : (
            <>
              <Text
                style={[
                  styles.metricValue,
                  { color: hasReceived ? colors.positive : colors.onSurface },
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                {hideAmounts ? '₹ •••••' : formatCurrency(insights?.totalReceived || 0)}
              </Text>
              <Text style={[styles.metricSub, { color: colors.onSurfaceVariant }]} numberOfLines={1}>
                {hasReceived ? 'Recovered' : 'No repayments yet'}
              </Text>
            </>
          )}
        </View>
      </View>

      {/* Highlight Insight Pill */}
      <View
        style={[
          styles.insightPill,
          {
            backgroundColor: colors.surfaceContainerLow,
            borderColor: colors.divider,
          },
        ]}
      >
        <MaterialIcons name="lightbulb" size={16} color={colors.primary} style={{ marginTop: 1 }} />
        {loading ? (
          <M3Skeleton width="82%" height={14} style={{ marginVertical: 1 }} />
        ) : (
          <Text style={[styles.insightPillText, { color: colors.onSurface }]} numberOfLines={2}>
            {insightText}
          </Text>
        )}
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: BorderRadius.xl,
    padding: Spacing.md,
    borderWidth: 1,
    gap: Spacing.sm + 2,
    ...Shadows.card,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  titleContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: {
    ...Typography.titleSm,
    fontWeight: '700',
    fontSize: 14,
  },
  actionLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  actionText: {
    ...Typography.labelMd,
    fontSize: 12,
    fontWeight: '600',
  },
  metricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 2,
  },
  metricCol: {
    flex: 1,
    gap: 2,
  },
  metricDivider: {
    width: 1,
    height: '80%',
    marginHorizontal: Spacing.sm,
  },
  metricLabel: {
    ...Typography.labelMd,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  metricValue: {
    ...Typography.titleLg,
    fontSize: 20,
    fontWeight: '800',
    lineHeight: 24,
  },
  metricSub: {
    ...Typography.bodySm,
    fontSize: 11,
  },
  insightPill: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingHorizontal: Spacing.sm + 2,
    paddingVertical: Spacing.xs + 3,
    borderRadius: BorderRadius.md,
    borderWidth: 0.5,
  },
  insightPillText: {
    ...Typography.bodySm,
    fontSize: 11.5,
    lineHeight: 16,
    flex: 1,
  },
});
