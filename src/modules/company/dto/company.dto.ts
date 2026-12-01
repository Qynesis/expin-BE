import { z } from 'zod';
import { name, shortText } from '../../../common/validation.js';

export const BUSINESS_TYPES = ['general', 'garments', 'food', 'machinery', 'electronics', 'toys', 'medical'] as const;

export const UpdateCompanySchema = z.object({
  name: name.optional(),
  tagline: shortText.optional(),
  phone: z.string().trim().max(40).optional(),
  address: z.string().trim().max(500).optional(),
  invoicePrefix: z.string().trim().max(12).regex(/^[A-Za-z0-9-]*$/, 'Letters, digits and dashes only').optional(),
  invoiceNote: z.string().trim().max(1000).optional(),
  businessTypes: z.array(z.enum(BUSINESS_TYPES)).min(1).optional(),
});
export type UpdateCompanyDto = z.infer<typeof UpdateCompanySchema>;

/** The company logo, as the app sends files: { name?, type, data: base64 }. PNG, JPEG or WebP, up to 512 KB. */
export const LogoSchema = z.object({
  name: z.string().trim().max(255).optional(),
  type: z.enum(['image/png', 'image/jpeg', 'image/webp'], { message: 'The logo must be a PNG, JPEG or WebP picture' }),
  data: z.string().min(4),
});
export type LogoDto = z.infer<typeof LogoSchema>;
export const LogoIdSchema = z.string().regex(/^[A-Za-z0-9_-]{10,24}$/, 'Not a valid logo id');
