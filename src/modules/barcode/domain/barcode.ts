/**
 * Barcodes – the server copy of the app's shared/domain/barcode.ts (keep them in step).
 *
 *  - Labels are Code 128: every USB, Bluetooth and phone scanner reads it, and it holds letters.
 *  - A product's barcode is `barcode`, else its `code`. New in-house barcodes are EAN-13 numbers
 *    in the 20–29 range, which GS1 keeps for internal use – they never clash with a maker's code.
 *  - A CARTON label is "CODE*24": one scan counts the whole carton.
 *  - Bills (SB-1042), delivery challans (DL-58) and factory orders (FO-12) print their number as a
 *    barcode too, so the returns desk scans the challan to find the bill.
 *
 * Pure functions: unit-tested in barcode.spec.ts.
 */

/** EAN-13 check digit for 12 digits. */
export function ean13Check(d12: string): string {
  const s = d12.split('').reduce((a, c, i) => a + Number(c) * (i % 2 ? 3 : 1), 0);
  return String((10 - (s % 10)) % 10);
}

export const isValidEan13 = (code: string): boolean => /^\d{13}$/.test(code) && ean13Check(code.slice(0, 12)) === code[12];

/** The in-house EAN-13 for sequence number n: "20" + 10 digits + check digit. */
export function internalBarcode(n: number): string {
  if (!Number.isSafeInteger(n) || n < 1 || n > 9_999_999_999) throw new RangeError('Barcode sequence out of range');
  const body = '20' + String(n).padStart(10, '0');
  return body + ean13Check(body);
}

/** Normalised form used for matching: no spaces, lower-case. */
export const scanKey = (text: string): string => text.replace(/\s+/g, '').toLowerCase();

export interface ParsedScan {
  /** What to look up (normalised). */
  key: string;
  /** Exactly what was on the label before "*", trimmed. */
  code: string;
  qty: number;
  carton: boolean;
}

/** "CODE" = one unit; "CODE*24" = a carton of 24. Returns null for an empty or broken scan. */
export function parseScan(text: string): ParsedScan | null {
  const raw = text.trim();
  if (!raw || raw.length > 128) return null;
  const parts = raw.split('*');
  if (parts.length > 2) return null;
  const code = parts[0].trim();
  if (!code) return null;
  if (parts.length === 1) return { key: scanKey(code), code, qty: 1, carton: false };
  const n = Number(parts[1].trim());
  if (!Number.isFinite(n) || n <= 0 || n > 1_000_000) return null;
  return { key: scanKey(code), code, qty: Math.round(n * 1000) / 1000, carton: true };
}

/** Text printed on a carton label. */
export const cartonLabel = (code: string, perCarton: number): string => `${code.trim()}*${perCarton}`;

/** Document numbers people scan at the desks: bill prefix + number, DL-, CL-, RT-, FO-. */
export const DOCUMENT_NO = /^[A-Z]{1,12}-?\d{1,9}$/i;
