import { z } from 'zod';
import { attachments, boolQuery, dateRange, pageFields, payMethod } from '../../../common/ledger.js';
import { isoDate, name, nonNegativeMoney, note, positiveMoney, positiveQty, qty, uuid } from '../../../common/validation.js';

const opt = (max: number) => z.string().trim().max(max).optional().transform((v) => (v ? v : null));
const blankToUndef = (v: unknown) => (v === '' || v === null ? undefined : v);
const optDate = z.preprocess(blankToUndef, isoDate.optional());
const TYPE = z.enum(['material_supplied', 'direct']);
const Material = z.object({ productId: uuid, qty: positiveQty });

export const FactorySchema = z.object({
  name,
  contact: z.string().trim().max(200).default(''),
  phone: z.string().trim().max(40).default(''),
  address: z.string().trim().max(500).default(''),
  makes: z.string().trim().max(500).default(''),
  altPhone: opt(40), email: opt(200), website: opt(200), area: opt(100), city: opt(100), district: opt(100),
  country: opt(100), postCode: opt(20), tradeLicense: opt(100), taxNo: opt(100), bank: opt(300), note: opt(2000),
});
export type FactoryDto = z.infer<typeof FactorySchema>;

export const FactoryListQuery = z.object({ ...pageFields, archived: boolQuery.optional(), withTotals: boolQuery.optional() });
export type FactoryListQueryDto = z.infer<typeof FactoryListQuery>;

// ------------------------------------------------------------------ estimates
export const EstimateSchema = z
  .object({
    date: isoDate, factoryId: uuid, type: TYPE.default('direct'), productId: uuid, qty: positiveQty, rate: positiveMoney,
    wanted: optDate, validUntil: optDate, note: z.string().trim().max(2000).default(''),
    materials: z.array(Material).max(50).default([]),
  })
  .refine((e) => e.type === 'material_supplied' || e.materials.length === 0, { message: 'Only a "materials supplied" estimate lists materials', path: ['materials'] });
export type EstimateDto = z.infer<typeof EstimateSchema>;

export const EstimateStatusSchema = z.object({
  status: z.enum(['draft', 'sent', 'approved', 'rejected']),
  date: isoDate,
  answer: z.string().trim().max(500).optional(),
  /** The factory may come back with its own price or quantity. */
  rate: positiveMoney.optional(),
  qty: positiveQty.optional(),
});
export type EstimateStatusDto = z.infer<typeof EstimateStatusSchema>;

export const EstimateListQuery = z.object({ ...pageFields, ...dateRange, status: z.enum(['draft', 'sent', 'approved', 'rejected', 'ordered']).optional(), factoryId: uuid.optional() });
export type EstimateListQueryDto = z.infer<typeof EstimateListQuery>;

// ------------------------------------------------------------------ orders
export const OrderSchema = z
  .object({
    factoryId: uuid, type: TYPE.default('direct'), productId: uuid, qty: positiveQty, rate: positiveMoney,
    placed: isoDate, expected: optDate,
    advance: nonNegativeMoney.default(0), method: z.string().trim().max(40).default('Cash'),
    /** type material_supplied: what we hand over (leaves our stock now). */
    materials: z.array(z.object({ productId: uuid, given: positiveQty })).max(50).default([]),
    custom: z.record(z.string(), z.union([z.string().max(500), z.number(), z.boolean(), z.null()])).default({}),
    estimateId: z.preprocess(blankToUndef, uuid.optional()),
  })
  .refine((o) => !o.expected || o.expected >= o.placed, { message: 'Expected cannot be before the order date', path: ['expected'] })
  .refine((o) => o.type === 'material_supplied' || o.materials.length === 0, { message: 'Only a "materials supplied" order hands over materials', path: ['materials'] });
export type OrderDto = z.infer<typeof OrderSchema>;

export const OrderListQuery = z.object({
  ...pageFields, ...dateRange,
  factoryId: uuid.optional(), productId: uuid.optional(),
  /** open = something still to arrive */
  open: boolQuery.optional(),
});
export type OrderListQueryDto = z.infer<typeof OrderListQuery>;

export const AmendSchema = z.object({ qty: positiveQty, rate: positiveMoney, date: isoDate, reason: z.string().trim().min(2, 'Give a reason').max(500) });
export type AmendDto = z.infer<typeof AmendSchema>;

export const ReceiptSchema = z.object({
  date: isoDate,
  challan: z.string().trim().max(60).default(''),
  qty: positiveQty,
  damaged: qty.refine((n) => n >= 0, 'Damaged cannot be negative').default(0),
  note: z.string().trim().max(500).default(''),
  freight: nonNegativeMoney.default(0),
  freightInCost: z.boolean().default(false),
  method: z.string().trim().max(40).default('Cash'),
  siteId: z.preprocess(blankToUndef, uuid.optional()),
});
export type ReceiptDto = z.infer<typeof ReceiptSchema>;

export const FactoryBillSchema = z.object({ date: isoDate, billNo: z.string().trim().max(60).default(''), amount: positiveMoney, receiptId: z.preprocess(blankToUndef, uuid.optional()) });
export type FactoryBillDto = z.infer<typeof FactoryBillSchema>;

export const FactoryPaySchema = z.object({ date: isoDate, amount: positiveMoney, method: payMethod, note, attachments });
export type FactoryPayDto = z.infer<typeof FactoryPaySchema>;

export const SettleSchema = z.object({ date: isoDate, productId: uuid, qty: positiveQty, kind: z.enum(['returned', 'wasted']), note: z.string().trim().max(500).default('') });
export type SettleDto = z.infer<typeof SettleSchema>;

// ------------------------------------------------------------------ workshop production
export const ProduceSchema = z.object({
  date: isoDate, productId: uuid, qty: positiveQty, extraCost: nonNegativeMoney.default(0), note: z.string().trim().max(500).default(''),
  materials: z.array(z.object({ productId: uuid, given: positiveQty })).max(50).default([]),
});
export type ProduceDto = z.infer<typeof ProduceSchema>;

export const ProductionListQuery = z.object({ ...pageFields, ...dateRange, productId: uuid.optional() });
export type ProductionListQueryDto = z.infer<typeof ProductionListQuery>;
