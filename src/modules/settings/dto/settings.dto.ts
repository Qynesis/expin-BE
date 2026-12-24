import { z } from 'zod';
import { name, note } from '../../../common/validation.js';

// ------------------------------------------------------------------ custom fields
export const FieldSchema = z
  .object({
    entity: z.enum(['product', 'supplier', 'dealer', 'shipment', 'factoryOrder']),
    label: name,
    type: z.enum(['text', 'number', 'date', 'select']).default('text'),
    options: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
  })
  .refine((f) => f.type !== 'select' || f.options.length > 0, { message: 'A list field needs at least one option', path: ['options'] });
export type FieldDto = z.infer<typeof FieldSchema>;
export const FieldListQuery = z.object({ entity: z.enum(['product', 'supplier', 'dealer', 'shipment', 'factoryOrder']).optional() });
export type FieldListQueryDto = z.infer<typeof FieldListQuery>;

// ------------------------------------------------------------------ account heads
export const AccountHeadSchema = z.object({
  name: z.string().trim().min(1, 'Name the account, e.g. Rent or Bank charges').max(60),
  code: z.string().trim().max(20).default(''),
  group: z.enum(['expense', 'income']).default('expense'),
  note,
  /** Offered on bills as a company cost of the sale (docs 14). Ignored unless group = expense. */
  salesCost: z.boolean().default(false),
}).transform((h) => ({ ...h, salesCost: h.group === 'expense' && h.salesCost }));
export type AccountHeadDto = z.infer<typeof AccountHeadSchema>;
export const ArchiveSchema = z.object({ archived: z.boolean() });
export type ArchiveDto = z.infer<typeof ArchiveSchema>;
export const HeadListQuery = z.object({
  group: z.enum(['expense', 'income']).optional(),
  archived: z.preprocess((v) => (v === 'true' ? true : v === 'false' ? false : v), z.boolean().optional()),
});
export type HeadListQueryDto = z.infer<typeof HeadListQuery>;

// ------------------------------------------------------------------ courier and messaging settings
const PROVIDER = z.enum(['steadfast', 'pathao', 'redx', 'manual', 'demo']);
/** CourierSettings (the app's types.ts). API keys are not part of it. */
export const CourierSettingsSchema = z.object({
  provider: PROVIDER,
  autoBook: z.boolean().default(false),
  enabled: z.array(PROVIDER).max(5).optional(),
  testMode: z.boolean().default(false),
});
export type CourierSettingsDto = z.infer<typeof CourierSettingsSchema>;

const KIND = z.enum(['estimate', 'invoice', 'payment', 'reminder', 'occasional', 'delivery']);
const CHANNEL = z.enum(['whatsapp', 'sms']);
/** MessagingSettings (the app's types.ts). `lastReminderRun` is kept by the server. */
export const MessagingSettingsSchema = z.object({
  whatsapp: z.enum(['off', 'link', 'cloud']).default('link'),
  sms: z.enum(['off', 'gateway']).default('off'),
  auto: z.partialRecord(KIND, z.array(CHANNEL).max(2)).default({}),
  reminderDays: z.number().int().min(0).max(365).default(7),
  templates: z.partialRecord(KIND, z.string().max(1000)).default({}),
  testMode: z.boolean().default(false),
});
export type MessagingSettingsDto = z.infer<typeof MessagingSettingsSchema>;
