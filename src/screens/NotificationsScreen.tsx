import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { RootStackParamList } from '../navigation/types';
import { Colors, Spacing, BorderRadius, Typography, Shadows } from '../constants/theme';
import { useTheme } from '../context/ThemeContext';
import { auth } from '../config/firebase';
import { formatCurrency } from '../services/currencyService';
import { parseFirestoreDate } from '../utils/dateUtils';
import {
  subscribeToNotifications,
  markNotificationAsRead,
  AppNotification,
} from '../services/firestoreService';

type Props = NativeStackScreenProps<RootStackParamList, 'Notifications'>;

export default function NotificationsScreen({ navigation }: Props) {
  const currentUser = auth.currentUser;
  const { colors, isDark } = useTheme();
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [markingAll, setMarkingAll] = useState(false);

  const unreadCount = notifications.filter((n) => !n.isRead && !n.read).length;

  useEffect(() => {
    if (!currentUser?.uid) {
      setLoading(false);
      return;
    }

    const unsub = subscribeToNotifications(currentUser.uid, (notifList) => {
      setNotifications(notifList);
      setLoading(false);
    });

    return () => unsub();
  }, [currentUser]);

  const handleMarkAllRead = async () => {
    if (markingAll || unreadCount === 0) return;
    setMarkingAll(true);
    try {
      const unread = notifications.filter((n) => !n.isRead && !n.read);
      await Promise.all(
        unread.map((item) => markNotificationAsRead(item.id || item.notificationId))
      );
    } finally {
      setMarkingAll(false);
    }
  };

  const handlePressNotif = async (item: AppNotification) => {
    const id = item.id || item.notificationId;
    if (id && !item.isRead && !item.read) {
      await markNotificationAsRead(id);
    }

    const upperType = String(item.type || '').toUpperCase();
    const isExpense = upperType === 'EXPENSE';
    const expenseId = item.data?.expenseId || (item as any).expenseId;

    if (isExpense && expenseId) {
      navigation.navigate('ExpenseDetail', {
        expenseId,
        expense: item.data?.expense,
      });
      return;
    }

    if (upperType === 'REMINDER' || upperType === 'PAYMENT_REMINDER') {
      if (item.data?.groupId) {
        navigation.navigate('SettleUp', { groupId: item.data.groupId });
      } else {
        navigation.navigate('SettlementCenter');
      }
      return;
    }

    if (upperType === 'SETTLEMENT') {
      if (item.data?.groupId) {
        navigation.navigate('GroupDetail', {
          groupId: item.data.groupId,
          groupName: item.data.groupName || 'Group',
        });
      } else {
        navigation.navigate('SettlementCenter');
      }
      return;
    }

    if (item.data?.groupId && upperType !== 'GROUP_INVITE' && upperType !== 'GROUP_INVITATION') {
      navigation.navigate('GroupDetail', {
        groupId: item.data.groupId,
        groupName: item.data.groupName || 'Group',
      });
      return;
    }

    navigation.navigate('MainTabs');
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <MaterialIcons name="arrow-back" size={24} color={colors.onBackground} />
        </TouchableOpacity>
        <Text style={[styles.topBarTitle, { color: colors.onBackground }]}>Notifications</Text>
        {unreadCount > 0 ? (
          <TouchableOpacity
            onPress={handleMarkAllRead}
            disabled={markingAll}
            style={[styles.markAllBtn, { backgroundColor: colors.primary + '16' }]}
            activeOpacity={0.75}
          >
            <Text style={[styles.markAllText, { color: colors.primary }]}>
              {markingAll ? 'Wait...' : 'Read all'}
            </Text>
          </TouchableOpacity>
        ) : (
          <View style={{ width: 64 }} />
        )}
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {loading ? (
          <ActivityIndicator size="small" color={colors.primary} style={{ marginVertical: 24 }} />
        ) : notifications.length === 0 ? (
          <View style={[styles.emptyCard, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}>
            <View style={[styles.emptyIconCircle, { backgroundColor: colors.primary + '16' }]}>
              <MaterialIcons name="notifications-none" size={32} color={colors.primary} />
            </View>
            <Text style={[styles.emptyTitle, { color: colors.onBackground }]}>No Notifications</Text>
            <Text style={[styles.emptySub, { color: colors.onSurfaceVariant }]}>You are all caught up! New alerts and reminders will show up here.</Text>
          </View>
        ) : (
          <View style={styles.list}>
            {notifications.map((item) => {
              const isUnread = !item.isRead && !item.read;
              const isReminder = item.type === 'REMINDER' || item.type === 'payment_reminder';

              return (
                <TouchableOpacity
                  key={item.id || item.notificationId}
                  style={[
                    styles.card,
                    { backgroundColor: colors.surfaceContainer, borderColor: colors.divider },
                    isUnread && { backgroundColor: isDark ? '#1E293B' : colors.primary + '08', borderColor: colors.primary }
                  ]}
                  onPress={() => handlePressNotif(item)}
                  activeOpacity={0.7}
                >
                  <View style={[styles.iconBox, { backgroundColor: isReminder ? colors.error + '18' : isDark ? '#334155' : colors.surfaceContainerLow }]}>
                    <MaterialIcons
                      name={isReminder ? "priority-high" : "notifications"}
                      size={20}
                      color={isReminder ? colors.error : colors.primary}
                    />
                  </View>
                  <View style={styles.info}>
                    <Text style={[styles.title, { color: colors.onBackground }, isUnread && { fontWeight: '700' }]}>{item.title}</Text>
                    <Text style={[styles.subtitle, { color: colors.onSurfaceVariant }]}>{item.message}</Text>
                    <Text style={[styles.date, { color: colors.outline }]}>
                      {parseFirestoreDate(item.createdAt).toLocaleString()}
                    </Text>
                  </View>
                  {isUnread && <View style={[styles.unreadDot, { backgroundColor: colors.primary }]} />}
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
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
  markAllBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: BorderRadius.full },
  markAllText: { fontSize: 12, fontWeight: '700' },
  scroll: { paddingHorizontal: Spacing.containerMargin, paddingBottom: Spacing.xxl },
  emptyCard: {
    padding: Spacing.xl,
    borderRadius: BorderRadius.lg,
    alignItems: 'center',
    gap: Spacing.xs,
    borderWidth: 1,
  },
  emptyIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.xs,
  },
  emptyTitle: { ...Typography.titleMd },
  emptySub: { ...Typography.bodyMd, textAlign: 'center' },
  list: { gap: Spacing.sm },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: Spacing.md,
    backgroundColor: Colors.surfaceContainerLowest,
    borderRadius: BorderRadius.lg,
    gap: Spacing.md,
    borderWidth: 1,
    borderColor: Colors.divider,
    ...Shadows.card,
  },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  info: { flex: 1 },
  title: { ...Typography.bodyLg, color: Colors.onSurface, fontWeight: '600', fontSize: 14 },
  subtitle: { ...Typography.labelMd, color: Colors.onSurfaceVariant, marginTop: 2 },
  date: { ...Typography.labelMd, color: Colors.outline, fontSize: 10, marginTop: 4 },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: Colors.primary,
  }
});
