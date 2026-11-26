import { z } from 'zod';
import { attachments, boolQuery, dateRange, pageFields, payMethod } from '../../../common/ledger.js';
import { isoDate, name, nonNegativeMoney, note, positiveMoney, positiveQty, qty, uuid } from '../../../common/validation.js';

const opt = (max: number) => z.string().trim().max(max).optional().transform((v) => (v ? v : null));
const blankToUndef = (v: unknown) => (v === '' || v === null ? undefined : v);

// ------------------------------------------------------------------ suppliers (docs 04 §4.20 PartyDetails)
export const SupplierSchema = z.object({
  name,
  contact: z.string().trim().max(200).default(''),
  phone: z.string().trim().max(40).default(''),
  address: z.string().trim().max(500).default(''),
  goods: z.string().trim().max(500).default(''),
  terms: z.enum(['credit', 'cash']).default('credit'),
  days: z.number().int().min(0).max(365).default(0),
  opening: nonNegativeMoney.default(0),
  custom: z.record(z.string(), z.union([z.string().max(500), z.number(), z.boolean(), z.null()])).default({}),
  altPhone: opt(40), email: opt(200), website: opt(200), area: opt(100), city: opt(100), district: opt(100),
  country: opt(100), postCode: opt(20), tradeLicense: opt(100), taxNo: opt(100), bank: opt(300), note: opt(2000),
});
export type SupplierDto = z.infer<typeof SupplierSchema>;

export const SupplierListQuery = z.object({ ...pageFields, withDue: boolQuery.optional() });
export type SupplierListQueryDto = z.infer<typeof SupplierListQuery>;

// ------------------------------------------------------------------ purchases (docs 04 §4.8, §4.24)
export const PurchaseSchema = z
  .object({
    supplierId: uuid,
    billNo: z.string().trim().max(60).default(''),
    date: isoDate,
    productId: uuid,
    qty: positiveQty,
    /** Leave out when your role cannot see costs: the item's current cost is used (docs 04 §4.20). */
    rate: positiveMoney.optional(),
    terms: z.enum(['credit', 'cash']).default('credit'),
    tax: nonNegativeMoney.optional(),
    /** Paid now (creates a supplier payment "Paid on purchase"). */
    paid: nonNegativeMoney.default(0),
    method: z.string().trim().max(40).default('Cash'),
    attachments,
    siteId: z.preprocess(blankToUndef, uuid.optional()),
    /** true (default): wait for the warehouse to count it in. false needs warehouse edit or admin. */
    pending: z.boolean().default(true),
    expected: z.preprocess(blankToUndef, isoDate.optional()),
  })
  .refine((p) => !p.expected || p.expected >= p.date, { message: 'The goods cannot be due before the bill date', path: ['expected'] });
export type PurchaseDto = z.infer<typeof PurchaseSchema>;

export const PurchaseListQuery = z.object({
  ...pageFields,
  ...dateRange,
  supplierId: uuid.optional(),
  productId: uuid.optional(),
  pending: boolQuery.optional(),
});
export type PurchaseListQueryDto = z.infer<typeof PurchaseListQuery>;

export const ConfirmPurchaseSchema = z
  .object({
    date: isoDate,
    siteId: z.preprocess(blankToUndef, uuid.optional()),
    short: qty.refine((n) => n >= 0, 'Short or damaged cannot be negative').default(0),
    note: z.string().trim().max(500).default(''),
  })
  .refine((p) => !p.short || p.note.length > 0, { message: 'Say what was short or damaged in the note', path: ['note'] });
export type ConfirmPurchaseDto = z.infer<typeof ConfirmPurchaseSchema>;

export const SupplierPaymentSchema = z.object({
  supplierId: uuid,
  purchaseId: z.preprocess(blankToUndef, uuid.optional()),
  date: isoDate,
  amount: positiveMoney,
  method: payMethod,
  note,
  attachments,
});
export type SupplierPaymentDto = z.infer<typeof SupplierPaymentSchema>;

export const PaymentListQuery = z.object({ ...pageFields, ...dateRange, supplierId: uuid.optional() });
export type PaymentListQueryDto = z.infer<typeof PaymentListQuery>;

// ------------------------------------------------------------------ warehouse sites and transfers
export const SiteSchema = z.object({
  name: z.string().trim().min(1, 'Name the warehouse, e.g. Main godown, Chattogram').max(200),
  address: z.string().trim().max(500).default(''),
  area: z.string().trim().max(100).default(''),
  city: z.string().trim().max(100).default(''),
  manager: z.string().trim().max(200).default(''),
  phone: z.string().trim().max(40).default(''),
  capacity: z.string().trim().max(100).default(''),
  note: z.string().trim().max(2000).default(''),
  main: z.boolean().default(false),
  /** Admins only (docs 04 §4.23). 2–12 letters, digits or dashes; stored upper-case. */
  code: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase())
    .refine((s) => s === '' || /^[A-Z0-9][A-Z0-9-]{1,11}$/.test(s), 'A warehouse code is 2 to 12 letters, digits or dashes, e.g. TNG-01')
    .optional(),
});
export type SiteDto = z.infer<typeof SiteSchema>;

export const TransferSchema = z.object({
  date: isoDate,
  fromId: uuid,
  toId: uuid,
  lines: z.array(z.object({ productId: uuid, qty: positiveQty })).min(1, 'Add at least one item and quantity').max(200),
  note: z.string().trim().max(500).default(''),
});
export type TransferDto = z.infer<typeof TransferSchema>;

export const StockQuery = z.object({ ...pageFields, siteId: uuid.optional(), supplierId: uuid.optional() });
export type StockQueryDto = z.infer<typeof StockQuery>;

export const TransferListQuery = z.object({ ...pageFields, ...dateRange, siteId: uuid.optional() });
export type TransferListQueryDto = z.infer<typeof TransferListQuery>;
