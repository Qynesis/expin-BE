import { z } from 'zod';
import { qty, uuid } from '../../../common/validation.js';

export const ScanModes = ['lookup', 'factory_receive', 'purchase_receive', 'delivery', 'return_in', 'stock_count'] as const;

/**
 * One scan at a desk. `ref` is the document being counted against:
 *   delivery         the bill number (SB-1042) or id
 *   return_in        the bill or the delivery challan (DL-58)
 *   factory_receive  the factory order (FO-12)
 *   purchase_receive the supplier bill's id
 * `counted` is what this desk has already counted in this session, per product id, so the server
 * can say "only 6 more" before anything is saved.
 */
export const ScanSchema = z.object({
  mode: z.enum(ScanModes),
  text: z.string().trim().min(1, 'Nothing was scanned').max(128),
  ref: z.string().trim().max(64).default(''),
  counted: z.record(uuid, qty.refine((n) => n >= 0)).default({}),
  siteId: uuid.optional(),
});
export type ScanDto = z.infer<typeof ScanSchema>;

export const ScanLogQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(200).default(50),
  mode: z.enum(ScanModes).optional(),
  ref: z.string().trim().max(64).optional(),
});
export type ScanLogQueryDto = z.infer<typeof ScanLogQuery>;
