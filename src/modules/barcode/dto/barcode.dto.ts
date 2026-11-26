import { z } from 'zod';
import { uuid } from '../../../common/validation.js';

/** POST /api/v1/barcodes/labels */
export const LabelsSchema = z.object({
  productIds: z.array(uuid).min(1).max(200),
  kind: z.enum(['unit', 'carton']).default('unit'),
});
export type LabelsDto = z.infer<typeof LabelsSchema>;
