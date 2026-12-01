/**
 * Turns a result of the app's calc functions into a safe API answer:
 *
 *   - Map → plain object, Set → array (JSON has neither)
 *   - figures the role may not see are removed: cost fields without "see costs", profit fields
 *     without "see profit" (docs 04 §4.20: hiding them in the app alone is not enough)
 *
 * The key lists are the field names the calc functions use for those figures. Pass extra keys for
 * a result that names them differently.
 */
import { seesCost, seesProfit } from '../../common/access.js';
import type { AuthUser } from '../auth/types/auth-context.js';

export const COST_KEYS = ['cost', 'costs', 'unitCost', 'prevUnitCost', 'perUnit', 'landed', 'landedCost', 'costPerUnit', 'stockValue', 'cogs', 'valueAtCost', 'avgCost', 'lastPrice', 'avgPrice', 'minPrice', 'maxPrice'] as const;
export const PROFIT_KEYS = ['profit', 'prevProfit', 'margin', 'gross', 'grossProfit', 'marginPct', 'profitPool'] as const;

export interface PresentOptions {
  /** Extra cost-like keys for this result. */
  cost?: readonly string[];
  /** Extra profit-like keys for this result. */
  profit?: readonly string[];
  /** Keys never sent (e.g. heavy nested records the screen does not need). */
  omit?: readonly string[];
}

export function present<T>(value: T, who: AuthUser, opts: PresentOptions = {}): unknown {
  const hide = new Set<string>(opts.omit ?? []);
  if (!seesCost(who)) for (const k of [...COST_KEYS, ...(opts.cost ?? [])]) hide.add(k);
  if (!seesProfit(who)) for (const k of [...PROFIT_KEYS, ...(opts.profit ?? [])]) hide.add(k);
  return walk(value, hide, 0);
}

function walk(v: unknown, hide: Set<string>, depth: number): unknown {
  if (depth > 40 || v === null || typeof v !== 'object') return v;
  if (v instanceof Map) return walk(Object.fromEntries(v), hide, depth + 1);
  if (v instanceof Set) return walk([...v], hide, depth + 1);
  if (Array.isArray(v)) return v.map((x) => walk(x, hide, depth + 1));
  if (v instanceof Date) return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) if (!hide.has(k) && typeof x !== 'function') out[k] = walk(x, hide, depth + 1);
  return out;
}
