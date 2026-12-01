import { z } from 'zod';
import { attachments, dateRange, pageFields, payMethod } from '../../../common/ledger.js';
import { isoDate, month, nonNegativeMoney, positiveMoney, uuid } from '../../../common/validation.js';

const blankToUndef = (v: unknown) => (v === '' || v === null ? undefined : v);
const text = (max: number) => z.string().trim().max(max).default('');
const TAX_KIND = z.enum(['vat', 'gst', 'sales', 'sd', 'withholding', 'income', 'other']);

export const CashDayQuery = z.object({ date: isoDate.optional() });
export const CashRangeQuery = z.object({ ...dateRange, ...pageFields, head: z.string().max(60).optional(), account: z.enum(['Cash', 'Bank', 'bKash', 'Nagad', 'Rocket', 'Other']).optional() });
export type CashRangeQueryDto = z.infer<typeof CashRangeQuery>;
export const OpeningSchema = z.record(z.string().trim().min(1).max(40), z.number().finite());
export type OpeningDto = z.infer<typeof OpeningSchema>;
export const TransferSchema = z.object({ from: payMethod, to: payMethod, amount: positiveMoney, note: text(500), date: isoDate, attachments });
export type TransferDto = z.infer<typeof TransferSchema>;
export const TransferListQuery = z.object({ ...pageFields, ...dateRange });

// ------------------------------------------------------------------ tax and notes
export const TaxRateSchema = z.object({
  rate: z.object({ name: z.string().trim().min(1, 'Give the rate a name, e.g. VAT 15%').max(60), kind: TAX_KIND, rate: z.number().min(0, 'The rate must be between 0 and 100 percent').max(100, 'The rate must be between 0 and 100 percent'), appliesTo: z.enum(['sales', 'purchases', 'both']).default('sales'), active: z.boolean().default(true) }),
  note: text(1000),
  effective: z.preprocess(blankToUndef, isoDate.optional()),
});
export type TaxRateDto = z.infer<typeof TaxRateSchema>;
export const TaxSettingsSchema = z.object({ taxNo: text(60), salesDefault: z.array(uuid).max(10).default([]), pricesIncludeTax: z.boolean().default(false) });
export type TaxSettingsDto = z.infer<typeof TaxSettingsSchema>;
export const CountrySchema = z.object({
  country: z.string().trim().length(2).toUpperCase(),
  currency: z.object({ code: z.string().trim().length(3), symbol: z.string().trim().min(1).max(5), grouping: z.enum(['lakh', 'thousand']).default('thousand') }),
  note: text(500),
});
export type CountryDto = z.infer<typeof CountrySchema>;
export const TaxPaymentSchema = z.object({ kind: TAX_KIND, period: month, amount: positiveMoney, method: payMethod, ref: text(80), note: text(500), date: isoDate, attachments });
export type TaxPaymentDto = z.infer<typeof TaxPaymentSchema>;
export const TaxPaymentListQuery = z.object({ ...pageFields, ...dateRange, kind: TAX_KIND.optional() });
export const ChangeNoteSchema = z.object({
  area: z.enum(['vat', 'tax', 'costing', 'currency', 'expense', 'other']).default('other'),
  subject: z.string().trim().min(1, 'Write what changed').max(200), note: z.string().trim().min(1, 'Write the note').max(2000),
  from: z.string().trim().max(200).optional(), to: z.string().trim().max(200).optional(), effective: z.preprocess(blankToUndef, isoDate.optional()),
});
export type ChangeNoteDto = z.infer<typeof ChangeNoteSchema>;
export const NoteListQuery = z.object({ ...pageFields, ...dateRange, area: z.enum(['vat', 'tax', 'costing', 'currency', 'expense', 'other']).optional() });
export const CostChangeSchema = z.object({ productId: uuid, cost: nonNegativeMoney, note: z.string().trim().min(1, 'Write why the cost changed').max(1000), date: isoDate });
export type CostChangeDto = z.infer<typeof CostChangeSchema>;
export const VatQuery = z.object({ from: isoDate, to: isoDate });

// ------------------------------------------------------------------ fixed assets
export const AssetSchema = z
  .object({
    name: z.string().trim().min(1, 'Name the asset').max(200), category: z.string().trim().min(1).max(60).default('Other'),
    location: text(200), vendor: text(200), date: isoDate, cost: positiveMoney, salvage: nonNegativeMoney.default(0),
    method: z.enum(['straight', 'declining', 'none']).default('straight'), lifeMonths: z.number().int().min(0).max(1200).default(0), rate: z.number().min(0).max(100).default(0),
    /** How it was paid (a cash-out line in the cashbook); empty = not paid from our accounts. */
    paidFrom: text(40), note: text(2000),
  })
  .refine((a) => a.salvage < a.cost, { message: 'The scrap value must be less than the cost', path: ['salvage'] })
  .refine((a) => a.method !== 'straight' || a.lifeMonths > 0, { message: 'Enter the useful life in months', path: ['lifeMonths'] })
  .refine((a) => a.method !== 'declining' || a.rate > 0, { message: 'Enter the yearly rate', path: ['rate'] });
export type AssetDto = z.infer<typeof AssetSchema>;
export const DepreciationSchema = z.object({ month, assetId: z.preprocess(blankToUndef, uuid.optional()) });
export type DepreciationDto = z.infer<typeof DepreciationSchema>;
export const DisposeSchema = z.object({ date: isoDate, amount: nonNegativeMoney.default(0), method: z.string().trim().max(40).default('Cash'), note: text(500) });
export type DisposeDto = z.infer<typeof DisposeSchema>;
export const AssetListQuery = z.object({ ...pageFields, status: z.enum(['active', 'disposed']).optional(), category: z.string().max(60).optional() });

// ------------------------------------------------------------------ investors
export const InvestorSchema = z.object({
  name: z.string().trim().min(1, 'Enter the name').max(200), phone: text(40), address: text(500), note: text(2000), joined: isoDate,
  /** new investors only: first capital put in, in the same save (an "invest" entry, cash in) */
  capital: positiveMoney.optional(), method: z.string().trim().max(40).default('Cash'), date: isoDate.optional(),
});
export type InvestorDto = z.infer<typeof InvestorSchema>;
export const InvestorMoneySchema = z.object({ investorId: uuid, kind: z.enum(['invest', 'withdraw', 'payout', 'reinvest']), date: isoDate, amount: positiveMoney, method: z.string().trim().max(40).default(''), note: text(500), attachments });
export type InvestorMoneyDto = z.infer<typeof InvestorMoneySchema>;
export const DistributeSchema = z.object({ date: isoDate, amount: positiveMoney, period: z.string().trim().min(1).max(40), note: text(500) });
export type DistributeDto = z.infer<typeof DistributeSchema>;
export const InvestorStatusSchema = z.object({ status: z.enum(['active', 'exited']) });

export const PnlQuery = z.object({ month });
export const PnlRangeQuery = z.object({ from: month, to: month });
export const SalesQuery = z.object({ from: isoDate, to: isoDate, grain: z.enum(['day', 'month']).default('day') });
