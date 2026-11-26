import { z } from 'zod';
import { name, uuid } from '../../../common/validation.js';

export const CategorySchema = z.object({
  name,
  parentId: z.preprocess((v) => (v === '' ? null : v), z.union([z.null(), uuid]).optional()),
});
export type CategoryDto = z.infer<typeof CategorySchema>;
