import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Platform,
  Modal,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Colors, Spacing, BorderRadius, Typography, Shadows } from '../theme';
import { useTheme } from '../context/ThemeContext';
import { useDialog } from '../context/DialogContext';
import { triggerLightHaptic } from '../utils/haptics';
import { formatCurrency } from '../services/currencyService';
import { Image } from 'react-native';
import { SmartImage } from './SmartImage';
import type { ScannedExpensePatch } from './ReceiptScannerModal';
import { ImagePreviewModal } from './ImagePreviewModal';
import { Switch } from 'react-native';
import { getExpenseBillingMonth, getCurrentBillingMonth } from '../utils/dateUtils';
import { auth } from '../config/firebase';
import {
  subscribeToUserProfile,
  saveUserCustomCategoriesInFirestore,
  getCategoryUsageKey,
  CATEGORY_USAGE_STORAGE_PREFIX,
} from '../services/firestoreService';

export interface RecurringConfig {
  isRecurring: boolean;
  frequency: 'weekly' | 'monthly' | 'yearly';
  startDate: string; // 'YYYY-MM-DD'
  endDate: string | null; // 'YYYY-MM-DD' | null
}

export interface ExpenseFormData {
  title: string;
  amount: number;
  paidBy: string;
  paidByDetails?: Record<string, number>;
  splitType: 'equal' | 'exact' | 'percentage' | 'shares';
  splitDetails: Record<string, number>;
  splitShares?: Record<string, number>;
  category: string;
  date?: string;
  billingMonth?: string; // 'YYYY-MM'
  notes?: string;
  receiptUrl?: string;
  recurringConfig?: RecurringConfig;
}

interface Member {
  uid: string;
  name: string;
  photoUrl?: string;
  photoThumbnailUrl?: string;
}

interface ExpenseFormProps {
  members: Member[];
  initialData?: Partial<ExpenseFormData>;
  initialBillingMonth?: string;
  initialRecurring?: boolean;
  onPickReceipt: () => void;
  onRemoveReceipt: () => void;
  onScanReceipt?: () => void;
  isScanningReceipt?: boolean;
  scannedReceiptPatch?: ScannedExpensePatch | null;
  onSubmit: (data: ExpenseFormData) => void;
  submitting?: boolean;
  submitLabel?: string;
  isUploading?: boolean;
  progress?: number;
}

export const CATEGORIES = ['🍕 Food', '🚕 Travel', '🏠 Rent', '🎬 Fun', '🛒 Shopping', '💊 Health', '📦 Other'];
const CUSTOM_CATEGORY_EMOJIS = ['🏷️', '⚡', '🧹', '⛽', '🐶', '👶', '🎁', '🏋️', '📚', '☕'];
const CUSTOM_CATS_STORAGE_PREFIX = '@splitmate_custom_categories_';
const SPLIT_TYPES = [
  { id: 'equal', label: 'Equal' },
  { id: 'exact', label: 'Amount' },
  { id: 'percentage', label: 'By %' },
  { id: 'shares', label: 'Shares' },
] as const;

export default function ExpenseForm({
  members,
  initialData,
  initialBillingMonth,
  initialRecurring = false,
  onPickReceipt,
  onRemoveReceipt,
  onScanReceipt,
  isScanningReceipt = false,
  scannedReceiptPatch = null,
  onSubmit,
  submitting = false,
  submitLabel = 'Save Expense',
  isUploading = false,
  progress = 0,
}: ExpenseFormProps) {
  const { colors } = useTheme();
  const dialog = useDialog();

  const formatAmountForDisplay = (text: string) => {
    if (!text) return '';
    const cleanText = text.replace(/[^0-9.]/g, '');
    const parts = cleanText.split('.');
    if (parts.length > 2) return '';
    if (parts[1] && parts[1].length > 2) parts[1] = parts[1].slice(0, 2);
    const rawValue = parts.join('.');
    if (rawValue === '') return '';
    
    let integerPart = parts[0];
    const decimalPart = parts.length > 1 ? '.' + parts[1] : '';
    if (integerPart.length > 3) {
      let lastThree = integerPart.substring(integerPart.length - 3);
      let otherParts = integerPart.substring(0, integerPart.length - 3);
      if (otherParts !== '') {
        otherParts = otherParts.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
        integerPart = otherParts + ',' + lastThree;
      }
    }
    return integerPart + decimalPart;
  };

  const [description, setDescription] = useState(initialData?.title || '');
  const initialAmountStr = initialData?.amount?.toString() || '';
  const [amount, setAmount] = useState(initialAmountStr);
  const [displayAmount, setDisplayAmount] = useState(formatAmountForDisplay(initialAmountStr));

  const handleAmountChange = (text: string) => {
    // Remove everything except numbers and one decimal point
    const cleanText = text.replace(/[^0-9.]/g, '');
    const parts = cleanText.split('.');

    // Prevent multiple decimal points
    if (parts.length > 2) return;

    // Limit decimal places to 2
    if (parts[1] && parts[1].length > 2) {
      parts[1] = parts[1].slice(0, 2);
    }

    const rawValue = parts.join('.');
    setAmount(rawValue);

    // If in "Exact" mode, we should probably clear custom amounts as the total changed
    if (splitType === 'exact') {
      setCustomAmounts({});
    }

    // Format for display with separators (Indian style if possible, or standard)
    if (rawValue === '') {
      setDisplayAmount('');
      return;
    }

    let integerPart = parts[0];
    const decimalPart = parts.length > 1 ? '.' + parts[1] : '';

    // Indian formatting logic: Last 3 digits grouped, then groups of 2
    // e.g. 12,34,567
    if (integerPart.length > 3) {
      let lastThree = integerPart.substring(integerPart.length - 3);
      let otherParts = integerPart.substring(0, integerPart.length - 3);
      if (otherParts !== '') {
        otherParts = otherParts.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
        integerPart = otherParts + ',' + lastThree;
      }
    }

    setDisplayAmount(integerPart + decimalPart);
  };

  const [selectedCategory, setSelectedCategory] = useState(initialData?.category || '🍕 Food');
  const [customCategories, setCustomCategories] = useState<string[]>([]);
  const [categoryUsage, setCategoryUsage] = useState<Record<string, number>>({});
  const [showCustomCategoryModal, setShowCustomCategoryModal] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryEmoji, setNewCategoryEmoji] = useState('🏷️');
  const [savingCustomCategory, setSavingCustomCategory] = useState(false);
  const hasManualCategoryRef = useRef(Boolean(initialData?.category));

  const currentUid = auth.currentUser?.uid;

  useEffect(() => {
    if (!currentUid) return;
    let mounted = true;

    AsyncStorage.getItem(CUSTOM_CATS_STORAGE_PREFIX + currentUid)
      .then((raw) => {
        if (!mounted || !raw) return;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setCustomCategories(parsed.filter((c) => typeof c === 'string'));
      })
      .catch(() => {});

    AsyncStorage.getItem(CATEGORY_USAGE_STORAGE_PREFIX + currentUid)
      .then((raw) => {
        if (!mounted || !raw) return;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') setCategoryUsage(parsed);
      })
      .catch(() => {});

    const unsub = subscribeToUserProfile(currentUid, (profile) => {
      if (!profile) return;
      if (Array.isArray(profile.customCategories)) {
        setCustomCategories(profile.customCategories);
        AsyncStorage.setItem(
          CUSTOM_CATS_STORAGE_PREFIX + currentUid,
          JSON.stringify(profile.customCategories)
        ).catch(() => {});
      }
      if (profile.categoryUsage && typeof profile.categoryUsage === 'object') {
        setCategoryUsage((prev) => {
          const merged: Record<string, number> = { ...prev };
          Object.entries(profile.categoryUsage!).forEach(([k, v]) => {
            merged[k] = Math.max(Number(merged[k]) || 0, Number(v) || 0);
          });
          AsyncStorage.setItem(
            CATEGORY_USAGE_STORAGE_PREFIX + currentUid,
            JSON.stringify(merged)
          ).catch(() => {});
          return merged;
        });
      }
    });

    return () => {
      mounted = false;
      unsub();
    };
  }, [currentUid]);

  const allCategories = useMemo(() => {
    const merged = [...CATEGORIES];
    const seen = new Set(merged.map((c) => getCategoryUsageKey(c)));
    const pushUnique = (cat?: string) => {
      if (!cat || !cat.trim()) return;
      const key = getCategoryUsageKey(cat);
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(cat.trim());
      }
    };
    customCategories.forEach(pushUnique);
    if (initialData?.category) pushUnique(initialData.category);

    // Priority sort: most frequently used categories first, least used / unused last (stable on ties)
    return merged
      .map((cat, idx) => ({
        cat,
        idx,
        count: Number(categoryUsage[getCategoryUsageKey(cat)]) || 0,
      }))
      .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.idx - b.idx))
      .map((item) => item.cat);
  }, [customCategories, initialData?.category, categoryUsage]);

  // For new expenses, default selection automatically to the #1 most used category unless user already picked one
  useEffect(() => {
    if (hasManualCategoryRef.current || allCategories.length === 0) return;
    const topCategory = allCategories[0];
    const topCount = Number(categoryUsage[getCategoryUsageKey(topCategory)]) || 0;
    if (topCount > 0 && selectedCategory !== topCategory) {
      setSelectedCategory(topCategory);
    }
  }, [allCategories, categoryUsage, selectedCategory]);

  const customCategorySet = useMemo(() => new Set(customCategories), [customCategories]);

  const handleCreateCustomCategory = async () => {
    const cleanedName = newCategoryName.trim().replace(/\s+/g, ' ');
    if (!cleanedName) {
      dialog.showWarning('Required', 'Please enter a category name.');
      return;
    }

    const inputKey = getCategoryUsageKey(cleanedName);
    const existingMatch = allCategories.find((cat) => getCategoryUsageKey(cat) === inputKey);
    if (existingMatch) {
      hasManualCategoryRef.current = true;
      setSelectedCategory(existingMatch);
      setShowCustomCategoryModal(false);
      setNewCategoryName('');
      return;
    }

    const formatted = `${newCategoryEmoji} ${cleanedName}`;
    const updated = [...customCategories, formatted];
    setSavingCustomCategory(true);
    try {
      hasManualCategoryRef.current = true;
      setCustomCategories(updated);
      setSelectedCategory(formatted);
      if (currentUid) {
        await AsyncStorage.setItem(
          CUSTOM_CATS_STORAGE_PREFIX + currentUid,
          JSON.stringify(updated)
        ).catch(() => {});
        await saveUserCustomCategoriesInFirestore(currentUid, updated);
      }
      setShowCustomCategoryModal(false);
      setNewCategoryName('');
    } catch {
      dialog.showError('Error', 'Could not save custom category. Please try again.');
    } finally {
      setSavingCustomCategory(false);
    }
  };

  const handleRemoveCustomCategory = (cat: string) => {
    if (!customCategorySet.has(cat)) return;
    dialog.showConfirm(
      'Remove Category',
      `Remove "${cat}" from your saved custom categories? Past expenses with this category will remain unchanged.`,
      async () => {
        const updated = customCategories.filter((c) => c !== cat);
        setCustomCategories(updated);
        if (selectedCategory === cat) setSelectedCategory('📦 Other');
        if (currentUid) {
          await AsyncStorage.setItem(
            CUSTOM_CATS_STORAGE_PREFIX + currentUid,
            JSON.stringify(updated)
          ).catch(() => {});
          saveUserCustomCategoriesInFirestore(currentUid, updated).catch(() => {});
        }
      },
      { confirmText: 'Remove', destructive: true }
    );
  };
  const [splitType, setSplitType] = useState<'equal' | 'exact' | 'percentage' | 'shares'>(initialData?.splitType || 'equal');
  const [paidByUserId, setPaidByUserId] = useState<string>(initialData?.paidBy || members[0]?.uid || '');
  const [isMultiPayer, setIsMultiPayer] = useState<boolean>(() => {
    if (!initialData?.paidByDetails) return false;
    return Object.values(initialData.paidByDetails).filter((v) => v > 0).length > 1;
  });
  const [customPaidAmounts, setCustomPaidAmounts] = useState<Record<string, string>>(() => {
    if (initialData?.paidByDetails) {
      return Object.fromEntries(
        Object.entries(initialData.paidByDetails)
          .filter(([, v]) => v > 0)
          .map(([k, v]) => [k, v.toFixed(2).replace(/\.00$/, '')])
      );
    }
    return {};
  });
  const [paidManuallyEdited, setPaidManuallyEdited] = useState<Set<string>>(() => {
    if (initialData?.paidByDetails) {
      return new Set(Object.keys(initialData.paidByDetails));
    }
    return new Set();
  });

  const getInitialDate = (): Date => {
    if (initialData?.date) {
      const d = new Date(initialData.date);
      if (!isNaN(d.getTime())) return d;
    }
    const targetMonth = initialBillingMonth || initialData?.billingMonth;
    if (targetMonth && targetMonth !== 'ALL' && targetMonth !== getCurrentBillingMonth()) {
      const parts = targetMonth.split('-');
      if (parts.length === 2) {
        const year = parseInt(parts[0], 10);
        const month = parseInt(parts[1], 10) - 1;
        if (!isNaN(year) && !isNaN(month)) {
          return new Date(year, month, 1);
        }
      }
    }
    return new Date();
  };

  const [date, setDate] = useState<Date>(getInitialDate);
  const [notes, setNotes] = useState(initialData?.notes || '');
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showImagePreview, setShowImagePreview] = useState(false);

  const [isRecurring, setIsRecurring] = useState(initialRecurring);
  const [frequency, setFrequency] = useState<'weekly' | 'monthly' | 'yearly'>('monthly');
  const [startDate, setStartDate] = useState<Date>(getInitialDate);
  const [endDate, setEndDate] = useState<Date | null>(null);
  const [showStartDatePicker, setShowStartDatePicker] = useState(false);
  const [showEndDatePicker, setShowEndDatePicker] = useState(false);

  const [customAmounts, setCustomAmounts] = useState<Record<string, string>>(() => {
    if (initialData?.splitType === 'exact' && initialData.splitDetails) {
      return Object.fromEntries(Object.entries(initialData.splitDetails).map(([k, v]) => [k, v.toString()]));
    }
    return {};
  });
  
  const [customPercentages, setCustomPercentages] = useState<Record<string, string>>(() => {
    if (initialData?.splitType === 'percentage' && initialData.splitDetails && initialData.amount) {
      return Object.fromEntries(Object.entries(initialData.splitDetails).map(([k, v]) => [k, ((v / initialData.amount!) * 100).toFixed(2).replace(/\.00$/, '')]));
    }
    return {};
  });

  const [selectedEqualMap, setSelectedEqualMap] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    const hasInitialEqual =
      initialData?.splitType === 'equal' &&
      initialData.splitDetails &&
      Object.keys(initialData.splitDetails).length > 0 &&
      Object.values(initialData.splitDetails).some((v) => v > 0);

    members.forEach((m) => {
      map[m.uid] = hasInitialEqual ? (initialData!.splitDetails![m.uid] || 0) > 0 : true;
    });
    return map;
  });

  const [customShares, setCustomShares] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    if (initialData?.splitType === 'shares' && initialData.splitShares) {
      members.forEach((m) => {
        const s = initialData.splitShares?.[m.uid];
        map[m.uid] = s !== undefined ? String(s) : '0';
      });
    } else if (initialData?.splitType === 'shares' && initialData.splitDetails) {
      const positiveVals = Object.values(initialData.splitDetails).filter((v) => v > 0);
      const minVal = positiveVals.length > 0 ? Math.min(...positiveVals) : 1;
      members.forEach((m) => {
        const amt = initialData.splitDetails?.[m.uid] || 0;
        if (amt <= 0) {
          map[m.uid] = '0';
        } else {
          const ratio = Math.round((amt / minVal) * 100) / 100;
          map[m.uid] = String(ratio);
        }
      });
    } else {
      members.forEach((m) => {
        map[m.uid] = '1';
      });
    }
    return map;
  });

  useEffect(() => {
    setSelectedEqualMap((prev) => {
      let changed = false;
      const next = { ...prev };
      members.forEach((m) => {
        if (!(m.uid in next)) {
          next[m.uid] = true;
          changed = true;
        }
      });
      return changed ? next : prev;
    });
    setCustomShares((prev) => {
      let changed = false;
      const next = { ...prev };
      members.forEach((m) => {
        if (!(m.uid in next)) {
          next[m.uid] = '1';
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [members]);

  const toggleEqualMember = (uid: string) => {
    triggerLightHaptic();
    setSelectedEqualMap((prev) => ({
      ...prev,
      [uid]: !(prev[uid] ?? true),
    }));
  };

  const toggleSelectAllEqual = () => {
    triggerLightHaptic();
    const allSelected = members.every((m) => selectedEqualMap[m.uid] ?? true);
    const next: Record<string, boolean> = {};
    members.forEach((m) => {
      next[m.uid] = !allSelected;
    });
    setSelectedEqualMap(next);
  };

  const handleCustomShareChange = (uid: string, val: string) => {
    const cleanVal = val.replace(/[^0-9.]/g, '');
    const parts = cleanVal.split('.');
    if (parts.length > 2) return;
    setCustomShares((prev) => ({ ...prev, [uid]: cleanVal }));
  };

  const handleShareStep = (uid: string, delta: number) => {
    triggerLightHaptic();
    setCustomShares((prev) => {
      const current = parseFloat(prev[uid] ?? '1') || 0;
      const nextVal = Math.max(0, Math.round((current + delta) * 100) / 100);
      return { ...prev, [uid]: String(nextVal) };
    });
  };
  const [manuallyEdited, setManuallyEdited] = useState<Set<string>>(() => {
    if (initialData?.splitDetails && initialData.splitType !== 'equal') {
      return new Set(Object.keys(initialData.splitDetails));
    }
    return new Set();
  });

  const handleCustomAmountChange = (uid: string, val: string) => {
    const cleanVal = val.replace(/[^0-9.]/g, '');
    const updated = { ...customAmounts, [uid]: cleanVal };
    const newEdited = new Set(manuallyEdited).add(uid);
    setManuallyEdited(newEdited);

    // Auto-calculate for the "remaining" person
    // Remaining person is the only one NOT in newEdited, OR the last one in members list if all are in newEdited
    const notEdited = members.filter(m => !newEdited.has(m.uid));

    if (notEdited.length === 1 && cleanVal !== '' && parsedAmount > 0) {
      const targetUid = notEdited[0].uid;
      const othersSum = members
        .filter(m => m.uid !== targetUid)
        .reduce((acc, m) => acc + (parseFloat(updated[m.uid] || '0') || 0), 0);

      const remaining = Math.max(0, parsedAmount - othersSum);
      updated[targetUid] = remaining.toFixed(2).replace(/\.00$/, '');
    }
    setCustomAmounts(updated);
  };

  const handleCustomPercentageChange = (uid: string, val: string) => {
    const cleanVal = val.replace(/[^0-9.]/g, '');
    const updated = { ...customPercentages, [uid]: cleanVal };
    const newEdited = new Set(manuallyEdited).add(uid);
    setManuallyEdited(newEdited);

    // Auto-calculate for the "remaining" person
    const notEdited = members.filter(m => !newEdited.has(m.uid));

    if (notEdited.length === 1 && cleanVal !== '') {
      const targetUid = notEdited[0].uid;
      const othersSum = members
        .filter(m => m.uid !== targetUid)
        .reduce((acc, m) => acc + (parseFloat(updated[m.uid] || '0') || 0), 0);

      const remaining = Math.max(0, 100 - othersSum);
      updated[targetUid] = remaining.toFixed(2).replace(/\.00$/, '');
    }
    setCustomPercentages(updated);
  };

  const handlePickReceipt = () => {
    onPickReceipt();
  };

  const handleRemoveReceipt = () => {
    onRemoveReceipt();
  };

  const parsedAmount = parseFloat(amount) || 0;
  const selectedEqualMembers = members.filter((m) => selectedEqualMap[m.uid] ?? true);
  const numSelectedEqual = selectedEqualMembers.length;
  const perPersonEqual = parsedAmount > 0 && numSelectedEqual > 0 ? parsedAmount / numSelectedEqual : 0;
  const totalShares = members.reduce((sum, m) => sum + Math.max(0, parseFloat(customShares[m.uid] || '0') || 0), 0);
  const totalCustomPaid = members.reduce(
    (sum, m) => sum + Math.max(0, parseFloat(customPaidAmounts[m.uid] || '0') || 0),
    0
  );

  useEffect(() => {
    if (!scannedReceiptPatch) return;
    if (scannedReceiptPatch.title) {
      setDescription(scannedReceiptPatch.title);
    }
    if (typeof scannedReceiptPatch.amount === 'number' && scannedReceiptPatch.amount > 0) {
      const amtStr = scannedReceiptPatch.amount.toFixed(2).replace(/\.00$/, '');
      setAmount(amtStr);
      setDisplayAmount(formatAmountForDisplay(amtStr));
    }
    if (scannedReceiptPatch.category && CATEGORIES.includes(scannedReceiptPatch.category)) {
      hasManualCategoryRef.current = true;
      setSelectedCategory(scannedReceiptPatch.category);
    }
    if (scannedReceiptPatch.date) {
      const parsedDate = new Date(scannedReceiptPatch.date);
      if (!isNaN(parsedDate.getTime())) {
        setDate(parsedDate);
      }
    }
    if (scannedReceiptPatch.notes !== undefined) {
      setNotes(scannedReceiptPatch.notes);
    }
    if (scannedReceiptPatch.splitType === 'exact' && scannedReceiptPatch.splitDetails) {
      setSplitType('exact');
      setCustomAmounts(
        Object.fromEntries(
          Object.entries(scannedReceiptPatch.splitDetails).map(([uid, val]) => [
            uid,
            val.toFixed(2).replace(/\.00$/, ''),
          ])
        )
      );
      setManuallyEdited(new Set(Object.keys(scannedReceiptPatch.splitDetails)));
    } else if (scannedReceiptPatch.splitType === 'equal') {
      setSplitType('equal');
    }
  }, [scannedReceiptPatch?.nonce]);

  const handleToggleMultiPayer = () => {
    triggerLightHaptic();
    if (!isMultiPayer) {
      const hasAnyValue = Object.values(customPaidAmounts).some((v) => (parseFloat(v) || 0) > 0);
      if (!hasAnyValue && parsedAmount > 0 && paidByUserId) {
        setCustomPaidAmounts({
          [paidByUserId]: parsedAmount.toFixed(2).replace(/\.00$/, ''),
        });
        setPaidManuallyEdited(new Set([paidByUserId]));
      }
      setIsMultiPayer(true);
    }
  };

  const handleCustomPaidAmountChange = (uid: string, val: string) => {
    const cleanVal = val.replace(/[^0-9.]/g, '');
    const updated = { ...customPaidAmounts, [uid]: cleanVal };
    const newEdited = new Set(paidManuallyEdited).add(uid);
    setPaidManuallyEdited(newEdited);

    // Auto-complete remaining amount if exactly one member hasn't been edited yet (useful for 2-payer bills)
    const notEdited = members.filter((m) => !newEdited.has(m.uid));
    if (notEdited.length === 1 && cleanVal !== '' && parsedAmount > 0) {
      const targetUid = notEdited[0].uid;
      const othersSum = members
        .filter((m) => m.uid !== targetUid)
        .reduce((acc, m) => acc + (parseFloat(updated[m.uid] || '0') || 0), 0);
      const remaining = Math.max(0, parsedAmount - othersSum);
      updated[targetUid] = remaining.toFixed(2).replace(/\.00$/, '');
    }
    setCustomPaidAmounts(updated);
  };

  const handleSplitTypeChange = (type: 'equal' | 'exact' | 'percentage' | 'shares') => {
    triggerLightHaptic();
    setSplitType(type);
    setManuallyEdited(new Set());
  };

  const calculateSplitDetails = (): Record<string, number> | null => {
    const details: Record<string, number> = {};

    if (splitType === 'equal') {
      if (numSelectedEqual === 0) {
        dialog.showWarning('Select Members', 'Please select at least one member to split this expense.');
        return null;
      }

      const share = Math.floor((parsedAmount / numSelectedEqual) * 100) / 100;
      const remainder = Math.round((parsedAmount - (share * numSelectedEqual)) * 100) / 100;

      let firstAssigned = false;
      members.forEach((m) => {
        const isSelected = selectedEqualMap[m.uid] ?? true;
        if (!isSelected) {
          details[m.uid] = 0;
        } else if (!firstAssigned) {
          details[m.uid] = Math.round((share + remainder) * 100) / 100;
          firstAssigned = true;
        } else {
          details[m.uid] = share;
        }
      });
      return details;
    }

    if (splitType === 'shares') {
      if (totalShares <= 0) {
        dialog.showWarning('Invalid Shares', 'At least one member must have more than 0 shares.');
        return null;
      }

      const activeShareMembers = members.filter((m) => (parseFloat(customShares[m.uid] || '0') || 0) > 0);
      let runningSum = 0;

      members.forEach((m) => {
        const memberShareUnits = Math.max(0, parseFloat(customShares[m.uid] || '0') || 0);
        if (memberShareUnits <= 0) {
          details[m.uid] = 0;
          return;
        }
        const isLastActive = activeShareMembers[activeShareMembers.length - 1]?.uid === m.uid;
        if (isLastActive) {
          details[m.uid] = Math.round((parsedAmount - runningSum) * 100) / 100;
        } else {
          const shareAmount = Math.round(((parsedAmount * memberShareUnits) / totalShares) * 100) / 100;
          details[m.uid] = shareAmount;
          runningSum = Math.round((runningSum + shareAmount) * 100) / 100;
        }
      });
      return details;
    }

    if (splitType === 'exact') {
      let sum = 0;
      for (const m of members) {
        const val = parseFloat(customAmounts[m.uid] || '0') || 0;
        details[m.uid] = Math.round(val * 100) / 100;
        sum += details[m.uid];
      }
      if (Math.abs(sum - parsedAmount) > 0.01) {
        dialog.showWarning(
          'Split Amount Mismatch',
          `The sum of individual amounts (${formatCurrency(sum)}) must equal total expense amount (${formatCurrency(parsedAmount)}). Difference: ${formatCurrency(Math.abs(sum - parsedAmount))}`
        );
        return null;
      }
      return details;
    }

    if (splitType === 'percentage') {
      let pctSum = 0;
      let calculatedSum = 0;

      for (let i = 0; i < members.length; i++) {
        const m = members[i];
        const pct = parseFloat(customPercentages[m.uid] || '0') || 0;
        pctSum += pct;

        if (i === members.length - 1) {
          // Last person gets the remaining balance to ensure total matches exactly
          details[m.uid] = Math.round((parsedAmount - calculatedSum) * 100) / 100;
        } else {
          const share = Math.round(((parsedAmount * pct) / 100) * 100) / 100;
          details[m.uid] = share;
          calculatedSum += share;
        }
      }

      if (Math.abs(pctSum - 100) > 0.01) {
        dialog.showWarning(
          'Percentage Mismatch',
          `The total percentage shares must add up to 100%. Current sum: ${pctSum.toFixed(1)}%.`
        );
        return null;
      }
      return details;
    }

    return details;
  };

  const handlePressSubmit = () => {
    if (!description.trim()) {
      dialog.showWarning('Description Required', 'Please enter an expense description.');
      return;
    }
    if (parsedAmount <= 0) {
      dialog.showWarning('Invalid Amount', 'Please enter a valid amount greater than 0.');
      return;
    }

    const splitDetails = calculateSplitDetails();
    if (!splitDetails) return;

    let effectivePaidBy = paidByUserId;
    let effectivePaidByDetails: Record<string, number> | undefined;

    if (isMultiPayer && members.length > 1) {
      const paidMap: Record<string, number> = {};
      let paidSum = 0;
      for (const m of members) {
        const val = Math.round((parseFloat(customPaidAmounts[m.uid] || '0') || 0) * 100) / 100;
        if (val > 0) {
          paidMap[m.uid] = val;
          paidSum += val;
        }
      }

      if (Object.keys(paidMap).length === 0) {
        dialog.showWarning('Payer Required', 'Please enter how much at least one member paid.');
        return;
      }

      if (Math.abs(paidSum - parsedAmount) > 0.01) {
        dialog.showWarning(
          'Paid Amount Mismatch',
          `Total paid (${formatCurrency(paidSum)}) must equal expense amount (${formatCurrency(parsedAmount)}). Difference: ${formatCurrency(Math.abs(paidSum - parsedAmount))}`
        );
        return;
      }

      // Keep largest payer in legacy `paidBy` field for backward compatibility with older app versions
      const sortedPayers = Object.entries(paidMap).sort((a, b) => b[1] - a[1]);
      effectivePaidBy = sortedPayers[0][0];
      if (Object.keys(paidMap).length > 1) {
        effectivePaidByDetails = paidMap;
      } else if (initialData?.paidByDetails) {
        // Switching an edited multi-payer expense down to 1 payer replaces stale paidByDetails
        effectivePaidByDetails = { [effectivePaidBy]: parsedAmount };
      }
    } else if (initialData?.paidByDetails) {
      // Switching an edited multi-payer expense back to single-payer replaces stale paidByDetails
      effectivePaidByDetails = { [effectivePaidBy]: parsedAmount };
    }

    const formatDateStr = (d: Date): string => {
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      return `${yyyy}-${mm}-${dd}`;
    };

    const resolvedBillingMonth = getExpenseBillingMonth({ date: date.toISOString() });
    const parsedShareMap: Record<string, number> | undefined =
      splitType === 'shares'
        ? Object.fromEntries(
            members.map((m) => [m.uid, Math.max(0, parseFloat(customShares[m.uid] || '0') || 0)])
          )
        : undefined;

    const data: ExpenseFormData = {
      title: description.trim(),
      amount: parsedAmount,
      paidBy: effectivePaidBy,
      ...(effectivePaidByDetails ? { paidByDetails: effectivePaidByDetails } : {}),
      splitType,
      splitDetails,
      ...(parsedShareMap ? { splitShares: parsedShareMap } : {}),
      category: selectedCategory,
      date: date.toISOString(),
      billingMonth: resolvedBillingMonth,
      notes: notes.trim(),
      receiptUrl: initialData?.receiptUrl || '',
      recurringConfig: isRecurring
        ? {
            isRecurring: true,
            frequency,
            startDate: formatDateStr(startDate),
            endDate: endDate ? formatDateStr(endDate) : null,
          }
        : undefined,
    };

    onSubmit(data);
  };

  const formatDateShort = (d: Date) => {
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  };

  return (
    <ScrollView
      style={[styles.form, { backgroundColor: colors.background }]}
      contentContainerStyle={{ backgroundColor: colors.background }}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {/* Amount Input */}
      <View
        style={[
          styles.amountCard,
          { backgroundColor: colors.primary },
          onScanReceipt ? styles.amountCardSplit : null,
        ]}
      >
        {onScanReceipt && (
          <>
            <TouchableOpacity
              style={[
                styles.inlineScanZone,
                { opacity: isUploading || isScanningReceipt ? 0.85 : 1 },
              ]}
              onPress={() => {
                triggerLightHaptic();
                onScanReceipt();
              }}
              disabled={isUploading || isScanningReceipt}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityLabel="Scan receipt to auto-fill amount and details"
            >
              <View style={styles.inlineScanBtn}>
                {isScanningReceipt || isUploading ? (
                  <ActivityIndicator size="small" color={colors.onPrimary} />
                ) : (
                  <MaterialIcons name="document-scanner" size={26} color={colors.onPrimary} />
                )}
              </View>
              <Text style={[styles.inlineScanText, { color: colors.onPrimary }]}>
                {isScanningReceipt ? 'Reading...' : isUploading ? `${progress}%` : 'Scan\nReceipt'}
              </Text>
            </TouchableOpacity>
            <View style={styles.amountCardDivider} />
          </>
        )}

        <View style={styles.amountMainZone}>
          <Text style={[styles.amountLabel, { color: '#E0F2FE' }]}>Total Amount</Text>
          <View style={styles.amountInputRow}>
            <Text style={[styles.amountCurrency, { color: colors.onPrimary }]}>₹</Text>
            <TextInput
              style={[styles.amountInput, { color: colors.onPrimary }]}
              value={displayAmount}
              onChangeText={handleAmountChange}
              placeholder="0"
              placeholderTextColor="rgba(255,255,255,0.6)"
              keyboardType="decimal-pad"
              autoFocus={!initialData?.amount}
            />
          </View>
        </View>
      </View>

      {/* Description */}
      <View style={styles.field}>
        <Text style={[styles.fieldLabel, { color: colors.onSurfaceVariant }]}>Description</Text>
        <TextInput
          style={[styles.textInput, { borderColor: colors.outlineVariant, backgroundColor: colors.surfaceContainerLowest, color: colors.onSurface }]}
          value={description}
          onChangeText={setDescription}
          placeholder="e.g. Dinner, Taxi, Groceries"
          placeholderTextColor={colors.outline}
        />
      </View>

      {/* Category Chips */}
      <View style={styles.field}>
        <View style={styles.categoryLabelRow}>
          <Text style={[styles.fieldLabel, { color: colors.onSurfaceVariant }]}>Category</Text>
          {customCategories.length > 0 && (
            <Text style={[styles.categoryHint, { color: colors.outline }]}>Hold custom tag to remove</Text>
          )}
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
          {allCategories.map((cat) => (
            <TouchableOpacity
              key={cat}
              style={[
                styles.chip,
                { backgroundColor: colors.surfaceContainer },
                selectedCategory === cat && { backgroundColor: colors.primaryFixed, borderColor: colors.primary, borderWidth: 1 }
              ]}
              onPress={() => {
                triggerLightHaptic();
                hasManualCategoryRef.current = true;
                setSelectedCategory(cat);
              }}
              onLongPress={customCategorySet.has(cat) ? () => handleRemoveCustomCategory(cat) : undefined}
              delayLongPress={400}
            >
              <Text style={[styles.chipText, { color: colors.onSurfaceVariant }, selectedCategory === cat && { color: colors.primary, fontWeight: '600' }]}>
                {cat}
              </Text>
            </TouchableOpacity>
          ))}
          <TouchableOpacity
            style={[
              styles.chip,
              styles.addCustomChip,
              {
                backgroundColor: colors.surfaceContainerLow,
                borderColor: colors.primary,
              },
            ]}
            onPress={() => {
              triggerLightHaptic();
              setNewCategoryName('');
              setNewCategoryEmoji('🏷️');
              setShowCustomCategoryModal(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="Add custom category"
          >
            <MaterialIcons name="add" size={16} color={colors.primary} />
            <Text style={[styles.chipText, { color: colors.primary, fontWeight: '700' }]}>Custom</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>

      {/* Paid By */}
      <View style={styles.field}>
        <View style={styles.breakdownHeaderRow}>
          <Text style={[styles.fieldLabel, { color: colors.onSurfaceVariant }]}>Paid by</Text>
          {isMultiPayer && parsedAmount > 0 && (
            <Text
              style={[
                styles.selectAllText,
                {
                  color:
                    Math.abs(totalCustomPaid - parsedAmount) <= 0.01
                      ? colors.secondary
                      : totalCustomPaid > parsedAmount
                      ? colors.error
                      : colors.primary,
                },
              ]}
            >
              {Math.abs(totalCustomPaid - parsedAmount) <= 0.01
                ? 'Balanced'
                : totalCustomPaid > parsedAmount
                ? `Over by ${formatCurrency(totalCustomPaid - parsedAmount)}`
                : `${formatCurrency(parsedAmount - totalCustomPaid)} remaining`}
            </Text>
          )}
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
          {members.map((m) => {
            const isPaid = !isMultiPayer && paidByUserId === m.uid;
            return (
              <TouchableOpacity
                key={m.uid}
                style={[
                  styles.paidChip,
                  { backgroundColor: colors.surfaceContainer },
                  isPaid && { backgroundColor: colors.primary }
                ]}
                onPress={() => {
                  triggerLightHaptic();
                  setIsMultiPayer(false);
                  setPaidByUserId(m.uid);
                }}
              >
                <Text style={[styles.paidChipText, { color: colors.onSurfaceVariant }, isPaid && { color: colors.onPrimary, fontWeight: '600' }]}>
                  {m.name}
                </Text>
              </TouchableOpacity>
            );
          })}
          {members.length > 1 && (
            <TouchableOpacity
              style={[
                styles.paidChip,
                { backgroundColor: colors.surfaceContainer, flexDirection: 'row', alignItems: 'center', gap: 4 },
                isMultiPayer && { backgroundColor: colors.primary },
              ]}
              onPress={handleToggleMultiPayer}
            >
              <MaterialIcons
                name="group"
                size={15}
                color={isMultiPayer ? colors.onPrimary : colors.onSurfaceVariant}
              />
              <Text
                style={[
                  styles.paidChipText,
                  { color: colors.onSurfaceVariant },
                  isMultiPayer && { color: colors.onPrimary, fontWeight: '600' },
                ]}
              >
                Multiple
              </Text>
            </TouchableOpacity>
          )}
        </ScrollView>

        {isMultiPayer && members.length > 1 && (
          <View style={styles.multiPayerList}>
            {members.map((m) => {
              const paidVal = parseFloat(customPaidAmounts[m.uid] || '0') || 0;
              return (
                <View
                  key={`payer-${m.uid}`}
                  style={[
                    styles.memberRow,
                    {
                      backgroundColor: colors.surfaceContainerLowest,
                      borderColor: paidVal > 0 ? colors.primary + '55' : colors.outlineVariant,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.memberAvatar,
                      { backgroundColor: paidVal > 0 ? colors.primaryContainer : colors.surfaceContainer },
                    ]}
                  >
                    <Text
                      style={[
                        styles.memberInitial,
                        { color: paidVal > 0 ? colors.onPrimaryContainer : colors.onSurfaceVariant },
                      ]}
                    >
                      {m.name.charAt(0).toUpperCase()}
                    </Text>
                  </View>
                  <Text style={[styles.memberName, { color: colors.onSurface, flex: 1 }]}>{m.name}</Text>
                  <View
                    style={[
                      styles.customInputBox,
                      { borderColor: colors.outlineVariant, backgroundColor: colors.surfaceContainerLowest },
                    ]}
                  >
                    <Text style={[styles.customCurrency, { color: colors.onSurfaceVariant }]}>₹</Text>
                    <TextInput
                      style={[styles.customInput, { color: colors.onSurface }]}
                      value={customPaidAmounts[m.uid] || ''}
                      onChangeText={(val) => handleCustomPaidAmountChange(m.uid, val)}
                      placeholder="0"
                      placeholderTextColor={colors.outline}
                      keyboardType="numeric"
                    />
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </View>

      {/* Split Type */}
      <View style={styles.field}>
        <Text style={[styles.fieldLabel, { color: colors.onSurfaceVariant }]}>Split Type</Text>
        <View style={styles.splitTypeRow}>
          {SPLIT_TYPES.map((t) => {
            const isActive = splitType === t.id;
            return (
              <TouchableOpacity
                key={t.id}
                style={[
                  styles.splitBtn,
                  { backgroundColor: colors.surfaceContainer },
                  isActive && { backgroundColor: colors.primary }
                ]}
                onPress={() => handleSplitTypeChange(t.id)}
              >
                <Text style={[styles.splitBtnText, { color: colors.onSurfaceVariant }, isActive && { color: colors.onPrimary, fontWeight: '600' }]}>
                  {t.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {/* Breakdown */}
      <View style={styles.field}>
        <View style={styles.breakdownHeaderRow}>
          <Text style={[styles.fieldLabel, { color: colors.onSurfaceVariant }]}>Split Breakdown</Text>
          {splitType === 'equal' && members.length > 0 && (
            <TouchableOpacity onPress={toggleSelectAllEqual} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Text style={[styles.selectAllText, { color: colors.primary }]}>
                {numSelectedEqual === members.length ? `All ${members.length} selected` : `Select All (${numSelectedEqual}/${members.length})`}
              </Text>
            </TouchableOpacity>
          )}
          {splitType === 'shares' && (
            <Text style={[styles.selectAllText, { color: colors.onSurfaceVariant }]}>
              Total: {totalShares} {totalShares === 1 ? 'share' : 'shares'}
            </Text>
          )}
        </View>
        <View style={styles.membersList}>
          {members.map((m) => {
            const isEqualSelected = selectedEqualMap[m.uid] ?? true;
            const shareUnits = Math.max(0, parseFloat(customShares[m.uid] || '0') || 0);
            const computedShareAmt =
              splitType === 'shares' && totalShares > 0 && parsedAmount > 0
                ? Math.round(((parsedAmount * shareUnits) / totalShares) * 100) / 100
                : 0;

            let shareText = isEqualSelected ? formatCurrency(perPersonEqual) : 'Excluded';
            if (splitType === 'exact') {
              shareText = formatCurrency(parseFloat(customAmounts[m.uid] || '0'));
            } else if (splitType === 'percentage') {
              const pct = parseFloat(customPercentages[m.uid] || '0');
              const share = Math.round(((parsedAmount * pct) / 100) * 100) / 100;
              shareText = `${formatCurrency(share)} (${pct}%)`;
            }

            const RowWrapper: any = splitType === 'equal' ? TouchableOpacity : View;

            return (
              <RowWrapper
                key={m.uid}
                activeOpacity={0.75}
                onPress={splitType === 'equal' ? () => toggleEqualMember(m.uid) : undefined}
                style={[
                  styles.memberRow,
                  {
                    backgroundColor: colors.surfaceContainerLowest,
                    borderColor: splitType === 'equal' && isEqualSelected ? colors.primary + '45' : colors.divider,
                    opacity: splitType === 'equal' && !isEqualSelected ? 0.58 : 1,
                  },
                ]}
              >
                {splitType === 'equal' && (
                  <View
                    style={[
                      styles.checkboxBox,
                      {
                        borderColor: isEqualSelected ? colors.primary : colors.outline,
                        backgroundColor: isEqualSelected ? colors.primary : 'transparent',
                      },
                    ]}
                  >
                    {isEqualSelected && <MaterialIcons name="check" size={14} color={colors.onPrimary} />}
                  </View>
                )}
                <SmartImage
                  uri={m.photoUrl}
                  thumbnailUri={m.photoThumbnailUrl}
                  size={40}
                  mode="thumbnail"
                  fallbackIcon="person"
                  style={styles.memberAvatar}
                />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.memberName, { color: colors.onSurface }]} numberOfLines={1}>{m.name}</Text>
                  {splitType === 'shares' && (
                    <Text style={[styles.shareComputedSub, { color: shareUnits > 0 ? colors.primary : colors.outline }]}>
                      {shareUnits > 0 ? formatCurrency(computedShareAmt) : 'Excluded (₹0)'}
                    </Text>
                  )}
                </View>

                {splitType === 'exact' ? (
                  <View style={[styles.customInputBox, { borderColor: colors.outlineVariant, backgroundColor: colors.surfaceContainerLowest }]}>
                    <Text style={[styles.customCurrency, { color: colors.onSurfaceVariant }]}>₹</Text>
                    <TextInput
                      style={[styles.customInput, { color: colors.onSurface }]}
                      value={customAmounts[m.uid] || ''}
                      onChangeText={(val) => handleCustomAmountChange(m.uid, val)}
                      placeholder="0"
                      keyboardType="numeric"
                    />
                  </View>
                ) : splitType === 'percentage' ? (
                  <View style={[styles.customInputBox, { borderColor: colors.outlineVariant, backgroundColor: colors.surfaceContainerLowest }]}>
                    <TextInput
                      style={[styles.customInput, { color: colors.onSurface }]}
                      value={customPercentages[m.uid] || ''}
                      onChangeText={(val) => handleCustomPercentageChange(m.uid, val)}
                      placeholder="0"
                      keyboardType="numeric"
                    />
                    <Text style={[styles.customCurrency, { color: colors.onSurfaceVariant }]}>%</Text>
                  </View>
                ) : splitType === 'shares' ? (
                  <View style={styles.sharesStepperRow}>
                    <TouchableOpacity
                      style={[styles.stepBtn, { backgroundColor: colors.surfaceContainerLow, borderColor: colors.outlineVariant }]}
                      onPress={() => handleShareStep(m.uid, -1)}
                    >
                      <MaterialIcons name="remove" size={16} color={colors.onSurface} />
                    </TouchableOpacity>
                    <TextInput
                      style={[styles.shareInput, { color: colors.onSurface, borderColor: colors.outlineVariant, backgroundColor: colors.surfaceContainerLowest }]}
                      value={customShares[m.uid] ?? '1'}
                      onChangeText={(val) => handleCustomShareChange(m.uid, val)}
                      keyboardType="numeric"
                      placeholder="0"
                    />
                    <TouchableOpacity
                      style={[styles.stepBtn, { backgroundColor: colors.primaryContainer, borderColor: colors.primary + '40' }]}
                      onPress={() => handleShareStep(m.uid, 1)}
                    >
                      <MaterialIcons name="add" size={16} color={colors.primary} />
                    </TouchableOpacity>
                  </View>
                ) : (
                  <Text style={[styles.memberShare, { color: isEqualSelected ? colors.primary : colors.outline }]}>
                    {shareText}
                  </Text>
                )}
              </RowWrapper>
            );
          })}
        </View>
      </View>

      {/* Date Picker */}
      <View style={styles.field}>
        <Text style={[styles.fieldLabel, { color: colors.onSurfaceVariant }]}>Date</Text>
        <TouchableOpacity
          style={[styles.textInput, { borderColor: colors.outlineVariant, backgroundColor: colors.surfaceContainerLowest, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}
          onPress={() => setShowDatePicker(true)}
        >
          <Text style={{ color: colors.onSurface }}>{formatDateShort(date)}</Text>
          <MaterialIcons name="calendar-today" size={20} color={colors.primary} />
        </TouchableOpacity>
        {showDatePicker && (
          <DateTimePicker
            value={date}
            mode="date"
            display={Platform.OS === 'ios' ? 'spinner' : 'default'}
            onChange={(event, selectedDate) => {
              setShowDatePicker(false);
              if (selectedDate) setDate(selectedDate);
            }}
          />
        )}
      </View>

      {/* Notes */}
      <View style={styles.field}>
        <Text style={[styles.fieldLabel, { color: colors.onSurfaceVariant }]}>Notes (Optional)</Text>
        <TextInput
          style={[styles.textInput, { borderColor: colors.outlineVariant, backgroundColor: colors.surfaceContainerLowest, color: colors.onSurface, minHeight: 80, textAlignVertical: 'top' }]}
          value={notes}
          onChangeText={setNotes}
          placeholder="Add extra details here..."
          placeholderTextColor={colors.outline}
          multiline
        />
      </View>

      {/* Receipt */}
      <View style={styles.field}>
        <Text style={[styles.fieldLabel, { color: colors.onSurfaceVariant }]}>Receipt (Optional)</Text>
        {isScanningReceipt ? (
          <View style={[styles.receiptPlaceholder, { backgroundColor: colors.primaryContainer + '35', borderColor: colors.primary, borderWidth: 1.5 }]}>
            <ActivityIndicator size="small" color={colors.primary} style={{ marginBottom: 6 }} />
            <Text style={{ color: colors.primary, fontWeight: '700', ...Typography.labelMd }}>
              Scanning receipt on device...
            </Text>
          </View>
        ) : isUploading ? (
          <View style={[styles.receiptPlaceholder, { backgroundColor: colors.surfaceContainerLow, borderColor: colors.primary, borderWidth: 1.5, opacity: 0.85 }]}>
            <ActivityIndicator size="small" color={colors.primary} style={{ marginBottom: 6 }} />
            <Text style={{ color: colors.primary, fontWeight: '600', ...Typography.labelMd }}>
              Uploading Receipt... {progress}%
            </Text>
            <View style={{ width: '80%', height: 4, borderRadius: 2, backgroundColor: colors.outlineVariant, marginTop: 8, overflow: 'hidden' }}>
              <View style={{ width: `${progress}%`, height: '100%', backgroundColor: colors.primary }} />
            </View>
          </View>
        ) : initialData?.receiptUrl ? (
          <View style={{ gap: Spacing.sm }}>
            <View style={styles.receiptContainer}>
              <TouchableOpacity onPress={() => setShowImagePreview(true)} activeOpacity={0.9} style={{ flex: 1 }}>
                <Image source={{ uri: initialData.receiptUrl }} style={styles.receiptPreview} />
                <View style={[styles.previewBadge, { backgroundColor: 'rgba(0,0,0,0.5)' }]}>
                  <MaterialIcons name="fullscreen" size={16} color="#FFF" />
                  <Text style={styles.previewText}>Preview</Text>
                </View>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.removeReceiptBtn, { backgroundColor: colors.error }]}
                onPress={onRemoveReceipt}
              >
                <MaterialIcons name="close" size={16} color="#fff" />
              </TouchableOpacity>
            </View>
            {onScanReceipt && (
              <TouchableOpacity
                style={[
                  styles.aiRescanBtn,
                  { backgroundColor: colors.primaryContainer, borderColor: colors.primary + '40' },
                ]}
                onPress={onScanReceipt}
                activeOpacity={0.8}
              >
                <MaterialIcons name="document-scanner" size={18} color={colors.onPrimaryContainer} />
                <Text style={{ color: colors.onPrimaryContainer, fontWeight: '700', ...Typography.labelMd }}>
                  Scan Attached Receipt
                </Text>
              </TouchableOpacity>
            )}
          </View>
        ) : onScanReceipt ? (
          <View style={styles.receiptActionRow}>
            <TouchableOpacity
              style={[
                styles.receiptActionCard,
                {
                  backgroundColor: colors.primaryContainer + '55',
                  borderColor: colors.primary,
                  borderStyle: 'dashed',
                },
              ]}
              onPress={onScanReceipt}
              activeOpacity={0.8}
            >
              <MaterialIcons name="document-scanner" size={24} color={colors.primary} />
              <Text style={{ color: colors.primary, marginTop: 4, fontWeight: '700', ...Typography.labelMd }}>
                Scan Bill (Free)
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.receiptActionCard,
                {
                  backgroundColor: colors.surfaceContainerLow,
                  borderColor: colors.outlineVariant,
                  borderStyle: 'dashed',
                },
              ]}
              onPress={onPickReceipt}
              activeOpacity={0.8}
            >
              <MaterialIcons name="photo-camera" size={24} color={colors.onSurfaceVariant} />
              <Text style={{ color: colors.onSurfaceVariant, marginTop: 4, ...Typography.labelMd }}>
                Attach Image
              </Text>
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity
            style={[
              styles.receiptPlaceholder, 
              { 
                backgroundColor: colors.surfaceContainerLow, 
                borderColor: colors.outlineVariant, 
                borderStyle: 'dashed',
                opacity: isUploading ? 0.6 : 1
              }
            ]}
            onPress={onPickReceipt}
            disabled={isUploading}
          >
            <MaterialIcons name="photo-camera" size={24} color={isUploading ? colors.outline : colors.primary} />
            <Text style={{ color: isUploading ? colors.outline : colors.onSurfaceVariant, marginTop: 4, ...Typography.labelMd }}>Add Receipt Image</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Recurring Expense Section */}
      <View style={[styles.field, styles.recurringCard, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.outlineVariant }]}>
        <View style={styles.recurringRow}>
          <View style={{ flex: 1, paddingRight: 12 }}>
            <Text style={[styles.recurringTitle, { color: colors.onSurface }]}>Make this a recurring expense</Text>
            <Text style={[styles.recurringSub, { color: colors.onSurfaceVariant }]}>
              Automatically create future expenses on schedule
            </Text>
          </View>
          <Switch
            value={isRecurring}
            onValueChange={setIsRecurring}
            trackColor={{ false: colors.surfaceContainerHigh, true: colors.primaryContainer }}
            thumbColor={isRecurring ? colors.primary : colors.outline}
          />
        </View>

        {isRecurring && (
          <View style={styles.recurringConfigSection}>
            <View style={[styles.recurringDivider, { backgroundColor: colors.divider }]} />

            {/* Frequency Pills */}
            <Text style={[styles.fieldLabel, { color: colors.onSurfaceVariant, marginTop: 4 }]}>Repeat Frequency</Text>
            <View style={styles.frequencyRow}>
              {(['weekly', 'monthly', 'yearly'] as const).map((freq) => (
                <TouchableOpacity
                  key={freq}
                  style={[
                    styles.freqPill,
                    {
                      backgroundColor: frequency === freq ? colors.primaryContainer : colors.surfaceContainerLow,
                      borderColor: frequency === freq ? colors.primary : colors.outlineVariant,
                    },
                  ]}
                  onPress={() => setFrequency(freq)}
                  activeOpacity={0.7}
                >
                  <Text
                    style={[
                      styles.freqText,
                      {
                        color: frequency === freq ? colors.onPrimaryContainer : colors.onSurfaceVariant,
                        fontWeight: frequency === freq ? '700' : '500',
                      },
                    ]}
                  >
                    {freq.charAt(0).toUpperCase() + freq.slice(1)}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Start Date & End Date Row */}
            <View style={{ flexDirection: 'row', gap: 12, marginTop: 10 }}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.fieldLabel, { color: colors.onSurfaceVariant }]}>Start Date</Text>
                <TouchableOpacity
                  style={[styles.textInput, { borderColor: colors.outlineVariant, backgroundColor: colors.surfaceContainerLow, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 44 }]}
                  onPress={() => setShowStartDatePicker(true)}
                >
                  <Text style={{ color: colors.onSurface, fontSize: 13 }}>{formatDateShort(startDate)}</Text>
                  <MaterialIcons name="calendar-today" size={16} color={colors.primary} />
                </TouchableOpacity>
                {showStartDatePicker && (
                  <DateTimePicker
                    value={startDate}
                    mode="date"
                    display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                    onChange={(event, selectedDate) => {
                      setShowStartDatePicker(false);
                      if (selectedDate) setStartDate(selectedDate);
                    }}
                  />
                )}
              </View>

              <View style={{ flex: 1 }}>
                <Text style={[styles.fieldLabel, { color: colors.onSurfaceVariant }]}>End Date (Optional)</Text>
                <TouchableOpacity
                  style={[styles.textInput, { borderColor: colors.outlineVariant, backgroundColor: colors.surfaceContainerLow, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 44 }]}
                  onPress={() => setShowEndDatePicker(true)}
                >
                  <Text style={{ color: endDate ? colors.onSurface : colors.outline, fontSize: 13 }}>
                    {endDate ? formatDateShort(endDate) : 'No End Date'}
                  </Text>
                  {endDate ? (
                    <TouchableOpacity
                      onPress={(e) => {
                        e.stopPropagation();
                        setEndDate(null);
                      }}
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    >
                      <MaterialIcons name="cancel" size={16} color={colors.outline} />
                    </TouchableOpacity>
                  ) : (
                    <MaterialIcons name="calendar-today" size={16} color={colors.outline} />
                  )}
                </TouchableOpacity>
                {showEndDatePicker && (
                  <DateTimePicker
                    value={endDate || new Date()}
                    mode="date"
                    display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                    minimumDate={startDate}
                    onChange={(event, selectedDate) => {
                      setShowEndDatePicker(false);
                      if (selectedDate) setEndDate(selectedDate);
                    }}
                  />
                )}
              </View>
            </View>

            {/* Summary Text Box */}
            <View style={[styles.summaryBox, { backgroundColor: colors.primaryContainer }]}>
              <MaterialIcons name="repeat" size={18} color={colors.primary} />
              <Text style={[styles.summaryText, { color: colors.onPrimaryContainer }]}>
                {`Repeats ${frequency} starting ${formatDateShort(startDate)}${endDate ? ` until ${formatDateShort(endDate)}` : ''}`}
              </Text>
            </View>
          </View>
        )}
      </View>

      {/* Submit Button */}
      <TouchableOpacity
        style={[styles.submitBtn, { backgroundColor: colors.primary }, (submitting || isUploading) && { opacity: 0.6 }]}
        onPress={handlePressSubmit}
        activeOpacity={0.85}
        disabled={submitting || isUploading}
      >
        {submitting ? (
          <ActivityIndicator color={colors.onPrimary} size="small" />
        ) : (
          <Text style={[styles.submitBtnText, { color: colors.onPrimary }]}>
            {isUploading ? 'Uploading Receipt...' : submitLabel}
          </Text>
        )}
      </TouchableOpacity>

      {initialData?.receiptUrl && (
        <ImagePreviewModal
          visible={showImagePreview}
          imageUrl={initialData.receiptUrl}
          onClose={() => setShowImagePreview(false)}
        />
      )}

      {/* Custom Category Modal */}
      <Modal
        visible={showCustomCategoryModal}
        transparent
        animationType="fade"
        onRequestClose={() => !savingCustomCategory && setShowCustomCategoryModal(false)}
      >
        <View style={styles.customCatBackdrop}>
          <View style={[styles.customCatModal, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}>
            <Text style={[styles.customCatTitle, { color: colors.onSurface }]}>New Category</Text>
            <Text style={[styles.customCatSub, { color: colors.onSurfaceVariant }]}>
              Pick an icon and name (e.g. Utilities, Maid, Fuel)
            </Text>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.emojiPickerRow}>
              {CUSTOM_CATEGORY_EMOJIS.map((emoji) => {
                const isSelected = newCategoryEmoji === emoji;
                return (
                  <TouchableOpacity
                    key={emoji}
                    style={[
                      styles.emojiPill,
                      {
                        backgroundColor: isSelected ? colors.primary + '20' : colors.surfaceContainerLow,
                        borderColor: isSelected ? colors.primary : colors.divider,
                      },
                    ]}
                    onPress={() => setNewCategoryEmoji(emoji)}
                  >
                    <Text style={{ fontSize: 18 }}>{emoji}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            <TextInput
              style={[
                styles.textInput,
                {
                  borderColor: colors.outlineVariant,
                  backgroundColor: colors.surfaceContainerLow,
                  color: colors.onSurface,
                  marginTop: 8,
                },
              ]}
              value={newCategoryName}
              onChangeText={setNewCategoryName}
              placeholder="Category name"
              placeholderTextColor={colors.outline}
              maxLength={24}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={handleCreateCustomCategory}
            />

            <View style={styles.customCatActions}>
              <TouchableOpacity
                style={styles.customCatCancel}
                onPress={() => setShowCustomCategoryModal(false)}
                disabled={savingCustomCategory}
              >
                <Text style={{ color: colors.onSurfaceVariant, fontWeight: '600' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.customCatSave, { backgroundColor: colors.primary }]}
                onPress={handleCreateCustomCategory}
                disabled={savingCustomCategory}
              >
                {savingCustomCategory ? (
                  <ActivityIndicator size="small" color={colors.onPrimary} />
                ) : (
                  <Text style={{ color: colors.onPrimary, fontWeight: '700' }}>Save</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  form: { flex: 1 },
  amountCard: {
    borderRadius: BorderRadius.xl,
    padding: Spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
    marginBottom: Spacing.lg,
  },
  amountCardSplit: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.md + 4,
    gap: Spacing.md,
  },
  inlineScanZone: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.xs,
    gap: 6,
    minWidth: 68,
  },
  inlineScanBtn: {
    width: 46,
    height: 46,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  inlineScanText: {
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 14,
    textAlign: 'center',
    letterSpacing: 0.2,
  },
  amountCardDivider: {
    width: 1,
    alignSelf: 'stretch',
    backgroundColor: 'rgba(255,255,255,0.28)',
    marginVertical: 4,
  },
  amountMainZone: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs,
  },
  amountLabel: { ...Typography.labelMd },
  amountInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  amountCurrency: {
    ...Typography.numericDisplay,
    fontSize: 40,
    fontWeight: '300',
  },
  amountInput: {
    ...Typography.numericDisplay,
    fontSize: 44,
    lineHeight: 52,
    minWidth: 40,
    textAlign: 'left',
    paddingVertical: 4,
    margin: 0,
  },
  field: { gap: Spacing.sm, marginBottom: Spacing.lg },
  fieldLabel: { ...Typography.labelMd, fontWeight: '600' },
  textInput: {
    borderWidth: 1,
    borderRadius: BorderRadius.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: 14,
    minHeight: 48,
    ...Typography.bodyMd,
  },
  chipsRow: { gap: Spacing.sm },
  chip: {
    paddingHorizontal: Spacing.md,
    paddingVertical: 10,
    borderRadius: BorderRadius.full,
  },
  chipText: { ...Typography.bodyMd },
  paidChip: {
    paddingHorizontal: Spacing.md,
    paddingVertical: 10,
    borderRadius: BorderRadius.md,
  },
  paidChipText: { ...Typography.bodyMd },
  splitTypeRow: { flexDirection: 'row', gap: Spacing.sm },
  splitBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: BorderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  splitBtnText: { ...Typography.titleSm },
  membersList: { gap: Spacing.sm },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    borderRadius: BorderRadius.md,
    padding: Spacing.md,
    ...Shadows.card,
    borderWidth: 1,
  },
  memberAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  memberInitial: { ...Typography.titleSm, fontWeight: '700' },
  memberName: { ...Typography.bodyLg },
  memberShare: { ...Typography.titleMd, fontWeight: '700' },
  breakdownHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  selectAllText: {
    ...Typography.labelMd,
    fontWeight: '600',
  },
  checkboxBox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shareComputedSub: {
    ...Typography.bodySm,
    fontSize: 12,
    fontWeight: '600',
    marginTop: 1,
  },
  sharesStepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stepBtn: {
    width: 30,
    height: 30,
    borderRadius: BorderRadius.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shareInput: {
    width: 44,
    height: 30,
    borderWidth: 1,
    borderRadius: BorderRadius.sm,
    textAlign: 'center',
    fontSize: 13,
    fontWeight: '600',
    paddingVertical: 0,
  },
  customInputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: BorderRadius.md,
    paddingHorizontal: 8,
    paddingVertical: 4,
    minWidth: 80,
  },
  customCurrency: { fontSize: 14, fontWeight: '600' },
  customInput: { fontSize: 14, minWidth: 40, textAlign: 'center' },
  receiptPlaceholder: {
    width: '100%',
    height: 100,
    borderRadius: BorderRadius.lg,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  receiptContainer: {
    position: 'relative',
    width: '100%',
    height: 200,
    borderRadius: BorderRadius.lg,
    overflow: 'hidden',
  },
  receiptPreview: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  previewBadge: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: BorderRadius.sm,
    gap: 4,
  },
  previewText: {
    ...Typography.labelMd,
    fontSize: 10,
    color: '#FFF',
  },
  removeReceiptBtn: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 2,
  },
  submitBtn: {
    width: '100%',
    borderRadius: BorderRadius.md,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 40,
    ...Shadows.button,
  },
  submitBtnText: { ...Typography.titleMd, fontWeight: '700' },
  recurringCard: {
    borderRadius: BorderRadius.lg,
    padding: Spacing.md,
    borderWidth: 1,
    marginTop: Spacing.xs,
  },
  recurringRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  recurringTitle: {
    ...Typography.titleSm,
    fontWeight: '600',
  },
  recurringSub: {
    ...Typography.labelMd,
    fontSize: 12,
    marginTop: 2,
  },
  recurringConfigSection: {
    marginTop: 8,
  },
  recurringDivider: {
    height: 1,
    marginVertical: 10,
  },
  frequencyRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 6,
  },
  freqPill: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  freqText: {
    ...Typography.labelMd,
  },
  summaryBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: BorderRadius.md,
    marginTop: 12,
  },
  summaryText: {
    ...Typography.labelMd,
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
  multiPayerList: {
    gap: Spacing.sm,
    marginTop: Spacing.xs,
  },
  receiptActionRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  receiptActionCard: {
    flex: 1,
    height: 92,
    borderRadius: BorderRadius.lg,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.sm,
  },
  aiRescanBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: Spacing.md,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
  },
  categoryLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  categoryHint: {
    fontSize: 11,
  },
  addCustomChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  customCatBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.lg,
  },
  customCatModal: {
    width: '100%',
    maxWidth: 360,
    borderRadius: BorderRadius.xl,
    borderWidth: 1,
    padding: Spacing.lg,
    gap: 8,
    ...Shadows.dialog,
  },
  customCatTitle: {
    ...Typography.titleMd,
    fontWeight: '700',
  },
  customCatSub: {
    ...Typography.bodySm,
  },
  emojiPickerRow: {
    gap: 8,
    paddingVertical: 6,
  },
  emojiPill: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  customCatActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 12,
    marginTop: 10,
  },
  customCatCancel: {
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  customCatSave: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: BorderRadius.md,
    minWidth: 74,
    alignItems: 'center',
  },
});
