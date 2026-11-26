import { describe, expect, it } from 'vitest';
import { costAfterLot, orderCalc, productionCost } from './factory-calc.js';

describe('orderCalc (foCalc)', () => {
  const base = { qty: 100, rate: 50, receipts: [], bills: [], payments: [], materials: [], settlements: [] };

  it('a new order', () => {
    const c = orderCalc(base);
    expect(c.status).toBe('Ordered');
    expect(c.pending.toNumber()).toBe(100);
    expect(c.unbilled.toNumber()).toBe(5000);
    expect(c.balanceText).toBe('Nothing billed yet');
  });

  it('partly received, billed and paid', () => {
    const c = orderCalc({ ...base, receipts: [{ qty: 40 }], bills: [{ amount: 2000 }], payments: [{ amount: 2500 }] });
    expect(c.status).toBe('Partly received');
    expect(c.pct).toBe(40);
    expect(c.balance.toNumber()).toBe(500);
    expect(c.balanceText).toBe('Factory owes us');
    expect(c.unbilled.toNumber()).toBe(3000);
  });

  it('materials at the factory: used in proportion, minus returned and wasted', () => {
    const c = orderCalc({
      ...base,
      receipts: [{ qty: 50 }],
      materials: [{ productId: 'm', given: 30 }],
      settlements: [{ productId: 'm', qty: 5, kind: 'returned' }, { productId: 'm', qty: 2, kind: 'wasted' }],
    });
    const m = c.materials[0];
    expect(m.used.toNumber()).toBe(15);
    expect(m.left.toNumber()).toBe(8);
  });
});

describe('costs', () => {
  it('freight in cost: moving average with the old stock', () => {
    // 10 in stock at 40; 20 more at rate 50 + 100 freight (5 per unit) → (400 + 1100) / 30 = 50
    expect(costAfterLot(10, 40, 20, 50, 100).toNumber()).toBe(50);
  });
  it('negative stock counts as zero', () => {
    expect(costAfterLot(-5, 40, 10, 30, 0).toNumber()).toBe(30);
  });
  it('workshop production', () => {
    expect(productionCost([{ qty: 4, cost: 25 }, { qty: 2, cost: 10.5 }], 19, 10).toNumber()).toBe(14);
  });
});
