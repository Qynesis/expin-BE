/**
 * Regular expenses – the server copy of the app's shared/domain/calc/expenses.ts (keep in step).
 * Pure: plain numbers in, plain numbers out, so the result is exactly what the app shows.
 * Unit-tested in expense-calc.spec.ts.
 *
 * An account (rent, electricity, a guard's wage) charges `amount` for every period from `start`
 * to `end` (or today). A bill entered for a period replaces the automatic charge; 'variable'
 * accounts are charged only by bills. Payments go against the account in any number of parts,
 * early or late.
 *
 *   balance = charges + adjustments − payments      > 0 due (বকেয়া)   < 0 paid ahead (অগ্রিম)
 */
import { addDays, addMonths, type ISODate } from '../../../common/dates.js';

export type ExpenseFrequency = 'daily' | 'weekly' | 'monthly' | 'yearly' | 'variable';
export const EXPENSE_HEADS = ['Transport', 'Office', 'Employee', 'Other'] as const;

export interface AccountInput {
  start: ISODate;
  end: ISODate | null;
  frequency: ExpenseFrequency;
  amount: number;
}

export interface EntryInput {
  id: string;
  date: ISODate;
  kind: 'bill' | 'payment' | 'adjustment';
  period: string | null;
  amount: number;
  note: string;
  /** Order within a day. */
  at: number;
}

export interface Charge {
  date: ISODate;
  /** 'YYYY-MM', 'YYYY' or a date. */
  period: string;
  label: string;
  amount: number;
  source: 'auto' | 'bill';
  entryId?: string;
}

export interface AccountCalc {
  charges: Charge[];
  charged: number;
  paid: number;
  adjusted: number;
  balance: number;
  status: 'due' | 'advance' | 'settled';
  current: Charge | null;
  lastPaymentId: string | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const sum = <T>(list: readonly T[], f: (x: T) => number) => round2(list.reduce((s, x) => s + f(x), 0));

/** The periods an account has run through by `upTo` (capped so a typo in a date can't loop for ever). */
export function periods(a: AccountInput, upTo: ISODate): { period: string; date: ISODate; label: string }[] {
  const end = a.end && a.end < upTo ? a.end : upTo;
  const out: { period: string; date: ISODate; label: string }[] = [];
  if (a.start > end || a.frequency === 'variable') return out;
  if (a.frequency === 'monthly') {
    for (let m = a.start.slice(0, 7); m <= end.slice(0, 7) && out.length < 600; m = addMonths(m, 1)) {
      out.push({ period: m, date: m === a.start.slice(0, 7) ? a.start : `${m}-01`, label: m });
    }
  } else if (a.frequency === 'yearly') {
    for (let y = Number(a.start.slice(0, 4)); y <= Number(end.slice(0, 4)) && out.length < 100; y++) {
      const date = y === Number(a.start.slice(0, 4)) ? a.start : `${y}${a.start.slice(4)}`;
      // 29 Feb start: later years fall on 1 Mar rather than an invalid date
      out.push({ period: String(y), date: isRealDate(date) ? date : `${y}-03-01`, label: String(y) });
    }
  } else {
    const step = a.frequency === 'weekly' ? 7 : 1;
    for (let dd = a.start; dd <= end && out.length < 1100; dd = addDays(dd, step)) {
      out.push({ period: dd, date: dd, label: step === 7 ? `Week of ${dd}` : dd });
    }
  }
  return out;
}

const isRealDate = (s: string) => {
  const t = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().startsWith(s);
};

export function accountCalc(account: AccountInput, allEntries: EntryInput[], upTo: ISODate): AccountCalc {
  const entries = allEntries.filter((e) => e.date <= upTo);
  const bills = entries.filter((e) => e.kind === 'bill');
  const billed = new Set(bills.map((b) => b.period).filter(Boolean));
  const auto: Charge[] =
    account.amount > 0
      ? periods(account, upTo)
          .filter((p) => !billed.has(p.period))
          .map((p) => ({ ...p, amount: account.amount, source: 'auto' as const }))
      : [];
  const manual: Charge[] = bills.map((b) => ({
    date: b.date,
    period: b.period || b.date,
    label: b.note || b.period || b.date,
    amount: b.amount,
    source: 'bill' as const,
    entryId: b.id,
  }));
  const charges = [...auto, ...manual].sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
  const payments = entries
    .filter((e) => e.kind === 'payment')
    .sort((x, y) => (x.date === y.date ? y.at - x.at : x.date < y.date ? 1 : -1));
  const charged = sum(charges, (c) => c.amount);
  const paid = sum(payments, (p) => p.amount);
  const adjusted = sum(entries.filter((e) => e.kind === 'adjustment'), (e) => e.amount);
  const balance = round2(charged + adjusted - paid);
  return {
    charges,
    charged,
    paid,
    adjusted,
    balance,
    status: balance > 0.5 ? 'due' : balance < -0.5 ? 'advance' : 'settled',
    current: charges.filter((c) => c.date <= upTo).pop() ?? null,
    lastPaymentId: payments[0]?.id ?? null,
  };
}
