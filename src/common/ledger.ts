/**
 * Shared pieces for documents and payments: payment methods and accounts (docs 04 §4.13), business
 * numbers, list filters, and the "who / when" checks every command repeats.
 */
import { z } from 'zod';
import { todayISO, toDbDate, type ISODate } from './dates.js';
import { DomainError } from './errors/domain.error.js';
import { isoDate } from './validation.js';

/** How money moved. Free text is allowed (the app has a list plus "other"), 40 characters max. */
export const payMethod = z.string().trim().min(1, 'Choose how it was paid').max(40);

export type Account = 'Cash' | 'Bank' | 'bKash' | 'Nagad' | 'Rocket' | 'Other';

/** docs 04 §4.13 – same as the app's calc/cashbook.ts accountOf(). */
export function accountOf(method: string): Account {
  const m = (method || 'Cash').toLowerCase();
  if (m.includes('bkash')) return 'bKash';
  if (m.includes('nagad')) return 'Nagad';
  if (m.includes('rocket')) return 'Rocket';
  if (m.includes('cash')) return 'Cash';
  if (m.includes('bank') || m.includes('cheque') || m.includes('card') || m.includes('lc') || m.includes('transfer')) return 'Bank';
  return 'Other';
}

/** Up to 10 files from POST /api/v1/files: { id, name, type, size }. */
export const attachments = z
  .array(z.object({ id: z.uuid(), name: z.string().max(200), type: z.string().max(100), size: z.number().int().nonnegative() }))
  .max(10, 'At most 10 files')
  .optional();

/** `?from=&to=` with from ≤ to. */
export const dateRange = {
  from: isoDate.optional(),
  to: isoDate.optional(),
};

export const pageFields = {
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(200).default(25),
  q: z.string().trim().max(100).optional(),
};

export const boolQuery = z.enum(['true', 'false']).transform((v) => v === 'true');

/** Prisma `where` for a @db.Date column between two business days (both optional, inclusive). */
export function dayRange(from?: ISODate, to?: ISODate): { gte?: Date; lte?: Date } | undefined {
  if (!from && !to) return undefined;
  if (from && to && from > to) throw DomainError.badRequest('"From" must be on or before "To".');
  return { ...(from ? { gte: toDbDate(from) } : {}), ...(to ? { lte: toDbDate(to) } : {}) };
}

/** A business day for a new record: real, not in the future. */
export function pastDay(day: ISODate, what = 'The date'): Date {
  if (day > todayISO()) throw DomainError.badRequest(`${what} cannot be in the future.`);
  return toDbDate(day);
}

/** FO-12, IMP-007 … (docs 04 §4.1). */
export const docNo = (prefix: string, n: number, pad = 0): string => `${prefix}-${String(n).padStart(pad, '0')}`;
