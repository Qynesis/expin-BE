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
