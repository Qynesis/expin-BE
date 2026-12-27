/**
 * Line rules for bills and estimates (docs 14 §4) – the app's checkLines in shared/domain/actions.ts,
 * with the same messages. Pure: the caller loads the products and the returns the lines point to.
 *
 *   sold line         not a gift item; 0 ≤ discount ≤ qty × price
 *   free: gift        a gift item; price 0, no discount
 *   free: replacement a finished product; price 0, no discount; returnId (if any) must exist
 *   free: bonus       a finished product given as an offer (10 + 1); price 0, no discount
 *   returnId          only on a replacement
 */
import { DomainError } from '../../../common/errors/domain.error.js';
import { d } from '../../../common/money.js';

export type FreeKind = 'replacement' | 'gift' | 'bonus';
export interface LineIn { productId: string; qty: number; price: number; discount?: number; free?: FreeKind; returnId?: string }
export interface LineProduct { id: string; name: string; kind: string }

export function checkBillLines(lines: readonly LineIn[], products: ReadonlyMap<string, LineProduct>, returnIds: ReadonlySet<string>): void {
  for (const l of lines) {
    const p = products.get(l.productId);
    if (!p) throw DomainError.badRequest('One of the items does not exist.');
    const discount = l.discount ?? 0;
    if (l.free) {
      if (l.price !== 0 || discount) throw DomainError.badRequest(`${p.name} is given free: its price and discount must be 0.`);
      if (l.free === 'gift' && p.kind !== 'gift') throw DomainError.badRequest(`${p.name} is not a gift item.`);
      if (l.free === 'replacement' && p.kind !== 'finished') throw DomainError.badRequest(`${p.name} cannot be given as a replacement.`);
      if (l.free === 'bonus' && p.kind !== 'finished') throw DomainError.badRequest(`${p.name} cannot be given as a free product.`);
      if (l.returnId && !returnIds.has(l.returnId)) throw DomainError.badRequest('The return this replacement is for no longer exists.');
    } else {
      if (p.kind === 'gift') throw DomainError.badRequest(`${p.name} is a gift item: add it as a gift, not a sale.`);
      // compared in Decimal so 3 × 33.33 = 99.99 is not lost to floating point
      if (discount < 0 || d(discount).greaterThan(d(l.qty).times(d(l.price)))) throw DomainError.badRequest(`The discount on ${p.name} cannot be more than the line.`);
    }
    if (l.returnId && l.free !== 'replacement') throw DomainError.badRequest(`Only a replacement can point to a return (${p.name}).`);
  }
}

/** The return ids the lines point to (to load them in one query). */
export const returnIdsOf = (lines: readonly { returnId?: string }[]): string[] => [...new Set(lines.map((l) => l.returnId).filter((x): x is string => !!x))];
