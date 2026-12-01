import { z } from 'zod';
import { uuid } from '../../../common/validation.js';

const PROVIDERS = ['steadfast', 'pathao', 'redx', 'manual', 'demo'] as const;
const provider = z.enum(PROVIDERS);

/** An empty box keeps what was saved; `clear: true` removes every key for that courier. */
export const CourierKeysSchema = z.object({
  provider: z.enum(['steadfast', 'pathao', 'redx']),
  values: z.record(z.string(), z.string().max(500)).default({}),
  clear: z.boolean().default(false),
});
export type CourierKeysDto = z.infer<typeof CourierKeysSchema>;

export const BookSchema = z.object({
  provider: provider.optional(),
  /** our reference (normally the invoice number) – couriers refuse a repeat */
  invoice: z.string().trim().min(1, 'Our reference is needed (the invoice number)').max(60),
  name: z.string().trim().min(1, 'Name is needed to book a parcel').max(200),
  phone: z.string().trim().min(6, 'Phone is needed to book a parcel').max(40),
  address: z.string().trim().min(3, 'Address is needed to book a parcel').max(500),
  cod: z.number().min(0).max(10_000_000).default(0),
  note: z.string().trim().max(500).default(''),
  weight: z.number().positive().max(10_000).optional(),
  quantity: z.number().int().positive().max(10_000).optional(),
  cityId: z.string().max(40).optional(),
  zoneId: z.string().max(40).optional(),
  areaId: z.string().max(40).optional(),
  areaName: z.string().max(120).optional(),
  /** also save it as a parcel in our books (linked to the bill / dealer) */
  save: z.boolean().default(false),
  invoiceId: uuid.optional(),
  dealerId: uuid.optional(),
});
export type BookDto = z.infer<typeof BookSchema>;

export const StatusSchema = z.object({ provider: provider.optional(), consignmentId: z.string().trim().min(1, 'Which parcel?').max(80), test: z.boolean().optional() });
export const TrackSchema = z.object({ provider: provider.optional(), code: z.string().trim().min(1, 'Enter a tracking code or consignment number.').max(80), test: z.boolean().optional() });
export const AreasSchema = z.object({ provider: provider.optional(), parentId: z.string().max(40).default('') });
export const ProviderSchema = z.object({ provider: provider.optional() });

export const MessagingKeysSchema = z.object({
  channel: z.enum(['whatsapp', 'sms']),
  values: z.record(z.string(), z.string().max(1000)).default({}),
  clear: z.boolean().default(false),
});
export type MessagingKeysDto = z.infer<typeof MessagingKeysSchema>;

export const SendSchema = z.object({
  channel: z.enum(['whatsapp', 'sms']),
  to: z.string().trim().min(6, 'Enter a phone number').max(40),
  text: z.string().trim().min(1, 'Write the message').max(4000),
  /** what it is about – kept in the message log */
  kind: z.enum(['estimate', 'invoice', 'payment', 'reminder', 'occasional', 'delivery']).default('occasional'),
  dealerId: uuid.optional(),
  name: z.string().trim().max(200).optional(),
  ref: z.string().trim().max(80).optional(),
  /** send in test mode: nothing leaves the server */
  test: z.boolean().default(false),
});
export type SendDto = z.infer<typeof SendSchema>;
