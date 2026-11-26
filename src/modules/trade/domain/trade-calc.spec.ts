import { describe, expect, it } from 'vitest';
import { assertStepInOrder, customsValuation, dutyQuote, REGIMES, shipmentCalc } from './trade-calc.js';

describe('shipmentCalc', () => {
  it('import landed cost leaves recoverable taxes out', () => {
    const c = shipmentCalc({ direction: 'import', qty: 100, usd: 1000, rate: 120, costs: [{ amount: 5000, recoverable: false }, { amount: 3000, recoverable: true }], steps: { lc: '2026-11-01' } });
    expect(c.landed).toBe(125000);
    expect(c.perUnit).toBe(1250);
    expect(c.next).toBe('shipped');
  });
  it('export margin = invoice − costs − goods', () => {
    const c = shipmentCalc({ direction: 'export', qty: 10, usd: 100, rate: 120, unitCost: 500, costs: [{ amount: 1000, recoverable: false }], steps: {} });
    expect(c.margin).toBe(12000 - 1000 - 5000);
  });
});

describe('steps in order', () => {
  it('not before an earlier done step', () => {
    expect(() => assertStepInOrder('import', { lc: '2026-11-10' }, 'shipped', '2026-11-05')).toThrow(/cannot be before/);
  });
  it('not after a later done step', () => {
    expect(() => assertStepInOrder('import', { lc: '2026-11-01', port: '2026-11-10' }, 'shipped', '2026-11-12')).toThrow(/cannot be after/);
  });
  it('in between is fine', () => {
    expect(() => assertStepInOrder('import', { lc: '2026-11-01', port: '2026-11-10' }, 'shipped', '2026-11-05')).not.toThrow();
  });
});

describe('dutyQuote (Bangladesh)', () => {
  it('CIF + 1% landing = AV; SD on AV+CD+RD; VAT/AT on that + SD; AIT on AV', () => {
    const q = dutyQuote({ invoiceTk: 100000, freightTk: 0, insuranceTk: 0, rates: { cd: 10, rd: 3, sd: 20, vat: 15, ait: 5, at: 5 }, regime: REGIMES.BD });
    expect(q.av).toBe(101000);
    const by = Object.fromEntries(q.duties.map((x) => [x.key, x.amount]));
    expect(by.cd).toBe(10100);
    expect(by.rd).toBe(3030);
    expect(by.sd).toBe(Math.round((101000 + 10100 + 3030) * 0.2));
    expect(by.vat).toBe(Math.round((101000 + 10100 + 3030 + 22826) * 0.15));
    expect(q.recoverable).toBe(by.vat + by.ait + by.at);
  });
  it('free zone suspends duty; re-export holds a deposit', () => {
    expect(dutyQuote({ invoiceTk: 1000, freightTk: 0, insuranceTk: 0, rates: { cd: 5, vat: 5 }, regime: REGIMES.GCC, procedure: 'freezone' }).dutyTotal).toBe(0);
    expect(dutyQuote({ invoiceTk: 1000, freightTk: 0, insuranceTk: 0, rates: { cd: 5, vat: 5 }, regime: REGIMES.GCC, procedure: 'reexport' }).deposit).toBe(50);
  });
  it('insurance assumed at 1% when the terms leave it to us and it is unknown', () => {
    const v = customsValuation({ direction: 'import', usd: 1000, rate: 100, costs: [] }, { incoterm: 'CFR' }, REGIMES.BD);
    expect(v.insuranceAssumed).toBe(true);
    expect(v.insuranceTk).toBe(1000);
  });
});
