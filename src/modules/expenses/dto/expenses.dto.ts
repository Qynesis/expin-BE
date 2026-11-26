import { z } from 'zod';
import { isoDate, money, name, note, positiveMoney, nonNegativeMoney, uuid } from '../../../common/validation.js';
import { FileIdSchema } from '../../files/dto/files.dto.js';

const method = z.string().trim().min(1, 'Choose how it was paid').max(40);
const head = z.string().trim().min(1, 'Choose the expense head').max(80);
const attachments = z.array(FileIdSchema).max(10, 'At most 10 files').default([]);

/** One-time expense (docs 04 §4.16): paid when entered. */
export const ExpenseSchema = z.object({
  date: isoDate,
  head,
  details: z.string().trim().max(500).default(''),
  amount: positiveMoney,
  method,
  attachments,
});
export type ExpenseDto = z.infer<typeof ExpenseSchema>;

/** A regular expense account – "আলাদা হিসাব" for rent, electricity, a guard's wage. */
export const ExpenseAccountSchema = z
  .object({
    name,
    head,
    party: z.string().trim().max(200).default(''),
    phone: z.string().trim().max(40).default(''),
    frequency: z.enum(['daily', 'weekly', 'monthly', 'yearly', 'variable']),
    amount: nonNegativeMoney.default(0),
    start: isoDate,
    end: z.preprocess((v) => (v === '' ? null : v), z.union([z.null(), isoDate]).optional()),
    note,
    active: z.boolean().default(true),
  })
  .refine((a) => a.frequency === 'variable' || a.amount > 0, { message: 'Enter the amount for each period, or choose "Bill amount changes"', path: ['amount'] })
  .refine((a) => !a.end || a.end >= a.start, { message: 'The end date is before the start date', path: ['end'] });
export type ExpenseAccountDto = z.infer<typeof ExpenseAccountSchema>;

/** A bill for a period, a payment (whole or in parts, early or late), or a correction. */
export const ExpenseEntrySchema = z
  .object({
    accountId: uuid,
    date: isoDate,
    kind: z.enum(['bill', 'payment', 'adjustment']),
    period: z.string().trim().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/, "Use '2026-11', '2026' or a date").optional(),
    amount: money,
    method: z.string().trim().max(40).default(''),
    note,
    attachments,
  })
  .refine((e) => (e.kind === 'adjustment' ? e.amount !== 0 : e.amount > 0), { message: 'Enter the amount', path: ['amount'] })
  .refine((e) => e.kind !== 'adjustment' || e.note.length > 0, { message: 'Write why the balance is corrected', path: ['note'] })
  .refine((e) => e.kind !== 'payment' || e.method.length > 0, { message: 'Choose how it was paid', path: ['method'] })
  .refine((e) => e.kind !== 'bill' || !!e.period, { message: 'Say which period the bill is for', path: ['period'] });
export type ExpenseEntryDto = z.infer<typeof ExpenseEntrySchema>;

const range = {
  from: isoDate.optional(),
  to: isoDate.optional(),
};

const fromNotAfterTo = (r: { from?: string; to?: string }) => !r.from || !r.to || r.from <= r.to;
const RANGE_MESSAGE = { message: 'The start date is after the end date', path: ['from'] };

export const ExpenseListQuery = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    size: z.coerce.number().int().min(1).max(200).default(25),
    head: z.string().trim().max(80).optional(),
    ...range,
  })
  .refine(fromNotAfterTo, RANGE_MESSAGE);
export type ExpenseListQueryDto = z.infer<typeof ExpenseListQuery>;

export const RangeQuery = z.object(range).refine(fromNotAfterTo, RANGE_MESSAGE);
export type RangeQueryDto = z.infer<typeof RangeQuery>;

export const StatementQuery = z.object({ upTo: isoDate.optional() });
export type StatementQueryDto = z.infer<typeof StatementQuery>;
