import TextRecognition, { TextRecognitionResult } from '@react-native-ml-kit/text-recognition';

export interface ScannedReceiptItem {
  name: string;
  price: number;
  quantity: number;
}

export interface ScannedReceiptResult {
  title: string;
  total: number;
  candidateAmounts?: number[];
  date?: string;
  category: string;
  notes?: string;
  items: ScannedReceiptItem[];
  taxAndFees: number;
  discount: number;
  rawText?: string;
}

interface PositionedLine {
  text: string;
  top: number;
  left: number;
  height: number;
  centerY: number;
}

const GRAND_TOTAL_REGEX =
  /\b(grand\s*total|net\s*(?:amount|payable|total)|amount\s*(?:payable|due)|total\s*(?:payable|amount|due|bill)|bill\s*total|to\s*pay|invoice\s*total)\b/i;
const GENERIC_TOTAL_REGEX = /\btotal\b/i;
const SUBTOTAL_REGEX = /\b(sub\s*-?\s*total|item\s*total|taxable\s*(?:value|amount)|food\s*total)\b/i;
const NON_MONETARY_TOTAL_REGEX = /\b(total\s*(?:qty|quantity|items?|units?|pcs?|pieces?|savings?|discount))\b/i;
const TAX_FEE_REGEX =
  /\b(cgst|sgst|igst|ugst|gst|vat|tax|service\s*charge|s\.?\s*chg|packaging|delivery|platform\s*fee|convenience|cess)\b/i;
const DISCOUNT_REGEX = /\b(discount|disc\.?|promo|coupon|voucher|offer|savings|cashback)\b/i;
const FOOTER_OR_NOISE_REGEX =
  /\b(gstin|fssai|tin\s*no|cin\s*no|pan\s*no|invoice\s*(?:no|#)|bill\s*(?:no|#)|order\s*(?:no|id|#)|table\s*(?:no|#)|cashier|waiter|steward|server|upi|gpay|phonepe|paytm|rupay|visa|mastercard|card\s*(?:no|payment)|paid\s*by|change\s*due|balance|thank\s*you|thanks|visit\s*again|welcome|hsn|sac|rate\s+qty|particulars|description)\b/i;

/**
 * Reconstructs visual horizontal receipt rows from ML Kit bounding boxes so
 * multi-column layouts (item name on left, price on right) align cleanly.
 */
export function buildVisualLines(ocr: TextRecognitionResult): string[] {
  const positioned: PositionedLine[] = [];

  for (const block of ocr.blocks || []) {
    for (const line of block.lines || []) {
      const cleaned = line.text.replace(/\s+/g, ' ').trim();
      if (!cleaned) continue;
      if (line.frame && typeof line.frame.top === 'number' && typeof line.frame.height === 'number') {
        positioned.push({
          text: cleaned,
          top: line.frame.top,
          left: line.frame.left ?? 0,
          height: Math.max(8, line.frame.height),
          centerY: line.frame.top + line.frame.height / 2,
        });
      }
    }
  }

  if (positioned.length === 0) {
    return (ocr.text || '')
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
  }

  positioned.sort((a, b) => a.centerY - b.centerY || a.left - b.left);

  const avgHeight =
    positioned.reduce((sum, l) => sum + l.height, 0) / Math.max(1, positioned.length);
  const yTolerance = Math.max(10, avgHeight * 0.58);

  const rows: PositionedLine[][] = [];
  for (const line of positioned) {
    const lastRow = rows[rows.length - 1];
    if (lastRow) {
      const rowAvgY =
        lastRow.reduce((sum, item) => sum + item.centerY, 0) / lastRow.length;
      if (Math.abs(line.centerY - rowAvgY) <= yTolerance) {
        lastRow.push(line);
        continue;
      }
    }
    rows.push([line]);
  }

  return rows.map((row) =>
    row
      .sort((a, b) => a.left - b.left)
      .map((item) => item.text)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/**
 * Extracts likely currency numbers from a single receipt row, ignoring dates,
 * percentages, phone numbers, and multi-digit codes without decimals.
 */
function extractRowAmounts(line: string): Array<{ value: number; hasDecimal: boolean; index: number }> {
  // Mask out date/time fragments and percentages so day/month/year or 5% aren't misread as prices
  const sanitized = line
    .replace(/\b\d{1,4}[\/.-]\d{1,2}[\/.-]\d{2,4}\b/g, ' ')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?\b/gi, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*%/g, ' ');

  const results: Array<{ value: number; hasDecimal: boolean; index: number }> = [];
  const regex = /(?:(?:₹|rs\.?|inr|\$|€|£)\s*)?(\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/gi;

  let match: RegExpExecArray | null;
  while ((match = regex.exec(sanitized)) !== null) {
    const rawNum = match[1];
    const normalized = rawNum.replace(/,/g, '');
    const hasDecimal = normalized.includes('.');
    const num = parseFloat(normalized);
    if (!Number.isFinite(num) || num <= 0) continue;

    // Skip long unformatted integer IDs / phone numbers / HSN codes (>= 6 integer digits without decimal)
    const intPart = normalized.split('.')[0];
    if (!hasDecimal && intPart.length >= 6) continue;
    // Skip very unlikely single-bill values > 10,00,000
    if (num > 1_000_000) continue;

    // Skip numbers glued to letters like "G20", "B12", or "1L" unless preceded by currency prefix
    const numStart = match.index + match[0].lastIndexOf(rawNum);
    const charBefore = numStart > 0 ? sanitized[numStart - 1] : ' ';
    const fullToken = match[0];
    const hasCurrencyPrefix = /[₹$€£]|rs|inr/i.test(fullToken);
    if (!hasCurrencyPrefix && /[a-zA-Z]/.test(charBefore)) continue;

    const charAfter = sanitized[match.index + fullToken.length] || ' ';
    if (/[a-zA-Z]/.test(charAfter) && !/^(?:\/-|\s|$)/.test(sanitized.slice(match.index + fullToken.length))) {
      continue;
    }

    results.push({ value: Math.round(num * 100) / 100, hasDecimal, index: numStart });
  }

  return results;
}

function pickRightmostPrice(line: string): number | null {
  const amounts = extractRowAmounts(line);
  if (amounts.length === 0) return null;
  // Prefer decimal amounts if both decimals and plain integers appear at the right side
  const last = amounts[amounts.length - 1];
  return last.value;
}

function extractReceiptDate(lines: string[]): string {
  const joined = lines.slice(0, 20).join('\n');

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = joined.match(/\b(20[1-3]\d)[\/-](\d{1,2})[\/-](\d{1,2})\b/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YY
  const dmyMatch = joined.match(/\b(\d{1,2})[\/.-](\d{1,2})[\/.-](20[1-3]\d|\d{2})\b/);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const rawYear = dmyMatch[3];
    const y = rawYear.length === 2 ? 2000 + Number(rawYear) : Number(rawYear);
    if (y >= 2015 && y <= 2035 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // DD MMM YYYY (e.g. 04 Dec 2026)
  const monthNames: Record<string, number> = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  };
  const wordDate = joined.match(/\b(\d{1,2})[\s-]+([a-zA-Z]{3,9})[\s,-]+(20[1-3]\d|\d{2})\b/);
  if (wordDate) {
    const d = Number(wordDate[1]);
    const m = monthNames[wordDate[2].slice(0, 3).toLowerCase()];
    const rawYear = wordDate[3];
    const y = rawYear.length === 2 ? 2000 + Number(rawYear) : Number(rawYear);
    if (m && d >= 1 && d <= 31 && y >= 2015 && y <= 2035) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // MMM DD, YYYY (e.g. Dec 04, 2026)
  const monthFirstDate = joined.match(/\b([a-zA-Z]{3,9})[\s.-]+(\d{1,2}),?[\s-]+(20[1-3]\d|\d{2})\b/);
  if (monthFirstDate) {
    const m = monthNames[monthFirstDate[1].slice(0, 3).toLowerCase()];
    const d = Number(monthFirstDate[2]);
    const rawYear = monthFirstDate[3];
    const y = rawYear.length === 2 ? 2000 + Number(rawYear) : Number(rawYear);
    if (m && d >= 1 && d <= 31 && y >= 2015 && y <= 2035) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  return '';
}

function inferCategory(fullText: string): string {
  const text = fullText.toLowerCase();

  if (
    /\b(restaurant|cafe|coffee|tea|chai|biryani|paneer|masala|pizza|burger|dosa|idli|naan|roti|thali|curry|swiggy|zomato|bakery|kitchen|bistro|dining|dhaba|food|beverage|fssai|starter|dessert|ice\s*cream)\b/.test(
      text
    )
  ) {
    return '🍕 Food';
  }
  if (
    /\b(uber|ola|rapido|metro|irctc|airline|flight|fuel|petrol|diesel|hpcl|bpcl|iocl|parking|toll|cab|taxi|auto|railway|ticket)\b/.test(
      text
    )
  ) {
    return '🚕 Travel';
  }
  if (
    /\b(pharmacy|medical|chemist|apollo|medplus|clinic|hospital|tablet|syrup|capsule|diagnostic|pathology|health|medicine)\b/.test(
      text
    )
  ) {
    return '💊 Health';
  }
  if (
    /\b(mart|supermarket|hypermarket|grocery|dmart|d-mart|reliance|smart|bigbasket|blinkit|zepto|instamart|mall|store|apparel|retail|kirana|bazaar)\b/.test(
      text
    )
  ) {
    return '🛒 Shopping';
  }
  if (
    /\b(cinema|pvr|inox|cinepolis|movie|bookmyshow|multiplex|gaming|bowling|lounge|theatre|theater)\b/.test(
      text
    )
  ) {
    return '🎬 Fun';
  }
  if (
    /\b(rent|electricity|bescom|water\s*bill|broadband|wifi|internet|maintenance|gas\s*bill|pg\s*rent|hostel)\b/.test(
      text
    )
  ) {
    return '🏠 Rent';
  }

  return '📦 Other';
}

function extractMerchantTitle(lines: string[]): string {
  const pureHeaderRegex =
    /^(tax\s*invoice|retail\s*invoice|invoice|receipt|cash\s*memo|bill|order\s*summary|welcome.*)$/i;
  const metaHeaderRegex =
    /\b(gstin|fssai|tin\s*no|cin\s*no|pan\s*no|tel\s*:|phone\s*:|mob\s*:|date\s*:|time\s*:|invoice\s*(?:no|#)|bill\s*(?:no|#)|table\s*(?:no|#)|order\s*(?:no|id|#))\b/i;
  const dateLikeRegex =
    /\b(?:\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2},?\s+\d{2,4})\b/i;

  for (const line of lines.slice(0, 7)) {
    const cleaned = line
      .replace(/[^a-zA-Z0-9&'.,\-\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length < 3 || cleaned.length > 48) continue;
    if (!/[a-zA-Z]{2,}/.test(cleaned)) continue;
    if (pureHeaderRegex.test(cleaned) || metaHeaderRegex.test(cleaned) || dateLikeRegex.test(cleaned)) {
      continue;
    }
    // Skip lines that look mostly like a phone number or address pin code
    if (/\b\d{6,}\b/.test(cleaned)) continue;

    // Convert SCREAMING CAPS merchant titles to Title Case for nicer UI display
    if (cleaned === cleaned.toUpperCase() && cleaned.length > 4) {
      return cleaned
        .toLowerCase()
        .replace(/\b\w/g, (ch) => ch.toUpperCase())
        .slice(0, 42);
    }
    return cleaned.slice(0, 42);
  }

  return 'Scanned Receipt';
}

function cleanItemName(line: string): { name: string; quantity: number } {
  let working = line.trim();

  // Remove trailing currency prices / numbers / qty x rate columns
  working = working
    .replace(/(?:₹|rs\.?|inr|\$|€|£)?\s*\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})?\s*$/i, '')
    .replace(/\s+\d+(?:\.\d{1,2})?\s*$/, '')
    .replace(/\s+\d{1,2}\s*[xX×*]\s*\d+(?:\.\d{1,2})?\s*$/, '')
    .trim();

  let quantity = 1;
  // Leading quantity e.g. "2x Paneer Tikka" or "2 Paneer Tikka"
  const leadQty = working.match(/^(\d{1,2})\s*[xX×*]?\s+([a-zA-Z].+)$/);
  if (leadQty) {
    const parsedQty = Number(leadQty[1]);
    if (parsedQty >= 1 && parsedQty <= 50) {
      quantity = parsedQty;
      working = leadQty[2].trim();
    }
  } else {
    // Trailing quantity token before price had been stripped, e.g. "Paneer Tikka x2"
    const trailQty = working.match(/^(.+?)\s+[xX×*]\s*(\d{1,2})$/);
    if (trailQty) {
      const parsedQty = Number(trailQty[2]);
      if (parsedQty >= 1 && parsedQty <= 50) {
        quantity = parsedQty;
        working = trailQty[1].trim();
      }
    }
  }

  const finalName = working
    .replace(/^[-*•.\d)\s]+/, '')
    .replace(/[-:|]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  return { name: finalName, quantity };
}

/**
 * Pure parser over reconstructed visual receipt lines. Exposed for deterministic tests.
 */
export function parseReceiptLines(lines: string[], fullTextOverride?: string): ScannedReceiptResult {
  const fullText = fullTextOverride || lines.join('\n');
  const title = extractMerchantTitle(lines);
  const date = extractReceiptDate(lines);
  const category = inferCategory(fullText);

  let grandTotal = 0;
  let subtotal = 0;
  let taxAndFees = 0;
  let discount = 0;
  let footerStartIdx = lines.length;

  // Scan bottom-up for Grand Total & Subtotal, and collect tax/discount rows
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (NON_MONETARY_TOTAL_REGEX.test(line)) continue;

    if (GRAND_TOTAL_REGEX.test(line)) {
      let amt = pickRightmostPrice(line);
      if ((!amt || amt <= 0) && i + 1 < lines.length) {
        amt = pickRightmostPrice(lines[i + 1]);
      }
      if (amt && amt > 0) {
        grandTotal = amt;
        footerStartIdx = Math.min(footerStartIdx, i);
      }
      continue;
    }

    if (SUBTOTAL_REGEX.test(line)) {
      const amt = pickRightmostPrice(line);
      if (amt && amt > 0) {
        subtotal = Math.max(subtotal, amt);
        footerStartIdx = Math.min(footerStartIdx, i);
      }
      continue;
    }

    if (TAX_FEE_REGEX.test(line)) {
      const amt = pickRightmostPrice(line);
      if (amt && amt > 0) {
        taxAndFees = Math.round((taxAndFees + amt) * 100) / 100;
        footerStartIdx = Math.min(footerStartIdx, i);
      }
      continue;
    }

    if (DISCOUNT_REGEX.test(line)) {
      const amt = pickRightmostPrice(line);
      if (amt && amt > 0) {
        discount = Math.round((discount + amt) * 100) / 100;
        footerStartIdx = Math.min(footerStartIdx, i);
      }
      continue;
    }

    if (GENERIC_TOTAL_REGEX.test(line) && !SUBTOTAL_REGEX.test(line)) {
      let amt = pickRightmostPrice(line);
      if ((!amt || amt <= 0) && i + 1 < lines.length) {
        amt = pickRightmostPrice(lines[i + 1]);
      }
      if (amt && amt > 0) {
        // Generic "Total" near bottom usually supersedes earlier totals
        grandTotal = amt;
        footerStartIdx = Math.min(footerStartIdx, i);
      }
    }
  }

  // Extract candidate line items above footer section
  const items: ScannedReceiptItem[] = [];
  const itemScanLimit = footerStartIdx < lines.length ? footerStartIdx : lines.length;

  for (let i = 0; i < itemScanLimit; i++) {
    const line = lines[i];
    if (
      NON_MONETARY_TOTAL_REGEX.test(line) ||
      GRAND_TOTAL_REGEX.test(line) ||
      SUBTOTAL_REGEX.test(line) ||
      TAX_FEE_REGEX.test(line) ||
      DISCOUNT_REGEX.test(line) ||
      FOOTER_OR_NOISE_REGEX.test(line)
    ) {
      continue;
    }

    const amounts = extractRowAmounts(line);
    if (amounts.length === 0) continue;

    // Require at least one decimal price OR explicit currency marker OR multiple tokens with rightmost price
    const rightmost = amounts[amounts.length - 1];
    if (!rightmost.hasDecimal && !/[₹$€£]|rs\.?|inr/i.test(line) && line.split(/\s+/).length < 2) {
      continue;
    }

    const { name, quantity } = cleanItemName(line);
    if (name.length < 2 || !/[a-zA-Z]{2,}/.test(name)) continue;
    if (/^(date|time|bill|invoice|order|qty|item|items|rate|amt|amount|price)$/i.test(name)) {
      continue;
    }

    // Avoid mistaking merchant address / GST / phone line near top as an item
    if (i <= 2 && !rightmost.hasDecimal && amounts.length === 1) continue;

    items.push({
      name: name.slice(0, 48),
      price: rightmost.value,
      quantity,
    });
  }

  // Resolve total if no explicit Total line was matched
  const itemsSum = items.reduce((sum, it) => sum + it.price, 0);
  if (grandTotal <= 0) {
    if (subtotal > 0) {
      grandTotal = Math.max(0, Math.round((subtotal + taxAndFees - discount) * 100) / 100);
    } else if (itemsSum > 0) {
      grandTotal = Math.max(0, Math.round((itemsSum + taxAndFees - discount) * 100) / 100);
    } else {
      // Fallback: pick largest decimal amount (or largest amount) in lower half of receipt
      const lowerHalf = lines.slice(Math.floor(lines.length / 3));
      const allAmounts = lowerHalf.flatMap((l) => extractRowAmounts(l));
      const decimalAmounts = allAmounts.filter((a) => a.hasDecimal).map((a) => a.value);
      const pool = decimalAmounts.length > 0 ? decimalAmounts : allAmounts.map((a) => a.value);
      if (pool.length > 0) {
        grandTotal = Math.max(...pool);
      }
    }
  }

  // Filter out bogus item matches larger than pre-discount bill total (when grandTotal is known)
  const filteredItems =
    grandTotal > 0
      ? items.filter((it) => it.price <= grandTotal + discount + 0.01)
      : items;

  const summaryParts: string[] = [];
  if (filteredItems.length > 0) {
    summaryParts.push(`${filteredItems.length} item${filteredItems.length > 1 ? 's' : ''} scanned`);
  }
  if (taxAndFees > 0) {
    summaryParts.push(`Tax/Fees: ₹${taxAndFees.toFixed(2)}`);
  }
  if (discount > 0) {
    summaryParts.push(`Discount: ₹${discount.toFixed(2)}`);
  }

  const resolvedTotal = Math.round(grandTotal * 100) / 100;
  const candidatePool: number[] = [];
  const pushCandidate = (val: number) => {
    const rounded = Math.round(val * 100) / 100;
    if (rounded <= 0) return;
    if (!candidatePool.some((c) => Math.abs(c - rounded) < 0.01)) {
      candidatePool.push(rounded);
    }
  };
  if (resolvedTotal > 0) pushCandidate(resolvedTotal);
  if (subtotal > 0) pushCandidate(subtotal);

  const lowerRows = lines
    .slice(Math.floor(lines.length / 2))
    .filter((l) => !TAX_FEE_REGEX.test(l) && !DISCOUNT_REGEX.test(l));
  const lowerDecimals = lowerRows
    .flatMap((l) => extractRowAmounts(l))
    .filter((a) => a.hasDecimal)
    .map((a) => a.value)
    .sort((a, b) => b - a);
  for (const val of lowerDecimals) {
    if (candidatePool.length >= 4) break;
    pushCandidate(val);
  }

  return {
    title,
    total: resolvedTotal,
    candidateAmounts: candidatePool,
    date: date || undefined,
    category,
    notes: summaryParts.join(' • ') || 'Scanned on device',
    items: filteredItems,
    taxAndFees,
    discount,
    rawText: fullText,
  };
}

/**
 * Runs 100% free on-device Google ML Kit OCR on a local receipt image URI
 * and extracts merchant title, total, date, category, taxes, and line items.
 */
export const scanReceiptImageOnDevice = async (
  localUri: string
): Promise<ScannedReceiptResult> => {
  if (!localUri) {
    throw new Error('Missing local receipt image URI');
  }

  const normalizedUri = localUri.startsWith('file://') || localUri.startsWith('content://')
    ? localUri
    : `file://${localUri}`;

  const ocrResult = await TextRecognition.recognize(normalizedUri);
  const lines = buildVisualLines(ocrResult);

  if (lines.length === 0) {
    throw new Error('No readable text found on this receipt image. Try a clearer photo.');
  }

  return parseReceiptLines(lines, ocrResult.text);
};
