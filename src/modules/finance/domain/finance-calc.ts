/**
 * Pure money rules: depreciation (the app's calc/assets.ts) and profit sharing (calc/investors.ts).
 */
const r2 = (n: number) => Math.round(n * 100) / 100;

export interface AssetTerms { cost: number; salvage: number; method: 'straight' | 'declining' | 'none'; lifeMonths: number; rate: number }

/** One month's depreciation given the value left; never below the scrap value; rounded to the paisa. */
export function monthlyDepreciation(a: AssetTerms, nbv: number): number {
  const room = Math.max(nbv - (a.salvage || 0), 0);
  if (room <= 0) return 0;
  const raw = a.method === 'straight' ? (a.lifeMonths > 0 ? (a.cost - (a.salvage || 0)) / a.lifeMonths : 0) : a.method === 'declining' ? (nbv * (a.rate || 0)) / 1200 : 0;
  return r2(Math.min(Math.max(raw, 0), room));
}

/**
 * Split a profit distribution by ownership on the day, rounded to the paisa; the rounding difference
 * goes to the biggest share, so the shares always add up to the amount.
 */
export function splitShares(amount: number, holders: { id: string; capital: number }[]): { id: string; amount: number }[] {
  const active = holders.filter((h) => h.capital > 0);
  const total = active.reduce((a, h) => a + h.capital, 0);
  if (!(total > 0)) return [];
  const shares = active.map((h) => ({ id: h.id, amount: r2((amount * h.capital) / total) }));
  const diff = r2(amount - shares.reduce((a, s) => a + s.amount, 0));
  if (diff !== 0) {
    const big = shares.reduce((m, s) => (s.amount > m.amount ? s : m), shares[0]);
    big.amount = r2(big.amount + diff);
  }
  return shares;
}
