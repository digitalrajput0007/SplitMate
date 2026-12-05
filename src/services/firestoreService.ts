import { 
  collection, 
  doc, 
  setDoc, 
  updateDoc,
  getDoc, 
  getDocFromCache,
  getDocFromServer,
  getDocs, 
  deleteDoc, 
  query, 
  where, 
  limit,
  onSnapshot, 
  serverTimestamp, 
  orderBy,
  runTransaction,
  writeBatch,
  arrayUnion,
  increment
} from 'firebase/firestore';
import { getCurrencyConfig, formatCurrency } from './currencyService';
export { formatCurrency };
import { db, auth } from '../config/firebase';
import { parseFirestoreDate, formatFirestoreDate, getCurrentBillingMonth, getExpenseBillingMonth } from '../utils/dateUtils';
import { PLAY_STORE_URL } from '../config/appConfig';
import { NotificationService } from './NotificationService';
import { captureError } from '../config/sentry';
import { TelemetryService } from './telemetryService';
import { simplifyDebts, getEffectivePayers } from './debtSimplifier';
import AsyncStorage from '@react-native-async-storage/async-storage';

const PROFILE_STATUS_KEY_PREFIX = '@splitmate_profile_status_';
const PROFILE_DATA_KEY_PREFIX = '@splitmate_cached_profile_';
const PROFILE_STATUS_EMAIL_PREFIX = '@splitmate_profile_status_email_';
const PROFILE_DATA_EMAIL_PREFIX = '@splitmate_cached_profile_email_';

export async function getPersistentProfileStatus(uid?: string | null, email?: string | null): Promise<'complete' | 'needs_setup' | null> {
  try {
    if (uid) {
      const val = await AsyncStorage.getItem(PROFILE_STATUS_KEY_PREFIX + uid);
      if (val === 'complete' || val === 'needs_setup') {
        return val;
      }
    }
    if (email) {
      // If uid is provided, ensure the stored profile does not belong to a different (orphaned) UID
      if (uid) {
        const rawByEmail = await AsyncStorage.getItem(PROFILE_DATA_EMAIL_PREFIX + email.toLowerCase().trim());
        if (rawByEmail) {
          try {
            const parsed = JSON.parse(rawByEmail);
            if (parsed.uid && parsed.uid !== uid) {
              return null;
            }
          } catch {}
        }
      }
      const valByEmail = await AsyncStorage.getItem(PROFILE_STATUS_EMAIL_PREFIX + email.toLowerCase().trim());
      if (valByEmail === 'complete' || valByEmail === 'needs_setup') {
        return valByEmail;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export async function setPersistentProfileStatus(uid: string, status: 'complete' | 'needs_setup', email?: string | null): Promise<void> {
  try {
    if (uid) {
      await AsyncStorage.setItem(PROFILE_STATUS_KEY_PREFIX + uid, status);
    }
    if (email) {
      await AsyncStorage.setItem(PROFILE_STATUS_EMAIL_PREFIX + email.toLowerCase().trim(), status);
    }
  } catch {}
}

export async function getPersistentProfile(uid?: string | null, email?: string | null): Promise<UserProfile | null> {
  try {
    if (uid) {
      const raw = await AsyncStorage.getItem(PROFILE_DATA_KEY_PREFIX + uid);
      if (raw) return JSON.parse(raw);
    }
    if (email) {
      const rawByEmail = await AsyncStorage.getItem(PROFILE_DATA_EMAIL_PREFIX + email.toLowerCase().trim());
      if (rawByEmail) {
        const parsed = JSON.parse(rawByEmail);
        // If caller requested a specific UID and the email cache holds a different UID,
        // do not return it as this UID's active profile (prevents orphaned session leakage).
        if (uid && parsed.uid && parsed.uid !== uid) {
          return null;
        }
        return parsed;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export async function setPersistentProfile(uid: string, profile: UserProfile): Promise<void> {
  try {
    const raw = JSON.stringify(profile);
    if (uid) {
      await AsyncStorage.setItem(PROFILE_DATA_KEY_PREFIX + uid, raw);
    }
    if (profile.email) {
      await AsyncStorage.setItem(PROFILE_DATA_EMAIL_PREFIX + profile.email.toLowerCase().trim(), raw);
    }
    if (isProfileComplete(profile)) {
      if (uid) {
        await AsyncStorage.setItem(PROFILE_STATUS_KEY_PREFIX + uid, 'complete');
      }
      if (profile.email) {
        await AsyncStorage.setItem(PROFILE_STATUS_EMAIL_PREFIX + profile.email.toLowerCase().trim(), 'complete');
      }
    }
  } catch {}
}

/**
 * Searches Firestore for a user profile by email address
 */
export async function findUserByEmail(email: string): Promise<UserProfile | null> {
  try {
    if (!email) return null;
    const trimmed = email.toLowerCase().trim();
    const q = query(collection(db, 'users'), where('email', '==', trimmed));
    const snap = await getDocs(q);
    if (!snap.empty) {
      return snap.docs[0].data() as UserProfile;
    }
    return null;
  } catch (e) {
    console.warn('[Firestore] Error finding user by email:', e);
    return null;
  }
}

// In-memory profile cache for reducing Firestore calls
const userProfileCache = new Map<string, { data: UserProfile | null; timestamp: number }>();
const userProfileListeners = new Map<string, Set<(profile: UserProfile | null) => void>>();
const userProfileUnsubscribers = new Map<string, () => void>();

/**
 * Clears in-memory profile cache and unregisters all active listeners.
 * MUST be called on user sign-out to prevent stale user state and memory leaks.
 */
export function clearUserProfileCache() {
  userProfileCache.clear();
  userProfileListeners.clear();
  userProfileUnsubscribers.forEach((unsub) => {
    try {
      unsub();
    } catch (e) {
      console.warn('Error unsubscribing profile listener:', e);
    }
  });
  userProfileUnsubscribers.clear();
}

/**
 * Canonical check to determine if a user profile is complete.
 * Required fields: Full Name and Mobile Number (at least 10 digits).
 * Respects explicit profileCompleted flag if present.
 */
export function isProfileComplete(profile: UserProfile | null | undefined): boolean {
  if (!profile) return false;
  if (profile.profileCompleted === true) return true;
  const hasName = typeof profile.name === 'string' && profile.name.trim().length > 0;
  const hasMobile = typeof profile.mobile === 'string' && profile.mobile.trim().length >= 10;
  return hasName && hasMobile;
}

/**
 * Real-time listener for a specific user profile with in-memory caching & deduplication
 */
export function subscribeToUserProfile(uid: string, onUpdate: (profile: UserProfile | null) => void) {
  if (!uid) {
    onUpdate(null);
    return () => {};
  }

  // 1. Immediately return cached profile if present
  const cached = userProfileCache.get(uid);
  if (cached) {
    onUpdate(cached.data);
  }

  // 2. Register callback to set of listeners for this uid
  if (!userProfileListeners.has(uid)) {
    userProfileListeners.set(uid, new Set());
  }
  const callbacks = userProfileListeners.get(uid)!;
  callbacks.add(onUpdate);

  // 3. If listener already attached to Firestore for this uid, reuse it
  if (!userProfileUnsubscribers.has(uid)) {
    const userRef = doc(db, 'users', uid);
    const unsub = onSnapshot(
      userRef,
      (snap) => {
        const profile = snap.exists() ? (snap.data() as UserProfile) : null;
        if (profile) {
          // If the snapshot has pending local writes and is missing required profile fields,
          // it's an uncommitted partial mutation (e.g. pushToken). Do NOT emit it to UI listeners.
          if (!isProfileComplete(profile) && snap.metadata.hasPendingWrites) {
            return;
          }
          if (isProfileComplete(profile)) {
            setPersistentProfileStatus(uid, 'complete', profile.email).catch(() => {});
            setPersistentProfile(uid, profile).catch(() => {});
          }
          userProfileCache.set(uid, { data: profile, timestamp: Date.now() });
          userProfileListeners.get(uid)?.forEach(cb => cb(profile));
        } else {
          userProfileCache.set(uid, { data: null, timestamp: Date.now() });
          userProfileListeners.get(uid)?.forEach(cb => cb(null));
        }
      },
      (error) => {
        console.error('Error listening to user profile:', error);
      }
    );
    userProfileUnsubscribers.set(uid, unsub);
  }

  // 4. Return cleanup function
  return () => {
    const activeCallbacks = userProfileListeners.get(uid);
    if (activeCallbacks) {
      activeCallbacks.delete(onUpdate);
      if (activeCallbacks.size === 0) {
        userProfileListeners.delete(uid);
        const unsub = userProfileUnsubscribers.get(uid);
        if (unsub) {
          unsub();
          userProfileUnsubscribers.delete(uid);
        }
      }
    }
  };
}

export interface PaymentMethod {
  id: string;
  handle: string;
  type: 'UPI' | 'Bank' | 'Other';
  label: string;
  isDefault: boolean;
}

export interface UserGroupSummary {
  groupId: string;
  name: string;
  photoUrl?: string;
  photoThumbnailUrl?: string;
  groupType?: string;
  netBalance?: number;
  role?: 'Admin' | 'Member';
  lastExpenseDate?: any;
  updatedAt?: any;
}

export interface UserProfile {
  uid: string;
  name: string;
  email: string;
  photoUrl?: string;
  photoThumbnailUrl?: string;
  photoMetadata?: {
    width: number;
    height: number;
    fileSize: number;
    mimeType: string;
    createdAt: number;
  };
  paymentHandle?: string;
  paymentMethods?: PaymentMethod[];
  dob?: string;
  mobile?: string;
  emailVerified?: boolean;
  profileCompleted?: boolean;
  authProvider?: 'password' | 'google';
  preferences?: {
    groupInvites?: boolean;
    expenseAlerts?: boolean;
    settlementReminders?: boolean;
    monthlyDigest?: boolean;
    theme?: string;
    language?: string;
  };
  customCategories?: string[];
  customGroupTypes?: string[];
  categoryUsage?: Record<string, number>;
  groupsSummary?: UserGroupSummary[];
  createdAt?: any;
}

export interface GroupMemberDetail {
  uid: string;
  name: string;
  email?: string;
  photoUrl?: string;
  photoThumbnailUrl?: string;
  role?: 'Admin' | 'Member';
  joinedAt?: number;
  includeExistingExpenses?: boolean;
}

export interface GroupInvitation {
  invitationId?: string;
  groupId: string;
  groupName: string;
  groupType?: string;
  groupPhotoUrl?: string;
  groupPhotoThumbnailUrl?: string;
  fromUserId?: string;
  toUserId?: string;
  invitedUid?: string;
  invitedByName: string;
  includeExistingExpenses: boolean;
  status: 'pending' | 'accepted' | 'declined';
  createdAt?: any;
}

export interface GroupData {
  groupId: string;
  name: string;
  category?: 'Travel' | 'Food' | 'Rent' | 'Event' | 'Utilities' | 'Other';
  groupType?: string;
  enableDates?: boolean;
  startDate?: string;
  endDate?: string;
  enableSettleReminder?: boolean;
  settleReminderDate?: string;
  enableBalanceAlert?: boolean;
  balanceAlertThreshold?: number;
  enableFlatmateSettleReminder?: boolean;
  flatmateReminderDate?: string;
  memberIds: string[];
  adminIds?: string[];
  members?: Array<{ name: string; email?: string }>;
  membersDetails?: GroupMemberDetail[];
  memberProfiles?: Record<string, GroupMemberDetail>;
  membersJoinedAt?: Record<string, number>;
  memberExistingExpensesPreference?: Record<string, boolean>;
  photoUrl?: string;
  photoThumbnailUrl?: string;
  photoMetadata?: {
    width: number;
    height: number;
    fileSize: number;
    mimeType: string;
    createdAt: number;
  };
  createdBy: string;
  createdAt: any;
  inviteCode?: string;
  isQuickTrip?: boolean;
  isArchived?: boolean;
  isDirectSplit?: boolean;
  directPairKey?: string;
  familyName?: string;
  setupMonthlySplit?: boolean;
  balanceLabel?: 'owed' | 'owe' | 'settled';
  balanceAmount?: string;
}

export interface ExpenseEditEntry {
  editedBy: string;
  editedByName: string;
  editedAt: string;
  summary: string;
}

export interface ExpenseData {
  expenseId?: string;
  groupId: string;
  groupName?: string;
  title: string;
  amount: number;
  paidBy: string;
  paidByName?: string;
  paidByDetails?: Record<string, number>;
  createdBy: string;
  splitType: 'equal' | 'exact' | 'percentage' | 'shares';
  splitDetails: Record<string, number>;
  splitShares?: Record<string, number>;
  category: string;
  date?: string;
  billingMonth?: string; // 'YYYY-MM'
  notes?: string;
  receiptUrl?: string;
  receiptMetadata?: {
    width: number;
    height: number;
    fileSize: number;
    mimeType: string;
    createdAt: number;
  };
  editHistory?: ExpenseEditEntry[];
  createdAt?: any;
}

export interface RecurringExpenseData {
  recurringExpenseId?: string;
  groupId: string;
  title: string;
  amount: number;
  paidBy: string;
  paidByDetails?: Record<string, number>;
  splitBetween: string[];
  splitDetails: Record<string, number>;
  splitType?: 'equal' | 'exact' | 'percentage' | 'shares';
  category?: string;
  notes?: string;
  frequency: 'weekly' | 'monthly' | 'yearly';
  startDate: string;
  endDate: string | null;
  nextRun: string;
  active: boolean;
  createdBy: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface SettlementData {
  settlementId?: string;
  groupId: string;
  groupName?: string;
  fromUserId: string;
  fromName?: string;
  toUserId: string;
  toName?: string;
  amount: number;
  notes?: string;
  status: 'completed' | 'pending';
  billingMonth?: string; // 'YYYY-MM'
  createdAt?: any;
  confirmedAt?: any;
  confirmedBy?: string;
}

export interface ActivityItem {
  id: string;
  type: 'expense' | 'settlement' | 'group' | 'reminder';
  title: string;
  subtitle: string;
  amount: number;
  category?: string;
  groupId?: string;
  groupName?: string;
  date: string;
  rawTimestamp: number;
  actorUid: string;
  targetUid?: string;
}

export interface Contact {
  name: string;
  phone: string;
  email?: string;
  uid?: string; // Linked user ID if they exist on the platform
  photoUrl?: string;
  photoThumbnailUrl?: string;
}

/**
 * Reusable utility to remove undefined fields from an object recursively.
 * Firestore rejects 'undefined' but accepts 'null' or missing fields.
 */
export const sanitizeData = (data: any): any => {
  if (Array.isArray(data)) {
    return data.map(sanitizeData);
  }
  if (data !== null && typeof data === 'object') {
    return Object.fromEntries(
      Object.entries(data)
        .filter(([_, value]) => value !== undefined)
        .map(([key, value]) => [key, sanitizeData(value)])
    );
  }
  return data;
};

// -------------------------------------------------------------
// USERS COLLECTION
// -------------------------------------------------------------
export const saveUserProfileToFirestore = async (profile: Partial<UserProfile> & { uid: string }) => {
  try {
    const userRef = doc(db, 'users', profile.uid);

    // Create the base data object
    const rawData: Record<string, any> = {
      uid: profile.uid,
      name: profile.name,
      email: profile.email,
      photoUrl: profile.photoUrl,
      photoThumbnailUrl: profile.photoThumbnailUrl,
      photoMetadata: profile.photoMetadata,
      paymentHandle: profile.paymentHandle,
      paymentMethods: profile.paymentMethods,
      dob: profile.dob,
      mobile: profile.mobile,
      emailVerified: profile.emailVerified,
      profileCompleted: profile.profileCompleted,
      authProvider: profile.authProvider,
      updatedAt: serverTimestamp(),
    };

    // Clean undefined fields to prevent Firestore crash
    const sanitized = sanitizeData(rawData);

    // Safety: Never allow local URIs to be saved
    if (sanitized.photoUrl && (sanitized.photoUrl.startsWith('file://') || sanitized.photoUrl.startsWith('content://'))) {
      delete sanitized.photoUrl;
    }

    await setDoc(userRef, sanitized, { merge: true });

    // Sync updated photo and name to all groups where this user is a member
    if (sanitized.photoUrl !== undefined || sanitized.photoThumbnailUrl !== undefined || sanitized.name !== undefined) {
      try {
        const groupsQuery = query(collection(db, 'groups'), where('memberIds', 'array-contains', profile.uid));
        const groupSnaps = await getDocs(groupsQuery);

        if (!groupSnaps.empty) {
          const batch = writeBatch(db);
          groupSnaps.forEach((groupDoc) => {
            const groupData = groupDoc.data();
            let needsUpdate = false;
            const updates: Record<string, any> = {};

            if (groupData.membersDetails && Array.isArray(groupData.membersDetails)) {
              const updatedDetails = groupData.membersDetails.map((m: any) => {
                if (m.uid === profile.uid) {
                  needsUpdate = true;
                  return {
                    ...m,
                    ...(sanitized.name && { name: sanitized.name }),
                    ...(sanitized.photoUrl !== undefined && { photoUrl: sanitized.photoUrl }),
                    ...(sanitized.photoThumbnailUrl !== undefined && { photoThumbnailUrl: sanitized.photoThumbnailUrl }),
                  };
                }
                return m;
              });
              if (needsUpdate) updates.membersDetails = updatedDetails;
            }

            if (groupData.memberProfiles && typeof groupData.memberProfiles === 'object') {
              const memberProfiles = { ...groupData.memberProfiles };
              if (memberProfiles[profile.uid]) {
                needsUpdate = true;
                memberProfiles[profile.uid] = {
                  ...memberProfiles[profile.uid],
                  ...(sanitized.name && { name: sanitized.name }),
                  ...(sanitized.photoUrl !== undefined && { photoUrl: sanitized.photoUrl }),
                  ...(sanitized.photoThumbnailUrl !== undefined && { photoThumbnailUrl: sanitized.photoThumbnailUrl }),
                };
                updates.memberProfiles = memberProfiles;
              }
            }

            if (needsUpdate) {
              batch.update(groupDoc.ref, updates);
            }
          });

          await batch.commit();
        }
      } catch (syncErr) {
        console.warn('[Firestore] Background profile sync to groups error:', syncErr);
      }
    }

    if (isProfileComplete(sanitized as UserProfile)) {
      setPersistentProfileStatus(profile.uid, 'complete', sanitized.email || profile.email).catch(() => {});
      setPersistentProfile(profile.uid, sanitized as UserProfile).catch(() => {});
    }

    return sanitized;
  } catch (error: any) {
    console.error('Firestore Error in saveUserProfileToFirestore:', error);
    throw error;
  }
};

export const setUserEmailVerifiedInFirestore = async (uid: string): Promise<void> => {
  try {
    const userRef = doc(db, 'users', uid);
    // Use updateDoc to avoid creating an incomplete partial stub document in local Firestore cache
    await updateDoc(userRef, { emailVerified: true, updatedAt: serverTimestamp() }).catch(async () => {
      const snap = await getDoc(userRef).catch(() => null);
      if (snap && snap.exists()) {
        await setDoc(userRef, { emailVerified: true, updatedAt: serverTimestamp() }, { merge: true }).catch(() => {});
      }
    });
  } catch (error) {
    console.error('Error setting emailVerified in Firestore:', error);
  }
};

export const getUserProfileFromFirestore = async (
  uid: string,
  options?: { throwOnError?: boolean; bypassCache?: boolean; forceServer?: boolean }
): Promise<UserProfile | null> => {
  try {
    if (!options?.bypassCache && !options?.forceServer) {
      const cached = userProfileCache.get(uid);
      if (cached?.data && isProfileComplete(cached.data)) {
        return cached.data;
      }
      const persistentProf = await getPersistentProfile(uid, auth.currentUser?.email);
      if (persistentProf && isProfileComplete(persistentProf)) {
        userProfileCache.set(uid, { data: persistentProf, timestamp: Date.now() });
        return persistentProf;
      }
    }

    const userRef = doc(db, 'users', uid);

    // If forceServer is set, attempt server fetch directly
    if (options?.forceServer) {
      try {
        const serverSnap = await getDocFromServer(userRef);
        if (serverSnap.exists()) {
          const prof = serverSnap.data() as UserProfile;
          userProfileCache.set(uid, { data: prof, timestamp: Date.now() });
          if (isProfileComplete(prof)) {
            setPersistentProfileStatus(uid, 'complete', prof.email).catch(() => {});
            setPersistentProfile(uid, prof).catch(() => {});
          }
          return prof;
        }
      } catch (err) {
        // Fall back to getDoc if offline or network unavailable
      }
    }

    const snap = await getDoc(userRef);
    if (snap.exists()) {
      let prof = snap.data() as UserProfile;
      // If the document has pending writes and is incomplete, it's an uncommitted local mutation (e.g. pushToken).
      // Check persistent profile cache first so we never downgrade a known complete user.
      if (!isProfileComplete(prof) && snap.metadata.hasPendingWrites) {
        const persistentProf = await getPersistentProfile(uid, auth.currentUser?.email);
        if (persistentProf && isProfileComplete(persistentProf)) {
          return persistentProf;
        }
        try {
          const serverSnap = await getDocFromServer(userRef);
          if (serverSnap.exists()) {
            prof = serverSnap.data() as UserProfile;
          }
        } catch (serverErr) {
          // If offline and persistent profile exists, return it
          if (persistentProf) return persistentProf;
        }
      }
      userProfileCache.set(uid, { data: prof, timestamp: Date.now() });
      if (isProfileComplete(prof)) {
        setPersistentProfileStatus(uid, 'complete', prof.email).catch(() => {});
        setPersistentProfile(uid, prof).catch(() => {});
      }
      return prof;
    }
    return null;
  } catch (error: any) {
    if (options?.throwOnError) {
      throw error;
    }
    if (error?.code !== 'unavailable' && !error?.message?.includes('offline')) {
      console.log('Firestore Profile Fetch Notice:', error?.message || error);
    }
    return null;
  }
};

/**
 * Checks if a mobile number is already registered to another user
 */
export const isMobileNumberRegistered = async (mobile: string, currentUid: string, userEmail?: string | null): Promise<boolean> => {
  try {
    // Standardize to include country code if not present, or search both
    const q = query(
      collection(db, 'users'),
      where('mobile', 'in', [mobile, `+91 ${mobile}`, `+91${mobile}`])
    );
    const snap = await getDocs(q);

    const trimmedEmail = userEmail ? userEmail.toLowerCase().trim() : null;

    // If any user is found with this mobile, check if it's NOT the current user
    // AND NOT an orphaned document belonging to the same verified email address
    return snap.docs.some(d => {
      if (d.id === currentUid) return false;
      const data = d.data();
      if (trimmedEmail && data?.email && data.email.toLowerCase().trim() === trimmedEmail) {
        return false; // Same user's previous record from before auth deletion
      }
      return true;
    });
  } catch (error) {
    console.error('Error checking mobile registration:', error);
    return false;
  }
};

/**
 * Searches for a user by their exact phone number
 */
export const findUserByPhone = async (phoneNumber: string): Promise<UserProfile | null> => {
  try {
    const rawDigits = phoneNumber.replace(/[^0-9]/g, '').slice(-10);
    if (!rawDigits || rawDigits.length < 10) return null;

    // Standard practice: Search by indexed mobile field
    const q = query(collection(db, 'users'), where('mobile', '==', phoneNumber));
    const snap = await getDocs(q);
    if (!snap.empty) {
      return snap.docs[0].data() as UserProfile;
    }

    // Fallback: If formatting differs, scan manually (expensive but small scale)
    const querySnap = await getDocs(collection(db, 'users'));
    for (const docSnap of querySnap.docs) {
      const data = docSnap.data() as UserProfile;
      if (data.mobile) {
        const userRawDigits = data.mobile.replace(/[^0-9]/g, '').slice(-10);
        if (userRawDigits === rawDigits) {
          return data;
        }
      }
    }
    return null;
  } catch (error) {
    console.error('Error finding user by phone:', error);
    return null;
  }
};

export const getAllUsersFromFirestore = async (): Promise<UserProfile[]> => {
  try {
    const querySnap = await getDocs(collection(db, 'users'));
    const users: UserProfile[] = [];
    querySnap.forEach((docSnap) => {
      if (docSnap.exists()) {
        users.push(docSnap.data() as UserProfile);
      }
    });
    return users;
  } catch (error: any) {
    console.log('Error fetching all users from Firestore:', error);
    return [];
  }
};

export const addContactToUserFirestore = async (currentUid: string, contact: Contact): Promise<void> => {
  try {
    const contactId = contact.phone ? contact.phone.replace(/[^0-9]/g, '') : contact.uid || contact.name;
    if (!contactId) return;

    const contactRef = doc(db, 'users', currentUid, 'contacts', contactId);
    const sanitizedPayload = sanitizeData({
      ...contact,
      addedAt: serverTimestamp(),
    });

    await setDoc(contactRef, sanitizedPayload, { merge: true });
  } catch (error) {
    console.error('Error adding contact:', error);
  }
};

export const removeContactFromUserFirestore = async (currentUid: string, contactPhone: string, contactUid?: string): Promise<void> => {
  try {
    const contactId = contactPhone ? contactPhone.replace(/[^0-9]/g, '') : '';
    if (contactId) {
      await deleteDoc(doc(db, 'users', currentUid, 'contacts', contactId)).catch(() => {});
    }
    if (contactPhone && contactPhone !== contactId) {
      await deleteDoc(doc(db, 'users', currentUid, 'contacts', contactPhone)).catch(() => {});
    }
    if (contactUid) {
      const q = query(collection(db, 'users', currentUid, 'contacts'), where('uid', '==', contactUid));
      const snap = await getDocs(q);
      for (const d of snap.docs) {
        await deleteDoc(d.ref).catch(() => {});
      }
    }
  } catch (error) {
    console.error('Error removing contact:', error);
    throw error;
  }
};

/**
 * Deep cleanup of a user from Firestore when an account is deleted.
 * Removes user from all groups, deletes invitations, and removes contact entries.
 */
export const cleanupUserFromFirestore = async (uid: string): Promise<void> => {
  try {
    console.log(`[Firestore] Cleaning up data for deleted user ${uid}...`);

    // 1. Fetch user doc to get phone number before deleting
    const userDocRef = doc(db, 'users', uid);
    const userSnap = await getDoc(userDocRef);
    const userPhone = userSnap.exists() ? (userSnap.data() as UserProfile).mobile || '' : '';
    const phoneDigits = userPhone ? userPhone.replace(/[^0-9]/g, '') : '';

    // 2. Remove user from all groups they belong to
    const groupsQuery = query(
      collection(db, 'groups'),
      where('memberIds', 'array-contains', uid)
    );
    const groupsSnap = await getDocs(groupsQuery);
    for (const groupDoc of groupsSnap.docs) {
      const gData = groupDoc.data() as GroupData;
      const updatedMemberIds = (gData.memberIds || []).filter((id) => id !== uid);
      const membersJoinedAt = gData.membersJoinedAt || {};
      delete membersJoinedAt[uid];
      const memberExistingExpensesPreference = gData.memberExistingExpensesPreference || {};
      delete memberExistingExpensesPreference[uid];

      await updateDoc(groupDoc.ref, {
        memberIds: updatedMemberIds,
        membersJoinedAt,
        memberExistingExpensesPreference,
        updatedAt: serverTimestamp(),
      });
    }

    // 3. Clean up all group invitations to/from this user
    const invQuery1 = query(collection(db, 'groupInvitations'), where('toUserId', '==', uid));
    const invSnap1 = await getDocs(invQuery1);
    for (const d of invSnap1.docs) {
      await deleteDoc(d.ref).catch(() => {});
    }

    const invQuery2 = query(collection(db, 'groupInvitations'), where('fromUserId', '==', uid));
    const invSnap2 = await getDocs(invQuery2);
    for (const d of invSnap2.docs) {
      await deleteDoc(d.ref).catch(() => {});
    }

    // 4. Delete user's own contacts subcollection
    const myContactsSnap = await getDocs(collection(db, 'users', uid, 'contacts'));
    for (const d of myContactsSnap.docs) {
      await deleteDoc(d.ref).catch(() => {});
    }

    // 5. Delete this user document
    await deleteDoc(userDocRef).catch(() => {});

    console.log(`[Firestore] Successfully cleaned up user ${uid} from Firestore`);
  } catch (error) {
    console.error('Error cleaning up user from Firestore:', error);
  }
};

export const getSavedUserContactsFromFirestore = async (currentUid: string): Promise<Contact[]> => {
  try {
    const contactsSnap = await getDocs(collection(db, 'users', currentUid, 'contacts'));
    return contactsSnap.docs.map((d) => d.data() as Contact);
  } catch (error) {
    console.error('Error fetching saved contacts:', error);
    return [];
  }
};

export const subscribeToUserContacts = (uid: string, onUpdate: (contacts: Contact[]) => void) => {
  const contactsRef = collection(db, 'users', uid, 'contacts');
  return onSnapshot(contactsRef, (snap) => {
    const contacts = snap.docs.map(d => d.data() as Contact);
    onUpdate(contacts);
  });
};

export const updateUserPreferencesInFirestore = async (
  uid: string,
  preferences: Partial<NonNullable<UserProfile['preferences']>>
) => {
  try {
    const userRef = doc(db, 'users', uid);
    await setDoc(userRef, { preferences, updatedAt: serverTimestamp() }, { merge: true });
  } catch (error) {
    console.error('Error updating user preferences:', error);
    throw error;
  }
};

export const saveUserCustomCategoriesInFirestore = async (
  uid: string,
  customCategories: string[]
) => {
  try {
    const userRef = doc(db, 'users', uid);
    await setDoc(
      userRef,
      { customCategories, updatedAt: serverTimestamp() },
      { merge: true }
    );
  } catch (error) {
    console.error('Error saving custom categories:', error);
    throw error;
  }
};

export const saveUserCustomGroupTypesInFirestore = async (
  uid: string,
  customGroupTypes: string[]
) => {
  try {
    const userRef = doc(db, 'users', uid);
    await setDoc(
      userRef,
      { customGroupTypes, updatedAt: serverTimestamp() },
      { merge: true }
    );
  } catch (error) {
    console.error('Error saving custom group types:', error);
    throw error;
  }
};

export const CATEGORY_USAGE_STORAGE_PREFIX = '@splitmate_category_usage_';

export function getCategoryUsageKey(category: string = ''): string {
  const stripped = category
    .replace(/^[\p{Emoji_Presentation}\p{Extended_Pictographic}\uFE0F\u200D]+\s*/u, '')
    .trim()
    .toLowerCase();
  const base = stripped || category.trim().toLowerCase() || 'other';
  return base.replace(/[.\[\]~*/]/g, '_');
}

export const incrementCategoryUsageInFirestore = async (
  uid: string,
  category: string
): Promise<void> => {
  if (!uid || !category) return;
  const key = getCategoryUsageKey(category);

  try {
    const storageKey = CATEGORY_USAGE_STORAGE_PREFIX + uid;
    const raw = await AsyncStorage.getItem(storageKey);
    const parsed: Record<string, number> = raw ? JSON.parse(raw) : {};
    parsed[key] = (Number(parsed[key]) || 0) + 1;
    await AsyncStorage.setItem(storageKey, JSON.stringify(parsed));
  } catch {}

  try {
    const userRef = doc(db, 'users', uid);
    await setDoc(
      userRef,
      { categoryUsage: { [key]: increment(1) }, updatedAt: serverTimestamp() },
      { merge: true }
    );
  } catch (error) {
    console.warn('Could not increment category usage:', error);
  }
};

// -------------------------------------------------------------
// GROUPS COLLECTION
// -------------------------------------------------------------
export const createGroupInFirestore = async (
  name: string,
  memberIds: string[],
  extraDetails?: {
    groupType?: string;
    photoUrl?: string;
    photoThumbnailUrl?: string;
    photoMetadata?: any;
    familyName?: string;
    setupMonthlySplit?: boolean;
    enableDates?: boolean;
    startDate?: string;
    endDate?: string;
    enableSettleReminder?: boolean;
    settleReminderDate?: string;
    enableBalanceAlert?: boolean;
    balanceAlertThreshold?: number;
    enableFlatmateSettleReminder?: boolean;
    flatmateReminderDate?: string;
    isQuickTrip?: boolean;
  }
): Promise<string> => {
  try {
    const currentUser = auth.currentUser;
    if (!currentUser) throw new Error('User not authenticated');

    const now = Date.now();
    const joinedAtMap: Record<string, number> = {};
    const existingExpensesPrefMap: Record<string, boolean> = {};

    // Creator joins immediately as accepted
    joinedAtMap[currentUser.uid] = now;
    existingExpensesPrefMap[currentUser.uid] = true;

    // Filter invited members excluding creator
    const invitedMemberIds = Array.from(new Set(memberIds.filter((id) => id !== currentUser.uid)));
    // Only creator is an active member at creation time. Invited members join upon accepting invitation.
    const initialMemberIds = [currentUser.uid];

    const groupRef = doc(collection(db, 'groups'));
    const groupData: GroupData = {
      groupId: groupRef.id,
      name: name.trim(),
      memberIds: initialMemberIds,
      membersJoinedAt: joinedAtMap,
      memberExistingExpensesPreference: existingExpensesPrefMap,
      createdBy: currentUser.uid,
      createdAt: serverTimestamp(),
      inviteCode: generateGroupInviteCode(),
      ...(extraDetails?.isQuickTrip !== undefined && { isQuickTrip: extraDetails.isQuickTrip }),
      ...(extraDetails?.groupType && { groupType: extraDetails.groupType }),
      ...(extraDetails?.photoUrl && { photoUrl: extraDetails.photoUrl }),
      ...(extraDetails?.photoThumbnailUrl && { photoThumbnailUrl: extraDetails.photoThumbnailUrl }),
      ...(extraDetails?.familyName && { familyName: extraDetails.familyName }),
      ...(extraDetails?.setupMonthlySplit !== undefined && { setupMonthlySplit: extraDetails.setupMonthlySplit }),
      ...(extraDetails?.enableDates !== undefined && { enableDates: extraDetails.enableDates }),
      ...(extraDetails?.startDate && { startDate: extraDetails.startDate }),
      ...(extraDetails?.endDate && { endDate: extraDetails.endDate }),
      ...(extraDetails?.enableSettleReminder !== undefined && { enableSettleReminder: extraDetails.enableSettleReminder }),
      ...(extraDetails?.settleReminderDate && { settleReminderDate: extraDetails.settleReminderDate }),
      ...(extraDetails?.enableBalanceAlert !== undefined && { enableBalanceAlert: extraDetails.enableBalanceAlert }),
      ...(extraDetails?.balanceAlertThreshold !== undefined && { balanceAlertThreshold: extraDetails.balanceAlertThreshold }),
      ...(extraDetails?.enableFlatmateSettleReminder !== undefined && { enableFlatmateSettleReminder: extraDetails.enableFlatmateSettleReminder }),
      ...(extraDetails?.flatmateReminderDate && { flatmateReminderDate: extraDetails.flatmateReminderDate }),
    };

    await setDoc(groupRef, groupData);

    // Create pending invitations in groupInvitations collection for each invited user
    console.log(`[Firestore] About to process ${invitedMemberIds.length} pending invitations...`);
    for (const invitedUid of invitedMemberIds) {
      console.log(`[Firestore] About to write invitation for user: ${invitedUid}`);
      try {
        const invRef = doc(collection(db, 'groupInvitations'));
        const invData = {
          invitationId: invRef.id,
          groupId: groupRef.id,
          groupName: name.trim(),
          groupType: extraDetails?.groupType || 'Other',
          groupPhotoUrl: extraDetails?.photoUrl || '',
          groupPhotoThumbnailUrl: extraDetails?.photoThumbnailUrl || '',
          fromUserId: currentUser.uid,
          toUserId: invitedUid,
          invitedByName: currentUser.displayName || 'Group Admin',
          includeExistingExpenses: true,
          status: 'pending',
          createdAt: serverTimestamp(),
        };
        await setDoc(invRef, invData);
        console.log(`✓ INVITATION WRITTEN SUCCESSFULLY for user ${invitedUid} (invId: ${invRef.id})`);

        // Send Push + In-App Notification
        await NotificationService.notifyUser(invitedUid, {
          type: 'GROUP_INVITE',
          title: 'Group Invitation',
          message: `${name.trim()} created.`,
          data: { groupId: groupRef.id, groupName: name.trim() }
        });
      } catch (invErr: any) {
        console.error(`✗ INVITATION WRITE FAILED for user ${invitedUid}:`, invErr?.code || 'unknown', invErr?.message || invErr);
      }
    }

    return groupRef.id;
  } catch (error) {
    console.error('Error creating group in Firestore:', error);
    throw error;
  }
};

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateGroupInviteCode(length = 6): string {
  let code = '';
  for (let i = 0; i < length; i++) {
    code += INVITE_ALPHABET.charAt(Math.floor(Math.random() * INVITE_ALPHABET.length));
  }
  return code;
}

/**
 * Extracts a 6-character group invite code from raw user input, deep link (splitmate://join/ABC123),
 * or pasted WhatsApp invite text.
 */
export function extractInviteCodeFromInput(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';

  const deepLinkMatch = trimmed.match(/join\/([A-Za-z0-9]{6,10})\b/i);
  if (deepLinkMatch) return deepLinkMatch[1].toUpperCase();

  const codePhraseMatch = trimmed.match(/(?:code|invite)\s*[:#-]\s*([A-Za-z0-9]{6,10})\b/i);
  if (codePhraseMatch) return codePhraseMatch[1].toUpperCase();

  const upperClean = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (upperClean.length === 6) return upperClean;

  const tokenMatch = trimmed.toUpperCase().match(/\b[A-HJ-NP-Z2-9]{6}\b/);
  return tokenMatch ? tokenMatch[0] : upperClean.slice(0, 6);
}

export function buildGroupInviteMessage(groupName: string, inviteCode: string): string {
  const safeName = (groupName || 'our SplitMate group').trim();
  const code = inviteCode.toUpperCase();
  return (
    `Join *${safeName}* on SplitMate to split expenses together!\n\n` +
    `Invite Code: *${code}*\n` +
    `Direct Link: splitmate://join/${code}\n\n` +
    `Open SplitMate → Groups → *Join Code* and enter *${code}*.\n` +
    `Need the app? ${PLAY_STORE_URL}`
  );
}

export const ensureGroupInviteCode = async (groupId: string): Promise<string> => {
  const groupRef = doc(db, 'groups', groupId);
  const snap = await getDoc(groupRef);
  if (!snap.exists()) throw new Error('Group not found');

  const data = snap.data() as GroupData;
  if (data.inviteCode && data.inviteCode.trim().length >= 6) {
    return data.inviteCode.trim().toUpperCase();
  }

  const newCode = generateGroupInviteCode();
  await updateDoc(groupRef, { inviteCode: newCode });
  return newCode;
};

export const regenerateGroupInviteCode = async (groupId: string): Promise<string> => {
  const newCode = generateGroupInviteCode();
  await updateDoc(doc(db, 'groups', groupId), { inviteCode: newCode });
  return newCode;
};

export const findGroupByInviteCode = async (codeOrLink: string): Promise<GroupData | null> => {
  const normalized = extractInviteCodeFromInput(codeOrLink);
  if (!normalized || normalized.length < 6) return null;

  const q = query(collection(db, 'groups'), where('inviteCode', '==', normalized), limit(1));
  const snap = await getDocs(q);
  if (snap.empty) return null;

  const docSnap = snap.docs[0];
  return { groupId: docSnap.id, ...docSnap.data() } as GroupData;
};

export const joinGroupByInviteCode = async (
  codeOrLink: string,
  includeExistingExpenses: boolean = false
): Promise<{ groupId: string; groupName: string; alreadyMember: boolean }> => {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Please sign in to join a group.');

  const group = await findGroupByInviteCode(codeOrLink);
  if (!group) {
    throw new Error('Invalid or expired invite code. Please check with the group admin.');
  }
  if (group.isArchived) {
    throw new Error('This group has been archived by the admin.');
  }

  const existingMembers = group.memberIds || [];
  if (existingMembers.includes(currentUser.uid)) {
    return { groupId: group.groupId, groupName: group.name, alreadyMember: true };
  }

  const groupRef = doc(db, 'groups', group.groupId);
  await updateDoc(groupRef, {
    memberIds: arrayUnion(currentUser.uid),
    [`membersJoinedAt.${currentUser.uid}`]: Date.now(),
    [`memberExistingExpensesPreference.${currentUser.uid}`]: includeExistingExpenses,
  });

  // Clean up any matching pending invitations in background
  try {
    const invSnap = await getDocs(
      query(
        collection(db, 'groupInvitations'),
        where('groupId', '==', group.groupId),
        where('toUserId', '==', currentUser.uid)
      )
    );
    await Promise.all(
      invSnap.docs.map((d) => updateDoc(d.ref, { status: 'accepted' }).catch(() => {}))
    );
  } catch {}

  // Log join activity in background
  try {
    const actRef = doc(collection(db, 'activities'));
    await setDoc(actRef, {
      activityId: actRef.id,
      groupId: group.groupId,
      type: 'member',
      title: `${currentUser.displayName || 'Someone'} joined via invite code`,
      actorUid: currentUser.uid,
      createdAt: serverTimestamp(),
    });
  } catch {}

  return { groupId: group.groupId, groupName: group.name, alreadyMember: false };
};

export const getOrCreateDirectSplitGroup = async (
  friendUid: string,
  friendName?: string
): Promise<{
  groupId: string;
  groupName: string;
  invitationPending: boolean;
  createdNew: boolean;
  incomingInvitationId?: string;
}> => {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('User not authenticated');
  if (!friendUid || friendUid === currentUser.uid) {
    throw new Error('Invalid friend selected');
  }

  const directPairKey = [currentUser.uid, friendUid].sort().join('_');

  let myName = currentUser.displayName?.trim() || '';
  if (!myName) {
    try {
      const mySnap = await getDoc(doc(db, 'users', currentUser.uid));
      if (mySnap.exists()) myName = (mySnap.data() as UserProfile).name || '';
    } catch {}
  }

  const groupsQuery = query(
    collection(db, 'groups'),
    where('memberIds', 'array-contains', currentUser.uid)
  );
  const snap = await getDocs(groupsQuery);
  const existingDoc = snap.docs
    .map((d) => ({ ...d.data(), groupId: d.id } as GroupData))
    .find(
      (g) =>
        !g.isArchived &&
        (g.directPairKey === directPairKey ||
          (g.isDirectSplit && g.memberIds?.length === 2 && g.memberIds.includes(friendUid)))
    );

  if (existingDoc) {
    if ((existingDoc.memberIds || []).includes(friendUid)) {
      return {
        groupId: existingDoc.groupId,
        groupName: existingDoc.name,
        invitationPending: false,
        createdNew: false,
      };
    }

    // Check existing invitations on this 1-on-1 group for friendUid
    const existingInvSnap = await getDocs(
      query(
        collection(db, 'groupInvitations'),
        where('groupId', '==', existingDoc.groupId),
        where('toUserId', '==', friendUid)
      )
    );
    const hasPendingInv = existingInvSnap.docs.some((d) => d.data()?.status === 'pending');

    if (hasPendingInv) {
      return {
        groupId: existingDoc.groupId,
        groupName: existingDoc.name,
        invitationPending: true,
        createdNew: false,
      };
    }

    // Previously declined or missing invitation -> send a fresh pending invitation
    await reinviteUserToGroupInFirestore(existingDoc.groupId, friendUid);
    return {
      groupId: existingDoc.groupId,
      groupName: existingDoc.name,
      invitationPending: true,
      createdNew: true,
    };
  }

  // Check if the friend already invited currentUser to a 1-on-1 group
  try {
    const incomingInvSnap = await getDocs(
      query(
        collection(db, 'groupInvitations'),
        where('toUserId', '==', currentUser.uid),
        where('fromUserId', '==', friendUid),
        where('status', '==', 'pending')
      )
    );
    for (const invDoc of incomingInvSnap.docs) {
      const invData = invDoc.data() as GroupInvitation;
      if (!invData.groupId) continue;
      const gSnap = await getDoc(doc(db, 'groups', invData.groupId));
      if (!gSnap.exists()) continue;
      const gData = gSnap.data() as GroupData;
      if (!gData.isArchived && (gData.directPairKey === directPairKey || gData.isDirectSplit)) {
        return {
          groupId: invData.groupId,
          groupName: gData.name || invData.groupName || '1-on-1 Split',
          invitationPending: true,
          createdNew: false,
          incomingInvitationId: invDoc.id,
        };
      }
    }
  } catch (e) {
    console.warn('[Firestore] Non-critical check for incoming 1-on-1 invitation failed:', e);
  }

  let resolvedFriendName = friendName?.trim() || '';
  if (!resolvedFriendName) {
    try {
      const fSnap = await getDoc(doc(db, 'users', friendUid));
      if (fSnap.exists()) resolvedFriendName = (fSnap.data() as UserProfile).name || '';
    } catch {}
  }

  const myFirst = (myName || 'Me').split(' ')[0];
  const friendFirst = (resolvedFriendName || 'Friend').split(' ')[0];
  const directGroupName = `${myFirst} & ${friendFirst}`;

  const now = Date.now();
  const groupRef = doc(collection(db, 'groups'));
  const groupData: GroupData = {
    groupId: groupRef.id,
    name: directGroupName,
    groupType: 'Other',
    isDirectSplit: true,
    directPairKey,
    // Only creator is an active member at creation time. The friend joins after accepting the invite.
    memberIds: [currentUser.uid],
    membersJoinedAt: {
      [currentUser.uid]: now,
    },
    memberExistingExpensesPreference: {
      [currentUser.uid]: false,
    },
    createdBy: currentUser.uid,
    createdAt: serverTimestamp(),
  };

  await setDoc(groupRef, groupData);

  // Create a pending group invitation so friendUid must explicitly accept before joining
  const invRef = doc(collection(db, 'groupInvitations'));
  await setDoc(invRef, {
    invitationId: invRef.id,
    groupId: groupRef.id,
    groupName: directGroupName,
    groupType: 'Other',
    groupPhotoUrl: '',
    groupPhotoThumbnailUrl: '',
    fromUserId: currentUser.uid,
    toUserId: friendUid,
    invitedByName: myName || 'Friend',
    includeExistingExpenses: false,
    status: 'pending',
    createdAt: serverTimestamp(),
  });

  // Notify friend asynchronously
  (async () => {
    try {
      await NotificationService.notifyUser(friendUid, {
        type: 'GROUP_INVITE',
        title: '1-on-1 Split Invitation',
        message: `${myName || 'Someone'} invited you to split expenses 1-on-1 (${directGroupName}).`,
        data: { groupId: groupRef.id, groupName: directGroupName, invitationId: invRef.id },
      });
    } catch {}
  })();

  return {
    groupId: groupRef.id,
    groupName: directGroupName,
    invitationPending: true,
    createdNew: true,
  };
};

export const inviteUserToGroupInFirestore = async (
  groupId: string,
  newMemberUid: string,
  includeExistingExpenses: boolean
) => {
  try {
    const currentUser = auth.currentUser;
    if (!currentUser) throw new Error('Unauthenticated');

    const groupRef = doc(db, 'groups', groupId);
    const groupSnap = await getDoc(groupRef);
    if (!groupSnap.exists()) throw new Error('Group not found');
    const groupData = groupSnap.data() as GroupData;

    // Issue a pending invitation for the new user
    console.log(`[Firestore] About to write invitation for user: ${newMemberUid}`);
    try {
      const invRef = doc(collection(db, 'groupInvitations'));
      const invData = {
        invitationId: invRef.id,
        groupId,
        groupName: groupData.name || 'Group',
        groupType: groupData.groupType || 'Other',
        groupPhotoUrl: groupData.photoUrl || '',
        groupPhotoThumbnailUrl: groupData.photoThumbnailUrl || '',
        fromUserId: currentUser.uid,
        toUserId: newMemberUid,
        invitedByName: currentUser.displayName || 'Group Admin',
        includeExistingExpenses,
        status: 'pending',
        createdAt: serverTimestamp(),
      };
      await setDoc(invRef, invData);
      console.log(`✓ INVITATION WRITTEN SUCCESSFULLY for user ${newMemberUid} (invId: ${invRef.id})`);

      // Send Push + In-App Notification
      await NotificationService.notifyUser(newMemberUid, {
        type: 'GROUP_INVITE',
        title: 'Group Invitation',
        message: `${groupData.name || 'Group'} created.`,
        data: { groupId, groupName: groupData.name || 'Group' }
      });
    } catch (invErr: any) {
      console.error(`✗ INVITATION WRITE FAILED for user ${newMemberUid}:`, invErr?.code || 'unknown', invErr?.message || invErr);
    }
  } catch (error) {
    console.error('Error inviting member to group:', error);
    throw error;
  }
};

export const reinviteUserToGroupInFirestore = async (groupId: string, invitedUid: string) => {
  try {
    const currentUser = auth.currentUser;
    if (!currentUser) throw new Error('Unauthenticated');

    const groupRef = doc(db, 'groups', groupId);
    const groupSnap = await getDoc(groupRef);
    if (!groupSnap.exists()) throw new Error('Group not found');
    const groupData = groupSnap.data() as GroupData;

    // Delete or update existing invitation document(s) for this user & group
    try {
      const invQuery = query(
        collection(db, 'groupInvitations'),
        where('groupId', '==', groupId),
        where('toUserId', '==', invitedUid)
      );
      const invSnap = await getDocs(invQuery);
      for (const invDoc of invSnap.docs) {
        try {
          await deleteDoc(invDoc.ref);
        } catch (e) {
          await updateDoc(invDoc.ref, { status: 'cancelled' }).catch(() => {});
        }
      }
    } catch (e) {
      console.warn('Non-fatal error cleaning up old invitation:', e);
    }

    // Create fresh new invitation document
    const invRef = doc(collection(db, 'groupInvitations'));
    const invData = sanitizeData({
      invitationId: invRef.id,
      groupId,
      groupName: groupData.name || 'Group',
      groupType: groupData.groupType || 'Other',
      groupPhotoUrl: groupData.photoUrl || '',
      groupPhotoThumbnailUrl: groupData.photoThumbnailUrl || '',
      fromUserId: currentUser.uid,
      toUserId: invitedUid,
      invitedByName: currentUser.displayName || 'Group Admin',
      includeExistingExpenses: !groupData.isDirectSplit,
      status: 'pending',
      createdAt: serverTimestamp(),
    });

    await setDoc(invRef, invData);
    console.log(`✓ RE-INVITATION WRITTEN SUCCESSFULLY for user ${invitedUid} (invId: ${invRef.id})`);

    // Send push notification
    (async () => {
      try {
        await NotificationService.notifyUser(invitedUid, {
          type: 'GROUP_INVITE',
          title: 'Group Invitation',
          message: `${currentUser.displayName || 'Someone'} re-invited you to "${groupData.name || 'Group'}"`,
          data: { groupId, groupName: groupData.name || 'Group' }
        });
      } catch (err) {
        console.error('Re-invite notification error:', err);
      }
    })();
  } catch (error: any) {
    console.error('Error re-inviting user to group:', error);
    throw error;
  }
};

export const updateGroupInFirestore = async (groupId: string, data: Partial<GroupData>) => {
  try {
    const groupRef = doc(db, 'groups', groupId);
    const sanitized = sanitizeData({
      ...data,
      updatedAt: serverTimestamp(),
    });

    // Safety check
    if (sanitized.photoUrl && (sanitized.photoUrl.startsWith('file://') || sanitized.photoUrl.startsWith('content://'))) {
      delete sanitized.photoUrl;
    }

    await setDoc(groupRef, sanitized, { merge: true });

    // 2. Cascade changes to pending invitations (Name and Photo)
    // This ensures invited users see the latest info in their dashboard
    // We check !== undefined to capture cases where a photo is being removed (set to '')
    if (data.name !== undefined || data.photoUrl !== undefined || data.photoThumbnailUrl !== undefined) {
      const invQuery = query(
        collection(db, 'groupInvitations'),
        where('groupId', '==', groupId),
        where('status', '==', 'pending')
      );

      const invSnap = await getDocs(invQuery);
      const updates = invSnap.docs.map(invDoc => {
        const invUpdate: any = {};
        if (data.name !== undefined) invUpdate.groupName = data.name.trim();
        if (data.photoUrl !== undefined) invUpdate.groupPhotoUrl = data.photoUrl;
        if (data.photoThumbnailUrl !== undefined) invUpdate.groupPhotoThumbnailUrl = data.photoThumbnailUrl;

        return updateDoc(invDoc.ref, {
          ...invUpdate,
          updatedAt: serverTimestamp()
        });
      });

      await Promise.all(updates);
    }
  } catch (error) {
    console.error('Error updating group:', error);
    throw error;
  }
};

export const deleteGroupFromFirestore = async (groupId: string) => {
  try {
    console.log(`[Firestore] Starting cascading delete/cancel for group: ${groupId}`);

    // 0. Fetch group to get member IDs and group name
    const groupRef = doc(db, 'groups', groupId);
    const groupSnap = await getDoc(groupRef);
    const groupData = groupSnap.exists() ? (groupSnap.data() as GroupData) : null;
    const memberIds = groupData?.memberIds || [];
    const groupName = groupData?.name || 'Group';

    // Send notification to other members that group was deleted
    const currentUser = auth.currentUser;
    if (currentUser && memberIds.length > 0) {
      const otherMembers = memberIds.filter((id) => id !== currentUser.uid);
      const ownerName = currentUser.displayName || 'The owner';

      const notifyOps = otherMembers.map((uid) =>
        NotificationService.notifyUser(uid, {
          type: 'GROUP_DELETED',
          title: 'Group Deleted',
          message: `${ownerName} deleted the group "${groupName}"`,
          data: { groupId, groupName },
        }).catch(() => {})
      );
      await Promise.all(notifyOps);
    }

    // 1. Find all invitations associated with this group
    const invIdsToProcess = new Set<string>();

    // Path A: Query by groupId (might be restricted by rules for "list" operations)
    const invQuery = query(collection(db, 'groupInvitations'), where('groupId', '==', groupId));
    const invSnap = await getDocs(invQuery);
    invSnap.docs.forEach(d => invIdsToProcess.add(d.id));

    // Path B: Check per member (more reliable under granular rules)
    if (memberIds.length > 0) {
      for (const uid of memberIds) {
        const mInvQuery = query(
          collection(db, 'groupInvitations'),
          where('groupId', '==', groupId),
          where('toUserId', '==', uid)
        );
        const mInvSnap = await getDocs(mInvQuery);
        mInvSnap.docs.forEach(d => invIdsToProcess.add(d.id));
      }
    }

    console.log(`[Firestore] Found ${invIdsToProcess.size} unique invitations to handle`);

    // Instead of just deleting, we also MARK them as 'cancelled'.
    // This is a safety measure because the Owner might not have permission to 'delete'
    // a document from the recipient's inbox, but they usually have 'update' permission
    // on documents they created (fromUserId).
    const invOps = Array.from(invIdsToProcess).map(async (id) => {
      const ref = doc(db, 'groupInvitations', id);
      try {
        // Try to update status first (to hide it immediately for the recipient)
        await updateDoc(ref, {
          status: 'cancelled',
          updatedAt: serverTimestamp()
        });
        // Then try to delete it
        await deleteDoc(ref);
      } catch (err) {
        console.warn(`[Firestore] Non-critical: Could not fully delete invitation ${id}. It is now marked as cancelled.`);
      }
    });
    await Promise.all(invOps);

    // 2. Delete all expenses associated with this group
    const expQuery = query(collection(db, 'expenses'), where('groupId', '==', groupId));
    const expSnap = await getDocs(expQuery);
    console.log(`[Firestore] Found ${expSnap.docs.length} expenses to delete`);
    const expDeleteOps = expSnap.docs.map(d => deleteDoc(d.ref));
    await Promise.all(expDeleteOps);

    // 3. Delete all settlements associated with this group
    const setQuery = query(collection(db, 'settlements'), where('groupId', '==', groupId));
    const setSnap = await getDocs(setQuery);
    console.log(`[Firestore] Found ${setSnap.docs.length} settlements to delete`);
    const setDeleteOps = setSnap.docs.map(d => deleteDoc(d.ref));
    await Promise.all(setDeleteOps);

    // 4. Delete all notifications associated with this group
    const notifQuery = query(collection(db, 'notifications'), where('groupId', '==', groupId));
    const notifSnap = await getDocs(notifQuery);
    console.log(`[Firestore] Found ${notifSnap.docs.length} notifications to delete`);
    const notifDeleteOps = notifSnap.docs.map(d => deleteDoc(d.ref));
    await Promise.all(notifDeleteOps);

    // 5. Finally, delete the group document itself
    await deleteDoc(groupRef);

    console.log(`[Firestore] Group ${groupId} and all related data cleaned up successfully.`);
  } catch (error) {
    console.error('Error deleting group:', error);
    throw error;
  }
};

export const addMemberToGroupWithPreference = async (
  groupId: string,
  newMemberUid: string,
  includeExistingExpenses: boolean
) => {
  return inviteUserToGroupInFirestore(groupId, newMemberUid, includeExistingExpenses);
};

export const inviteMemberToGroup = inviteUserToGroupInFirestore;

export const acceptGroupInvitation = async (invitationId: string, groupId: string) => {
  try {
    const currentUser = auth.currentUser;
    if (!currentUser) throw new Error('User not authenticated');

    const invRef = doc(db, 'groupInvitations', invitationId);
    const invSnap = await getDoc(invRef);
    if (!invSnap.exists()) throw new Error('Invitation not found');

    const invData = invSnap.data() as GroupInvitation;

    // Update invitation status to accepted
    await updateDoc(invRef, {
      status: 'accepted',
      updatedAt: serverTimestamp(),
    });

    // Update group memberIds, membersJoinedAt and memberExistingExpensesPreference
    const groupRef = doc(db, 'groups', groupId);
    const groupSnap = await getDoc(groupRef);
    if (groupSnap.exists()) {
      const gData = groupSnap.data() as GroupData;
      const currentMemberIds = gData.memberIds || [];
      if (!currentMemberIds.includes(currentUser.uid)) {
        currentMemberIds.push(currentUser.uid);
      }

      const membersJoinedAt = gData.membersJoinedAt || {};
      membersJoinedAt[currentUser.uid] = Date.now();

      const memberExistingExpensesPreference = gData.memberExistingExpensesPreference || {};
      const shouldIncludeExisting = invData.includeExistingExpenses !== false;
      memberExistingExpensesPreference[currentUser.uid] = shouldIncludeExisting;

      await updateDoc(groupRef, {
        memberIds: currentMemberIds,
        membersJoinedAt,
        memberExistingExpensesPreference,
        updatedAt: serverTimestamp(),
      });

      if (shouldIncludeExisting) {
        await redistributeExistingGroupExpenses(groupId, currentUser.uid, currentMemberIds, memberExistingExpensesPreference);
      }
    }
  } catch (error) {
    console.error('Error accepting group invitation:', error);
    throw error;
  }
};

export const redistributeExistingGroupExpenses = async (
  groupId: string,
  newMemberUid: string,
  allMemberIds: string[],
  preferences?: Record<string, boolean>
) => {
  try {
    console.log(`[Firestore] Redistributing existing expenses for group ${groupId} to include member ${newMemberUid}`);
    const expQuery = query(collection(db, 'expenses'), where('groupId', '==', groupId));
    const expSnap = await getDocs(expQuery);

    const updateOps = expSnap.docs.map(async (expDoc) => {
      const expData = expDoc.data() as ExpenseData;
      const totalAmount = expData.amount || 0;
      const currentSplits = expData.splitDetails || {};

      const participatingUids = allMemberIds.filter((uid) => {
        if (uid in currentSplits && currentSplits[uid] > 0) return true;
        const pref = preferences?.[uid] ?? true;
        return pref !== false;
      });

      if (participatingUids.length === 0) return;

      const equalShare = Math.round((totalAmount / participatingUids.length) * 100) / 100;
      const newSplitDetails: Record<string, number> = {};
      let runningSum = 0;

      participatingUids.forEach((uid, idx) => {
        if (idx === participatingUids.length - 1) {
          newSplitDetails[uid] = Math.round((totalAmount - runningSum) * 100) / 100;
        } else {
          newSplitDetails[uid] = equalShare;
          runningSum += equalShare;
        }
      });

      await updateDoc(expDoc.ref, {
        splitDetails: newSplitDetails,
        updatedAt: serverTimestamp(),
      });
    });

    await Promise.all(updateOps);
    console.log(`✓ Existing expenses redistributed for group ${groupId}`);
  } catch (error) {
    console.error('Error redistributing existing group expenses:', error);
  }
};

export const redistributeGroupExpensesOnMemberRemoval = async (
  groupId: string,
  removedMemberUid: string,
  remainingMemberIds: string[]
) => {
  try {
    if (!remainingMemberIds || remainingMemberIds.length === 0) return;

    console.log(`[Firestore] Redistributing group ${groupId} expenses after removing member ${removedMemberUid}`);

    const groupRef = doc(db, 'groups', groupId);
    const groupSnap = await getDoc(groupRef);
    const groupCreator = groupSnap.exists() ? (groupSnap.data() as GroupData).createdBy : remainingMemberIds[0];
    const newDefaultPayer = remainingMemberIds.includes(groupCreator) ? groupCreator : remainingMemberIds[0];

    const expQuery = query(collection(db, 'expenses'), where('groupId', '==', groupId));
    const expSnap = await getDocs(expQuery);

    const updateOps = expSnap.docs.map(async (expDoc) => {
      const expData = expDoc.data() as ExpenseData;
      const totalAmount = expData.amount || 0;

      let updatedPaidBy = expData.paidBy;
      if (updatedPaidBy === removedMemberUid) {
        updatedPaidBy = newDefaultPayer;
      }

      let updatedPaidByDetails = expData.paidByDetails ? { ...expData.paidByDetails } : undefined;
      if (updatedPaidByDetails && removedMemberUid in updatedPaidByDetails) {
        const removedPaidAmt = updatedPaidByDetails[removedMemberUid] || 0;
        delete updatedPaidByDetails[removedMemberUid];
        updatedPaidByDetails[newDefaultPayer] = Math.round(
          ((updatedPaidByDetails[newDefaultPayer] || 0) + removedPaidAmt) * 100
        ) / 100;
      }

      let updatedCreatedBy = expData.createdBy;
      if (updatedCreatedBy === removedMemberUid) {
        updatedCreatedBy = newDefaultPayer;
      }

      const equalShare = Math.round((totalAmount / remainingMemberIds.length) * 100) / 100;
      const newSplitDetails: Record<string, number> = {};
      let runningSum = 0;

      remainingMemberIds.forEach((uid, idx) => {
        if (idx === remainingMemberIds.length - 1) {
          newSplitDetails[uid] = Math.round((totalAmount - runningSum) * 100) / 100;
        } else {
          newSplitDetails[uid] = equalShare;
          runningSum += equalShare;
        }
      });

      const updatePayload = {
        paidBy: updatedPaidBy,
        ...(updatedPaidByDetails ? { paidByDetails: updatedPaidByDetails } : {}),
        createdBy: updatedCreatedBy,
        splitDetails: newSplitDetails,
        updatedAt: serverTimestamp(),
      };

      await updateDoc(expDoc.ref, updatePayload);

      const subcollRef = doc(db, 'groups', groupId, 'expenses', expDoc.id);
      await updateDoc(subcollRef, updatePayload).catch(() => {});
    });

    await Promise.all(updateOps);
    console.log(`✓ Group ${groupId} expenses successfully redistributed among remaining members.`);
  } catch (error) {
    console.error('Error redistributing group expenses on member removal:', error);
    throw error;
  }
};

export const declineGroupInvitation = async (invitationId: string, groupId: string) => {
  try {
    const currentUser = auth.currentUser;
    if (!currentUser) throw new Error('User not authenticated');

    const invRef = doc(db, 'groupInvitations', invitationId);
    const invSnap = await getDoc(invRef);
    const invData = invSnap.exists() ? (invSnap.data() as GroupInvitation) : null;

    await updateDoc(invRef, {
      status: 'declined',
      updatedAt: serverTimestamp(),
    });

    // Notify the inviter / group admin about the rejection
    (async () => {
      try {
        const inviterUid = invData?.fromUserId;
        if (inviterUid && inviterUid !== currentUser.uid) {
          await NotificationService.notifyUser(inviterUid, {
            type: 'GROUP_INVITE',
            title: 'Invitation Declined',
            message: `${currentUser.displayName || 'Someone'} declined the invitation to "${invData?.groupName || 'Group'}"`,
            data: { groupId, groupName: invData?.groupName }
          });
        }
      } catch (notifErr) {
        console.error('Error sending decline invitation notification:', notifErr);
      }
    })();

    // Remove user from group memberIds
    const groupRef = doc(db, 'groups', groupId);
    const groupSnap = await getDoc(groupRef);
    if (groupSnap.exists()) {
      const gData = groupSnap.data() as GroupData;
      const updatedMemberIds = (gData.memberIds || []).filter((id) => id !== currentUser.uid);
      await updateDoc(groupRef, {
        memberIds: updatedMemberIds,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    console.error('Error declining group invitation:', error);
    throw error;
  }
};

export const cancelGroupInvitation = async (groupId: string, toUserId: string) => {
  try {
    // 1. Find and delete/cancel all invitations for this user and group
    try {
      const invQuery = query(
        collection(db, 'groupInvitations'),
        where('groupId', '==', groupId)
      );
      const invSnap = await getDocs(invQuery);
      for (const docSnap of invSnap.docs) {
        const data = docSnap.data();
        if (data.toUserId === toUserId) {
          try {
            await updateDoc(docSnap.ref, {
              status: 'cancelled',
              updatedAt: serverTimestamp(),
            });
            await deleteDoc(docSnap.ref);
          } catch (e) {
            console.warn(`[Firestore] Non-critical error deleting invitation ${docSnap.id}:`, e);
          }
        }
      }
    } catch (e) {
      console.warn('[Firestore] Error querying invitations to cancel:', e);
    }

    // 2. Remove user from group memberIds if present
    try {
      const groupRef = doc(db, 'groups', groupId);
      const groupSnap = await getDoc(groupRef);
      if (groupSnap.exists()) {
        const gData = groupSnap.data() as GroupData;
        if (gData.memberIds && gData.memberIds.includes(toUserId)) {
          const updatedMemberIds = gData.memberIds.filter((id) => id !== toUserId);
          await updateDoc(groupRef, {
            memberIds: updatedMemberIds,
            updatedAt: serverTimestamp(),
          });
        }
      }
    } catch (e) {
      console.warn('[Firestore] Error updating group memberIds on invitation cancel:', e);
    }
  } catch (error) {
    console.error('Error cancelling group invitation:', error);
    throw error;
  }
};

export const removeMemberFromGroup = async (groupId: string, memberUid: string) => {
  try {
    console.log(`[Firestore] Removing member ${memberUid} from group ${groupId}`);

    // 1. Find and delete ALL invitations for this user+group (any status)
    const invQuery = query(
      collection(db, 'groupInvitations'),
      where('groupId', '==', groupId),
      where('toUserId', '==', memberUid)
    );
    const invSnap = await getDocs(invQuery);
    console.log(`[Firestore] Found ${invSnap.docs.length} invitation docs to clean up`);

    for (const docSnap of invSnap.docs) {
      try {
        await updateDoc(docSnap.ref, {
          status: 'removed',
          updatedAt: serverTimestamp()
        });
        await deleteDoc(docSnap.ref);
      } catch (err) {
        console.warn(`[Firestore] Non-critical: Could not fully delete invitation ${docSnap.id}.`);
      }
    }

    // 2. Remove user from group memberIds
    const groupRef = doc(db, 'groups', groupId);
    const groupSnap = await getDoc(groupRef);
    if (groupSnap.exists()) {
      const gData = groupSnap.data() as GroupData;
      const updatedMemberIds = (gData.memberIds || []).filter((id) => id !== memberUid);

      // Also clean up membersJoinedAt and memberExistingExpensesPreference
      const membersJoinedAt = gData.membersJoinedAt || {};
      delete membersJoinedAt[memberUid];

      const memberExistingExpensesPreference = gData.memberExistingExpensesPreference || {};
      delete memberExistingExpensesPreference[memberUid];

      await updateDoc(groupRef, {
        memberIds: updatedMemberIds,
        membersJoinedAt,
        memberExistingExpensesPreference,
        updatedAt: serverTimestamp(),
      });
      console.log(`✓ Member ${memberUid} removed from group ${groupId}. Remaining members: ${updatedMemberIds.length}`);
    }
  } catch (error) {
    console.error('Error removing member from group:', error);
    throw error;
  }
};

export const subscribeToPendingInvitations = (
  uid: string,
  onInvitationsUpdate: (invitations: GroupInvitation[]) => void
) => {
  console.log(`[Firestore] Listening for pending invitations for user UID: "${uid}"...`);

  // Query all invitations for this target user (filtering pending client-side to prevent composite index requirement issues)
  const q = query(
    collection(db, 'groupInvitations'),
    where('toUserId', '==', uid)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      console.log(`[Firestore] Pending invitations snapshot fired. Docs count: ${snapshot.docs.length}`);
      const invitations: GroupInvitation[] = [];
      snapshot.docs.forEach((docSnap) => {
        const data = docSnap.data() as GroupInvitation;
        console.log(`[Firestore] Invitation doc ${docSnap.id}: status="${data.status}", group="${data.groupName}", from="${data.fromUserId}"`);
        if (!data.status || data.status === 'pending') {
          invitations.push({
            invitationId: docSnap.id,
            ...data,
          });
        }
      });
      console.log(`[Firestore] Total pending invitations passed to UI: ${invitations.length}`);
      onInvitationsUpdate(invitations);
    },
    (error) => {
      console.error('Error listening to pending invitations:', error);
    }
  );
};

export const subscribeToUserGroups = (
  uid: string,
  onGroupsUpdate: (groups: GroupData[]) => void
) => {
  // Query all groups where memberIds contains uid
  const groupsQuery = query(
    collection(db, 'groups'),
    where('memberIds', 'array-contains', uid)
  );

  // Also query accepted invitations to filter groups list
  const invitationsQuery = query(
    collection(db, 'groupInvitations'),
    where('toUserId', '==', uid)
  );

  return onSnapshot(
    groupsQuery,
    async (snapshot) => {
      const invSnap = await getDocs(invitationsQuery);
      const invitationMap = new Map<string, string>(); // groupId -> status
      invSnap.docs.forEach((docSnap) => {
        const data = docSnap.data();
        const existingStatus = invitationMap.get(data.groupId);
        if (data.status === 'accepted') {
          invitationMap.set(data.groupId, 'accepted');
        } else if (existingStatus !== 'accepted') {
          invitationMap.set(data.groupId, data.status);
        }
      });

      const groups: GroupData[] = [];
      snapshot.docs.forEach((docSnap) => {
        const data = docSnap.data() as GroupData;
        const gId = docSnap.id;

        const isMember = (data.memberIds || []).includes(uid);
        const invStatus = invitationMap.get(gId);
        const isPendingOrDeclined = invStatus === 'pending' || invStatus === 'declined' || invStatus === 'cancelled';

        if (isMember && !isPendingOrDeclined) {
          groups.push({
            balanceLabel: 'settled',
            balanceAmount: formatCurrency(0),
            ...data,
            groupId: gId,
          });
        }
      });

      onGroupsUpdate(groups);
    },
    (error) => {
      console.error('Error listening to groups:', error);
    }
  );
};

export const subscribeToAcceptedMembers = (
  groupId: string,
  onUpdate: (members: UserProfile[], pending: UserProfile[], declined: UserProfile[]) => void
) => {
  const groupRef = doc(db, 'groups', groupId);
  const invQuery = query(collection(db, 'groupInvitations'), where('groupId', '==', groupId));

  let currentGroup: GroupData | null = null;
  let allInvitations: any[] = [];
  let userMap = new Map<string, UserProfile>();
  let userUnsubs = new Map<string, () => void>();

  const syncUserListeners = () => {
    const ids = new Set<string>(currentGroup?.memberIds || []);
    allInvitations.forEach(d => {
      if (d.toUserId) ids.add(d.toUserId);
    });

    ids.forEach(uid => {
      if (!userUnsubs.has(uid)) {
        const unsub = subscribeToUserProfile(uid, (profile) => {
          if (profile) {
            userMap.set(uid, profile);
            notify();
          }
        });
        userUnsubs.set(uid, unsub);
      }
    });
  };

  const notify = () => {
    if (!currentGroup) return;

    const memberIds = currentGroup.memberIds || [];
    const createdBy = currentGroup.createdBy;

    const invMap = new Map<string, string>(); // toUserId -> status
    const allUserUids = new Set<string>(memberIds);

    allInvitations.forEach((d) => {
      invMap.set(d.toUserId, d.status);
      if (d.toUserId) allUserUids.add(d.toUserId);
    });

    const accepted: UserProfile[] = [];
    const pending: UserProfile[] = [];
    const declined: UserProfile[] = [];

    allUserUids.forEach((uid) => {
      const user = userMap.get(uid);
      if (!user) return;

      const status = invMap.get(uid);
      if (status === 'pending') {
        pending.push(user);
      } else if (status === 'declined') {
        declined.push(user);
      } else if (status === 'accepted' || uid === createdBy || memberIds.includes(uid)) {
        accepted.push(user);
      } else {
        pending.push(user);
      }
    });

    onUpdate(accepted, pending, declined);
  };

  const unsubGroup = onSnapshot(groupRef, (snap) => {
    if (snap.exists()) {
      currentGroup = snap.data() as GroupData;
      syncUserListeners();
      notify();
    }
  });

  const unsubInvs = onSnapshot(invQuery, (snap) => {
    allInvitations = snap.docs.map(d => d.data());
    syncUserListeners();
    notify();
  });

  return () => {
    unsubGroup();
    unsubInvs();
    userUnsubs.forEach(u => u());
  };
};

export const subscribeToGroupDetail = (
  groupId: string,
  onGroupUpdate: (group: GroupData | null) => void
) => {
  const groupRef = doc(db, 'groups', groupId);
  return onSnapshot(groupRef, (snap) => {
    if (snap.exists()) {
      onGroupUpdate({ groupId: snap.id, ...snap.data() } as GroupData);
    } else {
      onGroupUpdate(null);
    }
  });
};

export interface ExpenseComment {
  commentId: string;
  expenseId: string;
  uid: string;
  userId?: string;
  userName: string;
  text: string;
  createdAt: any;
}

// -------------------------------------------------------------
// EXPENSES COLLECTION
// -------------------------------------------------------------
export const addExpenseToFirestore = async (expense: Omit<ExpenseData, 'expenseId' | 'createdAt'>): Promise<string> => {
  try {
    const user = auth.currentUser;
    if (!user) throw new Error('Unauthenticated');

    const groupSnap = await getDoc(doc(db, 'groups', expense.groupId));
    if (!groupSnap.exists()) {
      throw new Error('This group has been deleted by the admin.');
    }

    const expenseRef = doc(collection(db, 'expenses'));
    const subcollExpenseRef = doc(db, 'groups', expense.groupId, 'expenses', expenseRef.id);

    const billingMonth = expense.billingMonth || getExpenseBillingMonth(expense);
    const expenseData = sanitizeData({
      ...expense,
      billingMonth,
      expenseId: expenseRef.id,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
    });

    // Write primary document instantly & write subcollection in background
    const writePromise = setDoc(expenseRef, expenseData);
    setDoc(subcollExpenseRef, expenseData).catch(() => {});
    await writePromise;

    // Send notifications asynchronously in background (Non-blocking)
    (async () => {
      try {
        const groupSnap = await getDoc(doc(db, 'groups', expense.groupId));
        if (groupSnap.exists()) {
          const gData = groupSnap.data() as GroupData;
          const otherMembers = (gData.memberIds || []).filter(uid => uid !== user.uid);

          const notifyOps = otherMembers.map(uid =>
            NotificationService.notifyUser(uid, {
              type: 'EXPENSE',
              title: 'New Expense',
              message: `${user.displayName || 'Someone'} added ₹${expense.amount} for "${expense.title}" in ${gData.name}`,
              data: { groupId: expense.groupId, expenseId: expenseRef.id, groupName: gData.name }
            })
          );
          await Promise.all(notifyOps);
        }
      } catch (notifErr) {
        console.error('Error sending expense notifications in background:', notifErr);
      }
    })();

    return expenseRef.id;
  } catch (error) {
    console.error('Error adding expense to Firestore:', error);
    throw error;
  }
};

// -------------------------------------------------------------
// RECURRING EXPENSES COLLECTION & PROCESSING
// -------------------------------------------------------------

export const calculateNextRunDate = (dateStr: string, frequency: 'weekly' | 'monthly' | 'yearly'): string => {
  const parts = dateStr.split('-');
  const yyyy = parseInt(parts[0], 10);
  const mm = parseInt(parts[1], 10);
  const dd = parseInt(parts[2], 10);
  const d = new Date(yyyy, mm - 1, dd);

  if (frequency === 'weekly') {
    d.setDate(d.getDate() + 7);
  } else if (frequency === 'monthly') {
    const targetMonth = d.getMonth() + 1;
    d.setMonth(targetMonth);
    if (d.getMonth() > targetMonth % 12) {
      d.setDate(0);
    }
  } else if (frequency === 'yearly') {
    d.setFullYear(d.getFullYear() + 1);
  }

  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

export const createRecurringExpenseInFirestore = async (data: {
  groupId: string;
  title: string;
  amount: number;
  paidBy: string;
  paidByDetails?: Record<string, number>;
  splitDetails: Record<string, number>;
  splitType?: 'equal' | 'exact' | 'percentage' | 'shares';
  category?: string;
  notes?: string;
  frequency: 'weekly' | 'monthly' | 'yearly';
  startDate: string;
  endDate: string | null;
}): Promise<string> => {
  const user = auth.currentUser;
  if (!user) throw new Error('Unauthenticated');

  const recRef = doc(collection(db, 'recurringExpenses'));
  const splitBetween = Object.keys(data.splitDetails || {}).filter(
    (uid) => (data.splitDetails[uid] || 0) > 0
  );

  const nextRunDate = calculateNextRunDate(data.startDate, data.frequency);

  const payload: RecurringExpenseData = {
    recurringExpenseId: recRef.id,
    groupId: data.groupId,
    title: data.title,
    amount: data.amount,
    paidBy: data.paidBy,
    ...(data.paidByDetails ? { paidByDetails: data.paidByDetails } : {}),
    splitBetween,
    splitDetails: data.splitDetails,
    splitType: data.splitType || 'equal',
    category: data.category || '📦 Other',
    notes: data.notes || '',
    frequency: data.frequency,
    startDate: data.startDate,
    endDate: data.endDate || null,
    nextRun: nextRunDate,
    active: true,
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  await setDoc(recRef, sanitizeData(payload));
  return recRef.id;
};

export const processDueRecurringExpenses = async (): Promise<void> => {
  try {
    const user = auth.currentUser;
    if (!user) return;

    const todayStr = new Date().toISOString().split('T')[0];

    // 1. Fetch user's active groups first
    const groupsSnap = await getDocs(query(collection(db, 'groups'), where('memberIds', 'array-contains', user.uid)));
    if (groupsSnap.empty) return;
    const userGroupIds = groupsSnap.docs.map(d => d.id);

    // 2. Fetch active recurring expenses for user's groups (limited to batches of 30)
    const snap = await getDocs(query(
      collection(db, 'recurringExpenses'),
      where('active', '==', true),
      where('groupId', 'in', userGroupIds.slice(0, 30))
    ));
    if (snap.empty) return;

    // Filter in-memory for expenses due on or before today
    const dueDocs = snap.docs.filter((d) => {
      const rec = d.data() as RecurringExpenseData;
      return rec.nextRun && rec.nextRun <= todayStr;
    });

    if (dueDocs.length === 0) return;

    for (const recDoc of dueDocs) {
      const rec = recDoc.data() as RecurringExpenseData;
      if (!rec.active || !rec.recurringExpenseId) continue;

      const runDate = rec.nextRun;

      if (rec.endDate && runDate > rec.endDate) {
        await updateDoc(doc(db, 'recurringExpenses', rec.recurringExpenseId), {
          active: false,
          updatedAt: serverTimestamp(),
        });
        continue;
      }

      // Idempotency check with deterministic ID
      const deterministicId = `rec_${rec.recurringExpenseId}_${runDate}`;
      const expenseRef = doc(db, 'expenses', deterministicId);

      try {
        await runTransaction(db, async (transaction) => {
          const expSnap = await transaction.get(expenseRef);
          if (!expSnap.exists()) {
            const expenseDate = new Date(runDate).toISOString();
            const expenseData: ExpenseData = {
              expenseId: deterministicId,
              groupId: rec.groupId,
              title: rec.title,
              amount: rec.amount,
              paidBy: rec.paidBy,
              ...(rec.paidByDetails ? { paidByDetails: rec.paidByDetails } : {}),
              createdBy: rec.createdBy,
              splitType: rec.splitType || 'equal',
              splitDetails: rec.splitDetails,
              category: rec.category || '📦 Other',
              date: expenseDate,
              billingMonth: getExpenseBillingMonth({ date: expenseDate }),
              notes: rec.notes ? `${rec.notes} (Recurring)` : 'Recurring expense',
              createdAt: serverTimestamp(),
            };

            transaction.set(expenseRef, expenseData);
          }

          const nextRunDate = calculateNextRunDate(runDate, rec.frequency);
          const isExpired = rec.endDate ? nextRunDate > rec.endDate : false;

          transaction.update(doc(db, 'recurringExpenses', rec.recurringExpenseId!), {
            nextRun: nextRunDate,
            active: !isExpired,
            updatedAt: serverTimestamp(),
          });
        });
      } catch (trErr) {
        console.error(`[Recurring] Idempotency transaction error for ${rec.recurringExpenseId}:`, trErr);
      }
    }
  } catch (err) {
    console.error('[Recurring] Error in processDueRecurringExpenses:', err);
  }
};

export const subscribeToRecurringExpenses = (
  groupIds: string[],
  callback: (items: RecurringExpenseData[]) => void
): (() => void) => {
  const uniqueIds = Array.from(new Set(groupIds.filter(Boolean)));
  if (uniqueIds.length === 0) {
    callback([]);
    return () => {};
  }

  const chunks: string[][] = [];
  for (let i = 0; i < uniqueIds.length; i += 30) {
    chunks.push(uniqueIds.slice(i, i + 30));
  }

  const chunkResults = new Map<number, RecurringExpenseData[]>();
  const unsubs: (() => void)[] = [];

  const emitCombined = () => {
    const merged = Array.from(chunkResults.values()).flat();
    merged.sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;
      const aTime = a.createdAt?.seconds || 0;
      const bTime = b.createdAt?.seconds || 0;
      return bTime - aTime;
    });
    callback(merged);
  };

  chunks.forEach((chunk, idx) => {
    const q = query(collection(db, 'recurringExpenses'), where('groupId', 'in', chunk));
    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const list: RecurringExpenseData[] = snapshot.docs.map((d) => ({
          ...(d.data() as RecurringExpenseData),
          recurringExpenseId: d.id,
        }));
        chunkResults.set(idx, list);
        emitCombined();
      },
      (err) => {
        console.error('[Recurring] Listener error:', err);
        callback([]);
      }
    );
    unsubs.push(unsub);
  });

  return () => {
    unsubs.forEach((u) => u());
  };
};

export const updateRecurringExpenseInFirestore = async (
  recurringExpenseId: string,
  updates: Partial<Pick<RecurringExpenseData, 'title' | 'amount' | 'frequency' | 'active' | 'notes' | 'endDate' | 'nextRun'>>
): Promise<void> => {
  if (!auth.currentUser) throw new Error('Unauthenticated');
  await updateDoc(
    doc(db, 'recurringExpenses', recurringExpenseId),
    sanitizeData({ ...updates, updatedAt: serverTimestamp() })
  );
};

export const deleteRecurringExpenseInFirestore = async (recurringExpenseId: string): Promise<void> => {
  if (!auth.currentUser) throw new Error('Unauthenticated');
  await deleteDoc(doc(db, 'recurringExpenses', recurringExpenseId));
};

export const updateExpenseInFirestore = async (expenseId: string, data: Partial<ExpenseData>) => {
  try {
    const user = auth.currentUser;
    const expenseRef = doc(db, 'expenses', expenseId);

    // Read previous snapshot before writing so diff/editHistory reflects exact old values
    let oldExpense: ExpenseData | null = null;
    try {
      const cachedSnap = await getDocFromCache(expenseRef).catch(() => null);
      if (cachedSnap?.exists()) {
        oldExpense = cachedSnap.data() as ExpenseData;
      } else {
        const serverSnap = await getDoc(expenseRef);
        if (serverSnap.exists()) oldExpense = serverSnap.data() as ExpenseData;
      }
    } catch {}

    const billingMonth = data.billingMonth || (data.date ? getExpenseBillingMonth(data as any) : undefined);
    const changes: string[] = [];
    if (oldExpense) {
      if (data.amount !== undefined && data.amount !== oldExpense.amount) {
        changes.push(`Amount: ₹${oldExpense.amount} → ₹${data.amount}`);
      }
      if (data.title !== undefined && data.title.trim() !== oldExpense.title) {
        changes.push(`Title: "${oldExpense.title}" → "${data.title.trim()}"`);
      }
      if (data.category !== undefined && data.category !== oldExpense.category) {
        changes.push(`Category: ${oldExpense.category} → ${data.category}`);
      }
      if (data.paidBy !== undefined && data.paidBy !== oldExpense.paidBy) {
        changes.push('Payer changed');
      }
      if (data.splitType !== undefined && data.splitType !== oldExpense.splitType) {
        changes.push(`Split: ${oldExpense.splitType} → ${data.splitType}`);
      }
    }
    const changeSummary = changes.length > 0 ? changes.join(', ') : 'Details updated';
    const editEntry: ExpenseEditEntry | null = user
      ? {
          editedBy: user.uid,
          editedByName: user.displayName || 'Member',
          editedAt: new Date().toISOString(),
          summary: changeSummary,
        }
      : null;

    const updatePayload = sanitizeData({
      ...data,
      ...(billingMonth ? { billingMonth } : {}),
      updatedAt: serverTimestamp(),
    });

    // Instantly execute primary write
    const writePromise = setDoc(expenseRef, updatePayload, { merge: true });

    // Perform edit history append, subcollection sync, activity logging, and notifications in background
    (async () => {
      try {
        await writePromise;
        if (editEntry) {
          await updateDoc(expenseRef, { editHistory: arrayUnion(editEntry) }).catch(() => {});
        }
        if (!oldExpense) {
          const fallbackSnap = await getDoc(expenseRef);
          oldExpense = fallbackSnap.exists() ? (fallbackSnap.data() as ExpenseData) : null;
        }

        if (oldExpense?.groupId) {
          const subcollExpenseRef = doc(db, 'groups', oldExpense.groupId, 'expenses', expenseId);
          await setDoc(subcollExpenseRef, updatePayload, { merge: true }).catch(() => {});

          if (user) {
            // Log activity
            const actRef = doc(collection(db, 'activities'));
            setDoc(actRef, {
              activityId: actRef.id,
              groupId: oldExpense.groupId,
              type: 'expense',
              title: `Updated "${data.title || oldExpense.title}" (${changeSummary})`,
              actorUid: user.uid,
              amount: data.amount !== undefined ? data.amount : oldExpense.amount,
              createdAt: serverTimestamp(),
            }).catch(() => {});

            // Send notification to all other group members showing changed values
            const prevTitle = oldExpense.title;
            const prevGroupId = oldExpense.groupId;
            const groupSnap = await getDoc(doc(db, 'groups', prevGroupId));
            if (groupSnap.exists()) {
              const gData = groupSnap.data() as GroupData;
              const otherMembers = (gData.memberIds || []).filter((uid) => uid !== user.uid);

              const notifyOps = otherMembers.map((uid) =>
                NotificationService.notifyUser(uid, {
                  type: 'EXPENSE',
                  title: 'Expense Updated',
                  message: `${user.displayName || 'Someone'} updated "${prevTitle}" in ${gData.name} (${changeSummary})`,
                  data: { groupId: prevGroupId, expenseId, groupName: gData.name },
                })
              );
              await Promise.all(notifyOps);
            }
          }
        }
      } catch (bgErr) {
        console.warn('[Firestore] Background expense update task warning:', bgErr);
      }
    })();

    await writePromise;
  } catch (error) {
    console.error('Error updating expense:', error);
    throw error;
  }
};

export const deleteExpenseFromFirestore = async (expenseId: string) => {
  try {
    const expenseRef = doc(db, 'expenses', expenseId);
    await deleteDoc(expenseRef);
  } catch (error) {
    console.error('Error deleting expense:', error);
    throw error;
  }
};

export const subscribeToExpenseDetail = (
  expenseId: string,
  onUpdate: (expense: ExpenseData | null) => void
) => {
  const expenseRef = doc(db, 'expenses', expenseId);
  return onSnapshot(expenseRef, (snap) => {
    if (snap.exists()) {
      onUpdate({ expenseId: snap.id, ...snap.data() } as ExpenseData);
    } else {
      onUpdate(null);
    }
  });
};

export const addCommentToExpense = async (expenseId: string, text: string) => {
  try {
    const user = auth.currentUser;
    if (!user) throw new Error('Unauthenticated');

    const commentRef = doc(collection(db, 'expenses', expenseId, 'comments'));
    const commentData = {
      commentId: commentRef.id,
      expenseId,
      uid: user.uid,
      userId: user.uid,
      userName: user.displayName || 'Member',
      text: text.trim(),
      createdAt: serverTimestamp(),
    };
    await setDoc(commentRef, commentData);

    // Notify all group members in background
    (async () => {
      try {
        const expSnap = await getDoc(doc(db, 'expenses', expenseId));
        if (expSnap.exists()) {
          const expData = expSnap.data() as ExpenseData;
          if (expData.groupId) {
            const groupSnap = await getDoc(doc(db, 'groups', expData.groupId));
            if (groupSnap.exists()) {
              const gData = groupSnap.data() as GroupData;
              const otherMembers = (gData.memberIds || []).filter((uid) => uid !== user.uid);

              const notifyOps = otherMembers.map((uid) =>
                NotificationService.notifyUser(uid, {
                  type: 'COMMENT',
                  title: `Comment on "${expData.title}"`,
                  message: `${user.displayName || 'Someone'} commented: "${text.trim()}" in ${gData.name}`,
                  data: { groupId: expData.groupId, expenseId, groupName: gData.name },
                })
              );
              await Promise.all(notifyOps);
            }
          }
        }
      } catch (e) {
        console.error('[Firestore] Comment notification error:', e);
      }
    })();

    return true;
  } catch (error) {
    console.error('Error adding comment:', error);
    throw error;
  }
};

export const subscribeToExpenseComments = (
  expenseId: string,
  onUpdate: (comments: ExpenseComment[]) => void
) => {
  const q = query(
    collection(db, 'expenses', expenseId, 'comments'),
    orderBy('createdAt', 'asc')
  );

  return onSnapshot(q, (snap) => {
    const comments = snap.docs.map(d => d.data() as ExpenseComment);
    onUpdate(comments);
  });
};

export const subscribeToGroupExpenses = (
  groupId: string,
  onExpensesUpdate: (expenses: ExpenseData[]) => void
) => {
  const q = query(
    collection(db, 'expenses'),
    where('groupId', '==', groupId)
  );

  return onSnapshot(q, (snap) => {
    const expenses: ExpenseData[] = snap.docs.map((d) => d.data() as ExpenseData);
    expenses.sort((a, b) => {
      let timeA;
      if (a.date) {
        timeA = new Date(a.date).getTime();
      } else {
        timeA = a.createdAt?.toMillis ? a.createdAt.toMillis() : (a.createdAt?.seconds ? a.createdAt.seconds * 1000 : Date.now());
      }

      let timeB;
      if (b.date) {
        timeB = new Date(b.date).getTime();
      } else {
        timeB = b.createdAt?.toMillis ? b.createdAt.toMillis() : (b.createdAt?.seconds ? b.createdAt.seconds * 1000 : Date.now());
      }
      
      return timeB - timeA;
    });
    onExpensesUpdate(expenses);
  });
};

// -------------------------------------------------------------
// SETTLEMENTS COLLECTION
// -------------------------------------------------------------
const hasRemainingDebtForSettlement = async (
  groupId: string,
  fromUserId: string,
  toUserId: string,
  billingMonth?: string
): Promise<boolean> => {
  const [groupSnap, expSnap, setSnap] = await Promise.all([
    getDoc(doc(db, 'groups', groupId)),
    getDocs(query(collection(db, 'expenses'), where('groupId', '==', groupId))),
    getDocs(query(collection(db, 'settlements'), where('groupId', '==', groupId))),
  ]);

  const groupData = groupSnap.exists() ? (groupSnap.data() as GroupData) : undefined;
  const expenses = expSnap.docs.map((d) => d.data() as ExpenseData);
  const settlements = setSnap.docs.map((d) => ({ ...d.data(), settlementId: d.id } as SettlementData));

  const profiles: Record<string, { name: string }> = {};
  (groupData?.memberIds || []).forEach((uid) => {
    profiles[uid] = { name: uid };
  });
  profiles[fromUserId] = { name: fromUserId };
  profiles[toUserId] = { name: toUserId };

  const overallDebts = simplifyDebts(
    expenses,
    settlements,
    profiles,
    groupData?.memberExistingExpensesPreference
  );

  const hasOverallDebt = overallDebts.some(
    (d) => d.fromUserId === fromUserId && d.toUserId === toUserId && d.amount > 0.05
  );
  if (hasOverallDebt) return true;

  if (billingMonth && billingMonth !== 'ALL') {
    const monthExpenses = expenses.filter((e) => getExpenseBillingMonth(e) === billingMonth);
    const monthSettlements = settlements.filter(
      (s) => (s.billingMonth || getExpenseBillingMonth(s)) === billingMonth
    );
    const monthDebts = simplifyDebts(
      monthExpenses,
      monthSettlements,
      profiles,
      groupData?.memberExistingExpensesPreference
    );
    return monthDebts.some(
      (d) => d.fromUserId === fromUserId && d.toUserId === toUserId && d.amount > 0.05
    );
  }

  return false;
};

export const addSettlementToFirestore = async (settlement: Omit<SettlementData, 'settlementId' | 'createdAt'>): Promise<string> => {
  try {
    const user = auth.currentUser;
    if (!user) throw new Error('Unauthenticated');

    const resolvedStatus = settlement.status || 'pending';

    // Check existing pending settlements for the same group & user pair to prevent duplicates
    const existingSnap = await getDocs(
      query(collection(db, 'settlements'), where('groupId', '==', settlement.groupId))
    );
    const existingPending = existingSnap.docs
      .map((d) => ({ ...d.data(), settlementId: d.id } as SettlementData))
      .find(
        (s) =>
          s.status === 'pending' &&
          s.fromUserId === settlement.fromUserId &&
          s.toUserId === settlement.toUserId
      );

    if (existingPending?.settlementId) {
      if (resolvedStatus === 'pending') {
        // Already awaiting confirmation; avoid creating duplicate pending requests
        return existingPending.settlementId;
      }

      if (settlement.amount < existingPending.amount - 0.05) {
        throw new Error('PENDING_SETTLEMENT_EXISTS');
      }

      // Receiver marked settled while a pending request from the payer already exists:
      // confirm the existing pending request instead of creating a duplicate completed record
      await confirmSettlementInFirestore(existingPending.settlementId);
      const remainingDelta = Math.round((settlement.amount - existingPending.amount) * 100) / 100;
      if (remainingDelta <= 0.05) {
        return existingPending.settlementId;
      }
      settlement = {
        ...settlement,
        amount: remainingDelta,
      };
    }

    // Prevent recording a duplicate completed settlement if the debt is already cleared
    if (resolvedStatus === 'completed' && !settlement.notes?.startsWith('Auto-settled')) {
      const stillOwed = await hasRemainingDebtForSettlement(
        settlement.groupId,
        settlement.fromUserId,
        settlement.toUserId,
        settlement.billingMonth
      );
      if (!stillOwed) {
        throw new Error('ALREADY_SETTLED');
      }
    }

    const settlementRef = doc(collection(db, 'settlements'));
    const settlementData = {
      ...settlement,
      status: resolvedStatus,
      settlementId: settlementRef.id,
      billingMonth: settlement.billingMonth || getCurrentBillingMonth(),
      createdAt: serverTimestamp(),
    };
    await setDoc(settlementRef, settlementData);

    // Notify recipient
    (async () => {
      try {
        const isCompleted = settlementData.status === 'completed';
        const recipientId = settlement.toUserId === user.uid ? settlement.fromUserId : settlement.toUserId;

        if (isCompleted) {
          // If receiver marked as settled, notify the payer that balance is cleared
          // If payer marked as settled (and it was auto-completed somehow), notify receiver
          const notifyTitle = 'Balance Settled';
          const notifyMsg = settlement.toUserId === user.uid
            ? `${user.displayName || 'Someone'} marked your debt of ₹${settlement.amount} as settled.`
            : `${user.displayName || 'Someone'} settled ₹${settlement.amount} with you.`;

          await NotificationService.notifyUser(recipientId, {
            type: 'SETTLEMENT',
            title: notifyTitle,
            message: notifyMsg,
            data: { groupId: settlement.groupId, settlementId: settlementRef.id, amount: settlement.amount, status: 'completed' }
          });
        } else {
          // Normal pending settlement flow
          await NotificationService.notifyUser(recipientId, {
            type: 'SETTLEMENT',
            title: 'Settlement Confirmation Required',
            message: `${settlement.fromName || user.displayName || 'Someone'} paid ₹${settlement.amount}. Tap to confirm receipt.`,
            data: { groupId: settlement.groupId, settlementId: settlementRef.id, amount: settlement.amount }
          });
        }
      } catch (e) {
        console.error('Settlement notif error:', e);
      }
    })();

    return settlementRef.id;
  } catch (error) {
    console.error('Error adding settlement to Firestore:', error);
    throw error;
  }
};

export const confirmSettlementInFirestore = async (settlementId: string): Promise<void> => {
  try {
    const user = auth.currentUser;
    const sRef = doc(db, 'settlements', settlementId);
    const sSnap = await getDoc(sRef);

    if (!sSnap.exists()) throw new Error('Settlement not found');
    const sData = sSnap.data() as SettlementData;

    // Idempotency guard: do not process an already-completed settlement twice
    if (sData.status === 'completed') {
      return;
    }

    // Over-settlement guard: ensure the debt wasn't already cleared via another settlement
    const stillOwed = await hasRemainingDebtForSettlement(
      sData.groupId,
      sData.fromUserId,
      sData.toUserId,
      sData.billingMonth
    );
    if (!stillOwed) {
      await deleteDoc(sRef);
      throw new Error('ALREADY_SETTLED');
    }

    await updateDoc(sRef, {
      status: 'completed',
      confirmedAt: serverTimestamp(),
      confirmedBy: user?.uid || '',
    });

    // Log activity
    (async () => {
      try {
        const actRef = doc(collection(db, 'activities'));
        await setDoc(actRef, {
          activityId: actRef.id,
          groupId: sData.groupId,
          type: 'settlement',
          title: `Settled ₹${sData.amount} between ${sData.fromName || 'Member'} and ${sData.toName || 'Member'}`,
          actorUid: user?.uid || '',
          amount: sData.amount,
          createdAt: serverTimestamp(),
        });
      } catch (actErr) {
        console.warn('Error logging settlement activity:', actErr);
      }
    })();

    // Notify sender that settlement was confirmed
    if (user && sData.fromUserId && sData.fromUserId !== user.uid) {
      (async () => {
        try {
          await NotificationService.notifyUser(sData.fromUserId, {
            type: 'SETTLEMENT',
            title: 'Settlement Confirmed',
            message: `${user.displayName || sData.toName || 'Someone'} confirmed your settlement of ₹${sData.amount}`,
            data: { groupId: sData.groupId, settlementId },
          });
        } catch (notifErr) {
          console.error('Error notifying settlement sender:', notifErr);
        }
      })();
    }
  } catch (error) {
    console.error('Error confirming settlement:', error);
    throw error;
  }
};

export const rejectSettlementInFirestore = async (settlementId: string): Promise<void> => {
  try {
    const user = auth.currentUser;
    const sRef = doc(db, 'settlements', settlementId);
    const sSnap = await getDoc(sRef);

    if (!sSnap.exists()) return;
    const sData = sSnap.data() as SettlementData;

    await deleteDoc(sRef);

    if (user && sData.fromUserId && sData.fromUserId !== user.uid) {
      (async () => {
        try {
          await NotificationService.notifyUser(sData.fromUserId, {
            type: 'SETTLEMENT',
            title: 'Settlement Declined',
            message: `${user.displayName || sData.toName || 'Someone'} declined your settlement request of ₹${sData.amount}`,
            data: { groupId: sData.groupId },
          });
        } catch (notifErr) {
          console.error('Error notifying settlement rejection:', notifErr);
        }
      })();
    }
  } catch (error) {
    console.error('Error rejecting settlement:', error);
    throw error;
  }
};

export const subscribeToGroupSettlements = (
  groupId: string,
  onSettlementsUpdate: (settlements: SettlementData[]) => void
) => {
  const q = query(
    collection(db, 'settlements'),
    where('groupId', '==', groupId)
  );

  return onSnapshot(q, (snap) => {
    const settlements: SettlementData[] = snap.docs.map((d) => ({
      ...d.data(),
      settlementId: d.id,
    } as SettlementData));
    onSettlementsUpdate(settlements);
  });
};

export interface ActivityItem {
  id: string;
  type: 'expense' | 'settlement' | 'group' | 'reminder';
  title: string;
  subtitle: string;
  amount: number;
  category?: string;
  groupId?: string;
  groupName?: string;
  date: string;
  rawTimestamp: number;
  actorUid: string;
  targetUid?: string;
}

export interface AppNotification {
  id?: string;
  userId: string;
  type: 'GROUP_INVITE' | 'REMINDER' | 'EXPENSE' | 'COMMENT' | 'SETTLEMENT' | 'payment_reminder' | 'group_invitation' | 'general';
  title: string;
  message: string;
  data: {
    groupId?: string;
    expenseId?: string;
    groupName?: string;
    amount?: number;
    senderName?: string;
    [key: string]: any;
  };
  isRead: boolean;
  createdAt: any;

  // Top-level fields for convenience/legacy
  notificationId?: string;
  recipientUid?: string;
  senderUid?: string;
  senderName?: string;
  groupId?: string;
  groupName?: string;
  amount?: number;
  read?: boolean;
}

// -------------------------------------------------------------
// ACTIVITY FEED
// -------------------------------------------------------------
export const subscribeUserActivityFeed = (
  groupIds: string[],
  onActivityUpdate: (activities: ActivityItem[]) => void
) => {
  if (!groupIds || groupIds.length === 0) {
    onActivityUpdate([]);
    return () => {};
  }

  const targetGroupIds = groupIds.slice(0, 30);
  const expensesQuery = query(collection(db, 'expenses'), where('groupId', 'in', targetGroupIds));
  const settlementsQuery = query(collection(db, 'settlements'), where('groupId', 'in', targetGroupIds));
  const groupsQuery = query(collection(db, 'groups'), where('memberIds', 'array-contains', auth.currentUser?.uid || ''));
  const notificationsQuery = query(collection(db, 'notifications'), where('type', '==', 'payment_reminder'));

  let currentExpenses: ExpenseData[] = [];
  let currentSettlements: SettlementData[] = [];
  let currentGroups: GroupData[] = [];
  let currentReminders: AppNotification[] = [];

  const mergeAndNotify = () => {
    const items: ActivityItem[] = [];

    currentExpenses.forEach((exp) => {
      if (groupIds.includes(exp.groupId)) {
        const dObj = parseFirestoreDate(exp.createdAt, exp.date);
        const rawTime = dObj.getTime();
        items.push({
          id: exp.expenseId || Math.random().toString(),
          type: 'expense',
          title: exp.title,
          subtitle: `Added in ${exp.groupName || 'Group'}`,
          amount: exp.amount,
          category: exp.category,
          groupId: exp.groupId,
          groupName: exp.groupName,
          date: dObj.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' }),
          rawTimestamp: rawTime,
          actorUid: exp.paidBy,
        });
      }
    });

    currentSettlements.forEach((set) => {
      if (groupIds.includes(set.groupId)) {
        const dObj = parseFirestoreDate(set.createdAt);
        const rawTime = dObj.getTime();
        items.push({
          id: set.settlementId || Math.random().toString(),
          type: 'settlement',
          title: `Settlement Recorded`,
          subtitle: `Recorded in ${set.groupName || 'Group'}`,
          amount: set.amount,
          category: '💸',
          groupId: set.groupId,
          groupName: set.groupName,
          date: dObj.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' }),
          rawTimestamp: rawTime,
          actorUid: set.fromUserId,
        });
      }
    });

    currentGroups.forEach((g) => {
      if (groupIds.includes(g.groupId)) {
        const dObj = parseFirestoreDate(g.createdAt);
        const rawTime = dObj.getTime();
        items.push({
          id: g.groupId,
          type: 'group',
          title: g.name,
          subtitle: `New group started!`,
          amount: 0,
          category: '👥',
          groupId: g.groupId,
          groupName: g.name,
          date: dObj.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' }),
          rawTimestamp: rawTime,
          actorUid: g.createdBy,
        });
      }
    });

    currentReminders.forEach((rem) => {
      if (rem.groupId && groupIds.includes(rem.groupId)) {
        const dObj = parseFirestoreDate(rem.createdAt);
        const rawTime = dObj.getTime();
        items.push({
          id: rem.id || rem.notificationId || Math.random().toString(),
          type: 'reminder',
          title: `Payment Reminder`,
          subtitle: `Sent in ${rem.groupName || 'Group'}`,
          amount: rem.amount || 0,
          category: '🔔',
          groupId: rem.groupId,
          groupName: rem.groupName,
          date: dObj.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' }),
          rawTimestamp: rawTime,
          actorUid: rem.senderUid || rem.userId || '',
          targetUid: rem.recipientUid,
        });
      }
    });

    items.sort((a, b) => b.rawTimestamp - a.rawTimestamp);
    onActivityUpdate(items);
  };

  const unsub1 = onSnapshot(expensesQuery, (snap) => {
    currentExpenses = snap.docs.map((d) => d.data() as ExpenseData);
    mergeAndNotify();
  }, (err) => console.warn('[RecentActivity] Expenses listener error:', err));

  const unsub2 = onSnapshot(settlementsQuery, (snap) => {
    currentSettlements = snap.docs.map((d) => d.data() as SettlementData);
    mergeAndNotify();
  }, (err) => console.warn('[RecentActivity] Settlements listener error:', err));

  const unsub3 = onSnapshot(groupsQuery, (snap) => {
    currentGroups = snap.docs.map((d) => ({ ...d.data(), groupId: d.id } as GroupData));
    mergeAndNotify();
  }, (err) => console.warn('[RecentActivity] Groups listener error:', err));

  const unsub4 = onSnapshot(notificationsQuery, (snap) => {
    currentReminders = snap.docs.map((d) => d.data() as AppNotification);
    mergeAndNotify();
  }, (err) => console.warn('[RecentActivity] Notifications listener error:', err));

  return () => {
    unsub1();
    unsub2();
    unsub3();
    unsub4();
  };
};

export const getEffectiveSplitDetails = (
  exp: ExpenseData,
  groupData?: GroupData
): Record<string, number> => {
  const rawSplits = exp.splitDetails || {};
  const hasRawSplits = Object.keys(rawSplits).length > 0 && Object.values(rawSplits).some((v) => v > 0);

  if (hasRawSplits) {
    return rawSplits;
  }
  if (!groupData) return rawSplits;

  const memberIds = groupData.memberIds || [];
  if (memberIds.length === 0) return rawSplits;

  const preferences = groupData.memberExistingExpensesPreference || {};

  // For fallback equal split when splitDetails is empty, find participating members
  const participatingUids = memberIds.filter((uid) => {

    const pref = preferences[uid] ?? true;
    return pref !== false;
  });

  if (participatingUids.length === 0) {
    return rawSplits;
  }

  const totalAmount = exp.amount || 0;
  const equalShare = Math.round((totalAmount / participatingUids.length) * 100) / 100;
  const effective: Record<string, number> = {};
  let runningSum = 0;

  participatingUids.forEach((uid, idx) => {
    if (idx === participatingUids.length - 1) {
      effective[uid] = Math.round((totalAmount - runningSum) * 100) / 100;
    } else {
      effective[uid] = equalShare;
      runningSum += equalShare;
    }
  });

  return effective;
};

const subscribeUserGroupLedgers = (
  uid: string,
  options: {
    excludeArchived?: boolean;
    logTag: string;
    onUpdate: (data: {
      groupsMap: Map<string, GroupData>;
      expensesMap: Map<string, ExpenseData[]>;
      settlementsMap: Map<string, SettlementData[]>;
    }) => void;
  }
) => {
  if (!uid) {
    options.onUpdate({
      groupsMap: new Map(),
      expensesMap: new Map(),
      settlementsMap: new Map(),
    });
    return () => {};
  }

  const groupsQuery = query(collection(db, 'groups'), where('memberIds', 'array-contains', uid));

  let expenseUnsubscribers: (() => void)[] = [];
  let settlementUnsubscribers: (() => void)[] = [];
  const groupsMap = new Map<string, GroupData>();
  const expensesMap = new Map<string, ExpenseData[]>();
  const settlementsMap = new Map<string, SettlementData[]>();

  let currentGroupIdsKey: string | null = null;
  let expectedSnapshots = 0;
  const receivedInitialSnapshots = new Set<string>();
  let initialReady = false;

  const emitIfReady = () => {
    if (!initialReady && receivedInitialSnapshots.size >= expectedSnapshots) {
      initialReady = true;
    }
    if (initialReady) {
      options.onUpdate({ groupsMap, expensesMap, settlementsMap });
    }
  };

  const setupGroupListeners = (groupIds: string[]) => {
    expenseUnsubscribers.forEach((u) => u());
    settlementUnsubscribers.forEach((u) => u());
    expenseUnsubscribers = [];
    settlementUnsubscribers = [];
    expensesMap.clear();
    settlementsMap.clear();
    receivedInitialSnapshots.clear();

    if (groupIds.length === 0) {
      expectedSnapshots = 0;
      initialReady = true;
      options.onUpdate({ groupsMap, expensesMap, settlementsMap });
      return;
    }

    const chunks: string[][] = [];
    for (let i = 0; i < groupIds.length; i += 30) {
      chunks.push(groupIds.slice(i, i + 30));
    }

    expectedSnapshots = chunks.length * 2;
    initialReady = false;

    chunks.forEach((chunk, idx) => {
      const expQ = query(collection(db, 'expenses'), where('groupId', 'in', chunk));
      const setQ = query(collection(db, 'settlements'), where('groupId', 'in', chunk));

      const unsubExp = onSnapshot(
        expQ,
        (snap) => {
          const exps = snap.docs.map((d) => d.data() as ExpenseData);
          chunk.forEach((gId) => {
            expensesMap.set(gId, exps.filter((e) => e.groupId === gId));
          });
          receivedInitialSnapshots.add(`exp_${idx}`);
          emitIfReady();
        },
        (err) => {
          console.warn(`[${options.logTag}] Expenses listener error:`, err);
          receivedInitialSnapshots.add(`exp_${idx}`);
          emitIfReady();
        }
      );

      const unsubSet = onSnapshot(
        setQ,
        (snap) => {
          const sets = snap.docs.map((d) => ({ ...d.data(), settlementId: d.id } as SettlementData));
          chunk.forEach((gId) => {
            settlementsMap.set(gId, sets.filter((s) => s.groupId === gId));
          });
          receivedInitialSnapshots.add(`set_${idx}`);
          emitIfReady();
        },
        (err) => {
          console.warn(`[${options.logTag}] Settlements listener error:`, err);
          receivedInitialSnapshots.add(`set_${idx}`);
          emitIfReady();
        }
      );

      expenseUnsubscribers.push(unsubExp);
      settlementUnsubscribers.push(unsubSet);
    });
  };

  const unsubGroups = onSnapshot(
    groupsQuery,
    (snap) => {
      groupsMap.clear();
      const gIds: string[] = [];
      snap.docs.forEach((docSnap) => {
        const gData = docSnap.data() as GroupData;
        if (options.excludeArchived && gData.isArchived) return;
        groupsMap.set(docSnap.id, gData);
        gIds.push(docSnap.id);
      });

      const nextKey = [...gIds].sort().join(',');
      if (currentGroupIdsKey === nextKey) {
        if (initialReady) {
          options.onUpdate({ groupsMap, expensesMap, settlementsMap });
        }
        return;
      }

      currentGroupIdsKey = nextKey;
      setupGroupListeners(gIds);
    },
    (err) => console.warn(`[${options.logTag}] Groups listener error:`, err)
  );

  return () => {
    unsubGroups();
    expenseUnsubscribers.forEach((u) => u());
    settlementUnsubscribers.forEach((u) => u());
  };
};

export const subscribeUserGroupBalances = (
  uid: string,
  onBalancesUpdate: (balances: Record<string, number>) => void
) => {
  return subscribeUserGroupLedgers(uid, {
    logTag: 'UserGroupBalances',
    onUpdate: ({ groupsMap, expensesMap, settlementsMap }) => {
      const groupBalances: Record<string, number> = {};

      groupsMap.forEach((groupData, gId) => {
        let balance = 0;
        const joinedAt = groupData?.membersJoinedAt?.[uid];
        const includeExisting = groupData?.memberExistingExpensesPreference?.[uid] ?? true;
        const expenses = expensesMap.get(gId) || [];
        const settlements = settlementsMap.get(gId) || [];

        expenses.forEach((exp) => {
          const expTime = exp.createdAt?.seconds ? exp.createdAt.seconds * 1000 : Date.now();
          if (!includeExisting && joinedAt && expTime < joinedAt) return;

          const effectiveSplits = getEffectiveSplitDetails(exp, groupData);
          const payers = getEffectivePayers(exp);
          const userPaid = payers[uid] || 0;
          const userShare = effectiveSplits[uid] || 0;

          balance += (userPaid - userShare);
        });

        settlements.forEach((s) => {
          if (s.status === 'completed' || !s.status) {
            if (s.fromUserId === uid) {
              balance += s.amount;
            } else if (s.toUserId === uid) {
              balance -= s.amount;
            }
          }
        });

        groupBalances[gId] = Math.round(balance * 100) / 100;
      });

      onBalancesUpdate(groupBalances);
    },
  });
};

// -------------------------------------------------------------
// USER BALANCE SUMMARY SUBSCRIBER
// -------------------------------------------------------------
export interface UserBalanceSummary {
  totalBalance: number;
  youAreOwed: number;
  youOwe: number;
}

export const subscribeUserBalanceSummary = (
  uid: string,
  onSummaryUpdate: (summary: UserBalanceSummary) => void
) => {
  return subscribeUserGroupLedgers(uid, {
    excludeArchived: true,
    logTag: 'BalanceSummary',
    onUpdate: ({ groupsMap, expensesMap, settlementsMap }) => {
      let owedSum = 0;
      let oweSum = 0;

      groupsMap.forEach((group, groupId) => {
        const groupExps = expensesMap.get(groupId) || [];
        const groupSets = settlementsMap.get(groupId) || [];

        const profiles: Record<string, { name: string; paymentHandle?: string; photoUrl?: string }> = {};
        (group.memberIds || []).forEach((mId) => {
          profiles[mId] = { name: mId === uid ? 'You' : 'Member' };
        });

        const groupDebts = simplifyDebts(groupExps, groupSets, profiles, group.memberExistingExpensesPreference);

        groupDebts.forEach((debt) => {
          if (debt.fromUserId === uid) {
            oweSum += debt.amount;
          } else if (debt.toUserId === uid) {
            owedSum += debt.amount;
          }
        });
      });

      owedSum = Math.round(owedSum * 100) / 100;
      oweSum = Math.round(oweSum * 100) / 100;
      const netBalance = Math.round((owedSum - oweSum) * 100) / 100;

      onSummaryUpdate({
        totalBalance: netBalance,
        youAreOwed: owedSum,
        youOwe: oweSum,
      });
    },
  });
};

// -------------------------------------------------------------
// USER PENDING SETTLEMENTS SUBSCRIBER
// -------------------------------------------------------------
export const subscribeToUserPendingSettlements = (
  uid: string,
  onUpdate: (settlements: SettlementData[]) => void
) => {
  if (!uid) {
    onUpdate([]);
    return () => {};
  }

  // Use two separate queries to satisfy security rules (which require explicit fromUserId or toUserId equality checks)
  const qTo = query(
    collection(db, 'settlements'),
    where('toUserId', '==', uid),
    where('status', '==', 'pending')
  );

  const qFrom = query(
    collection(db, 'settlements'),
    where('fromUserId', '==', uid),
    where('status', '==', 'pending')
  );

  let toSettlements: SettlementData[] = [];
  let fromSettlements: SettlementData[] = [];

  const updateCombined = () => {
    // Combine and deduplicate
    const combinedMap = new Map<string, SettlementData>();
    toSettlements.forEach(s => { if (s.settlementId) combinedMap.set(s.settlementId, s); });
    fromSettlements.forEach(s => { if (s.settlementId) combinedMap.set(s.settlementId, s); });
    onUpdate(Array.from(combinedMap.values()));
  };

  const unsubTo = onSnapshot(qTo, (snap) => {
    toSettlements = snap.docs.map((d) => ({ ...d.data(), settlementId: d.id } as SettlementData));
    updateCombined();
  });

  const unsubFrom = onSnapshot(qFrom, (snap) => {
    fromSettlements = snap.docs.map((d) => ({ ...d.data(), settlementId: d.id } as SettlementData));
    updateCombined();
  });

  return () => {
    unsubTo();
    unsubFrom();
  };
};

// -------------------------------------------------------------
// USER MONTHLY INSIGHTS SUBSCRIBER
// -------------------------------------------------------------
export interface MonthlyInsights {
  totalPaid: number;
  totalReceived: number;
  largestExpense: { title: string; amount: number };
  activeGroupsCount: number;
}

export const subscribeUserMonthlyInsights = (
  uid: string,
  onUpdate: (insights: MonthlyInsights) => void
) => {
  return subscribeUserGroupLedgers(uid, {
    logTag: 'MonthlyInsights',
    onUpdate: ({ groupsMap, expensesMap, settlementsMap }) => {
      const now = new Date();
      const currentMonth = now.getMonth();
      const currentYear = now.getFullYear();

      let totalPaid = 0;
      let totalReceived = 0;
      let largestExp = { title: 'None', amount: 0 };

      expensesMap.forEach((groupExpenses) => {
        groupExpenses.forEach((exp) => {
          const expDate = parseFirestoreDate(exp.createdAt, exp.date);
          if (expDate.getMonth() === currentMonth && expDate.getFullYear() === currentYear) {
            const payers = getEffectivePayers(exp);
            const userPaidAmt = payers[uid] || 0;
            if (userPaidAmt > 0) {
              totalPaid += userPaidAmt;
              if (exp.amount > largestExp.amount) {
                largestExp = { title: exp.title, amount: exp.amount };
              }
            }
          }
        });
      });

      settlementsMap.forEach((groupSettlements) => {
        groupSettlements.forEach((s) => {
          const sDate = parseFirestoreDate(s.createdAt);
          if (sDate.getMonth() === currentMonth && sDate.getFullYear() === currentYear) {
            if (s.status === 'completed' || !s.status) {
              if (s.toUserId === uid) {
                totalReceived += s.amount;
              }
            }
          }
        });
      });

      onUpdate({
        totalPaid,
        totalReceived,
        largestExpense: largestExp,
        activeGroupsCount: groupsMap.size,
      });
    },
  });
};

// -------------------------------------------------------------
// NOTIFICATIONS COLLECTION
// -------------------------------------------------------------
export const sendPaymentReminder = async (
  recipientUid: string,
  groupId: string,
  groupName: string,
  amount: number
) => {
  try {
    const currentUser = auth.currentUser;
    if (!currentUser) throw new Error('User not authenticated');

    // Fetch sender's real-time profile for name and photo
    const profile = await getUserProfileFromFirestore(currentUser.uid);
    const senderName = profile?.name || currentUser.displayName || 'A friend';
    const senderPhoto = profile?.photoUrl || currentUser.photoURL || '';

    await NotificationService.notifyUser(recipientUid, {
      type: 'REMINDER',
      title: 'Payment Reminder',
      message: `${senderName} sent you a reminder to settle ${formatCurrency(amount)} in ${groupName || 'Group'}`,
      data: {
        groupId,
        amount,
        groupName: groupName || 'Group',
        senderName: senderName,
        senderUid: currentUser.uid,
        senderPhotoUrl: senderPhoto
      }
    });

    await AsyncStorage.setItem(
      `@splitmate_reminder_${currentUser.uid}_${recipientUid}_${groupId || 'all'}`,
      String(Date.now())
    ).catch(() => {});

    return true;
  } catch (error) {
    console.error('Error sending payment reminder:', error);
    throw error;
  }
};

const REMINDER_COOLDOWN_MS = 24 * 60 * 60 * 1000; // 24 hours in production

export const canSendReminder = async (recipientUid: string, groupId: string) => {
  if (__DEV__) return true;
  const senderUid = auth.currentUser?.uid;
  if (!senderUid || !recipientUid) return true;
  try {
    const raw = await AsyncStorage.getItem(
      `@splitmate_reminder_${senderUid}_${recipientUid}_${groupId || 'all'}`
    );
    if (!raw) return true;
    const lastSent = parseInt(raw, 10) || 0;
    return Date.now() - lastSent >= REMINDER_COOLDOWN_MS;
  } catch {
    return true;
  }
};

export const subscribeToNotifications = (
  uid: string,
  onUpdate: (notifications: AppNotification[]) => void
) => {
  if (!uid) return () => {};

  // Support both legacy and new schema during migration
  const q = query(
    collection(db, 'notifications'),
    where('userId', '==', uid)
  );

  const qLegacy = query(
    collection(db, 'notifications'),
    where('recipientUid', '==', uid)
  );

  // For simplicity in this task, I'll just use the new schema primarily
  // and combine or focus on the new one as requested.
  return onSnapshot(q, (snap) => {
    const notifs = snap.docs.map((d) => ({ ...d.data(), id: d.id } as AppNotification));
    // Sort in memory to avoid index requirements
    notifs.sort((a, b) => {
      const timeA = a.createdAt?.seconds || 0;
      const timeB = b.createdAt?.seconds || 0;
      return timeB - timeA;
    });
    onUpdate(notifs);
  });
};

export const markNotificationAsRead = async (notificationId: string | undefined) => {
  if (!notificationId) {
    console.warn('markNotificationAsRead: No notificationId provided');
    return;
  }
  try {
    const ref = doc(db, 'notifications', notificationId);
    await updateDoc(ref, {
      isRead: true,
      read: true // fallback for legacy
    });
  } catch (error) {
    console.error('Error marking notification as read:', error);
  }
};

export const leaveGroupInFirestore = async (groupId: string, uid: string) => {
  try {
    const groupRef = doc(db, 'groups', groupId);
    const snap = await getDoc(groupRef);
    if (!snap.exists()) throw new Error('Group not found');

    const data = snap.data() as GroupData;
    const updatedMemberIds = (data.memberIds || []).filter(id => id !== uid);

    await updateDoc(groupRef, {
      memberIds: updatedMemberIds,
      updatedAt: serverTimestamp(),
    });

    // Also mark any invitations as 'declined' so they don't reappear
    const invQuery = query(
      collection(db, 'groupInvitations'),
      where('groupId', '==', groupId),
      where('toUserId', '==', uid)
    );
    const invSnap = await getDocs(invQuery);
    for (const d of invSnap.docs) {
      await updateDoc(d.ref, { status: 'declined', updatedAt: serverTimestamp() });
    }

    return true;
  } catch (error) {
    console.error('Error leaving group:', error);
    throw error;
  }
};

export const transferGroupOwnership = async (groupId: string, newOwnerUid: string) => {
  try {
    const groupRef = doc(db, 'groups', groupId);
    await updateDoc(groupRef, {
      createdBy: newOwnerUid,
      adminIds: arrayUnion(newOwnerUid),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    console.error('Error transferring group ownership:', error);
    throw error;
  }
};

export const toggleGroupArchive = async (groupId: string, isArchived: boolean) => {
  try {
    const groupRef = doc(db, 'groups', groupId);
    await updateDoc(groupRef, {
      isArchived,
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    console.error('Error toggling group archive:', error);
    throw error;
  }
};

/**
 * Searches for users by email or mobile number (case-insensitive)
 */
export const searchUsersByContact = async (queryText: string): Promise<UserProfile[]> => {
  const normalized = queryText.trim().toLowerCase();
  if (!normalized) return [];

  try {
    const allUsers = await getAllUsersFromFirestore();
    return allUsers.filter(u => {
      const emailMatch = u.email?.toLowerCase().includes(normalized);
      const mobileMatch = u.mobile?.includes(normalized);
      const nameMatch = u.name?.toLowerCase().includes(normalized);
      return (emailMatch || mobileMatch || nameMatch) && u.uid !== auth.currentUser?.uid;
    });
  } catch (error) {
    console.error('Error searching users:', error);
    return [];
  }
};
