import { z } from 'zod';
import { ALLOWED_TYPES } from '../domain/file-types.js';

export const FileIdSchema = z.string().regex(/^[A-Za-z0-9_-]{10,24}$/, 'Not a valid file id');

/** Same shape the app sends today (docs 03): { name, type, data: base64 }. */
export const UploadSchema = z.object({
  name: z.string().trim().min(1).max(255),
  type: z.enum(ALLOWED_TYPES, { message: 'Only photos (JPEG, PNG, WebP, GIF) and PDF files can be attached' }),
  data: z.string().min(4),
});
export type UploadDto = z.infer<typeof UploadSchema>;

export const ATTACH_TARGETS = [
  'collection', 'supplierPayment', 'factoryPayment', 'expense', 'advance', 'investorTxn', 'transfer', 'taxPayment', 'expenseEntry',
] as const;
export type AttachTarget = (typeof ATTACH_TARGETS)[number];

/** docs 03 `attach` / `detach`: { target, id, file } */
export const AttachSchema = z.object({
  target: z.enum(ATTACH_TARGETS),
  id: z.uuid(),
  file: FileIdSchema,
});
export type AttachDto = z.infer<typeof AttachSchema>;
