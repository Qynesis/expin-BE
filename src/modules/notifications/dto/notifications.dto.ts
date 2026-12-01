import { z } from 'zod';

export const NoticeQuery = z.object({
  /** only the ones not read yet */
  unread: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  kind: z.enum(['money', 'stock', 'delivery', 'trade', 'factory', 'transport', 'sales', 'accounts', 'messages', 'people']).optional(),
});
export type NoticeQueryDto = z.infer<typeof NoticeQuery>;

export const MarkReadSchema = z.object({ ids: z.array(z.string().trim().min(1).max(200)).min(1, 'Pick at least one alert').max(500) });
export type MarkReadDto = z.infer<typeof MarkReadSchema>;
