import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  GroupData,
  MonthlyInsights,
  UserBalanceSummary,
  getPersistentProfile,
  subscribeToUserGroups,
  subscribeUserGroupBalances,
  subscribeUserBalanceSummary,
  subscribeUserMonthlyInsights,
} from './firestoreService';

const HOME_CACHE_KEY_PREFIX = '@splitmate_home_cache_v1_';

export interface HomeCacheSnapshot {
  groups: GroupData[];
  groupBalances: Record<string, number>;
  balanceSummary: UserBalanceSummary;
  monthlyInsights: MonthlyInsights;
  firstName: string;
  userPhoto: string;
  userPhotoThumb: string;
  groupsReady: boolean;
  balancesReady: boolean;
  balanceSummaryReady: boolean;
  insightsReady: boolean;
}

const DEFAULT_SNAPSHOT: HomeCacheSnapshot = {
  groups: [],
  groupBalances: {},
  balanceSummary: { totalBalance: 0, youAreOwed: 0, youOwe: 0 },
  monthlyInsights: {
    totalPaid: 0,
    totalReceived: 0,
    largestExpense: { title: 'None', amount: 0 },
    activeGroupsCount: 0,
  },
  firstName: '',
  userPhoto: '',
  userPhotoThumb: '',
  groupsReady: false,
  balancesReady: false,
  balanceSummaryReady: false,
  insightsReady: false,
};

type HomeCacheListener = (snapshot: HomeCacheSnapshot) => void;

let activeUid: string | null = null;
let currentSnapshot: HomeCacheSnapshot = { ...DEFAULT_SNAPSHOT };
const listeners = new Set<HomeCacheListener>();
let activeUnsubs: (() => void)[] = [];
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let readinessWaiters: Array<() => void> = [];

function notifyListeners() {
  const snap = currentSnapshot;
  listeners.forEach((cb) => {
    try {
      cb(snap);
    } catch (e) {
      console.warn('[HomeDataCache] Listener error:', e);
    }
  });
}

function checkReadinessWaiters() {
  if (
    currentSnapshot.groupsReady &&
    currentSnapshot.balancesReady &&
    currentSnapshot.balanceSummaryReady
  ) {
    const waiting = readinessWaiters;
    readinessWaiters = [];
    waiting.forEach((resolve) => resolve());
  }
}

function schedulePersist(uid: string) {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    if (activeUid !== uid) return;
    const toStore = {
      groups: currentSnapshot.groups,
      groupBalances: currentSnapshot.groupBalances,
      balanceSummary: currentSnapshot.balanceSummary,
      monthlyInsights: currentSnapshot.monthlyInsights,
      firstName: currentSnapshot.firstName,
      userPhoto: currentSnapshot.userPhoto,
      userPhotoThumb: currentSnapshot.userPhotoThumb,
    };
    AsyncStorage.setItem(HOME_CACHE_KEY_PREFIX + uid, JSON.stringify(toStore)).catch(() => {});
  }, 250);
}

function teardownListeners() {
  activeUnsubs.forEach((u) => {
    try {
      u();
    } catch {}
  });
  activeUnsubs = [];
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
}

async function hydrateFromStorage(uid: string, email?: string | null): Promise<void> {
  try {
    const [rawHome, profile] = await Promise.all([
      AsyncStorage.getItem(HOME_CACHE_KEY_PREFIX + uid),
      getPersistentProfile(uid, email),
    ]);

    if (activeUid !== uid) return;

    let patch: Partial<HomeCacheSnapshot> = {};

    if (profile) {
      if (profile.name) patch.firstName = profile.name.split(' ')[0];
      if (profile.photoUrl) patch.userPhoto = profile.photoUrl;
      if (profile.photoThumbnailUrl) patch.userPhotoThumb = profile.photoThumbnailUrl;
    }

    if (rawHome) {
      const parsed = JSON.parse(rawHome);
      if (Array.isArray(parsed.groups) && !currentSnapshot.groupsReady) {
        patch.groups = parsed.groups;
        patch.groupsReady = true;
      }
      if (parsed.groupBalances && typeof parsed.groupBalances === 'object' && !currentSnapshot.balancesReady) {
        patch.groupBalances = parsed.groupBalances;
        patch.balancesReady = true;
      }
      if (parsed.balanceSummary && typeof parsed.balanceSummary === 'object' && !currentSnapshot.balanceSummaryReady) {
        patch.balanceSummary = parsed.balanceSummary;
        patch.balanceSummaryReady = true;
      }
      if (parsed.monthlyInsights && typeof parsed.monthlyInsights === 'object' && !currentSnapshot.insightsReady) {
        patch.monthlyInsights = parsed.monthlyInsights;
        patch.insightsReady = true;
      }
      if (!patch.firstName && parsed.firstName) patch.firstName = parsed.firstName;
      if (!patch.userPhoto && parsed.userPhoto) patch.userPhoto = parsed.userPhoto;
      if (!patch.userPhotoThumb && parsed.userPhotoThumb) patch.userPhotoThumb = parsed.userPhotoThumb;
    }

    if (Object.keys(patch).length > 0) {
      currentSnapshot = { ...currentSnapshot, ...patch };
      notifyListeners();
    }
  } catch (e) {
    console.warn('[HomeDataCache] Hydration error:', e);
  }
}

export function ensureHomeSubscriptions(uid: string): void {
  if (!uid) return;
  if (activeUid === uid && activeUnsubs.length > 0) return;

  if (activeUid !== uid) {
    teardownListeners();
    activeUid = uid;
    currentSnapshot = { ...DEFAULT_SNAPSHOT };
  }

  const unsubGroups = subscribeToUserGroups(uid, (groupList) => {
    if (activeUid !== uid) return;
    currentSnapshot = {
      ...currentSnapshot,
      groups: groupList,
      groupsReady: true,
    };
    notifyListeners();
    checkReadinessWaiters();
    schedulePersist(uid);
  });

  const unsubGroupBalances = subscribeUserGroupBalances(uid, (balances) => {
    if (activeUid !== uid) return;
    currentSnapshot = {
      ...currentSnapshot,
      groupBalances: balances,
      balancesReady: true,
    };
    notifyListeners();
    checkReadinessWaiters();
    schedulePersist(uid);
  });

  const unsubSummary = subscribeUserBalanceSummary(uid, (summary) => {
    if (activeUid !== uid) return;
    currentSnapshot = {
      ...currentSnapshot,
      balanceSummary: summary,
      balanceSummaryReady: true,
    };
    notifyListeners();
    checkReadinessWaiters();
    schedulePersist(uid);
  });

  const unsubInsights = subscribeUserMonthlyInsights(uid, (insights) => {
    if (activeUid !== uid) return;
    currentSnapshot = {
      ...currentSnapshot,
      monthlyInsights: insights,
      insightsReady: true,
    };
    notifyListeners();
    schedulePersist(uid);
  });

  activeUnsubs = [unsubGroups, unsubGroupBalances, unsubSummary, unsubInsights];
}

/**
 * Hydrates cached values from AsyncStorage immediately and starts live Firestore listeners
 * during the splash/loading screen, waiting up to `timeoutMs` for live snapshots so Home
 * opens with numbers already populated.
 */
export async function preloadUserHomeData(
  uid: string,
  options?: { email?: string | null; timeoutMs?: number }
): Promise<void> {
  if (!uid) return;

  const timeoutMs = options?.timeoutMs ?? 1800;

  if (activeUid !== uid) {
    teardownListeners();
    activeUid = uid;
    currentSnapshot = { ...DEFAULT_SNAPSHOT };
  }

  ensureHomeSubscriptions(uid);
  await hydrateFromStorage(uid, options?.email);

  if (
    currentSnapshot.groupsReady &&
    currentSnapshot.balancesReady &&
    currentSnapshot.balanceSummaryReady
  ) {
    // Still give live network snapshots a brief window if AsyncStorage populated groupsReady synchronously?
    // When cached values already exist, return promptly while Firestore updates seamlessly in the background!
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    readinessWaiters.push(finish);
    setTimeout(finish, timeoutMs);
  });
}

export function getHomeCacheSnapshot(uid?: string | null): HomeCacheSnapshot {
  if (!uid || activeUid !== uid) {
    return DEFAULT_SNAPSHOT;
  }
  return currentSnapshot;
}

export function subscribeHomeData(uid: string, listener: HomeCacheListener): () => void {
  ensureHomeSubscriptions(uid);
  listeners.add(listener);
  listener(getHomeCacheSnapshot(uid));
  return () => {
    listeners.delete(listener);
  };
}

export function refreshHomeData(uid?: string | null): void {
  if (!uid) return;
  teardownListeners();
  activeUid = uid;
  ensureHomeSubscriptions(uid);
}

export function updateHomeCacheProfile(
  uid: string,
  profile: { name?: string; photoUrl?: string; photoThumbnailUrl?: string }
): void {
  if (!uid || activeUid !== uid) return;
  currentSnapshot = {
    ...currentSnapshot,
    firstName: profile.name ? profile.name.split(' ')[0] : currentSnapshot.firstName,
    userPhoto: profile.photoUrl !== undefined ? profile.photoUrl : currentSnapshot.userPhoto,
    userPhotoThumb:
      profile.photoThumbnailUrl !== undefined
        ? profile.photoThumbnailUrl
        : currentSnapshot.userPhotoThumb,
  };
  notifyListeners();
  schedulePersist(uid);
}

export function clearHomeDataCache(): void {
  teardownListeners();
  activeUid = null;
  currentSnapshot = { ...DEFAULT_SNAPSHOT };
  readinessWaiters.forEach((resolve) => resolve());
  readinessWaiters = [];
  notifyListeners();
}
