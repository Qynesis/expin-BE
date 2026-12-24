/**
 * Bill totals and the dealer ledger – the app's calc/dealers.ts, in Decimal. Pure.
 *
 *   line     = qty × price − line discount       (free lines: price 0, discount 0 → 0)
 *   base     = Σ line − bill discount
 *   net      = base ÷ (1 + Σ inclusive rates)   (= base when no tax is inclusive)
 *   each tax = net × rate, rounded to the paisa
 *   total    = base + exclusive taxes           (what the dealer pays: dues, cashbook, courier COD)
 *   revenue  = base − inclusive taxes           (sales, P&L, commission)
 */
import { d, round2, type Dec, type DecInput } from '../../../common/money.js';

export interface BillLine { qty: DecInput; price: DecInput; discount?: DecInput | null }
export interface BillTax { name: string; kind: string; rate: DecInput; inclusive: boolean; rateId?: string | null }

/** What one line comes to: quantity × price, less the line's own discount (calc/dealers.ts lineAmount). */
export const lineAmount = (l: BillLine): Dec => d(l.qty).times(d(l.price)).minus(d(l.discount ?? 0));
export const subtotal = (lines: readonly BillLine[]): Dec => lines.reduce((a, l) => a.plus(lineAmount(l)), d(0));

export function taxLines(lines: readonly BillLine[], discount: DecInput, taxes: readonly BillTax[]) {
  if (!taxes.length) return [] as (BillTax & { amount: Dec })[];
  const base = subtotal(lines).minus(d(discount));
  const inc = taxes.filter((t) => t.inclusive).reduce((a, t) => a.plus(d(t.rate)), d(0));
  const net = inc.greaterThan(0) ? base.dividedBy(d(1).plus(inc.dividedBy(100))) : base;
  return taxes.map((t) => ({ ...t, amount: round2(net.times(d(t.rate)).dividedBy(100)) }));
}

export function billTotals(lines: readonly BillLine[], discount: DecInput, taxes: readonly BillTax[]) {
  const sub = subtotal(lines);
  const base = sub.minus(d(discount));
  const tl = taxLines(lines, discount, taxes);
  const incl = tl.filter((t) => t.inclusive).reduce((a, t) => a.plus(t.amount), d(0));
  const excl = tl.filter((t) => !t.inclusive).reduce((a, t) => a.plus(t.amount), d(0));
  return { subtotal: round2(sub), taxes: tl, tax: round2(incl.plus(excl)), total: round2(base.plus(excl)), net: round2(base.minus(incl)) };
}

// ------------------------------------------------------------------ dealer ledger (docs 04 §4.6)
export interface LedgerInvoice { id: string; no: string; date: string; terms: string; total: DecInput; received: DecInput; createdAt: Date }
export interface LedgerCredit { id: string; date: string; invoiceId: string | null; amount: DecInput; label: string; createdAt: Date; method: string }
export interface Debt { id: string; label: string; date: string | null; dueDate: string | null; total: Dec; out: Dec }

const addDaysISO = (day: string, n: number) => {
  const dt = new Date(`${day}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
};
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5);
const byDate = <T extends { date: string; createdAt: Date }>(a: T, b: T) => (a.date === b.date ? a.createdAt.getTime() - b.createdAt.getTime() : a.date < b.date ? -1 : 1);

/**
 * Debts: opening due + each final bill (total − received). Credits – collections, return credits and
 * closed-remainder credits – pay their chosen bill first, then the oldest; any rest makes the last
 * debt negative (an advance from the dealer).
 */
export function dealerLedger(dealer: { opening: DecInput; days: number }, invoices: readonly LedgerInvoice[], credits: readonly LedgerCredit[], today: string) {
  const debts: Debt[] = [];
  if (d(dealer.opening).greaterThan(0)) debts.push({ id: 'opening', label: 'Opening due', date: null, dueDate: null, total: d(dealer.opening), out: d(dealer.opening) });
  for (const inv of [...invoices].sort(byDate)) {
    const total = d(inv.total);
    debts.push({ id: inv.id, label: inv.no, date: inv.date, total, out: total.minus(d(inv.received)), dueDate: inv.terms === 'credit' ? addDaysISO(inv.date, dealer.days || 0) : inv.date });
  }
  const sorted = [...credits].sort(byDate);
  for (const c of sorted) {
    let amt = d(c.amount);
    const target = c.invoiceId ? debts.find((x) => x.id === c.invoiceId) : undefined;
    if (target) {
      const take = Dmin(amt, Dmax(target.out, d(0)));
      target.out = target.out.minus(take);
      amt = amt.minus(take);
    }
    for (const x of debts) {
      if (!amt.greaterThan(0)) break;
      const take = Dmin(amt, Dmax(x.out, d(0)));
      x.out = x.out.minus(take);
      amt = amt.minus(take);
    }
    if (amt.greaterThan(0) && debts.length) debts[debts.length - 1].out = debts[debts.length - 1].out.minus(amt);
  }
  const due = debts.reduce((a, x) => a.plus(x.out), d(0));
  const open = debts.filter((x) => x.out.greaterThan(0));
  const oldest = open.find((x) => x.dueDate);
  const days = oldest?.dueDate ? daysBetween(today, oldest.dueDate) : null;
  let statusText = 'Settled';
  if (due.greaterThan(0)) {
    if (days === null) statusText = 'Opening due';
    else if (days < 0) statusText = `${-days} day${days === -1 ? '' : 's'} overdue`;
    else if (days === 0) statusText = 'Due today';
    else statusText = `Due in ${days} day${days === 1 ? '' : 's'}`;
  }
  return { debts, open, due, days, overdue: due.greaterThan(0) && days !== null && days < 0, statusText };
}

const Dmin = (a: Dec, b: Dec) => (a.lessThan(b) ? a : b);
const Dmax = (a: Dec, b: Dec) => (a.greaterThan(b) ? a : b);
