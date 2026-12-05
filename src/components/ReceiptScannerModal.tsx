import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import Ionicons from '@expo/vector-icons/Ionicons';
import { M3BottomSheet } from './M3BottomSheet';
import { Spacing, BorderRadius, Typography } from '../theme';
import { useTheme } from '../context/ThemeContext';
import { formatCurrency } from '../services/currencyService';
import { ScannedReceiptResult } from '../services/receiptScannerService';
import { triggerLightHaptic } from '../utils/haptics';

interface MemberOption {
  uid: string;
  name: string;
}

export interface ScannedExpensePatch {
  nonce: number;
  title?: string;
  amount?: number;
  category?: string;
  date?: string;
  notes?: string;
  splitType?: 'equal' | 'exact';
  splitDetails?: Record<string, number>;
}

interface ReceiptScannerModalProps {
  visible: boolean;
  result: ScannedReceiptResult | null;
  members?: MemberOption[];
  onClose: () => void;
  onApply: (patch: Omit<ScannedExpensePatch, 'nonce'>) => void;
}

export function ReceiptScannerModal({
  visible,
  result,
  onClose,
  onApply,
}: ReceiptScannerModalProps) {
  const { colors } = useTheme();
  const [selectedTotal, setSelectedTotal] = useState<number>(0);

  useEffect(() => {
    if (visible && result) {
      setSelectedTotal(result.total > 0 ? result.total : 0);
    }
  }, [visible, result]);

  if (!result) return null;

  const candidateAmounts = (result.candidateAmounts || []).filter((amt) => amt > 0);
  const showCandidates = candidateAmounts.length > 1;

  const handleApply = () => {
    onApply({
      title: result.title,
      amount: selectedTotal > 0 ? selectedTotal : undefined,
      category: result.category,
      date: result.date || undefined,
    });
  };

  return (
    <M3BottomSheet visible={visible} onDismiss={onClose} title="Receipt Scan">
      <View style={styles.container}>
        {/* Extracted Summary Card */}
        <View
          style={[
            styles.summaryCard,
            { backgroundColor: colors.primaryContainer, borderColor: colors.primary + '40' },
          ]}
        >
          <View style={styles.summaryTop}>
            <View style={{ flex: 1 }}>
              <Text
                style={[styles.merchantTitle, { color: colors.onPrimaryContainer }]}
                numberOfLines={1}
              >
                {result.title}
              </Text>
              <Text style={[styles.metaSub, { color: colors.onPrimaryContainer }]}>
                {result.category}
                {result.date ? ` • ${result.date}` : ''}
              </Text>
            </View>
            <Text style={[styles.totalValue, { color: colors.primary }]}>
              {selectedTotal > 0 ? formatCurrency(selectedTotal) : '—'}
            </Text>
          </View>
          <Text style={[styles.scansLeft, { color: colors.onPrimaryContainer }]}>
            Scanned on device • Free & offline
          </Text>
        </View>

        {/* Alternate total pills in case a bill shows Subtotal + Grand Total */}
        {showCandidates && (
          <View style={styles.candidatesWrap}>
            <Text style={[styles.hintText, { color: colors.onSurfaceVariant }]}>
              Tap another detected amount if needed:
            </Text>
            <View style={styles.candidateRow}>
              {candidateAmounts.map((amt) => {
                const isSelected = Math.abs(amt - selectedTotal) < 0.01;
                return (
                  <TouchableOpacity
                    key={`cand-${amt}`}
                    style={[
                      styles.candidatePill,
                      {
                        backgroundColor: isSelected ? colors.primary : colors.surfaceContainer,
                        borderColor: isSelected ? colors.primary : colors.outlineVariant,
                      },
                    ]}
                    onPress={() => {
                      triggerLightHaptic();
                      setSelectedTotal(amt);
                    }}
                  >
                    <Text
                      style={[
                        styles.candidateText,
                        { color: isSelected ? colors.onPrimary : colors.onSurface },
                      ]}
                    >
                      {formatCurrency(amt)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        )}

        <View
          style={[
            styles.notesCard,
            { backgroundColor: colors.surfaceContainerLow, borderColor: colors.divider },
          ]}
        >
          <Ionicons name="sparkles" size={18} color={colors.primary} />
          <Text style={[styles.notesText, { color: colors.onSurfaceVariant }]}>
            Auto-fills Description, Amount, Category, and Date. Your full receipt photo remains attached for everyone to view.
          </Text>
        </View>

        <View style={styles.actionsRow}>
          <TouchableOpacity
            style={[styles.secondaryBtn, { borderColor: colors.outlineVariant }]}
            onPress={onClose}
          >
            <Text style={[styles.secondaryText, { color: colors.onSurface }]}>Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
            onPress={handleApply}
          >
            <MaterialIcons name="auto-fix-high" size={18} color="#FFFFFF" />
            <Text style={styles.primaryText}>Auto-Fill Expense</Text>
          </TouchableOpacity>
        </View>
      </View>
    </M3BottomSheet>
  );
}

const styles = StyleSheet.create({
  container: { gap: Spacing.md, paddingBottom: Spacing.md },
  summaryCard: {
    borderRadius: BorderRadius.lg,
    padding: Spacing.md,
    borderWidth: 1,
    gap: 4,
  },
  summaryTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  merchantTitle: { ...Typography.titleMd, fontWeight: '700' },
  metaSub: { ...Typography.bodySm, fontSize: 12, opacity: 0.85 },
  totalValue: { ...Typography.headlineSm, fontWeight: '800' },
  scansLeft: { ...Typography.bodySm, fontSize: 11, opacity: 0.8, marginTop: 2 },
  candidatesWrap: { gap: 6 },
  hintText: { ...Typography.bodySm, fontSize: 12 },
  candidateRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  candidatePill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: BorderRadius.full,
    borderWidth: 1,
  },
  candidateText: { ...Typography.labelMd, fontWeight: '700' },
  notesCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: Spacing.md,
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
  },
  notesText: { ...Typography.bodySm, flex: 1, lineHeight: 18 },
  actionsRow: { flexDirection: 'row', gap: Spacing.sm, marginTop: 4 },
  secondaryBtn: {
    flex: 0.9,
    height: 46,
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryText: { ...Typography.labelLg, fontWeight: '600' },
  primaryBtn: {
    flex: 1.5,
    height: 46,
    borderRadius: BorderRadius.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  primaryText: { ...Typography.labelLg, color: '#FFFFFF', fontWeight: '700' },
});
