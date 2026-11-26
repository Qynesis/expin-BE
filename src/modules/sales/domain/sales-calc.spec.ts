import { describe, expect, it } from 'vitest';
import { billTotals, dealerLedger } from './sales-calc.js';

describe('billTotals (same numbers as the app: invTotal / invNet / invTaxLines)', () => {
  it('no tax: total = net = subtotal − discount', () => {
    const t = billTotals([{ qty: 3, price: 100 }, { qty: 1, price: 50.5 }], 10, []);
    expect(t.subtotal.toNumber()).toBe(350.5);
    expect(t.total.toNumber()).toBe(340.5);
    expect(t.net.toNumber()).toBe(340.5);
  });

  it('exclusive VAT is added on top', () => {
    const t = billTotals([{ qty: 10, price: 100 }], 0, [{ name: 'VAT', kind: 'vat', rate: 15, inclusive: false }]);
    expect(t.tax.toNumber()).toBe(150);
    expect(t.total.toNumber()).toBe(1150);
    expect(t.net.toNumber()).toBe(1000);
  });

  it('inclusive VAT is taken out of the price', () => {
    const t = billTotals([{ qty: 1, price: 115 }], 0, [{ name: 'VAT', kind: 'vat', rate: 15, inclusive: true }]);
    expect(t.tax.toNumber()).toBe(15);
    expect(t.total.toNumber()).toBe(115);
    expect(t.net.toNumber()).toBe(100);
  });

  it('mixed: inclusive VAT and exclusive SD on the net', () => {
    const t = billTotals([{ qty: 1, price: 230 }], 0, [
      { name: 'VAT', kind: 'vat', rate: 15, inclusive: true },
      { name: 'SD', kind: 'sd', rate: 10, inclusive: false },
    ]);
    // net = 230 / 1.15 = 200; VAT 30 (inside), SD 20 (on top)
    expect(t.taxes.map((x) => x.amount.toNumber())).toEqual([30, 20]);
    expect(t.total.toNumber()).toBe(250);
    expect(t.net.toNumber()).toBe(200);
  });
});

describe('dealerLedger', () => {
  const at = (s: string) => new Date(`${s}T10:00:00Z`);
  const inv = (id: string, date: string, total: number, received = 0, terms = 'credit') => ({ id, no: id, date, terms, total, received, createdAt: at(date) });
  const col = (id: string, date: string, amount: number, invoiceId: string | null = null) => ({ id, date, amount, invoiceId, label: 'Collection', method: 'Cash', createdAt: at(date) });

  it('collections pay the chosen bill first, then the oldest', () => {
    const l = dealerLedger({ opening: 100, days: 30 }, [inv('A', '2026-10-01', 500), inv('B', '2026-10-05', 300)], [col('c', '2026-10-10', 350, 'B')], '2026-11-20');
    const out = Object.fromEntries(l.debts.map((x) => [x.id, x.out.toNumber()]));
    expect(out).toEqual({ opening: 50, A: 500, B: 0 });
    expect(l.due.toNumber()).toBe(550);
  });

  it('overdue days from the oldest open bill', () => {
    const l = dealerLedger({ opening: 0, days: 10 }, [inv('A', '2026-11-01', 100)], [], '2026-11-20');
    expect(l.days).toBe(-9);
    expect(l.overdue).toBe(true);
    expect(l.statusText).toBe('9 days overdue');
  });

  it('cash received on the bill and an advance', () => {
    const l = dealerLedger({ opening: 0, days: 0 }, [inv('A', '2026-11-01', 100, 40, 'cod')], [col('c', '2026-11-02', 100)], '2026-11-02');
    expect(l.due.toNumber()).toBe(-40);
    expect(l.statusText).toBe('Settled');
  });
});
