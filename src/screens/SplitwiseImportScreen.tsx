import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as FileSystem from 'expo-file-system';
import { RootStackParamList } from '../navigation/types';
import { Spacing, BorderRadius, Typography, Shadows } from '../theme';
import { useTheme } from '../context/ThemeContext';
import { useDialog } from '../context/DialogContext';
import { auth } from '../config/firebase';
import { useUserGroups } from '../hooks/useUserGroups';
import {
  UserProfile,
  addExpenseToFirestore,
  addSettlementToFirestore,
  subscribeToAcceptedMembers,
} from '../services/firestoreService';
import { formatCurrency } from '../services/currencyService';
import { getExpenseBillingMonth } from '../utils/dateUtils';
import {
  ParsedSplitwiseExport,
  SAMPLE_SPLITWISE_CSV,
  parseSplitwiseCsv,
} from '../utils/splitwiseImporter';
import { triggerLightHaptic, triggerSuccessHaptic } from '../utils/haptics';

type Props = NativeStackScreenProps<RootStackParamList, 'SplitwiseImport'>;

export default function SplitwiseImportScreen({ navigation }: Props) {
  const { colors } = useTheme();
  const dialog = useDialog();
  const currentUser = auth.currentUser;
  const currentUid = currentUser?.uid || '';
  const { groups, loading: groupsLoading } = useUserGroups();

  const [csvText, setCsvText] = useState('');
  const [parsed, setParsed] = useState<ParsedSplitwiseExport | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string>('');
  const [groupMembers, setGroupMembers] = useState<UserProfile[]>([]);
  const [memberMapping, setMemberMapping] = useState<Record<string, string>>({});
  const [importMode, setImportMode] = useState<'history' | 'net'>('history');
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState('');

  // Select first active group by default
  useEffect(() => {
    if (!selectedGroupId && groups.length > 0) {
      setSelectedGroupId(groups[0].groupId);
    }
  }, [groups, selectedGroupId]);

  // Subscribe to accepted members of selected group
  useEffect(() => {
    if (!selectedGroupId) {
      setGroupMembers([]);
      return;
    }
    const unsub = subscribeToAcceptedMembers(selectedGroupId, (accepted) => {
      setGroupMembers(accepted);
    });
    return () => unsub();
  }, [selectedGroupId]);

  // Auto-match CSV member names to selected SplitMate group members
  useEffect(() => {
    if (!parsed || groupMembers.length === 0) return;

    setMemberMapping((prev) => {
      const next: Record<string, string> = {};
      parsed.members.forEach((csvName) => {
        // Keep manual valid selection if still in group
        const existing = prev[csvName];
        if (existing && groupMembers.some((m) => m.uid === existing)) {
          next[csvName] = existing;
          return;
        }

        const lowerCsv = csvName.trim().toLowerCase();
        if (lowerCsv === 'you' || lowerCsv === 'me') {
          if (groupMembers.some((m) => m.uid === currentUid)) {
            next[csvName] = currentUid;
            return;
          }
        }

        const exactMatch = groupMembers.find(
          (m) => m.name?.trim().toLowerCase() === lowerCsv
        );
        if (exactMatch) {
          next[csvName] = exactMatch.uid;
          return;
        }

        const firstNameMatch = groupMembers.find(
          (m) => m.name?.trim().toLowerCase().split(' ')[0] === lowerCsv.split(' ')[0]
        );
        if (firstNameMatch) {
          next[csvName] = firstNameMatch.uid;
          return;
        }

        next[csvName] = '';
      });
      return next;
    });
  }, [parsed, groupMembers, currentUid]);

  const handlePickCsvFromFolder = async () => {
    if (Platform.OS !== 'android' || !FileSystem.StorageAccessFramework) {
      dialog.showAlert(
        'Paste CSV Text',
        'On this platform, open your Splitwise CSV file, copy its contents, and paste it below.'
      );
      return;
    }

    try {
      const initialUri = FileSystem.StorageAccessFramework.getUriForDirectoryInRoot('Download');
      const perm = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync(initialUri);
      if (!perm.granted) return;

      const files = await FileSystem.StorageAccessFramework.readDirectoryAsync(perm.directoryUri);
      const csvFiles = files.filter((uri) => decodeURIComponent(uri).toLowerCase().endsWith('.csv'));

      if (csvFiles.length === 0) {
        dialog.showWarning(
          'No CSV Files Found',
          'No .csv files were found in the selected folder. You can also paste your CSV text directly below.'
        );
        return;
      }

      if (csvFiles.length === 1) {
        const content = await FileSystem.readAsStringAsync(csvFiles[0]);
        setCsvText(content);
        handleParseCsv(content);
        return;
      }

      // Let user pick from up to 4 most recent CSV files in that folder
      dialog.showDialog({
        title: 'Select Splitwise CSV',
        message: 'Choose a CSV file from the selected folder:',
        type: 'info',
        actions: csvFiles.slice(0, 4).map((uri) => {
          const decoded = decodeURIComponent(uri);
          const fileName = decoded.split('/').pop() || 'export.csv';
          return {
            text: fileName,
            variant: 'outline' as const,
            onPress: async () => {
              try {
                const content = await FileSystem.readAsStringAsync(uri);
                setCsvText(content);
                handleParseCsv(content);
              } catch {
                dialog.showError('Read Error', 'Could not read the selected CSV file.');
              }
            },
          };
        }),
      });
    } catch (e) {
      console.error('CSV folder pick error:', e);
      dialog.showError('Error', 'Unable to open folder. You can paste CSV text directly below.');
    }
  };

  const handleParseCsv = (overrideText?: string) => {
    const raw = overrideText ?? csvText;
    try {
      const result = parseSplitwiseCsv(raw);
      triggerLightHaptic();
      setParsed(result);
    } catch (err: any) {
      dialog.showWarning('Invalid CSV', err?.message || 'Could not parse Splitwise CSV.');
    }
  };

  const handleLoadSample = () => {
    triggerLightHaptic();
    setCsvText(SAMPLE_SPLITWISE_CSV);
    handleParseCsv(SAMPLE_SPLITWISE_CSV);
  };

  const cycleMappingForCsvMember = (csvName: string) => {
    if (groupMembers.length === 0) return;
    triggerLightHaptic();
    const options = ['', ...groupMembers.map((m) => m.uid)];
    const current = memberMapping[csvName] || '';
    const idx = options.indexOf(current);
    const nextUid = options[(idx + 1) % options.length];
    setMemberMapping((prev) => ({ ...prev, [csvName]: nextUid }));
  };

  const selectedGroup = useMemo(
    () => groups.find((g) => g.groupId === selectedGroupId),
    [groups, selectedGroupId]
  );

  const mappedCount = useMemo(
    () => (parsed ? parsed.members.filter((m) => !!memberMapping[m]).length : 0),
    [parsed, memberMapping]
  );

  const handleRunImport = async () => {
    if (!parsed || !selectedGroupId) return;

    const unmapped = parsed.members.filter((m) => !memberMapping[m]);
    if (mappedCount < 2) {
      dialog.showWarning(
        'Map Members First',
        'Please map at least 2 CSV members to members in your SplitMate group.'
      );
      return;
    }

    const executeImport = async () => {
      setImporting(true);
      let importedExpenses = 0;
      let importedSettlements = 0;

      try {
        if (importMode === 'history') {
          const total = parsed.rows.length;
          for (let i = 0; i < total; i++) {
            const row = parsed.rows[i];
            setImportProgress(`Importing ${i + 1} of ${total}...`);

            const isoDate = new Date(row.date).toISOString();
            const billingMonth = getExpenseBillingMonth({ date: isoDate });

            if (row.isPayment && row.paymentFrom && row.paymentTo) {
              const fromUid = memberMapping[row.paymentFrom];
              const toUid = memberMapping[row.paymentTo];
              if (!fromUid || !toUid || fromUid === toUid) continue;

              const fromProf = groupMembers.find((m) => m.uid === fromUid);
              const toProf = groupMembers.find((m) => m.uid === toUid);

              await addSettlementToFirestore({
                groupId: selectedGroupId,
                fromUserId: fromUid,
                fromName: fromProf?.name || row.paymentFrom,
                toUserId: toUid,
                toName: toProf?.name || row.paymentTo,
                amount: row.cost,
                notes: `Imported from Splitwise (${row.date})`,
                status: 'completed',
                billingMonth,
              });
              importedSettlements++;
            } else if (row.paidByMember && row.sharesByMember) {
              const paidByUid = memberMapping[row.paidByMember];
              if (!paidByUid) continue;

              const splitDetails: Record<string, number> = {};
              groupMembers.forEach((gm) => {
                splitDetails[gm.uid] = 0;
              });

              Object.entries(row.sharesByMember).forEach(([csvMember, shareAmt]) => {
                const targetUid = memberMapping[csvMember];
                if (targetUid) {
                  splitDetails[targetUid] = Math.round(((splitDetails[targetUid] || 0) + shareAmt) * 100) / 100;
                }
              });

              const effectiveTotal = Object.values(splitDetails).reduce((s, v) => s + v, 0);
              if (effectiveTotal <= 0.01) continue;

              await addExpenseToFirestore({
                groupId: selectedGroupId,
                title: row.description,
                amount: Math.round(effectiveTotal * 100) / 100,
                paidBy: paidByUid,
                createdBy: currentUid,
                splitType: 'exact',
                splitDetails,
                category: row.mappedCategory,
                date: isoDate,
                billingMonth,
                notes: 'Imported from Splitwise CSV',
              });
              importedExpenses++;
            }
          }
        } else {
          // Opening Net Balances Only:
          // Match net creditors and net debtors into minimal opening-balance expenses
          const mappedBalances: Record<string, number> = {};
          parsed.members.forEach((csvName) => {
            const uid = memberMapping[csvName];
            if (!uid) return;
            mappedBalances[uid] = Math.round(((mappedBalances[uid] || 0) + (parsed.netBalances[csvName] || 0)) * 100) / 100;
          });

          const creditors = Object.entries(mappedBalances)
            .filter(([, bal]) => bal > 0.05)
            .map(([uid, amount]) => ({ uid, amount }))
            .sort((a, b) => b.amount - a.amount);

          const debtors = Object.entries(mappedBalances)
            .filter(([, bal]) => bal < -0.05)
            .map(([uid, amount]) => ({ uid, amount: Math.abs(amount) }))
            .sort((a, b) => b.amount - a.amount);

          const nowIso = new Date().toISOString();
          const billingMonth = getExpenseBillingMonth({ date: nowIso });

          let i = 0;
          let j = 0;
          let step = 0;
          while (i < debtors.length && j < creditors.length) {
            const debtor = debtors[i];
            const creditor = creditors[j];
            const amt = Math.round(Math.min(debtor.amount, creditor.amount) * 100) / 100;

            if (amt > 0.05) {
              step++;
              setImportProgress(`Creating opening balance ${step}...`);
              const splitDetails: Record<string, number> = {};
              groupMembers.forEach((gm) => {
                splitDetails[gm.uid] = gm.uid === debtor.uid ? amt : 0;
              });

              const debtorName = groupMembers.find((m) => m.uid === debtor.uid)?.name || 'Member';
              await addExpenseToFirestore({
                groupId: selectedGroupId,
                title: `Splitwise Opening Balance (${debtorName})`,
                amount: amt,
                paidBy: creditor.uid,
                createdBy: currentUid,
                splitType: 'exact',
                splitDetails,
                category: '📦 Other',
                date: nowIso,
                billingMonth,
                notes: 'Opening net balance imported from Splitwise CSV',
              });
              importedExpenses++;
            }

            debtor.amount -= amt;
            creditor.amount -= amt;
            if (debtor.amount <= 0.05) i++;
            if (creditor.amount <= 0.05) j++;
          }
        }

        triggerSuccessHaptic();
        dialog.showSuccess(
          'Import Complete',
          `Imported ${importedExpenses} expense${importedExpenses === 1 ? '' : 's'} and ${importedSettlements} settlement${
            importedSettlements === 1 ? '' : 's'
          } into ${selectedGroup?.name || 'your group'}.`,
          () => {
            navigation.navigate('GroupDetail', {
              groupId: selectedGroupId,
              groupName: selectedGroup?.name || 'Group',
            });
          }
        );
      } catch (e: any) {
        console.error('Splitwise import failed:', e);
        dialog.showError('Import Error', e?.message || 'Failed while importing rows from CSV.');
      } finally {
        setImporting(false);
        setImportProgress('');
      }
    };

    if (unmapped.length > 0) {
      dialog.showConfirm(
        'Some CSV Members Unmapped',
        `${unmapped.join(', ')} will be skipped during import. Continue?`,
        executeImport,
        { confirmText: 'Import Anyway' }
      );
    } else {
      executeImport();
    }
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.topBar, { borderBottomColor: colors.divider }]}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <MaterialIcons name="arrow-back" size={24} color={colors.onBackground} />
        </TouchableOpacity>
        <Text style={[styles.title, { color: colors.onBackground }]}>Import from Splitwise</Text>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {/* Step 1: Load CSV */}
        <View style={[styles.card, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}>
          <Text style={[styles.stepHeading, { color: colors.onSurface }]}>1. Load Splitwise Export CSV</Text>
          <Text style={[styles.helperText, { color: colors.onSurfaceVariant }]}>
            In Splitwise, open a group → Export as spreadsheet (.csv), then pick the file or paste its text below.
          </Text>

          <View style={styles.quickBtnRow}>
            {Platform.OS === 'android' && (
              <TouchableOpacity
                style={[styles.outlineBtn, { borderColor: colors.primary, backgroundColor: colors.primaryContainer }]}
                onPress={handlePickCsvFromFolder}
              >
                <MaterialIcons name="folder-open" size={18} color={colors.primary} />
                <Text style={[styles.outlineBtnText, { color: colors.primary }]}>Pick CSV File</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={[styles.outlineBtn, { borderColor: colors.outlineVariant }]}
              onPress={handleLoadSample}
            >
              <Ionicons name="sparkles-outline" size={16} color={colors.onSurface} />
              <Text style={[styles.outlineBtnText, { color: colors.onSurface }]}>Try Sample CSV</Text>
            </TouchableOpacity>
          </View>

          <TextInput
            style={[
              styles.csvInput,
              {
                color: colors.onSurface,
                borderColor: colors.outlineVariant,
                backgroundColor: colors.surfaceContainerLow,
              },
            ]}
            multiline
            numberOfLines={5}
            value={csvText}
            onChangeText={(txt) => {
              setCsvText(txt);
              if (parsed) setParsed(null);
            }}
            placeholder="Paste Splitwise CSV content here..."
            placeholderTextColor={colors.outline}
            textAlignVertical="top"
          />

          <TouchableOpacity
            style={[styles.primaryBtn, { backgroundColor: colors.primary, opacity: csvText.trim() ? 1 : 0.5 }]}
            onPress={() => handleParseCsv()}
            disabled={!csvText.trim()}
          >
            <Text style={styles.primaryBtnText}>Analyze CSV</Text>
          </TouchableOpacity>
        </View>

        {/* Step 2: Preview, Target Group & Member Mapping */}
        {parsed && (
          <View style={[styles.card, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}>
            <Text style={[styles.stepHeading, { color: colors.onSurface }]}>2. Review & Map Members</Text>

            <View style={[styles.statsBanner, { backgroundColor: colors.primaryContainer }]}>
              <Text style={[styles.statsText, { color: colors.onPrimaryContainer }]}>
                Found {parsed.expenseCount} expenses • {parsed.paymentCount} payments • {parsed.members.length} members ({parsed.currencies.join(', ')})
              </Text>
            </View>

            {/* Target SplitMate Group */}
            <Text style={[styles.subLabel, { color: colors.onSurfaceVariant }]}>Target SplitMate Group</Text>
            {groupsLoading ? (
              <ActivityIndicator color={colors.primary} />
            ) : groups.length === 0 ? (
              <TouchableOpacity
                style={[styles.outlineBtn, { borderColor: colors.primary }]}
                onPress={() => navigation.navigate('CreateGroup')}
              >
                <MaterialIcons name="group-add" size={18} color={colors.primary} />
                <Text style={[styles.outlineBtnText, { color: colors.primary }]}>Create a Group First</Text>
              </TouchableOpacity>
            ) : (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.groupChips}>
                {groups.map((g) => {
                  const active = g.groupId === selectedGroupId;
                  return (
                    <TouchableOpacity
                      key={g.groupId}
                      style={[
                        styles.groupChip,
                        {
                          backgroundColor: active ? colors.primary : colors.surfaceContainer,
                        },
                      ]}
                      onPress={() => {
                        triggerLightHaptic();
                        setSelectedGroupId(g.groupId);
                      }}
                    >
                      <Text
                        style={[
                          styles.groupChipText,
                          { color: active ? colors.onPrimary : colors.onSurface },
                        ]}
                      >
                        {g.name}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}

            {/* Import Mode */}
            <Text style={[styles.subLabel, { color: colors.onSurfaceVariant, marginTop: 6 }]}>Import Mode</Text>
            <View style={[styles.modeRow, { backgroundColor: colors.surfaceContainer }]}>
              <TouchableOpacity
                style={[styles.modeBtn, importMode === 'history' && { backgroundColor: colors.surfaceContainerLowest }]}
                onPress={() => {
                  triggerLightHaptic();
                  setImportMode('history');
                }}
              >
                <Text style={[styles.modeBtnText, { color: importMode === 'history' ? colors.primary : colors.onSurfaceVariant }]}>
                  Full History ({parsed.rows.length})
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modeBtn, importMode === 'net' && { backgroundColor: colors.surfaceContainerLowest }]}
                onPress={() => {
                  triggerLightHaptic();
                  setImportMode('net');
                }}
              >
                <Text style={[styles.modeBtnText, { color: importMode === 'net' ? colors.primary : colors.onSurfaceVariant }]}>
                  Net Balances Only
                </Text>
              </TouchableOpacity>
            </View>

            {/* Member Mapping List */}
            <Text style={[styles.subLabel, { color: colors.onSurfaceVariant, marginTop: 6 }]}>
              Tap a row to match CSV person → SplitMate member
            </Text>
            <View style={styles.mappingList}>
              {parsed.members.map((csvName) => {
                const mappedUid = memberMapping[csvName];
                const matchedProfile = groupMembers.find((m) => m.uid === mappedUid);
                const net = parsed.netBalances[csvName] || 0;

                return (
                  <TouchableOpacity
                    key={csvName}
                    style={[styles.mappingRow, { borderColor: colors.divider, backgroundColor: colors.surfaceContainerLow }]}
                    onPress={() => cycleMappingForCsvMember(csvName)}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.csvMemberName, { color: colors.onSurface }]}>{csvName}</Text>
                      <Text
                        style={[
                          styles.csvNetText,
                          { color: net > 0.01 ? colors.positive : net < -0.01 ? colors.error : colors.onSurfaceVariant },
                        ]}
                      >
                        Net: {net >= 0 ? `+${formatCurrency(net)}` : `-${formatCurrency(Math.abs(net))}`}
                      </Text>
                    </View>

                    <MaterialIcons name="arrow-forward" size={16} color={colors.outline} />

                    <View
                      style={[
                        styles.mappedBadge,
                        {
                          backgroundColor: matchedProfile ? colors.primaryContainer : colors.surfaceContainerHigh,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.mappedBadgeText,
                          { color: matchedProfile ? colors.primary : colors.onSurfaceVariant },
                        ]}
                        numberOfLines={1}
                      >
                        {matchedProfile ? (matchedProfile.uid === currentUid ? `${matchedProfile.name} (You)` : matchedProfile.name) : 'Skip'}
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>

            <TouchableOpacity
              style={[
                styles.primaryBtn,
                {
                  backgroundColor: colors.positive,
                  opacity: importing || !selectedGroupId || mappedCount < 2 ? 0.55 : 1,
                  marginTop: 6,
                },
              ]}
              onPress={handleRunImport}
              disabled={importing || !selectedGroupId || mappedCount < 2}
            >
              {importing ? (
                <View style={styles.progressRow}>
                  <ActivityIndicator size="small" color="#FFFFFF" />
                  <Text style={styles.primaryBtnText}>{importProgress || 'Importing...'}</Text>
                </View>
              ) : (
                <Text style={styles.primaryBtnText}>
                  Import into {selectedGroup?.name || 'Group'}
                </Text>
              )}
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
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
    borderBottomWidth: 1,
  },
  backBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  title: { ...Typography.titleMd, fontWeight: '700' },
  scroll: { padding: Spacing.containerMargin, paddingBottom: 48, gap: Spacing.lg },
  card: {
    borderRadius: BorderRadius.xl,
    padding: Spacing.lg,
    borderWidth: 1,
    gap: Spacing.md,
    ...Shadows.card,
  },
  stepHeading: { ...Typography.titleMd, fontWeight: '700' },
  helperText: { ...Typography.bodySm, lineHeight: 18 },
  quickBtnRow: { flexDirection: 'row', gap: Spacing.sm },
  outlineBtn: {
    flex: 1,
    height: 42,
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  outlineBtnText: { ...Typography.labelMd, fontWeight: '700' },
  csvInput: {
    borderWidth: 1,
    borderRadius: BorderRadius.lg,
    padding: Spacing.md,
    minHeight: 112,
    fontSize: 12.5,
  },
  primaryBtn: {
    height: 46,
    borderRadius: BorderRadius.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { ...Typography.labelLg, color: '#FFFFFF', fontWeight: '700' },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statsBanner: {
    borderRadius: BorderRadius.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: 10,
  },
  statsText: { ...Typography.labelMd, fontWeight: '700' },
  subLabel: { ...Typography.labelMd, fontWeight: '600' },
  groupChips: { gap: Spacing.xs, paddingVertical: 2 },
  groupChip: {
    paddingHorizontal: Spacing.md,
    paddingVertical: 8,
    borderRadius: BorderRadius.full,
  },
  groupChipText: { ...Typography.labelMd, fontWeight: '600' },
  modeRow: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: BorderRadius.md,
    gap: 4,
  },
  modeBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: BorderRadius.sm,
    alignItems: 'center',
  },
  modeBtnText: { ...Typography.labelMd, fontWeight: '700' },
  mappingList: { gap: Spacing.xs },
  mappingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.sm + 2,
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
  },
  csvMemberName: { ...Typography.titleSm, fontWeight: '700' },
  csvNetText: { ...Typography.bodySm, fontSize: 11.5 },
  mappedBadge: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: BorderRadius.full,
    maxWidth: 130,
  },
  mappedBadgeText: { ...Typography.labelMd, fontWeight: '700' },
});
