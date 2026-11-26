/**
 * Stock per warehouse (docs 04 §4.20, the app's calc/warehouse.ts siteStock).
 *
 * Goods received into, or moved into, a site other than the main one stay there (StockMove.siteId).
 * Everything else – opening stock, sales, deliveries, adjustments, production – counts against the
 * main site. If the main site would go below zero while others hold stock, those goods left from
 * there: the shortfall is taken from the other sites in order. So the sites always add up to
 * Product.stock. Pure.
 */
import type { Dec, DecInput } from '../../../common/money.js';
import { d } from '../../../common/money.js';

/**
 * @param total       Product.stock
 * @param otherSites  Σ moves tagged with each non-main site, in the order sites are listed
 * @returns           quantity per site id, main site included
 */
export function allocateSiteStock(total: DecInput, mainId: string, otherSites: readonly { siteId: string; qty: DecInput }[]): Map<string, Dec> {
  const out = new Map<string, Dec>();
  let rest = d(total);
  for (const s of otherSites) {
    const q = d(s.qty);
    out.set(s.siteId, q);
    rest = rest.minus(q);
  }
  for (const s of otherSites) {
    if (!rest.isNegative()) break;
    const have = out.get(s.siteId)!;
    const take = have.lessThan(rest.negated()) ? have : rest.negated();
    if (take.greaterThan(0)) {
      out.set(s.siteId, have.minus(take));
      rest = rest.plus(take);
    }
  }
  out.set(mainId, rest);
  return out;
}
