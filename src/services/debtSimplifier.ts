import { ExpenseData, SettlementData } from './firestoreService';

export interface SimplifiedDebt {
  id: string;
  fromUserId: string;
  fromName: string;
  fromPhotoUrl?: string;
  fromPhotoThumbnailUrl?: string;
  toUserId: string;
  toName: string;
  toPhotoUrl?: string;
  toPhotoThumbnailUrl?: string;
  toPaymentHandle: string;
  amount: number;
}

export const getEffectivePayers = (exp: {
  amount: number;
  paidBy: string;
  paidByDetails?: Record<string, number>;
}): Record<string, number> => {
  const raw = exp.paidByDetails;
  if (raw && Object.keys(raw).length > 0) {
    const positiveSum = Object.values(raw).reduce((s, v) => s + (v > 0 ? v : 0), 0);
    if (positiveSum > 0.01) {
      return raw;
    }
  }
  return exp.paidBy ? { [exp.paidBy]: exp.amount || 0 } : {};
};

export const simplifyDebts = (
  expenses: ExpenseData[],
  settlements: SettlementData[],
  memberProfiles: Record<string, { name: string; paymentHandle?: string; photoUrl?: string }>,
  memberPreferences?: Record<string, boolean>
): SimplifiedDebt[] => {
  const allKnownUids = Object.keys(memberProfiles);
  // Step 1: Calculate net balance for every member
  const netBalances: Record<string, number> = {};

  // Initialize all known members to 0
  allKnownUids.forEach((uid) => {
    netBalances[uid] = 0;
  });

  // Accumulate expense balances
  expenses.forEach((exp) => {
    const payer = exp.paidBy;
    const totalAmount = exp.amount;
    const rawSplits = exp.splitDetails || {};

    // Determine participating members for this expense
    const participatingUids = allKnownUids.filter((uid) => {
      if (uid in rawSplits && rawSplits[uid] > 0) return true;
      const pref = memberPreferences?.[uid] ?? true;
      return pref !== false;
    });

    let effectiveSplits: Record<string, number> = {};

    if (participatingUids.length > 0 && (!rawSplits || Object.keys(rawSplits).length < participatingUids.length)) {
      const equalShare = Math.round((totalAmount / participatingUids.length) * 100) / 100;
      let runningSum = 0;
      participatingUids.forEach((uid, index) => {
        if (index === participatingUids.length - 1) {
          effectiveSplits[uid] = Math.round((totalAmount - runningSum) * 100) / 100;
        } else {
          effectiveSplits[uid] = equalShare;
          runningSum += equalShare;
        }
      });
    } else {
      effectiveSplits = rawSplits;
    }

    const payers = getEffectivePayers(exp);
    Object.entries(payers).forEach(([payerUid, paidAmt]) => {
      if (!payerUid || paidAmt <= 0) return;
      if (!(payerUid in netBalances)) netBalances[payerUid] = 0;
      netBalances[payerUid] += paidAmt;
    });

    Object.entries(effectiveSplits).forEach(([memberId, share]) => {
      if (!(memberId in netBalances)) netBalances[memberId] = 0;
      netBalances[memberId] -= share;
    });
  });

  // Accumulate completed settlements
  settlements.forEach((s) => {
    if (s.status === 'completed' || !s.status) {
      const from = s.fromUserId;
      const to = s.toUserId;
      if (!(from in netBalances)) netBalances[from] = 0;
      if (!(to in netBalances)) netBalances[to] = 0;

      // Rounding to avoid floating point drift
      netBalances[from] = Math.round((netBalances[from] + s.amount) * 100) / 100;
      netBalances[to] = Math.round((netBalances[to] - s.amount) * 100) / 100;
    }
  });

  // Separate members into debtors (< 0) and creditors (> 0)
  const debtors: { uid: string; amount: number }[] = [];
  const creditors: { uid: string; amount: number }[] = [];

  Object.entries(netBalances).forEach(([uid, balance]) => {
    const rounded = Math.round(balance * 100) / 100;
    if (rounded < -0.05) { // Small threshold to ignore tiny dust balances
      debtors.push({ uid, amount: Math.abs(rounded) });
    } else if (rounded > 0.05) {
      creditors.push({ uid, amount: rounded });
    }
  });

  // Sort descending by amount for optimal greedy matching
  debtors.sort((a, b) => b.amount - a.amount);
  creditors.sort((a, b) => b.amount - a.amount);

  const simplified: SimplifiedDebt[] = [];
  let i = 0;
  let j = 0;

  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i];
    const creditor = creditors[j];

    const settleAmount = Math.round(Math.min(debtor.amount, creditor.amount) * 100) / 100;

    if (settleAmount > 0.01) {
      const fromProfile = memberProfiles[debtor.uid];
      const toProfile = memberProfiles[creditor.uid];

      simplified.push({
        id: `debt_${debtor.uid}_${creditor.uid}_${simplified.length}`,
        fromUserId: debtor.uid,
        fromName: fromProfile?.name || 'Member',
        fromPhotoUrl: fromProfile?.photoUrl,
        toUserId: creditor.uid,
        toName: toProfile?.name || 'Member',
        toPhotoUrl: toProfile?.photoUrl,
        toPaymentHandle: toProfile?.paymentHandle || '',
        amount: settleAmount,
      });
    }

    debtor.amount -= settleAmount;
    creditor.amount -= settleAmount;

    if (debtor.amount < 0.01) i++;
    if (creditor.amount < 0.01) j++;
  }

  return simplified;
};
