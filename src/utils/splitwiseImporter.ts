export interface ParsedSplitwiseRow {
  date: string;
  description: string;
  category: string;
  mappedCategory: string;
  cost: number;
  currency: string;
  memberDeltas: Record<string, number>;
  isPayment: boolean;
  paidByMember?: string;
  sharesByMember?: Record<string, number>;
  paymentFrom?: string;
  paymentTo?: string;
}

export interface ParsedSplitwiseExport {
  members: string[];
  rows: ParsedSplitwiseRow[];
  expenseCount: number;
  paymentCount: number;
  currencies: string[];
  netBalances: Record<string, number>;
}

export const SAMPLE_SPLITWISE_CSV = `Date,Description,Category,Cost,Currency,You,Rahul,Ananya
2026-11-18,Goa Flight Tickets,Plane,9000.00,INR,6000.00,-3000.00,-3000.00
2026-11-19,Beach Shack Dinner,Dining out,2400.00,INR,-800.00,1600.00,-800.00
2026-11-20,Scooter Rental,Car,1500.00,INR,-500.00,-500.00,1000.00
2026-11-22,Rahul paid You,Payment,1500.00,INR,-1500.00,1500.00,0.00`;

export const mapSplitwiseCategory = (rawCategory: string): string => {
  const c = (rawCategory || '').toLowerCase();
  if (
    c.includes('food') ||
    c.includes('dining') ||
    c.includes('grocer') ||
    c.includes('liquor') ||
    c.includes('restaurant') ||
    c.includes('coffee')
  ) {
    return '🍕 Food';
  }
  if (
    c.includes('travel') ||
    c.includes('plane') ||
    c.includes('flight') ||
    c.includes('car') ||
    c.includes('taxi') ||
    c.includes('gas') ||
    c.includes('bus') ||
    c.includes('train') ||
    c.includes('hotel') ||
    c.includes('transport')
  ) {
    return '🚕 Travel';
  }
  if (
    c.includes('rent') ||
    c.includes('home') ||
    c.includes('mortgage') ||
    c.includes('utilit') ||
    c.includes('electricity') ||
    c.includes('water') ||
    c.includes('internet') ||
    c.includes('household')
  ) {
    return '🏠 Rent';
  }
  if (
    c.includes('entertain') ||
    c.includes('movie') ||
    c.includes('music') ||
    c.includes('game') ||
    c.includes('sport')
  ) {
    return '🎬 Fun';
  }
  if (c.includes('shop') || c.includes('cloth') || c.includes('gift') || c.includes('electron')) {
    return '🛒 Shopping';
  }
  if (c.includes('medic') || c.includes('health') || c.includes('doctor') || c.includes('pharma')) {
    return '💊 Health';
  }
  return '📦 Other';
};

/**
 * RFC-4180 compliant CSV parser handling quoted fields, commas inside quotes, and escaped quotes.
 */
export const parseCsvMatrix = (text: string): string[][] => {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  const normalized = (text || '').replace(/^\uFEFF/, '');

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    const next = normalized[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        currentRow.push(currentField.trim());
        currentField = '';
      } else if (ch === '\r' && next === '\n') {
        currentRow.push(currentField.trim());
        rows.push(currentRow);
        currentRow = [];
        currentField = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        currentRow.push(currentField.trim());
        rows.push(currentRow);
        currentRow = [];
        currentField = '';
      } else {
        currentField += ch;
      }
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    rows.push(currentRow);
  }

  return rows.filter((r) => r.some((cell) => cell.length > 0));
};

export const parseSplitwiseCsv = (csvText: string): ParsedSplitwiseExport => {
  const matrix = parseCsvMatrix(csvText);
  if (matrix.length < 2) {
    throw new Error('CSV appears empty. Please paste or select a valid Splitwise export CSV.');
  }

  // Locate header row (contains Date, Description, Cost)
  const headerIdx = matrix.findIndex((row) => {
    const lower = row.map((c) => c.toLowerCase());
    return lower.includes('date') && lower.includes('description') && lower.includes('cost');
  });

  if (headerIdx === -1) {
    throw new Error('Could not find Splitwise columns (Date, Description, Category, Cost, Currency, ...Members).');
  }

  const header = matrix[headerIdx];
  const lowerHeader = header.map((c) => c.toLowerCase());
  const dateCol = lowerHeader.indexOf('date');
  const descCol = lowerHeader.indexOf('description');
  const catCol = lowerHeader.indexOf('category');
  const costCol = lowerHeader.indexOf('cost');
  const currCol = lowerHeader.indexOf('currency');

  const knownCols = new Set([dateCol, descCol, catCol, costCol, currCol].filter((i) => i >= 0));
  const memberCols: Array<{ index: number; name: string }> = [];
  header.forEach((colName, idx) => {
    if (!knownCols.has(idx) && colName.trim()) {
      memberCols.push({ index: idx, name: colName.trim() });
    }
  });

  if (memberCols.length < 2) {
    throw new Error('Splitwise CSV must include at least 2 member columns.');
  }

  const members = memberCols.map((m) => m.name);
  const netBalances: Record<string, number> = {};
  members.forEach((m) => {
    netBalances[m] = 0;
  });

  const rows: ParsedSplitwiseRow[] = [];
  const currenciesSet = new Set<string>();
  let expenseCount = 0;
  let paymentCount = 0;

  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const row = matrix[r];
    const dateVal = row[dateCol] || '';
    const descVal = row[descCol] || '';
    const catVal = catCol >= 0 ? row[catCol] || '' : '';
    const costRaw = parseFloat((row[costCol] || '0').replace(/[^0-9.-]/g, '')) || 0;
    const currVal = (currCol >= 0 ? row[currCol] : '') || 'INR';

    if (!dateVal || descVal.toLowerCase() === 'total balance' || costRaw <= 0) {
      continue;
    }

    const memberDeltas: Record<string, number> = {};
    memberCols.forEach(({ index, name }) => {
      const val = parseFloat((row[index] || '0').replace(/[^0-9.-]/g, '')) || 0;
      memberDeltas[name] = Math.round(val * 100) / 100;
      netBalances[name] = Math.round((netBalances[name] + memberDeltas[name]) * 100) / 100;
    });

    currenciesSet.add(currVal);

    const positives = members.filter((m) => memberDeltas[m] > 0.01);
    const negatives = members.filter((m) => memberDeltas[m] < -0.01);

    const isPayment =
      catVal.toLowerCase() === 'payment' ||
      (positives.length === 1 &&
        negatives.length === 1 &&
        Math.abs(memberDeltas[positives[0]] - costRaw) < 0.05 &&
        /\bpaid\b/i.test(descVal));

    if (isPayment && positives.length >= 1 && negatives.length >= 1) {
      const fromMember = positives.sort((a, b) => memberDeltas[b] - memberDeltas[a])[0];
      const toMember = negatives.sort((a, b) => memberDeltas[a] - memberDeltas[b])[0];
      paymentCount++;
      rows.push({
        date: dateVal,
        description: descVal,
        category: catVal || 'Payment',
        mappedCategory: '📦 Other',
        cost: Math.round(costRaw * 100) / 100,
        currency: currVal,
        memberDeltas,
        isPayment: true,
        paymentFrom: fromMember,
        paymentTo: toMember,
      });
    } else {
      // Expense row: member with largest positive delta is treated as payer,
      // and exact net impact is preserved via sharesByMember.
      const sortedByDelta = [...members].sort((a, b) => memberDeltas[b] - memberDeltas[a]);
      const paidByMember = sortedByDelta[0];
      const rawShares: Record<string, number> = {};

      members.forEach((m) => {
        if (m === paidByMember) {
          rawShares[m] = Math.max(0, Math.round((costRaw - memberDeltas[m]) * 100) / 100);
        } else {
          rawShares[m] = Math.max(0, Math.round((-memberDeltas[m]) * 100) / 100);
        }
      });

      // Normalize shares so they sum cleanly to costRaw
      const shareSum = Object.values(rawShares).reduce((s, v) => s + v, 0);
      const drift = Math.round((costRaw - shareSum) * 100) / 100;
      if (Math.abs(drift) > 0.001) {
        const targetAdjust = members.find((m) => rawShares[m] > 0) || paidByMember;
        rawShares[targetAdjust] = Math.max(0, Math.round((rawShares[targetAdjust] + drift) * 100) / 100);
      }

      expenseCount++;
      rows.push({
        date: dateVal,
        description: descVal || 'Imported Expense',
        category: catVal,
        mappedCategory: mapSplitwiseCategory(catVal),
        cost: Math.round(costRaw * 100) / 100,
        currency: currVal,
        memberDeltas,
        isPayment: false,
        paidByMember,
        sharesByMember: rawShares,
      });
    }
  }

  if (rows.length === 0) {
    throw new Error('No expense or payment rows found in this CSV.');
  }

  return {
    members,
    rows,
    expenseCount,
    paymentCount,
    currencies: Array.from(currenciesSet),
    netBalances,
  };
};
