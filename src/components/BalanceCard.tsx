import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import Ionicons from '@expo/vector-icons/Ionicons';
import Svg, { Circle, Defs, RadialGradient as SVGRadialGradient, Stop } from 'react-native-svg';
import { Typography, Spacing, BorderRadius, Shadows } from '../theme';
import { formatCurrency } from '../services/currencyService';

interface BalanceCardProps {
  totalBalance: number;
  youAreOwed: number;
  youOwe: number;
  loading?: boolean;
  hideBalance?: boolean;
  onToggleHideBalance?: () => void;
  onSettlePress?: () => void;
  onAddExpensePress?: () => void;
  onWalletPress?: () => void;
  onOwedPress?: () => void;
  onOwePress?: () => void;
}

export function BalanceCard({
  totalBalance,
  youAreOwed,
  youOwe,
  loading = false,
  hideBalance = false,
  onToggleHideBalance,
  onSettlePress,
  onAddExpensePress,
  onWalletPress,
  onOwedPress,
  onOwePress,
}: BalanceCardProps) {
  const isPositive = totalBalance > 0.01;
  const isNegative = totalBalance < -0.01;
  const hasAnyUnsettled = youAreOwed > 0.01 || youOwe > 0.01 || Math.abs(totalBalance) > 0.01;

  const maskText = (formatted: string) => (hideBalance ? '₹ •••••' : formatted);

  const OwedWrapper: any = onOwedPress ? TouchableOpacity : View;
  const OweWrapper: any = onOwePress ? TouchableOpacity : View;

  return (
    <LinearGradient
      colors={['#075985', '#0284C7', '#0369A1']}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={styles.card}
    >
      {/* Background ambient radial circles */}
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Svg height="100%" width="100%">
          <Defs>
            <SVGRadialGradient id="skyGrad1" cx="80%" cy="20%" rx="60%" ry="60%">
              <Stop offset="0%" stopColor="#38BDF8" stopOpacity="0.45" />
              <Stop offset="100%" stopColor="#0284C7" stopOpacity="0" />
            </SVGRadialGradient>
            <SVGRadialGradient id="skyGrad2" cx="20%" cy="90%" rx="60%" ry="60%">
              <Stop offset="0%" stopColor="#BAE6FD" stopOpacity="0.25" />
              <Stop offset="100%" stopColor="#0369A1" stopOpacity="0" />
            </SVGRadialGradient>
          </Defs>
          <Circle cx="85%" cy="20%" r="130" fill="url(#skyGrad1)" />
          <Circle cx="15%" cy="85%" r="120" fill="url(#skyGrad2)" />
        </Svg>
      </View>

      {/* Header Row */}
      <View style={styles.headerRow}>
        <View style={styles.badgeRow}>
          <MaterialIcons name="account-balance-wallet" size={15} color="#BAE6FD" />
          <Text style={styles.badgeText}>TOTAL NET BALANCE</Text>
        </View>

        <View style={styles.headerActions}>
          {onToggleHideBalance ? (
            <TouchableOpacity
              style={styles.iconPillBtn}
              onPress={onToggleHideBalance}
              activeOpacity={0.75}
              accessibilityLabel={hideBalance ? 'Show balance amounts' : 'Hide balance amounts'}
            >
              <Ionicons
                name={hideBalance ? 'eye-off-outline' : 'eye-outline'}
                size={16}
                color="#E0F2FE"
              />
            </TouchableOpacity>
          ) : null}

          {onWalletPress ? (
            <TouchableOpacity
              style={styles.walletPillBtn}
              onPress={onWalletPress}
              activeOpacity={0.75}
              accessibilityLabel="Manage UPI & Payment Methods"
            >
              <Ionicons name="card-outline" size={15} color="#E0F2FE" />
              <Text style={styles.walletPillText}>UPI</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {/* Primary Amount Display */}
      <View style={styles.amountContainer}>
        {loading ? (
          <View style={styles.skeletonMain} />
        ) : (
          <Text style={styles.amountValue}>
            {hideBalance
              ? '₹ •••••'
              : Math.abs(totalBalance) <= 0.01
              ? formatCurrency(0)
              : totalBalance > 0
              ? `+${formatCurrency(totalBalance)}`
              : `-${formatCurrency(Math.abs(totalBalance))}`}
          </Text>
        )}
      </View>

      {loading ? (
        <View style={styles.skeletonSub} />
      ) : (
        <Text style={styles.statusDescription}>
          {isPositive
            ? 'Overall you are owed money'
            : isNegative
            ? 'Overall you owe money'
            : 'All settled up! No debts pending'}
        </Text>
      )}

      {/* Breakdown Row (Tappable) */}
      <View style={styles.breakdownRow}>
        <OwedWrapper
          style={styles.breakdownPill}
          onPress={onOwedPress}
          activeOpacity={0.75}
        >
          <View style={[styles.dotIndicator, { backgroundColor: '#4ADE80' }]} />
          <View style={{ flex: 1 }}>
            <Text style={styles.breakdownLabel}>You are owed</Text>
            {loading ? (
              <View style={styles.skeletonBreakdown} />
            ) : (
              <Text style={styles.breakdownPositive} numberOfLines={1} adjustsFontSizeToFit>
                {maskText(formatCurrency(youAreOwed))}
              </Text>
            )}
          </View>
        </OwedWrapper>

        <View style={styles.dividerVertical} />

        <OweWrapper
          style={styles.breakdownPill}
          onPress={onOwePress}
          activeOpacity={0.75}
        >
          <View style={[styles.dotIndicator, { backgroundColor: '#F87171' }]} />
          <View style={{ flex: 1 }}>
            <Text style={styles.breakdownLabel}>You owe</Text>
            {loading ? (
              <View style={styles.skeletonBreakdown} />
            ) : (
              <Text style={styles.breakdownNegative} numberOfLines={1} adjustsFontSizeToFit>
                {maskText(formatCurrency(youOwe))}
              </Text>
            )}
          </View>
        </OweWrapper>
      </View>

      {/* Context-Aware Primary CTA */}
      {hasAnyUnsettled && onSettlePress ? (
        <TouchableOpacity
          style={styles.settleBtn}
          onPress={onSettlePress}
          activeOpacity={0.85}
        >
          <Ionicons name="swap-horizontal" size={18} color="#0369A1" />
          <Text style={styles.settleBtnText}>
            {youOwe > 0.01 ? `Settle Up (${maskText(formatCurrency(youOwe))})` : 'Settlement Center'}
          </Text>
        </TouchableOpacity>
      ) : onAddExpensePress ? (
        <TouchableOpacity
          style={styles.settleBtn}
          onPress={onAddExpensePress}
          activeOpacity={0.85}
        >
          <MaterialIcons name="add-circle-outline" size={18} color="#0369A1" />
          <Text style={styles.settleBtnText}>Split New Expense</Text>
        </TouchableOpacity>
      ) : onSettlePress ? (
        <TouchableOpacity
          style={styles.settleBtn}
          onPress={onSettlePress}
          activeOpacity={0.85}
        >
          <Ionicons name="swap-horizontal" size={18} color="#0369A1" />
          <Text style={styles.settleBtnText}>Settlement Center</Text>
        </TouchableOpacity>
      ) : null}
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: BorderRadius.xl,
    padding: Spacing.lg - 2,
    overflow: 'hidden',
    position: 'relative',
    ...Shadows.cardElevated,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: Spacing.xs,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: BorderRadius.full,
  },
  badgeText: {
    color: '#E0F2FE',
    fontSize: 10.5,
    fontFamily: Typography.fontFamilySemiBold,
    letterSpacing: 0.8,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconPillBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  walletPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  walletPillText: {
    color: '#E0F2FE',
    fontSize: 11,
    fontFamily: Typography.fontFamilySemiBold,
    letterSpacing: 0.4,
  },
  amountContainer: {
    flexDirection: 'row',
    alignItems: 'baseline',
    marginTop: 4,
  },
  amountValue: {
    fontSize: 34,
    color: '#FFFFFF',
    fontFamily: Typography.fontFamilyBold,
    letterSpacing: -0.6,
  },
  statusDescription: {
    color: '#BAE6FD',
    fontSize: 13,
    fontFamily: Typography.fontFamilyMedium,
    marginTop: 2,
    marginBottom: Spacing.md - 2,
  },
  breakdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(15, 23, 42, 0.25)',
    borderRadius: BorderRadius.md,
    padding: Spacing.sm,
    justifyContent: 'space-between',
  },
  breakdownPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 6,
  },
  dotIndicator: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  breakdownLabel: {
    color: '#BAE6FD',
    fontSize: 11,
    fontFamily: Typography.fontFamily,
  },
  breakdownPositive: {
    color: '#FFFFFF',
    fontSize: 14,
    fontFamily: Typography.fontFamilyBold,
  },
  breakdownNegative: {
    color: '#FFFFFF',
    fontSize: 14,
    fontFamily: Typography.fontFamilyBold,
  },
  dividerVertical: {
    width: 1,
    height: 28,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    marginHorizontal: 4,
  },
  settleBtn: {
    marginTop: Spacing.md - 2,
    backgroundColor: '#F0F9FF',
    borderRadius: BorderRadius.md,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  settleBtnText: {
    color: '#0369A1',
    fontFamily: Typography.fontFamilyBold,
    fontSize: 14,
  },
  skeletonMain: {
    width: 150,
    height: 36,
    borderRadius: BorderRadius.md,
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    marginVertical: 3,
  },
  skeletonSub: {
    width: 190,
    height: 15,
    borderRadius: BorderRadius.sm,
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    marginTop: 4,
    marginBottom: Spacing.md - 2,
  },
  skeletonBreakdown: {
    width: 68,
    height: 16,
    borderRadius: BorderRadius.sm,
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    marginTop: 3,
  },
});
