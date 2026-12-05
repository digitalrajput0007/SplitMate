import React, { useEffect, useState, useMemo, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  FlatList,
  ActivityIndicator,
  StatusBar as RNStatusBar,
  Platform,
  TouchableOpacity,
  RefreshControl,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Spacing, BorderRadius, Typography, Shadows } from '../constants/theme';
import { useTheme } from '../context/ThemeContext';
import { auth } from '../config/firebase';
import { formatCurrency } from '../services/currencyService';
import {
  subscribeUserActivityFeed,
  subscribeToUserProfile,
  ActivityItem,
  UserProfile,
} from '../services/firestoreService';
import { useUserGroups } from '../hooks/useUserGroups';
import { SmartImage } from '../components/SmartImage';
import { EmptyStateIllustration } from '../components/EmptyIllustration';
import { BannerAdSlot } from '../components/BannerAdSlot';

type ActivityFilter = 'all' | 'expense' | 'settlement' | 'group';

const FILTER_OPTIONS: Array<{ id: ActivityFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'expense', label: 'Expenses' },
  { id: 'settlement', label: 'Settlements' },
  { id: 'group', label: 'Groups' },
];

export default function ActivityScreen() {
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const currentUser = auth.currentUser;
  const { allGroups, loading: groupsLoading, refreshGroups } = useUserGroups();

  const [activities, setActivities] = useState<ActivityItem[]>([]);
  const [userMap, setUserMap] = useState<Record<string, UserProfile>>({});
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const profileUnsubsRef = useRef<Map<string, () => void>>(new Map());

  useEffect(() => {
    const unsubs = profileUnsubsRef.current;
    return () => {
      unsubs.forEach((u) => u());
      unsubs.clear();
    };
  }, []);

  useEffect(() => {
    if (activities.length === 0) return;

    const uidsToFetch = new Set<string>();
    activities.forEach((a) => {
      if (a.actorUid) uidsToFetch.add(a.actorUid);
      if (a.targetUid) uidsToFetch.add(a.targetUid);
    });

    uidsToFetch.forEach((uid) => {
      if (!profileUnsubsRef.current.has(uid)) {
        const unsub = subscribeToUserProfile(uid, (profile) => {
          if (profile) {
            setUserMap((prev) => ({
              ...prev,
              [uid]: profile,
            }));
          }
        });
        profileUnsubsRef.current.set(uid, unsub);
      }
    });
  }, [activities]);

  const groupIdsKey = useMemo(
    () => allGroups.map((g) => g.groupId).filter(Boolean).sort().join(','),
    [allGroups]
  );

  useEffect(() => {
    if (!currentUser?.uid) {
      setActivities([]);
      setLoading(false);
      return;
    }

    if (groupsLoading) return;

    const gIds = allGroups.map((g) => g.groupId).filter(Boolean);
    if (gIds.length === 0) {
      setActivities([]);
      setLoading(false);
      setRefreshing(false);
      return;
    }

    const unsubFeed = subscribeUserActivityFeed(gIds, (feedItems) => {
      setActivities(feedItems);
      setLoading(false);
      setRefreshing(false);
    });

    return () => {
      unsubFeed();
    };
  }, [currentUser?.uid, groupsLoading, groupIdsKey]);

  const filteredActivities = useMemo(() => {
    if (filter === 'all') return activities;
    return activities.filter((item) => item.type === filter);
  }, [activities, filter]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    refreshGroups();
    setTimeout(() => setRefreshing(false), 700);
  }, [refreshGroups]);

  const topPadding = Math.max(insets.top, Platform.OS === 'android' ? (RNStatusBar.currentHeight || 24) : 20) + Spacing.sm;

  const getActorInfo = (uid: string) => {
    const user = userMap[uid];
    if (!user) return { name: uid === currentUser?.uid ? 'You' : 'Member', photo: null, thumb: null };
    return {
      name: uid === currentUser?.uid ? 'You' : user.name,
      photo: user.photoUrl,
      thumb: user.photoThumbnailUrl,
    };
  };

  const renderActivityItem = ({ item, index }: { item: ActivityItem; index: number }) => {
    const actor = getActorInfo(item.actorUid);
    const displayTitle = item.type === 'group' ? item.title.replace(/\s+created$/i, '') : item.title;
    const targetGroupId = item.groupId || (item.type === 'group' ? item.id : undefined);

    const handlePress = () => {
      if (item.type === 'expense' && item.id) {
        navigation.navigate('ExpenseDetail', { expenseId: item.id });
      } else if (item.type === 'settlement' && targetGroupId) {
        navigation.navigate('GroupDetail', {
          groupId: targetGroupId,
          groupName: item.groupName || 'Group',
        });
      } else if (item.type === 'group' && targetGroupId) {
        navigation.navigate('GroupDetail', {
          groupId: targetGroupId,
          groupName: displayTitle,
        });
      }
    };

    const actionVerb =
      item.type === 'group'
        ? 'created '
        : item.type === 'settlement'
        ? ''
        : 'added ';

    return (
      <View key={item.id}>
        <TouchableOpacity
          style={[styles.feedCard, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}
          onPress={handlePress}
          activeOpacity={0.7}
        >
          <View style={styles.actorAvatarContainer}>
            <SmartImage
              uri={actor.photo || undefined}
              thumbnailUri={actor.thumb || undefined}
              name={actor.name}
              mode="thumbnail"
              size={44}
              fallbackIcon="person"
            />
          </View>
          <View style={styles.feedContent}>
            <Text style={[styles.feedTitle, { color: colors.onSurface }]}>
              {actionVerb ? (
                <>
                  <Text style={{ fontWeight: '700' }}>{actor.name}</Text> {actionVerb}
                </>
              ) : null}
              <Text style={{ color: item.type === 'settlement' ? colors.positive : colors.primary, fontWeight: '600' }}>
                {displayTitle}
              </Text>
            </Text>
            <Text style={[styles.feedSubtitle, { color: colors.onSurfaceVariant }]}>{item.subtitle}</Text>
            <Text style={[styles.feedDate, { color: colors.outline }]}>{item.date}</Text>
          </View>
          {item.amount > 0 && (
            <View style={styles.feedRight}>
              <Text style={[styles.feedAmount, { color: item.type === 'settlement' ? colors.positive : colors.onSurface }]}>
                {formatCurrency(item.amount)}
              </Text>
            </View>
          )}
        </TouchableOpacity>

        {/* Single banner ad blended in activity */}
        {index === 2 && (
          <BannerAdSlot style={{ marginVertical: 8 }} />
        )}
      </View>
    );
  };

  const renderHeader = () => (
    <View style={styles.headerBlock}>
      <View style={styles.headerTopRow}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.headerTitle, { color: colors.onBackground }]}>Activity Feed</Text>
          <Text style={[styles.headerSub, { color: colors.onSurfaceVariant }]}>
            Real-time timeline of your group activity
          </Text>
        </View>
        <TouchableOpacity
          style={[
            styles.accountIconBtn,
            { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider },
          ]}
          onPress={() => navigation.navigate('Account')}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel="Account & Settings"
        >
          <MaterialIcons name="person-outline" size={21} color={colors.onSurface} />
        </TouchableOpacity>
      </View>

      {activities.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterChipsRow}
        >
          {FILTER_OPTIONS.map((opt) => {
            const isSelected = filter === opt.id;
            return (
              <TouchableOpacity
                key={opt.id}
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: isSelected ? colors.primary : colors.surfaceContainerLowest,
                    borderColor: isSelected ? colors.primary : colors.divider,
                  },
                ]}
                onPress={() => setFilter(opt.id)}
                activeOpacity={0.75}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    { color: isSelected ? colors.onPrimary : colors.onSurfaceVariant },
                    isSelected && { fontWeight: '700' },
                  ]}
                >
                  {opt.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}
    </View>
  );

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <RNStatusBar backgroundColor={colors.background} barStyle={isDark ? 'light-content' : 'dark-content'} translucent />

      {loading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={[styles.loadingText, { color: colors.onSurfaceVariant }]}>Syncing timeline...</Text>
        </View>
      ) : activities.length === 0 ? (
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingTop: topPadding }]}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
          }
        >
          {renderHeader()}
          <EmptyStateIllustration
            type="activity"
            title="No Activity Yet"
            description="When you or your group members add expenses, make payments, or create groups, real-time activity will show up here."
            actionLabel="View Groups"
            onActionPress={() => navigation.navigate('MainTabs', { screen: 'GroupsTab' })}
          />
        </ScrollView>
      ) : (
        <FlatList
          data={filteredActivities}
          keyExtractor={(item) => item.id}
          renderItem={renderActivityItem}
          ListHeaderComponent={renderHeader}
          ListEmptyComponent={
            <View style={[styles.emptyFilteredCard, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}>
              <MaterialIcons name="filter-list-off" size={32} color={colors.outline} />
              <Text style={[styles.emptyFilteredTitle, { color: colors.onSurface }]}>
                No {filter} activity yet
              </Text>
              <TouchableOpacity onPress={() => setFilter('all')} activeOpacity={0.75}>
                <Text style={[styles.clearFilterText, { color: colors.primary }]}>Show all activity</Text>
              </TouchableOpacity>
            </View>
          }
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
          }
          contentContainerStyle={[styles.scroll, { paddingTop: topPadding }]}
          showsVerticalScrollIndicator={false}
          initialNumToRender={10}
          maxToRenderPerBatch={8}
          windowSize={5}
          removeClippedSubviews={Platform.OS === 'android'}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: {
    paddingHorizontal: Spacing.containerMargin,
    paddingBottom: 115,
    gap: Spacing.md,
  },
  headerBlock: {
    gap: Spacing.sm,
    marginBottom: Spacing.xs,
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  headerTitle: { ...Typography.headlineLgMobile, fontWeight: '700' },
  headerSub: { ...Typography.bodyMd, marginTop: Spacing.xs },
  filterChipsRow: {
    gap: Spacing.xs,
    paddingVertical: 2,
  },
  filterChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: BorderRadius.full,
    borderWidth: 1,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  accountIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingBox: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: Spacing.sm },
  loadingText: { ...Typography.bodyMd },
  emptyFilteredCard: {
    padding: Spacing.xl,
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
    alignItems: 'center',
    gap: Spacing.xs,
  },
  emptyFilteredTitle: { ...Typography.titleSm, fontWeight: '600', marginTop: 4 },
  clearFilterText: { fontSize: 13, fontWeight: '700', marginTop: 4 },
  feedCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: Spacing.md,
    borderRadius: BorderRadius.lg,
    gap: Spacing.md,
    borderWidth: 1,
    ...Shadows.card,
  },
  actorAvatarContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  feedContent: { flex: 1, gap: 2 },
  feedTitle: { ...Typography.bodyLg, lineHeight: 20 },
  feedSubtitle: { ...Typography.bodyMd, opacity: 0.8 },
  feedDate: { ...Typography.labelMd, marginTop: 4 },
  feedRight: { justifyContent: 'center' },
  feedAmount: { ...Typography.titleMd, fontWeight: '700' },
});
