/**
 * docs 14: line discount, replacement and gift lines, sales-cost heads. The pure parts: request
 * schemas, the line rules (same messages as the app's checkLines) and the bill money.
 */
import { describe, expect, it } from 'vitest';
import { DomainError } from '../../common/errors/domain.error.js';
import { officeCostHead, officeCostWhat } from '../../shared/domain/calc/expenses.js';
import { AccountHeadSchema } from '../settings/dto/settings.dto.js';
import { checkBillLines, type LineIn, type LineProduct } from './domain/bill-lines.js';
import { billTotals } from './domain/sales-calc.js';
import { InvoiceSchema, QuoteSchema, ReplacementsSchema } from './dto/sales.dto.js';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SOAP = U(1), BAG = U(2), RESIN = U(3), RET = U(9);
const products = new Map<string, LineProduct>([
  [SOAP, { id: SOAP, name: 'Soap', kind: 'finished' }],
  [BAG, { id: BAG, name: 'Bag', kind: 'gift' }],
  [RESIN, { id: RESIN, name: 'Resin', kind: 'raw' }],
]);
const check = (lines: LineIn[], returns: string[] = [RET]) => checkBillLines(lines, products, new Set(returns));
const fails = (lines: LineIn[], message: string, returns?: string[]) => {
  try {
    check(lines, returns);
  } catch (e) {
    expect(e).toBeInstanceOf(DomainError);
    expect((e as DomainError).status).toBe(400);
    expect((e as DomainError).message).toBe(message);
    return;
  }
  throw new Error(`expected: ${message}`);
};

describe('line rules (checkLines)', () => {
  it('accepts a discounted sale, a replacement against a return and a gift', () => {
    expect(() => check([
      { productId: SOAP, qty: 10, price: 100, discount: 50 },
      { productId: SOAP, qty: 2, price: 0, free: 'replacement', returnId: RET },
      { productId: BAG, qty: 3, price: 0, free: 'gift' },
    ])).not.toThrow();
  });

  it('a free line has no price and no discount', () => {
    fails([{ productId: SOAP, qty: 1, price: 10, free: 'replacement' }], 'Soap is given free: its price and discount must be 0.');
    fails([{ productId: BAG, qty: 1, price: 0, discount: 1, free: 'gift' }], 'Bag is given free: its price and discount must be 0.');
  });

  it('gift lines take gift items only; gift items are never sold', () => {
    fails([{ productId: SOAP, qty: 1, price: 0, free: 'gift' }], 'Soap is not a gift item.');
    fails([{ productId: BAG, qty: 1, price: 50 }], 'Bag is a gift item: add it as a gift, not a sale.');
  });

  it('only finished goods replace, and the return must exist', () => {
    fails([{ productId: RESIN, qty: 1, price: 0, free: 'replacement' }], 'Resin cannot be given as a replacement.');
    fails([{ productId: SOAP, qty: 1, price: 0, free: 'replacement', returnId: RET }], 'The return this replacement is for no longer exists.', []);
  });

  it('the discount stays within the line (exact, no float drift)', () => {
    expect(() => check([{ productId: SOAP, qty: 3, price: 33.33, discount: 99.99 }])).not.toThrow();
    fails([{ productId: SOAP, qty: 3, price: 33.33, discount: 100 }], 'The discount on Soap cannot be more than the line.');
  });

  it('free products as an offer (bonus, §7b): finished goods only, no price', () => {
    expect(() => check([{ productId: SOAP, qty: 10, price: 100 }, { productId: SOAP, qty: 1, price: 0, free: 'bonus' }])).not.toThrow();
    fails([{ productId: BAG, qty: 1, price: 0, free: 'bonus' }], 'Bag cannot be given as a free product.');
    fails([{ productId: RESIN, qty: 1, price: 0, free: 'bonus' }], 'Resin cannot be given as a free product.');
    fails([{ productId: SOAP, qty: 1, price: 5, free: 'bonus' }], 'Soap is given free: its price and discount must be 0.');
    fails([{ productId: SOAP, qty: 1, price: 0, free: 'bonus', returnId: RET }], 'Only a replacement can point to a return (Soap).');
  });

  it('a sold line cannot point to a return', () => {
    fails([{ productId: SOAP, qty: 1, price: 10, returnId: RET }], 'Only a replacement can point to a return (Soap).');
  });
});

describe('bill money with line discounts and free lines (lineAmount)', () => {
  it('line discount comes off the line, the bill discount on top; free lines add 0', () => {
    const t = billTotals([{ qty: 10, price: 100, discount: 50 }, { qty: 2, price: 0, discount: 0 }], 20, []);
    expect(t.subtotal.toNumber()).toBe(950);
    expect(t.total.toNumber()).toBe(930);
  });

  it('taxes work on the bill after both discounts', () => {
    const t = billTotals([{ qty: 10, price: 100, discount: 100 }], 0, [{ name: 'VAT', kind: 'vat', rate: 15, inclusive: false }]);
    expect(t.tax.toNumber()).toBe(135);
    expect(t.total.toNumber()).toBe(1035);
  });

  it('old bills without a line discount keep their totals', () => {
    expect(billTotals([{ qty: 3, price: 100 }], 10, []).total.toNumber()).toBe(290);
  });
});

describe('request schemas', () => {
  const bill = { dealerId: U(5), date: '2026-12-01' };

  it('bill and estimate lines take discount, free and returnId', () => {
    const line = { productId: SOAP, qty: 2, price: 0, free: 'replacement', returnId: RET };
    expect(InvoiceSchema.parse({ ...bill, lines: [line] }).lines[0]).toMatchObject(line);
    expect(QuoteSchema.parse({ ...bill, lines: [{ productId: SOAP, qty: 1, price: 10, discount: 2 }] }).lines[0].discount).toBe(2);
    expect(InvoiceSchema.safeParse({ ...bill, lines: [{ productId: SOAP, qty: 1, price: 10, discount: -1 }] }).success).toBe(false);
    expect(InvoiceSchema.safeParse({ ...bill, lines: [{ productId: SOAP, qty: 1, price: 0, free: 'sample' }] }).success).toBe(false);
    expect(QuoteSchema.parse({ ...bill, lines: [{ productId: SOAP, qty: 1, price: 0, free: 'bonus' }] }).lines[0].free).toBe('bonus');
    // the app sends blanks for "none"
    expect(InvoiceSchema.parse({ ...bill, lines: [{ productId: SOAP, qty: 1, price: 5, free: '', returnId: '' }] }).lines[0]).toMatchObject({ free: undefined, returnId: undefined });
  });

  it('office costs: a written head; "other" needs a head or a name', () => {
    const cost = { amount: 300, method: 'Cash' };
    expect(InvoiceSchema.parse({ ...bill, lines: [{ productId: SOAP, qty: 1, price: 5 }], officeCosts: [{ ...cost, kind: 'other', head: ' Dealer meeting ' }] }).officeCosts[0].head).toBe('Dealer meeting');
    const r = InvoiceSchema.safeParse({ ...bill, lines: [{ productId: SOAP, qty: 1, price: 5 }], officeCosts: [{ ...cost, kind: 'other', head: ' ' }] });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].message).toBe('Pick an expense head or write a name for each "Other" company cost.');
    expect(InvoiceSchema.safeParse({ ...bill, lines: [{ productId: SOAP, qty: 1, price: 5 }], officeCosts: [{ ...cost, kind: 'other', label: 'Tea for the driver' }] }).success).toBe(true);
    expect(InvoiceSchema.safeParse({ ...bill, lines: [{ productId: SOAP, qty: 1, price: 5 }], officeCosts: [{ ...cost, kind: 'transport', head: 'x'.repeat(81) }] }).success).toBe(false);
  });

  it('replacements: the whole list, empty allowed', () => {
    expect(ReplacementsSchema.parse({ date: '2026-12-02', lines: [] }).lines).toEqual([]);
    expect(ReplacementsSchema.parse({ date: '2026-12-02', lines: [{ productId: SOAP, qty: 2, returnId: '', date: '' }] }).lines[0]).toEqual({ productId: SOAP, qty: 2, returnId: undefined, date: undefined });
    expect(ReplacementsSchema.safeParse({ date: '2026-12-02', lines: [{ productId: SOAP, qty: -1 }] }).success).toBe(false);
  });

  it('salesCost is kept only on expense heads', () => {
    expect(AccountHeadSchema.parse({ name: 'Dealer meeting', salesCost: true }).salesCost).toBe(true);
    expect(AccountHeadSchema.parse({ name: 'Interest', group: 'income', salesCost: true }).salesCost).toBe(false);
  });
});

describe('expense head of a company cost (officeCostHead / officeCostWhat)', () => {
  const c = (o: object) => ({ kind: 'other' as const, amount: 1, method: 'Cash', ...o });
  it('built-in kind, written head, or the name written for "other"', () => {
    expect(officeCostHead(c({ kind: 'transport', label: 'truck to Agrabad' }))).toBe('Delivery transport');
    expect(officeCostWhat(c({ kind: 'transport', label: 'truck to Agrabad' }))).toBe('truck to Agrabad');
    expect(officeCostHead(c({ head: 'Dealer meeting', label: 'lunch' }))).toBe('Dealer meeting');
    expect(officeCostHead(c({ label: 'Tea' }))).toBe('Tea');
    expect(officeCostWhat(c({ label: 'Tea' }))).toBe('');
  });
});
