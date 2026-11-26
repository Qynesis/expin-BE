import { describe, expect, it } from 'vitest';
import { monthlyDepreciation, splitShares } from './finance-calc.js';

describe('monthlyDepreciation', () => {
  it('straight line: (cost − scrap) ÷ months', () => {
    expect(monthlyDepreciation({ cost: 120000, salvage: 12000, method: 'straight', lifeMonths: 36, rate: 0 }, 120000)).toBe(3000);
  });
  it('reducing balance: book value × rate ÷ 1200', () => {
    expect(monthlyDepreciation({ cost: 100000, salvage: 0, method: 'declining', lifeMonths: 0, rate: 20 }, 90000)).toBe(1500);
  });
  it('never below the scrap value; land never depreciates', () => {
    expect(monthlyDepreciation({ cost: 1000, salvage: 900, method: 'straight', lifeMonths: 2, rate: 0 }, 920)).toBe(20);
    expect(monthlyDepreciation({ cost: 1000, salvage: 0, method: 'none', lifeMonths: 0, rate: 0 }, 1000)).toBe(0);
  });
});

describe('splitShares', () => {
  it('splits by capital and gives the rounding to the biggest share', () => {
    const s = splitShares(100, [{ id: 'a', capital: 1 }, { id: 'b', capital: 1 }, { id: 'c', capital: 1 }]);
    expect(s.reduce((a, x) => a + x.amount, 0)).toBeCloseTo(100, 10);
    expect(s.map((x) => x.amount).sort((a, b) => a - b)).toEqual([33.33, 33.33, 33.34]);
  });
  it('leaves out investors without capital', () => {
    expect(splitShares(50, [{ id: 'a', capital: 300 }, { id: 'b', capital: 0 }])).toEqual([{ id: 'a', amount: 50 }]);
  });
});
