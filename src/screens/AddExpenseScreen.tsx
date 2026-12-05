import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { RootStackParamList } from '../navigation/types';
import { Spacing, Typography } from '../constants/theme';
import { auth } from '../config/firebase';
import {
  addExpenseToFirestore,
  createRecurringExpenseInFirestore,
  subscribeToGroupDetail,
  subscribeToAcceptedMembers,
  incrementCategoryUsageInFirestore,
  GroupData,
  UserProfile,
} from '../services/firestoreService';
import { useMediaManager } from '../hooks/useMediaManager';
import { MediaPickerSheet } from '../components/MediaPickerSheet';
import { useTheme } from '../context/ThemeContext';
import { useDialog } from '../context/DialogContext';
import ExpenseForm, { ExpenseFormData } from '../components/ExpenseForm';
import { ReceiptScannerModal, ScannedExpensePatch } from '../components/ReceiptScannerModal';
import { scanReceiptImageOnDevice, ScannedReceiptResult } from '../services/receiptScannerService';
import { showInterstitialAd } from '../services/adMobService';
import { triggerSuccessHaptic } from '../utils/haptics';

type Props = NativeStackScreenProps<RootStackParamList, 'AddExpense'>;

export default function AddExpenseScreen({ navigation, route }: Props) {
  const { colors } = useTheme();
  const dialog = useDialog();
  const currentUser = auth.currentUser;
  const { groupId, groupName, initialBillingMonth, autoScanReceipt, initialRecurring } = route.params || {};
  const autoScanTriggeredRef = useRef(false);

  const [group, setGroup] = useState<GroupData | null>(null);
  const [activeMembers, setActiveMembers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [receiptUrl, setReceiptUrl] = useState('');
  const [receiptLocalUri, setReceiptLocalUri] = useState<string | null>(null);
  const [receiptMetadata, setReceiptMetadata] = useState<any>(null);
  const [isScanningReceipt, setIsScanningReceipt] = useState(false);
  const [scanResult, setScanResult] = useState<ScannedReceiptResult | null>(null);
  const [showScanModal, setShowScanModal] = useState(false);
  const [scannedPatch, setScannedPatch] = useState<ScannedExpensePatch | null>(null);
  const pendingScanRef = useRef(false);
  const groupOwnerRef = useRef<string | null>(null);

  const runReceiptScan = async (localUri: string) => {
    setIsScanningReceipt(true);
    try {
      const result = await scanReceiptImageOnDevice(localUri);
      setScanResult(result);
      setShowScanModal(true);
    } catch (err: any) {
      const message = String(err?.message || '');
      if (message.includes("doesn't seem to be linked")) {
        dialog.showWarning(
          'App Rebuild Required',
          'On-device OCR uses a native module. Rebuild/reinstall the Android app once to use Scan Bill.'
        );
      } else {
        dialog.showError(
          'Receipt Scan Failed',
          message || 'Could not read receipt text clearly. You can fill the form manually.'
        );
      }
    } finally {
      setIsScanningReceipt(false);
    }
  };

  const handleRequestScanReceipt = () => {
    if (receiptLocalUri) {
      void runReceiptScan(receiptLocalUri);
      return;
    }
    pendingScanRef.current = true;
    setIsPickerVisible(true);
  };

  const {
    isUploading,
    progress,
    isPickerVisible,
    setIsPickerVisible,
    takePhoto,
    pickFromGallery,
    browseFiles,
  } = useMediaManager({
    purpose: 'receipt',
    id: groupId || 'temp',
    onSuccess: (urls) => {
      setReceiptUrl(urls.original);
      if (urls.metadata) setReceiptMetadata(urls.metadata);
      if (urls.localUri) {
        setReceiptLocalUri(urls.localUri);
        if (pendingScanRef.current) {
          pendingScanRef.current = false;
          void runReceiptScan(urls.localUri);
        }
      } else {
        pendingScanRef.current = false;
      }
    },
  });

  useEffect(() => {
    if (!groupId) {
      setLoading(false);
      return;
    }

    const unsubGroup = subscribeToGroupDetail(groupId, (data) => {
      if (data) {
        setGroup(data);
        if (data.createdBy) groupOwnerRef.current = data.createdBy;
      } else {
        const isOwner = groupOwnerRef.current === currentUser?.uid;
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

    const unsubMembers = subscribeToAcceptedMembers(groupId, (accepted) => {
      setActiveMembers(accepted);
      setLoading(false);
    });

    return () => {
      unsubGroup();
      unsubMembers();
    };
  }, [groupId]);

  useEffect(() => {
    if (autoScanReceipt && !loading && !autoScanTriggeredRef.current) {
      autoScanTriggeredRef.current = true;
      const timer = setTimeout(() => {
        handleRequestScanReceipt();
      }, 250);
      return () => clearTimeout(timer);
    }
  }, [autoScanReceipt, loading]);

  const handleSave = async (formData: ExpenseFormData) => {
    if (group?.isDirectSplit && activeMembers.length < 2) {
      dialog.showWarning(
        'Waiting for Acceptance',
        'Your friend must accept the 1-on-1 invitation before expenses can be added.'
      );
      return;
    }
    setSubmitting(true);
    try {
      await addExpenseToFirestore({
        groupId: groupId || '',
        createdBy: currentUser?.uid || formData.paidBy,
        ...formData,
        receiptUrl: receiptUrl,
        receiptMetadata: receiptMetadata,
      });

      if (currentUser?.uid && formData.category) {
        incrementCategoryUsageInFirestore(currentUser.uid, formData.category).catch(() => {});
      }

      if (formData.recurringConfig?.isRecurring) {
        await createRecurringExpenseInFirestore({
          groupId: groupId || '',
          title: formData.title,
          amount: formData.amount,
          paidBy: formData.paidBy,
          ...(formData.paidByDetails ? { paidByDetails: formData.paidByDetails } : {}),
          splitDetails: formData.splitDetails,
          splitType: formData.splitType,
          category: formData.category,
          notes: formData.notes,
          frequency: formData.recurringConfig.frequency,
          startDate: formData.recurringConfig.startDate,
          endDate: formData.recurringConfig.endDate,
        });
      }

      triggerSuccessHaptic();
      showInterstitialAd(() => {
        navigation.goBack();
      });
    } catch (error: any) {
      console.error('Error adding expense:', error);
      dialog.showError('Error', error.message || 'Failed to save expense.');
    } finally {
      setSubmitting(false);
    }
  };

  const membersForForm = useMemo(() => {
    const list = activeMembers.map((m) => ({
      uid: m.uid,
      name: m.uid === currentUser?.uid ? 'You' : m.name,
      photoUrl: m.photoUrl,
      photoThumbnailUrl: m.photoThumbnailUrl,
    }));
    // Sort so "You" is always in the first position
    return list.sort((a, b) => {
      if (a.uid === currentUser?.uid) return -1;
      if (b.uid === currentUser?.uid) return 1;
      return a.name.localeCompare(b.name);
    });
  }, [activeMembers, currentUser?.uid]);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: colors.background }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* Top Header */}
        <View style={styles.topBar}>
          <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
            <MaterialIcons name="arrow-back" size={24} color={colors.onBackground} />
          </TouchableOpacity>
          <View style={{ alignItems: 'center' }}>
            <Text style={[styles.topBarTitle, { color: colors.onBackground }]}>Add Expense</Text>
            {groupName && <Text style={[styles.groupSubtitle, { color: colors.primary }]}>{groupName}</Text>}
          </View>
          <View style={{ width: 40 }} />
        </View>

        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : (
          <View style={styles.content}>
            <ExpenseForm
              members={membersForForm}
              initialData={{ paidBy: currentUser?.uid || '', receiptUrl: receiptUrl }}
              initialBillingMonth={initialBillingMonth}
              initialRecurring={initialRecurring}
              onPickReceipt={() => {
                pendingScanRef.current = false;
                setIsPickerVisible(true);
              }}
              onRemoveReceipt={() => {
                setReceiptUrl('');
                setReceiptMetadata(null);
                setReceiptLocalUri(null);
              }}
              onScanReceipt={handleRequestScanReceipt}
              isScanningReceipt={isScanningReceipt}
              scannedReceiptPatch={scannedPatch}
              onSubmit={handleSave}
              submitting={submitting}
              submitLabel="Add Expense"
              isUploading={isUploading}
              progress={progress}
            />
          </View>
        )}
      </KeyboardAvoidingView>

      <MediaPickerSheet
        visible={isPickerVisible}
        onDismiss={() => setIsPickerVisible(false)}
        onCamera={takePhoto}
        onGallery={pickFromGallery}
        onFiles={browseFiles}
        title="Attach Receipt"
      />

      <ReceiptScannerModal
        visible={showScanModal}
        result={scanResult}
        members={membersForForm}
        onClose={() => setShowScanModal(false)}
        onApply={(patch) => {
          setScannedPatch({ ...patch, nonce: Date.now() });
          setShowScanModal(false);
        }}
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
    paddingTop: Spacing.md,
    paddingBottom: Spacing.sm,
  },
  backBtn: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  topBarTitle: { ...Typography.titleMd, fontWeight: '600' },
  groupSubtitle: { ...Typography.bodySm, fontWeight: '700', marginTop: -2 },
  content: { flex: 1, paddingHorizontal: Spacing.containerMargin },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
});
