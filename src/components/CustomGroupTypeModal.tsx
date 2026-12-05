import React, { useState, useEffect, useCallback } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Spacing, BorderRadius, Typography, Shadows } from '../constants/theme';
import { useTheme } from '../context/ThemeContext';
import {
  subscribeToUserProfile,
  saveUserCustomGroupTypesInFirestore,
} from '../services/firestoreService';

const CUSTOM_GROUP_TYPES_STORAGE_PREFIX = '@splitmate_custom_group_types_';

export function useCustomGroupTypes(uid?: string) {
  const [customGroupTypes, setCustomGroupTypes] = useState<string[]>([]);

  useEffect(() => {
    if (!uid) return;
    let mounted = true;

    AsyncStorage.getItem(CUSTOM_GROUP_TYPES_STORAGE_PREFIX + uid)
      .then((raw) => {
        if (!mounted || !raw) return;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setCustomGroupTypes(parsed.filter((t) => typeof t === 'string'));
        }
      })
      .catch(() => {});

    const unsub = subscribeToUserProfile(uid, (profile) => {
      if (profile && Array.isArray(profile.customGroupTypes)) {
        setCustomGroupTypes(profile.customGroupTypes);
        AsyncStorage.setItem(
          CUSTOM_GROUP_TYPES_STORAGE_PREFIX + uid,
          JSON.stringify(profile.customGroupTypes)
        ).catch(() => {});
      }
    });

    return () => {
      mounted = false;
      unsub();
    };
  }, [uid]);

  const addCustomGroupType = useCallback(
    async (rawName: string): Promise<string> => {
      const cleaned = rawName.trim().replace(/\s+/g, ' ');
      if (!cleaned) return '';

      const exists = customGroupTypes.find(
        (t) => t.toLowerCase() === cleaned.toLowerCase()
      );
      if (exists) return exists;

      const updated = [...customGroupTypes, cleaned];
      setCustomGroupTypes(updated);

      if (uid) {
        await AsyncStorage.setItem(
          CUSTOM_GROUP_TYPES_STORAGE_PREFIX + uid,
          JSON.stringify(updated)
        ).catch(() => {});
        await saveUserCustomGroupTypesInFirestore(uid, updated);
      }

      return cleaned;
    },
    [uid, customGroupTypes]
  );

  const removeCustomGroupType = useCallback(
    async (typeToRemove: string) => {
      const updated = customGroupTypes.filter((t) => t !== typeToRemove);
      setCustomGroupTypes(updated);
      if (uid) {
        await AsyncStorage.setItem(
          CUSTOM_GROUP_TYPES_STORAGE_PREFIX + uid,
          JSON.stringify(updated)
        ).catch(() => {});
        saveUserCustomGroupTypesInFirestore(uid, updated).catch(() => {});
      }
    },
    [uid, customGroupTypes]
  );

  return {
    customGroupTypes,
    addCustomGroupType,
    removeCustomGroupType,
  };
}

interface CustomGroupTypeModalProps {
  visible: boolean;
  existingTypes: string[];
  onClose: () => void;
  onSelectType: (typeName: string) => void;
  onSaveNewType: (name: string) => Promise<string>;
}

export function CustomGroupTypeModal({
  visible,
  existingTypes,
  onClose,
  onSelectType,
  onSaveNewType,
}: CustomGroupTypeModalProps) {
  const { colors } = useTheme();
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (visible) {
      setName('');
      setError('');
    }
  }, [visible]);

  const handleSave = async () => {
    const cleaned = name.trim().replace(/\s+/g, ' ');
    if (!cleaned) {
      setError('Please enter a group type name.');
      return;
    }

    const existing = existingTypes.find(
      (t) => t.toLowerCase() === cleaned.toLowerCase()
    );
    if (existing) {
      onSelectType(existing);
      onClose();
      return;
    }

    setSaving(true);
    setError('');
    try {
      const savedName = await onSaveNewType(cleaned);
      if (savedName) {
        onSelectType(savedName);
      }
      onClose();
    } catch {
      setError('Could not save custom group type. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => !saving && onClose()}
    >
      <View style={styles.backdrop}>
        <View
          style={[
            styles.card,
            { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider },
          ]}
        >
          <View style={styles.header}>
            <Text style={[styles.title, { color: colors.onSurface }]}>Custom Group Type</Text>
            <TouchableOpacity onPress={() => !saving && onClose()} disabled={saving}>
              <MaterialIcons name="close" size={22} color={colors.onSurfaceVariant} />
            </TouchableOpacity>
          </View>
          <Text style={[styles.subtitle, { color: colors.onSurfaceVariant }]}>
            Create a custom label (e.g. Office, Wedding, Hostel, Gym)
          </Text>

          {!!error && (
            <Text style={[styles.errorText, { color: colors.error }]}>{error}</Text>
          )}

          <TextInput
            style={[
              styles.input,
              {
                borderColor: colors.outlineVariant,
                backgroundColor: colors.surfaceContainerLow,
                color: colors.onSurface,
              },
            ]}
            value={name}
            onChangeText={(t) => {
              setName(t);
              if (error) setError('');
            }}
            placeholder="Group type name"
            placeholderTextColor={colors.outline}
            maxLength={22}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={handleSave}
          />

          <View style={styles.actions}>
            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={onClose}
              disabled={saving}
            >
              <Text style={[styles.cancelText, { color: colors.onSurfaceVariant }]}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.saveBtn, { backgroundColor: colors.primary }]}
              onPress={handleSave}
              disabled={saving}
            >
              {saving ? (
                <ActivityIndicator size="small" color={colors.onPrimary} />
              ) : (
                <Text style={[styles.saveText, { color: colors.onPrimary }]}>Save</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.lg,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    borderRadius: BorderRadius.xl,
    borderWidth: 1,
    padding: Spacing.lg,
    gap: 10,
    ...Shadows.dialog,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    ...Typography.titleMd,
    fontWeight: '700',
  },
  subtitle: {
    ...Typography.bodySm,
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
  },
  input: {
    borderWidth: 1,
    borderRadius: BorderRadius.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: 11,
    ...Typography.bodyMd,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 12,
    marginTop: 4,
  },
  cancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  cancelText: {
    ...Typography.titleSm,
    fontWeight: '600',
  },
  saveBtn: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: BorderRadius.md,
    minWidth: 74,
    alignItems: 'center',
  },
  saveText: {
    ...Typography.titleSm,
    fontWeight: '700',
  },
});
