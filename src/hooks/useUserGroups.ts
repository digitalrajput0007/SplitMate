import { useState, useEffect, useMemo, useCallback } from 'react';
import { auth } from '../config/firebase';
import { GroupData } from '../services/firestoreService';
import {
  getHomeCacheSnapshot,
  subscribeHomeData,
  refreshHomeData,
} from '../services/homeDataCache';

export function useUserGroups() {
  const currentUser = auth.currentUser;
  const uid = currentUser?.uid;
  const initialSnap = getHomeCacheSnapshot(uid);

  const [allGroups, setAllGroups] = useState<GroupData[]>(initialSnap.groups);
  const [groupBalances, setGroupBalances] = useState<Record<string, number>>(initialSnap.groupBalances);
  const [loading, setLoading] = useState<boolean>(uid ? !initialSnap.groupsReady : false);
  const [balancesLoading, setBalancesLoading] = useState<boolean>(uid ? !initialSnap.balancesReady : false);

  useEffect(() => {
    if (!uid) {
      setAllGroups([]);
      setGroupBalances({});
      setLoading(false);
      setBalancesLoading(false);
      return;
    }

    const snap = getHomeCacheSnapshot(uid);
    if (snap.groupsReady) {
      setAllGroups(snap.groups);
      setLoading(false);
    } else {
      setLoading(true);
    }

    if (snap.balancesReady) {
      setGroupBalances(snap.groupBalances);
      setBalancesLoading(false);
    } else {
      setBalancesLoading(true);
    }

    const unsub = subscribeHomeData(uid, (next) => {
      setAllGroups(next.groups);
      setGroupBalances(next.groupBalances);
      if (next.groupsReady) setLoading(false);
      if (next.balancesReady) setBalancesLoading(false);
    });

    return () => {
      unsub();
    };
  }, [uid]);

  const activeGroups = useMemo(() => {
    return allGroups.filter((g) => !g.isArchived);
  }, [allGroups]);

  const archivedGroups = useMemo(() => {
    return allGroups.filter((g) => g.isArchived);
  }, [allGroups]);

  const refreshGroups = useCallback(() => {
    refreshHomeData(uid);
  }, [uid]);

  return {
    groups: activeGroups, // Default to active groups for backward compatibility
    activeGroups,
    archivedGroups,
    allGroups,
    groupBalances,
    loading,
    balancesLoading,
    refreshGroups,
    currentUser,
  };
}
