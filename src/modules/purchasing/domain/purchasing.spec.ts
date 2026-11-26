import { describe, expect, it } from 'vitest';
import { allocateSiteStock } from './site-stock.js';
import { supplierLedger } from './supplier-ledger.js';

const P = (id: string, qty: number, rate: number, extra: Partial<{ tax: number; date: string; terms: string }> = {}) => ({
  id, billNo: id, date: extra.date ?? '2026-11-01', qty, rate, tax: extra.tax ?? null, terms: extra.terms ?? 'credit', item: 'Soap',
});

describe('supplierLedger', () => {
  it('owes opening + qty × rate + VAT', () => {
    const l = supplierLedger(500, 30, [P('a', 10, 100, { tax: 75 })], []);
    expect(l.purchased.toNumber()).toBe(1575);
    expect(l.due.toNumber()).toBe(1575);
    expect(l.bills[0].dueOn).toBe('2026-12-01');
  });

  it('a payment settles its bill first, then the oldest', () => {
    const l = supplierLedger(0, 0, [P('a', 1, 100), P('b', 1, 200)], [{ id: 'p', purchaseId: 'b', amount: 250 }]);
    const byId = Object.fromEntries(l.bills.map((b) => [b.id, b]));
    expect(byId.b.paid.toNumber()).toBe(200);
    expect(byId.a.paid.toNumber()).toBe(50);
    expect(l.due.toNumber()).toBe(50);
  });

  it('overpaying leaves an advance on the last bill', () => {
    const l = supplierLedger(0, 0, [P('a', 1, 100)], [{ id: 'p', purchaseId: null, amount: 130 }]);
    expect(l.due.toNumber()).toBe(-30);
  });

  it('cash bills are due on their date', () => {
    expect(supplierLedger(0, 45, [P('a', 1, 1, { terms: 'cash' })], []).bills[0].dueOn).toBe('2026-11-01');
  });
});

describe('allocateSiteStock', () => {
  it('main = total − other sites', () => {
    const m = allocateSiteStock(100, 'main', [{ siteId: 'b', qty: 30 }]);
    expect(m.get('main')!.toNumber()).toBe(70);
    expect(m.get('b')!.toNumber()).toBe(30);
  });

  it('a shortfall at main is taken from other sites in order', () => {
    const m = allocateSiteStock(20, 'main', [{ siteId: 'b', qty: 15 }, { siteId: 'c', qty: 10 }]);
    // 20 − 25 = −5 at main → take 5 from b
    expect(m.get('main')!.toNumber()).toBe(0);
    expect(m.get('b')!.toNumber()).toBe(10);
    expect(m.get('c')!.toNumber()).toBe(10);
    const sum = [...m.values()].reduce((a, b) => a + b.toNumber(), 0);
    expect(sum).toBe(20);
  });

  it('the main site may go negative once the others are empty', () => {
    const m = allocateSiteStock(-3, 'main', [{ siteId: 'b', qty: 2 }]);
    expect(m.get('b')!.toNumber()).toBe(0);
    expect(m.get('main')!.toNumber()).toBe(-3);
  });
});
