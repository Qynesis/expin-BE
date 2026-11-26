/**
 * Reusable zod pieces for request bodies. Controllers use them through `@Body({ schema })`; the
 * global StandardSchemaValidationPipe (CoreModule) validates and turns failures into a 400
 * `{ error: 'email: Enter a valid email' }`.
 */
import { z } from 'zod';
import { normalizeEmail, normalizePhone } from './identity.js';
import './zod-messages.js'; // plain-language defaults for every schema

export const uuid = z.uuid({ message: 'Not a valid id' });

export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-11-24')
  .refine((s) => !Number.isNaN(new Date(`${s}T00:00:00Z`).getTime()) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s), 'Not a real date');

export const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use a month like 2026-11');

/** Money in Taka: up to 2 decimals. Sent as a number; kept exact as a string for Decimal. */
export const money = z
  .number({ message: 'Enter an amount' })
  .finite()
  .refine((n) => Math.abs(n) < 1e12, 'Amount is too large')
  .refine((n) => Math.round(n * 100) === Math.round(n * 100 * 1e6) / 1e6, 'Use at most 2 decimals');
export const positiveMoney = money.refine((n) => n > 0, 'Amount must be more than 0');
export const nonNegativeMoney = money.refine((n) => n >= 0, 'Amount cannot be negative');

/** Quantity: up to 3 decimals. */
export const qty = z
  .number({ message: 'Enter a quantity' })
  .finite()
  .refine((n) => Math.abs(n) < 1e11, 'Quantity is too large')
  .refine((n) => Math.round(n * 1000) === Math.round(n * 1000 * 1e6) / 1e6, 'Use at most 3 decimals');
export const positiveQty = qty.refine((n) => n > 0, 'Quantity must be more than 0');

export const name = z.string().trim().min(1, 'Required').max(200, 'At most 200 characters');
export const note = z.string().trim().max(2000, 'At most 2000 characters').default('');
export const shortText = z.string().trim().max(200).default('');

export const email = z
  .string()
  .transform((s, ctx) => {
    const e = normalizeEmail(s);
    if (!e) ctx.addIssue({ code: 'custom', message: 'Enter a valid email' });
    return e ?? '';
  });

export const phone = z
  .string()
  .transform((s, ctx) => {
    const p = normalizePhone(s);
    if (!p) ctx.addIssue({ code: 'custom', message: 'Enter a valid phone number, e.g. 01711223344 or +971501234567' });
    return p ?? '';
  });

/** docs 05 §5.2: at least 8 characters. 128 keeps hashing cheap and blocks abuse. */
export const password = z.string().min(8, 'Use at least 8 characters').max(128, 'Use at most 128 characters');

/** `?page=&size=` (docs 04 §4.20 tables). */
export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(200).default(25),
  q: z.string().trim().max(100).optional(),
});
export type PageQuery = z.infer<typeof pageQuery>;
