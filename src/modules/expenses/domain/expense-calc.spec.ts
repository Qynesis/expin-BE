import { accountCalc, periods, type AccountInput, type EntryInput } from './expense-calc.js';

const rent: AccountInput = { start: '2026-01-15', end: null, frequency: 'monthly', amount: 20000 };
let n = 0;
const entry = (e: Partial<EntryInput> & Pick<EntryInput, 'kind' | 'amount' | 'date'>): EntryInput => ({
  id: `e${++n}`, period: null, note: '', at: n, ...e,
});

describe('regular expense periods', () => {
  it('monthly: the first charge is on the start day, later ones on the 1st', () => {
    const p = periods(rent, '2026-03-10');
    expect(p.map((x) => [x.period, x.date])).toEqual([
      ['2026-01', '2026-01-15'], ['2026-02', '2026-02-01'], ['2026-03', '2026-03-01'],
    ]);
  });

  it('stops at the end date', () => {
    expect(periods({ ...rent, end: '2026-02-20' }, '2026-12-31')).toHaveLength(2);
  });

  it('weekly and daily', () => {
    expect(periods({ start: '2026-11-01', end: null, frequency: 'weekly', amount: 1 }, '2026-11-15').map((p) => p.period)).toEqual(['2026-11-01', '2026-11-08', '2026-11-15']);
    expect(periods({ start: '2026-11-01', end: null, frequency: 'daily', amount: 1 }, '2026-11-03')).toHaveLength(3);
  });

  it('a yearly account started on 29 Feb still charges in non-leap years', () => {
    const p = periods({ start: '2024-02-29', end: null, frequency: 'yearly', amount: 1 }, '2026-12-31');
    expect(p.map((x) => x.date)).toEqual(['2024-02-29', '2025-03-01', '2026-03-01']);
  });

  it('variable accounts are charged by bills only', () => {
    expect(periods({ ...rent, frequency: 'variable' }, '2026-12-31')).toEqual([]);
  });
});

describe('due (বকেয়া) and advance (অগ্রিম)', () => {
  it('three months of rent, one paid in two parts → two months due', () => {
    const c = accountCalc(rent, [
      entry({ kind: 'payment', amount: 12000, date: '2026-01-20' }),
      entry({ kind: 'payment', amount: 8000, date: '2026-02-05' }),
    ], '2026-03-10');
    expect(c.charged).toBe(60000);
    expect(c.paid).toBe(20000);
    expect(c.balance).toBe(40000);
    expect(c.status).toBe('due');
  });

  it('paying ahead shows an advance', () => {
    const c = accountCalc(rent, [entry({ kind: 'payment', amount: 100000, date: '2026-01-15' })], '2026-02-10');
    expect(c.balance).toBe(-60000);
    expect(c.status).toBe('advance');
  });

  it('a bill replaces the automatic charge for its period', () => {
    const c = accountCalc(rent, [entry({ kind: 'bill', amount: 22500, date: '2026-02-03', period: '2026-02' })], '2026-02-28');
    expect(c.charges.map((x) => [x.period, x.amount, x.source])).toEqual([
      ['2026-01', 20000, 'auto'], ['2026-02', 22500, 'bill'],
    ]);
  });

  it('a correction adds to or takes off what is owed', () => {
    const c = accountCalc(rent, [entry({ kind: 'adjustment', amount: -5000, date: '2026-01-31', note: 'discount' })], '2026-01-31');
    expect(c.balance).toBe(15000);
  });

  it('entries after the date are not counted yet', () => {
    const c = accountCalc(rent, [entry({ kind: 'payment', amount: 20000, date: '2026-05-01' })], '2026-01-31');
    expect(c.paid).toBe(0);
  });

  it('paisa rounding never drifts', () => {
    const c = accountCalc({ start: '2026-01-01', end: null, frequency: 'daily', amount: 0.1 }, [], '2026-01-30');
    expect(c.charged).toBe(3);
  });
});
