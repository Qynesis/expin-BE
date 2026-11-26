/**
 * What we owe a supplier (docs 04 §4.8, the app's calc/suppliers.ts supplierLedger):
 *   bills    = opening (if > 0) + each purchase: qty × rate + VAT
 *   payments settle the chosen bill first, then the oldest; anything left over goes on the last bill
 *   due      = Σ bills − Σ payments
 * Pure: no database. Amounts are Decimal; the caller loads the rows in date order.
 */
import type { Dec, DecInput } from '../../../common/money.js';
import { d, round2 } from '../../../common/money.js';

export interface LedgerPurchase {
  id: string;
  billNo: string;
  date: string;
  qty: DecInput;
  rate: DecInput;
  tax: DecInput | null;
  terms: string;
  days?: number;
  item: string;
}
export interface LedgerPayment {
  id: string;
  purchaseId: string | null;
  amount: DecInput;
}
export interface LedgerBill {
  id: string;
  billNo: string;
  date: string | null;
  dueOn: string | null;
  item: string;
  terms: string;
  amount: Dec;
  paid: Dec;
  due: Dec;
}

const addDaysISO = (day: string, n: number) => {
  const dt = new Date(`${day}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
};

export function supplierLedger(opening: DecInput, creditDays: number, purchases: readonly LedgerPurchase[], payments: readonly LedgerPayment[]) {
  const bills: LedgerBill[] = [];
  if (d(opening).greaterThan(0)) {
    bills.push({ id: 'opening', billNo: 'Opening', date: null, dueOn: null, item: 'Opening balance', terms: 'credit', amount: d(opening), paid: d(0), due: d(0) });
  }
  for (const p of purchases) {
    const amount = round2(d(p.qty).times(d(p.rate)).plus(d(p.tax)));
    const dueOn = p.terms === 'cash' ? p.date : addDaysISO(p.date, creditDays);
    bills.push({ id: p.id, billNo: p.billNo, date: p.date, dueOn, item: p.item, terms: p.terms, amount, paid: d(0), due: d(0) });
  }
  for (const pay of payments) {
    let left = d(pay.amount);
    const target = pay.purchaseId ? bills.find((b) => b.id === pay.purchaseId) : undefined;
    if (target) {
      const take = Dmin(left, target.amount.minus(target.paid));
      if (take.greaterThan(0)) {
        target.paid = target.paid.plus(take);
        left = left.minus(take);
      }
    }
    for (const b of bills) {
      if (!left.greaterThan(0)) break;
      const take = Dmin(left, b.amount.minus(b.paid));
      if (take.greaterThan(0)) {
        b.paid = b.paid.plus(take);
        left = left.minus(take);
      }
    }
    if (left.greaterThan(0) && bills.length) bills[bills.length - 1].paid = bills[bills.length - 1].paid.plus(left);
  }
  for (const b of bills) b.due = b.amount.minus(b.paid);
  const purchased = bills.reduce((a, b) => a.plus(b.amount), d(0));
  const paid = bills.reduce((a, b) => a.plus(b.paid), d(0));
  return { bills: [...bills].reverse(), purchased, paid, due: purchased.minus(paid) };
}

const Dmin = (a: Dec, b: Dec): Dec => (a.lessThan(b) ? a : b);
