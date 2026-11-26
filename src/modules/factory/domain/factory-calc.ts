/**
 * A factory order's figures – the app's calc/factory.ts foCalc, in Decimal. Pure.
 *
 *   received  Σ lots      pending = max(qty − received, 0)
 *   billed    Σ bills     paid = Σ payments     balance = paid − billed (+ factory owes us, − we owe)
 *   unbilled  max(qty × rate − billed, 0)
 *   materials (type 1)    used = round(given × min(received, qty) ÷ qty); left = given − used − returned − wasted
 */
import { d, type Dec, type DecInput } from '../../../common/money.js';

export interface OrderFacts {
  qty: DecInput;
  rate: DecInput;
  receipts: { qty: DecInput; freight?: DecInput | null; freightInCost?: boolean | null }[];
  bills: { amount: DecInput }[];
  payments: { amount: DecInput }[];
  materials: { productId: string; given: DecInput }[];
  settlements: { productId: string; qty: DecInput; kind: 'returned' | 'wasted' }[];
  firstQty?: DecInput;
}

const sum = <T>(xs: readonly T[], f: (x: T) => DecInput | null | undefined) => xs.reduce<Dec>((a, x) => a.plus(d(f(x))), d(0));
const max0 = (x: Dec) => (x.isNegative() ? d(0) : x);

export function orderCalc(o: OrderFacts) {
  const qty = d(o.qty);
  const received = sum(o.receipts, (r) => r.qty);
  const pending = max0(qty.minus(received));
  const billed = sum(o.bills, (b) => b.amount);
  const paid = sum(o.payments, (p) => p.amount);
  const balance = paid.minus(billed);
  const materials = o.materials.map((m) => {
    const given = d(m.given);
    // used up in proportion to the finished goods received (rounded to whole units, as the app does)
    const used = qty.greaterThan(0) ? given.times(received.lessThan(qty) ? received : qty).dividedBy(qty).toDecimalPlaces(0, 4) : d(0);
    const mine = o.settlements.filter((s) => s.productId === m.productId);
    const returned = sum(mine.filter((s) => s.kind === 'returned'), (s) => s.qty);
    const wasted = sum(mine.filter((s) => s.kind === 'wasted'), (s) => s.qty);
    return { productId: m.productId, given, used, returned, wasted, left: max0(given.minus(used).minus(returned).minus(wasted)) };
  });
  const status = received.lessThanOrEqualTo(0) ? 'Ordered' : pending.greaterThan(0) ? 'Partly received' : 'Received in full';
  return {
    received, pending, billed, paid, balance,
    balanceText: balance.greaterThan(0) ? 'Factory owes us' : balance.isNegative() ? 'We owe' : billed.isZero() ? 'Nothing billed yet' : 'Settled',
    status: status as 'Ordered' | 'Partly received' | 'Received in full',
    unbilled: max0(qty.times(d(o.rate)).minus(billed)),
    pct: qty.greaterThan(0) ? Math.min(100, Math.round(received.dividedBy(qty).times(100).toNumber())) : 0,
    materials,
    freight: sum(o.receipts, (r) => r.freight ?? 0),
    freightInCost: sum(o.receipts.filter((r) => r.freightInCost), (r) => r.freight ?? 0),
    firstQty: d(o.firstQty ?? o.qty),
  };
}

/** Cost per unit after a factory lot whose freight is part of the cost (docs 04 §4.2): moving average. */
export function costAfterLot(stock: DecInput, cost: DecInput, qty: DecInput, orderRate: DecInput, freight: DecInput): Dec {
  const before = max0(d(stock));
  const q = d(qty);
  const unit = d(orderRate).plus(d(freight).dividedBy(q));
  return before.times(d(cost)).plus(q.times(unit)).dividedBy(before.plus(q)).toDecimalPlaces(2, 4);
}

/** Workshop production cost per unit: (Σ materials × their cost + extra) ÷ qty made. */
export function productionCost(materials: { qty: DecInput; cost: DecInput }[], extraCost: DecInput, qty: DecInput): Dec {
  return sum(materials, (m) => d(m.qty).times(d(m.cost))).plus(d(extraCost)).dividedBy(d(qty)).toDecimalPlaces(2, 4);
}
