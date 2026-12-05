import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Linking,
} from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import Ionicons from '@expo/vector-icons/Ionicons';
import QRCode from 'react-native-qrcode-svg';
import { M3BottomSheet } from './M3BottomSheet';
import { Spacing, BorderRadius, Typography } from '../theme';
import { useTheme } from '../context/ThemeContext';
import { useDialog } from '../context/DialogContext';
import { formatCurrency } from '../services/currencyService';
import { triggerLightHaptic } from '../utils/haptics';

export interface SettlementTarget {
  id: string;
  groupId: string;
  groupName?: string;
  fromUserId: string;
  fromName: string;
  toUserId: string;
  toName: string;
  toPaymentHandle?: string;
  amount: number;
}

export const buildUpiUrl = (handle: string, payeeName: string, amount: number): string => {
  const cleanHandle = handle.trim();
  return `upi://pay?pa=${encodeURIComponent(cleanHandle)}&pn=${encodeURIComponent(
    payeeName
  )}&am=${amount.toFixed(2)}&cu=INR&tn=SplitMate%20Settlement`;
};

export const openUpiPaymentApp = async (
  handle: string | undefined,
  payeeName: string,
  amount: number,
  dialog: ReturnType<typeof useDialog>
) => {
  if (!handle?.trim()) {
    dialog.showWarning('No UPI ID', 'This user has not added a UPI ID yet.');
    return;
  }

  const cleanHandle = handle.trim();
  const upiUrl = buildUpiUrl(cleanHandle, payeeName, amount);

  try {
    await Linking.openURL(upiUrl);
  } catch (e) {
    console.log('UPI Error:', e);
    dialog.showAlert(
      'Pay via UPI',
      `Payee: ${payeeName}\nUPI ID: ${cleanHandle}\nAmount: ${formatCurrency(
        amount
      )}\n\n(No UPI app detected or could not open automatically)`
    );
  }
};

interface SettlementActionSheetProps {
  visible: boolean;
  target: SettlementTarget | null;
  initialMode?: 'settle' | 'qr';
  currentUid: string;
  submitting?: boolean;
  onClose: () => void;
  onSubmitSettlement: (amount: number, notes: string) => Promise<void>;
}

export function SettlementActionSheet({
  visible,
  target,
  initialMode = 'settle',
  currentUid,
  submitting = false,
  onClose,
  onSubmitSettlement,
}: SettlementActionSheetProps) {
  const { colors } = useTheme();
  const dialog = useDialog();

  const [mode, setMode] = useState<'settle' | 'qr'>(initialMode);
  const [amountText, setAmountText] = useState('');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (visible && target) {
      setMode(initialMode);
      setAmountText(String(Math.round(target.amount * 100) / 100));
      setNotes('');
    }
  }, [visible, target?.id, initialMode]);

  if (!target) return null;

  const isOtherOwesMe = target.toUserId === currentUid;
  const isIowe = target.fromUserId === currentUid;
  const hasUpi = !!target.toPaymentHandle?.trim();

  const parsedAmount = parseFloat(amountText) || 0;
  const maxAmount = Math.round(target.amount * 100) / 100;
  const isAmountValid = parsedAmount > 0.01 && parsedAmount <= maxAmount + 0.01;
  const isPartial = isAmountValid && parsedAmount < maxAmount - 0.01;

  const handleAmountChange = (val: string) => {
    const clean = val.replace(/[^0-9.]/g, '');
    const parts = clean.split('.');
    if (parts.length > 2) return;
    if (parts[1] && parts[1].length > 2) {
      parts[1] = parts[1].slice(0, 2);
    }
    setAmountText(parts.join('.'));
  };

  const setPresetAmount = (amt: number) => {
    triggerLightHaptic();
    setAmountText(String(Math.round(amt * 100) / 100));
  };

  const handleConfirm = async () => {
    if (!isAmountValid) {
      dialog.showWarning(
        'Invalid Amount',
        `Please enter an amount between ${formatCurrency(1)} and ${formatCurrency(maxAmount)}.`
      );
      return;
    }
    const rounded = Math.round(parsedAmount * 100) / 100;
    await onSubmitSettlement(rounded, notes.trim());
  };

  const qrAmount = isAmountValid ? Math.round(parsedAmount * 100) / 100 : maxAmount;
  const upiQrValue = hasUpi
    ? buildUpiUrl(target.toPaymentHandle!, target.toName, qrAmount)
    : '';

  return (
    <M3BottomSheet
      visible={visible}
      onDismiss={onClose}
      title={mode === 'qr' ? 'Scan to Pay via UPI' : 'Record Settlement'}
    >
      <View style={styles.container}>
        {/* Direction Summary Header */}
        <View
          style={[
            styles.summaryBox,
            { backgroundColor: colors.surfaceContainerLow, borderColor: colors.divider },
          ]}
        >
          <View style={styles.summaryRow}>
            <Text style={[styles.summaryNames, { color: colors.onSurface }]} numberOfLines={1}>
              {target.fromName} → {target.toName}
            </Text>
            <Text style={[styles.summaryMax, { color: colors.primary }]}>
              {formatCurrency(maxAmount)}
            </Text>
          </View>
          {target.groupName ? (
            <Text style={[styles.summaryGroup, { color: colors.onSurfaceVariant }]}>
              {target.groupName}
            </Text>
          ) : null}
        </View>

        {/* Mode Switcher when UPI Handle exists */}
        {isIowe && hasUpi && (
          <View style={[styles.modeTabs, { backgroundColor: colors.surfaceContainer }]}>
            <TouchableOpacity
              style={[
                styles.modeTab,
                mode === 'settle' && { backgroundColor: colors.surfaceContainerLowest },
              ]}
              onPress={() => {
                triggerLightHaptic();
                setMode('settle');
              }}
            >
              <MaterialIcons
                name="check-circle-outline"
                size={16}
                color={mode === 'settle' ? colors.primary : colors.onSurfaceVariant}
              />
              <Text
                style={[
                  styles.modeTabText,
                  { color: mode === 'settle' ? colors.primary : colors.onSurfaceVariant },
                ]}
              >
                Record Payment
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.modeTab,
                mode === 'qr' && { backgroundColor: colors.surfaceContainerLowest },
              ]}
              onPress={() => {
                triggerLightHaptic();
                setMode('qr');
              }}
            >
              <MaterialIcons
                name="qr-code-2"
                size={16}
                color={mode === 'qr' ? colors.primary : colors.onSurfaceVariant}
              />
              <Text
                style={[
                  styles.modeTabText,
                  { color: mode === 'qr' ? colors.primary : colors.onSurfaceVariant },
                ]}
              >
                UPI QR Code
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Amount Input + Quick Chips */}
        <View style={styles.field}>
          <View style={styles.labelRow}>
            <Text style={[styles.fieldLabel, { color: colors.onSurfaceVariant }]}>
              Amount {isPartial ? '(Partial Payment)' : '(Full Balance)'}
            </Text>
            <View style={styles.presetRow}>
              <TouchableOpacity
                style={[styles.presetChip, { backgroundColor: colors.primaryContainer }]}
                onPress={() => setPresetAmount(maxAmount)}
              >
                <Text style={[styles.presetText, { color: colors.primary }]}>Full</Text>
              </TouchableOpacity>
              {maxAmount >= 2 && (
                <TouchableOpacity
                  style={[styles.presetChip, { backgroundColor: colors.surfaceContainer }]}
                  onPress={() => setPresetAmount(maxAmount / 2)}
                >
                  <Text style={[styles.presetText, { color: colors.onSurfaceVariant }]}>50%</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>

          <View
            style={[
              styles.amountInputBox,
              {
                borderColor: isAmountValid || !amountText ? colors.outlineVariant : colors.error,
                backgroundColor: colors.surfaceContainerLowest,
              },
            ]}
          >
            <Text style={[styles.currencyPrefix, { color: colors.primary }]}>₹</Text>
            <TextInput
              style={[styles.amountInput, { color: colors.onSurface }]}
              value={amountText}
              onChangeText={handleAmountChange}
              keyboardType="numeric"
              placeholder="0.00"
              placeholderTextColor={colors.outline}
            />
          </View>
          {!isAmountValid && amountText.length > 0 && (
            <Text style={[styles.errorHint, { color: colors.error }]}>
              Enter an amount up to {formatCurrency(maxAmount)}
            </Text>
          )}
        </View>

        {mode === 'qr' && hasUpi ? (
          <View style={styles.qrSection}>
            <View style={styles.qrCard}>
              <QRCode
                value={upiQrValue}
                size={176}
                color="#0B132B"
                backgroundColor="#FFFFFF"
              />
            </View>
            <Text style={[styles.qrVpaText, { color: colors.onSurface }]}>
              UPI ID: {target.toPaymentHandle}
            </Text>
            <Text style={[styles.qrHelpText, { color: colors.onSurfaceVariant }]}>
              Scan with GPay, PhonePe, or Paytm to pay {formatCurrency(qrAmount)}, then record below.
            </Text>

            <View style={styles.qrActionsRow}>
              <TouchableOpacity
                style={[styles.secondaryBtn, { borderColor: colors.primary }]}
                onPress={() => openUpiPaymentApp(target.toPaymentHandle, target.toName, qrAmount, dialog)}
              >
                <MaterialIcons name="open-in-new" size={16} color={colors.primary} />
                <Text style={[styles.secondaryBtnText, { color: colors.primary }]}>Open UPI App</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.primaryBtn,
                  { backgroundColor: colors.positive, opacity: submitting || !isAmountValid ? 0.6 : 1 },
                ]}
                onPress={handleConfirm}
                disabled={submitting || !isAmountValid}
              >
                {submitting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.primaryBtnText}>Mark as Paid</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <>
            {/* Optional Notes / UTR Reference */}
            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: colors.onSurfaceVariant }]}>
                Note or UPI Reference (Optional)
              </Text>
              <TextInput
                style={[
                  styles.noteInput,
                  {
                    color: colors.onSurface,
                    borderColor: colors.outlineVariant,
                    backgroundColor: colors.surfaceContainerLowest,
                  },
                ]}
                value={notes}
                onChangeText={setNotes}
                placeholder="e.g., Paid via Paytm • UTR 4123..."
                placeholderTextColor={colors.outline}
                maxLength={120}
              />
            </View>

            {/* Quick Pay via UPI button before recording */}
            {isIowe && hasUpi && (
              <TouchableOpacity
                style={[styles.upiPayRow, { backgroundColor: colors.primaryContainer }]}
                onPress={() => openUpiPaymentApp(target.toPaymentHandle, target.toName, qrAmount, dialog)}
              >
                <MaterialIcons name="account-balance-wallet" size={18} color={colors.primary} />
                <Text style={[styles.upiPayRowText, { color: colors.primary }]}>
                  Pay {formatCurrency(qrAmount)} via UPI App
                </Text>
                <Ionicons name="chevron-forward" size={16} color={colors.primary} />
              </TouchableOpacity>
            )}

            <View style={styles.footerActions}>
              <TouchableOpacity
                style={[styles.secondaryBtn, { borderColor: colors.outlineVariant }]}
                onPress={onClose}
                disabled={submitting}
              >
                <Text style={[styles.secondaryBtnText, { color: colors.onSurface }]}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.primaryBtn,
                  {
                    backgroundColor: isOtherOwesMe ? colors.positive : colors.primary,
                    opacity: submitting || !isAmountValid ? 0.6 : 1,
                  },
                ]}
                onPress={handleConfirm}
                disabled={submitting || !isAmountValid}
              >
                {submitting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.primaryBtnText}>
                    {isOtherOwesMe ? 'Confirm Settled' : 'Send Request'}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </>
        )}
      </View>
    </M3BottomSheet>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: Spacing.md,
    paddingBottom: Spacing.md,
  },
  summaryBox: {
    borderRadius: BorderRadius.lg,
    padding: Spacing.md,
    borderWidth: 1,
    gap: 2,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  summaryNames: {
    ...Typography.titleSm,
    fontWeight: '700',
    flex: 1,
  },
  summaryMax: {
    ...Typography.titleMd,
    fontWeight: '800',
  },
  summaryGroup: {
    ...Typography.bodySm,
    fontSize: 12,
  },
  modeTabs: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: BorderRadius.md,
    gap: 4,
  },
  modeTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    borderRadius: BorderRadius.sm,
  },
  modeTabText: {
    ...Typography.labelMd,
    fontWeight: '600',
  },
  field: {
    gap: 6,
  },
  labelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  fieldLabel: {
    ...Typography.labelMd,
    fontWeight: '600',
  },
  presetRow: {
    flexDirection: 'row',
    gap: 6,
  },
  presetChip: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: BorderRadius.full,
  },
  presetText: {
    ...Typography.labelMd,
    fontSize: 11,
    fontWeight: '700',
  },
  amountInputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderRadius: BorderRadius.lg,
    paddingHorizontal: Spacing.md,
    height: 50,
    gap: 6,
  },
  currencyPrefix: {
    fontSize: 20,
    fontWeight: '700',
  },
  amountInput: {
    flex: 1,
    fontSize: 20,
    fontWeight: '700',
  },
  errorHint: {
    ...Typography.bodySm,
    fontSize: 11.5,
  },
  noteInput: {
    borderWidth: 1,
    borderRadius: BorderRadius.lg,
    paddingHorizontal: Spacing.md,
    height: 46,
    ...Typography.bodyMd,
  },
  upiPayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 11,
    paddingHorizontal: Spacing.md,
    borderRadius: BorderRadius.lg,
  },
  upiPayRowText: {
    ...Typography.labelMd,
    fontWeight: '700',
    flex: 1,
  },
  footerActions: {
    flexDirection: 'row',
    gap: Spacing.sm,
    marginTop: 4,
  },
  secondaryBtn: {
    flex: 1,
    height: 46,
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryBtnText: {
    ...Typography.labelLg,
    fontWeight: '600',
  },
  primaryBtn: {
    flex: 1.3,
    height: 46,
    borderRadius: BorderRadius.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    ...Typography.labelLg,
    color: '#FFFFFF',
    fontWeight: '700',
  },
  qrSection: {
    alignItems: 'center',
    gap: Spacing.sm,
  },
  qrCard: {
    padding: 14,
    backgroundColor: '#FFFFFF',
    borderRadius: BorderRadius.xl,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  qrVpaText: {
    ...Typography.titleSm,
    fontWeight: '700',
  },
  qrHelpText: {
    ...Typography.bodySm,
    textAlign: 'center',
    fontSize: 12,
    paddingHorizontal: Spacing.sm,
  },
  qrActionsRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
    width: '100%',
    marginTop: 4,
  },
});
