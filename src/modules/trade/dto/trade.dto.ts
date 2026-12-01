import { z } from 'zod';
import { dateRange, pageFields, payMethod } from '../../../common/ledger.js';
import { isoDate, nonNegativeMoney, positiveMoney, positiveQty, qty, uuid } from '../../../common/validation.js';
import { CUSTOMS_STAGES, EXPORT_STEPS, IMPORT_STEPS, INCOTERMS, MODES, PAYMENT_TERMS } from '../domain/trade-calc.js';

const blankToUndef = (v: unknown) => (v === '' || v === null ? undefined : v);
const optDate = z.preprocess(blankToUndef, isoDate.optional());
const text = (max: number) => z.string().trim().max(max).default('');

export const STEP = z.enum([...new Set([...IMPORT_STEPS, ...EXPORT_STEPS])] as [string, ...string[]]);
export const STAGE = z.enum(CUSTOMS_STAGES);

export const ShipmentSchema = z.object({
  direction: z.enum(['import', 'export']),
  /** Supplier abroad (import) or buyer abroad (export). */
  /** may be filled in later (the app starts a shipment from its first step and adds the rest after) */
  party: z.string().trim().max(200).default(''),
  country: text(100),
  productId: z.preprocess(blankToUndef, uuid.optional()),
  productName: text(200),
  qty: qty.refine((n) => n >= 0, 'Cannot be negative').default(0),
  unit: text(20),
  lcNo: text(60),
  bank: text(200),
  usd: nonNegativeMoney.default(0),
  /** Tk per unit of the invoice currency. */
  rate: z.number().min(0).max(100000).default(0),
  /** The first step (LC opened / contract received) happened on this day. */
  startDate: isoDate,
  expected: optDate,
  custom: z.record(z.string(), z.union([z.string().max(500), z.number(), z.boolean(), z.null()])).default({}),
});
export type ShipmentDto = z.infer<typeof ShipmentSchema>;

export const BasicsSchema = z.object({ productId: z.preprocess(blankToUndef, uuid.optional()), productName: text(200), qty: positiveQty, unit: text(20), hsCode: text(20) });
export type BasicsDto = z.infer<typeof BasicsSchema>;

export const ShipmentListQuery = z.object({
  ...pageFields, ...dateRange,
  direction: z.enum(['import', 'export']).optional(),
  /** next step still to do, e.g. port = waiting to arrive at port */
  next: STEP.optional(),
  open: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
});
export type ShipmentListQueryDto = z.infer<typeof ShipmentListQuery>;

const Container = z.object({ no: z.string().trim().max(20), size: z.string().trim().max(10).default(''), seal: z.string().trim().max(30).default('') });
const Lc = z.object({
  amount: z.number().min(0).optional(), marginPct: z.number().min(0, 'LC margin is a percent from 0 to 100').max(100, 'LC margin is a percent from 0 to 100').optional(),
  opened: optDate, lastShipment: optDate, expiry: optDate, issuingBank: z.string().max(200).optional(), advisingBank: z.string().max(200).optional(), retired: optDate,
}).passthrough();

/** TradeInfo (shared/domain/types.ts). Known fields are checked; the rest is kept as sent. */
export const TradeSchema = z
  .object({
    trade: z
      .object({
        mode: z.enum(MODES),
        incoterm: z.enum(Object.keys(INCOTERMS) as [string, ...string[]], { message: 'Pick the Incoterm' }),
        payment: z.enum(PAYMENT_TERMS, { message: 'Pick the payment terms' }),
        usanceDays: z.number().int().min(0).max(720).optional(),
        currency: z.string().trim().min(3).max(3).default('USD'),
        loadPort: text(120), dischargePort: text(120),
        etd: optDate, eta: optDate,
        carrier: text(120), vessel: text(120), voyage: text(60), docNo: text(60),
        containers: z.array(Container).max(200).default([]),
        freight: z.number().min(0).optional(), insurance: z.number().min(0).optional(),
        forwarder: text(200), cnfAgent: text(200),
        grossKg: z.number().min(0).optional(), cbm: z.number().min(0).optional(), packages: z.number().int().min(0).optional(),
        piNo: text(60), invoiceNo: text(60), expNo: z.string().max(60).optional(),
        lc: Lc.optional(),
        claimTax: z.boolean().default(true),
        procedure: z.enum(['home', 'freezone', 'reexport', 'transit']).optional(),
        freeZone: z.string().max(120).optional(),
        sourceImportId: z.preprocess(blankToUndef, uuid.optional()),
        incentivePct: z.number().min(0).max(100).optional(),
        sourceTaxPct: z.number().min(0).max(100).optional(),
        realisedFc: z.number().min(0).optional(), realisedRate: z.number().min(0).optional(), realisedOn: optDate,
      })
      .passthrough()
      .refine((t) => !INCOTERMS[t.incoterm]?.seaOnly || t.mode === 'sea', { message: 'That Incoterm is for sea shipments; use FCA, CPT or CIP for other transport', path: ['incoterm'] })
      .refine((t) => !t.etd || !t.eta || t.eta >= t.etd, { message: 'Arrival is before departure', path: ['eta'] })
      .refine((t) => !t.lc?.expiry || !t.lc.lastShipment || t.lc.lastShipment <= t.lc.expiry, { message: 'The last shipment date is after the LC expiry', path: ['lc'] }),
    lcNo: z.string().trim().max(60).optional(),
    bank: z.string().trim().max(200).optional(),
    usd: positiveMoney.optional(),
    rate: z.number().positive('Enter the exchange rate').max(100000).optional(),
    party: z.string().trim().max(200).optional(),
    country: z.string().trim().max(100).optional(),
  });
export type TradeDto = z.infer<typeof TradeSchema>;

export const StepDoneSchema = z.object({ date: isoDate, note: z.string().trim().max(500).default(''), siteId: z.preprocess(blankToUndef, uuid.optional()) });
export type StepDoneDto = z.infer<typeof StepDoneSchema>;
export const StepDateSchema = z.object({ date: optDate, expected: optDate, note: z.string().trim().max(500).optional() });
export type StepDateDto = z.infer<typeof StepDateSchema>;

export const CostSchema = z.object({
  type: z.string().trim().min(1, 'Name the cost').max(120),
  amount: positiveMoney,
  method: payMethod,
  date: isoDate,
  group: z.enum(['freight', 'bank', 'port', 'clearance', 'duty', 'inland', 'other']).optional(),
  recoverable: z.boolean().default(false),
  note: z.string().trim().max(500).default(''),
});
export type CostDto = z.infer<typeof CostSchema>;

export const DutiesSchema = z.object({ date: isoDate, method: payMethod, replace: z.boolean().default(false) });
export type DutiesDto = z.infer<typeof DutiesSchema>;
export const RefundSchema = z.object({ date: isoDate });
export type RefundDto = z.infer<typeof RefundSchema>;

const Rates = z.object({ cd: z.number().min(0).max(1000), rd: z.number().min(0).max(1000), sd: z.number().min(0).max(1000), vat: z.number().min(0).max(100), ait: z.number().min(0).max(100), at: z.number().min(0).max(100), excise: z.number().min(0).max(1000) }).partial();
export const CustomsSchema = z.object({
  hsCode: z.string().trim().max(20).optional(), port: z.string().trim().max(120).optional(), cnf: z.string().trim().max(200).optional(),
  boeNo: z.string().trim().max(60).optional(), boeDate: z.preprocess(blankToUndef, isoDate.nullable().optional()), container: z.string().trim().max(200).optional(),
  av: nonNegativeMoney.optional(), rates: Rates.optional(), freeUntil: z.preprocess(blankToUndef, isoDate.nullable().optional()), demurragePerDay: nonNegativeMoney.nullable().optional(),
});
export type CustomsDto = z.infer<typeof CustomsSchema>;
export const DocToggleSchema = z.object({ name: z.string().trim().min(1).max(120) });
export const StageSchema = z.object({ date: isoDate, note: z.string().trim().max(500).default('') });
export type StageDto = z.infer<typeof StageSchema>;

export const EventSchema = z.object({ date: isoDate, place: z.string().trim().max(120).default(''), text: z.string().trim().min(1, 'Say what happened').max(500) });
export type EventDto = z.infer<typeof EventSchema>;

export const RealiseSchema = z.object({ date: isoDate, amountFc: positiveMoney, rate: z.number().positive().max(100000), bankCharge: nonNegativeMoney.default(0), method: z.string().trim().max(40).default('Bank transfer') });
export type RealiseDto = z.infer<typeof RealiseSchema>;
