import { ExpenseAccountSchema, ExpenseEntrySchema, ExpenseListQuery, RangeQuery } from './expenses.dto.js';

describe('expense request rules', () => {
  it('a date range cannot end before it starts', () => {
    expect(RangeQuery.safeParse({ from: '2026-11-30', to: '2026-11-01' }).success).toBe(false);
    expect(RangeQuery.safeParse({ from: '2026-11-01', to: '2026-11-30' }).success).toBe(true);
    expect(ExpenseListQuery.safeParse({ from: '2026-12-01', to: '2026-11-01' }).success).toBe(false);
  });

  it('a regular account needs an amount unless bills vary', () => {
    const base = { name: 'Warehouse rent', head: 'Office', start: '2026-01-01', note: '' };
    expect(ExpenseAccountSchema.safeParse({ ...base, frequency: 'monthly', amount: 0 }).success).toBe(false);
    expect(ExpenseAccountSchema.safeParse({ ...base, frequency: 'variable', amount: 0 }).success).toBe(true);
    expect(ExpenseAccountSchema.safeParse({ ...base, frequency: 'monthly', amount: 20000, end: '2025-12-31' }).success).toBe(false);
  });

  it('entries: payments say how, corrections say why, bills say which period', () => {
    const base = { accountId: '5b1f3c1e-0000-4000-8000-000000000001', date: '2026-11-01', note: '' };
    expect(ExpenseEntrySchema.safeParse({ ...base, kind: 'payment', amount: 500 }).success).toBe(false);
    expect(ExpenseEntrySchema.safeParse({ ...base, kind: 'payment', amount: 500, method: 'Cash' }).success).toBe(true);
    expect(ExpenseEntrySchema.safeParse({ ...base, kind: 'adjustment', amount: -200 }).success).toBe(false);
    expect(ExpenseEntrySchema.safeParse({ ...base, kind: 'adjustment', amount: -200, note: 'discount' }).success).toBe(true);
    expect(ExpenseEntrySchema.safeParse({ ...base, kind: 'bill', amount: 900 }).success).toBe(false);
    expect(ExpenseEntrySchema.safeParse({ ...base, kind: 'bill', amount: 900, period: '2026-11' }).success).toBe(true);
    expect(ExpenseEntrySchema.safeParse({ ...base, kind: 'payment', amount: 10.123, method: 'Cash' }).success).toBe(false);
  });
});
