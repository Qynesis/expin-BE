import { z } from 'zod';
import { FileIdSchema } from '../../files/dto/files.dto.js';
import { boolQuery, dateRange, pageFields, payMethod } from '../../../common/ledger.js';
import { isoDate, name, nonNegativeMoney, positiveMoney, positiveQty, qty, uuid } from '../../../common/validation.js';

const blankToUndef = (v: unknown) => (v === '' || v === null ? undefined : v);
const optUuid = z.preprocess(blankToUndef, uuid.optional());

// ------------------------------------------------------------------ dealers
export const DealerSchema = z.object({
  name,
  owner: z.string().trim().max(200).default(''),
  phone: z.string().trim().max(40).default(''),
  area: z.string().trim().max(100).default(''),
  address: z.string().trim().max(500).default(''),
  opening: nonNegativeMoney.default(0),
  terms: z.enum(['credit', 'cod']).default('credit'),
  creditLimit: nonNegativeMoney.default(0),
  days: z.number().int().min(0).max(365).default(0),
  salesId: z.preprocess(blankToUndef, uuid.nullable().optional()),
  courier: z.boolean().default(false),
  custom: z.record(z.string(), z.union([z.string().max(500), z.number(), z.boolean(), z.null()])).default({}),
});
export type DealerDto = z.infer<typeof DealerSchema>;

export const DealerListQuery = z.object({
  ...pageFields,
  area: z.string().trim().max(100).optional(),
  salesId: uuid.optional(),
  withDue: boolQuery.optional(),
  /** only dealers who owe money */
  owing: boolQuery.optional(),
});
export type DealerListQueryDto = z.infer<typeof DealerListQuery>;

// ------------------------------------------------------------------ bills
/**
 * A bill or estimate line (docs 14). `discount` is money off the whole line; `free` gives the line
 * away (price and discount 0): a replacement for returned or damaged goods, a gift item, or bonus
 * units of a finished product as an offer (10 + 1, §7b).
 * The rules that need the product (gift item or not, the product's name in the message) are
 * checked by the service – checkBillLines in domain/bill-lines.ts.
 */
const Line = z.object({
  productId: uuid,
  qty: positiveQty,
  price: nonNegativeMoney,
  discount: z.preprocess(blankToUndef, nonNegativeMoney.optional()),
  free: z.preprocess(blankToUndef, z.enum(['replacement', 'gift', 'bonus'], { message: 'A free line is a replacement, a gift or a free product (bonus).' }).optional()),
  returnId: optUuid,
});
const Tax = z.object({
  rateId: optUuid,
  name: z.string().trim().min(1).max(60),
  kind: z.enum(['vat', 'gst', 'sales', 'sd', 'withholding', 'income', 'other']).default('vat'),
  rate: z.number().min(0).max(100),
  inclusive: z.boolean().default(false),
});

/** A cost the company carries on the sale – office copy only, posted as an expense when the bill is final. */
export const OFFICE_COST_KINDS = ['transport', 'cod', 'loading', 'packing', 'other'] as const;
const OfficeCost = z.object({
  kind: z.enum(OFFICE_COST_KINDS),
  /** The written cost name / expense head (docs 14): any name, a new one starts a new head. */
  head: z.string().trim().max(80, 'An expense head has at most 80 characters').optional().transform((v) => v || undefined),
  label: z.string().trim().max(200, 'At most 200 characters').default(''),
  amount: z.number({ message: 'Each company cost needs an amount above zero.' }).refine((n) => n > 0, 'Each company cost needs an amount above zero.').refine((n) => Math.abs(n) <= 1e11, 'Too large'),
  method: z.string().trim().min(1, 'Say how each company cost is paid (Cash, Bank, bKash, Courier deduction…).').max(40),
}).refine((c) => c.kind !== 'other' || !!c.head || !!c.label, { message: 'Pick an expense head or write a name for each "Other" company cost.', path: ['head'] });

export const InvoiceSchema = z.object({
  invoiceNo: z.string().trim().max(60).refine(value => !value || /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value),
    'Start with a letter or digit and use only letters, digits, dots, underscores or dashes.')
    .refine(value => !/^[a-f0-9-]{36}$/i.test(value), 'Choose an invoice number distinct from a database ID.').nullish(),
  dealerId: uuid,
  date: isoDate,
  soldById: optUuid,
  terms: z.enum(['credit', 'cod']).optional(),
  discount: nonNegativeMoney.default(0),
  /** Paid with the bill: the full total, an advance / part, or 0 (COD too – the rest is collected on delivery, docs 14 §7a). */
  received: nonNegativeMoney.default(0),
  method: z.string().trim().max(40).default('Cash'),
  lines: z.array(Line).min(1, 'Add at least one item').max(300),
  taxes: z.array(Tax).max(10).default([]),
  /** false: save a draft (no number). true: make the final bill – admins only (others send it for approval). */
  final: z.boolean().default(false),
  /** Send for approval: status pending until an admin approves or declines it. */
  submit: z.boolean().default(false),
  /** Office copy only. */
  officeNote: z.string().trim().max(1000, 'At most 1000 characters').default(''),
  officeCosts: z.array(OfficeCost).max(20, 'At most 20 company costs').default([]),
  /** With final: the goods were handed over with the bill (a pickup delivery for every line). */
  deliverNow: z.boolean().default(false),
  quoteId: optUuid,
});
export type InvoiceDto = z.infer<typeof InvoiceSchema>;

/**
 * PUT /invoices/:id/replacements (docs 14 §4a): the WHOLE list of an approved bill's replacement
 * lines. `date` is the day for new lines; a line that already existed sends back its own `date`.
 */
export const ReplacementsSchema = z.object({
  date: isoDate,
  lines: z
    .array(z.object({ productId: uuid, qty: qty.refine((n) => n >= 0, 'Quantity cannot be negative'), returnId: optUuid, date: z.preprocess(blankToUndef, isoDate.optional()) }))
    .max(300, 'At most 300 replacement lines'),
});
export type ReplacementsDto = z.infer<typeof ReplacementsSchema>;

export const InvoiceListQuery = z.object({
  ...pageFields,
  ...dateRange,
  status: z.enum(['draft', 'pending', 'declined', 'final']).optional(),
  /** only bills I sent for approval */
  mine: boolQuery.optional(),
  dealerId: uuid.optional(),
  soldById: uuid.optional(),
  /** still has goods to deliver */
  pending: boolQuery.optional(),
  sample: boolQuery.optional(),
});
export type InvoiceListQueryDto = z.infer<typeof InvoiceListQuery>;

export const ApproveSchema = z.object({ date: isoDate, note: z.string().trim().max(500, 'At most 500 characters').default('') });
export type ApproveDto = z.infer<typeof ApproveSchema>;
export const DeclineSchema = z.object({
  reason: z.string({ message: 'Write why the bill is declined (at least 3 characters).' }).trim().min(3, 'Write why the bill is declined (at least 3 characters).').max(500, 'At most 500 characters'),
});
export type DeclineDto = z.infer<typeof DeclineSchema>;

// ------------------------------------------------------------------ quotes
export const QuoteSchema = z.object({
  date: isoDate,
  dealerId: uuid,
  soldById: optUuid,
  terms: z.enum(['credit', 'cod']).default('credit'),
  discount: nonNegativeMoney.default(0),
  validUntil: z.preprocess(blankToUndef, isoDate.optional()),
  note: z.string().trim().max(2000).default(''),
  lines: z.array(Line).min(1, 'Add at least one item').max(300),
});
export type QuoteDto = z.infer<typeof QuoteSchema>;

export const QuoteStatusSchema = z.object({
  status: z.enum(['sent', 'approved', 'rejected']),
  date: isoDate,
  answer: z.string().trim().max(500).optional(),
});
export type QuoteStatusDto = z.infer<typeof QuoteStatusSchema>;

export const QuoteListQuery = z.object({ ...pageFields, ...dateRange, status: z.enum(['draft', 'sent', 'approved', 'rejected', 'invoiced']).optional(), dealerId: uuid.optional() });
export type QuoteListQueryDto = z.infer<typeof QuoteListQuery>;

// ------------------------------------------------------------------ collections
export const CollectionSchema = z.object({
  dealerId: uuid,
  invoiceId: optUuid,
  date: isoDate,
  amount: positiveMoney,
  method: payMethod,
  collectedById: optUuid,
  transactionRef: z.string().trim().max(100).transform(v => v || undefined).optional(),
  attachments: z.array(z.object({ id: FileIdSchema, name: z.string().max(255), type: z.string().max(100), size: z.number().int().positive() })).max(10).optional(),
});
export type CollectionDto = z.infer<typeof CollectionSchema>;

export const CollectionListQuery = z.object({ ...pageFields, ...dateRange, dealerId: uuid.optional(), collectedById: uuid.optional() });
export type CollectionListQueryDto = z.infer<typeof CollectionListQuery>;

// ------------------------------------------------------------------ delivery and returns
const QtyLine = z.object({ productId: uuid, qty: positiveQty });

export const HandoffSchema = z.object({ siteId: uuid, date: isoDate });
export type HandoffDto = z.infer<typeof HandoffSchema>;
export const SubNumber = z.string().regex(/^SI-[1-9][0-9]{0,9}$/);
export const PlanSchema = z.object({
  date: isoDate,
  lines: z.array(QtyLine).min(1).max(300),
});
export const ReviewSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('approved'), reason: z.string().trim().max(500).optional() }),
  z.object({ decision: z.literal('declined'), reason: z.string().trim().min(3, 'Explain why this shipment was declined.').max(500) }),
]);
export type PlanDto = z.infer<typeof PlanSchema>;
export type ReviewDto = z.infer<typeof ReviewSchema>;

export const DeliverySchema = z.object({
  invoiceId: uuid,
  date: isoDate,
  siteId: optUuid,
  subInvoiceId: SubNumber.optional(),
  lines: z.array(QtyLine).min(1).max(300),
  via: z.enum(['own', 'courier', 'pickup', 'hired']).default('own'),
  tripId: optUuid,
  parcelId: optUuid,
  receivedBy: z.string().trim().max(200).default(''),
  note: z.string().trim().max(2000).default(''),
});
export type DeliveryDto = z.infer<typeof DeliverySchema>;

export const CloseRemainderSchema = z.object({ date: isoDate, credit: nonNegativeMoney.default(0), note: z.string().trim().max(2000).default('') });
export type CloseRemainderDto = z.infer<typeof CloseRemainderSchema>;

export const DeliveryListQuery = z.object({ ...pageFields, ...dateRange, invoiceId: uuid.optional(), dealerId: uuid.optional(), tripId: uuid.optional(), cancelled: boolQuery.optional() });
export type DeliveryListQueryDto = z.infer<typeof DeliveryListQuery>;

export const ReturnSchema = z.object({
  invoiceId: uuid,
  dealerId: uuid,
  date: isoDate,
  lines: z.array(z.object({ productId: uuid, qty: z.number().finite().min(0), price: nonNegativeMoney })).min(1).max(300),
  condition: z.enum(['restock', 'damaged']),
  credit: nonNegativeMoney.default(0),
  reason: z.string().trim().min(1, 'Give a reason').max(200),
  note: z.string().trim().max(2000).default(''),
});
export type ReturnDto = z.infer<typeof ReturnSchema>;

export const ReturnListQuery = z.object({ ...pageFields, ...dateRange, dealerId: uuid.optional(), invoiceId: uuid.optional() });
export type ReturnListQueryDto = z.infer<typeof ReturnListQuery>;
