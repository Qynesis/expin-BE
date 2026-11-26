import { z } from 'zod';
import { email } from '../../../common/validation.js';

export const EmailListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(200).default(25),
  status: z.enum(['queued', 'sending', 'sent', 'failed']).optional(),
  to: z.string().trim().max(254).optional(),
  template: z.string().trim().max(60).optional(),
});
export type EmailListQueryDto = z.infer<typeof EmailListQuery>;

/** POST /api/v1/emails/test – to your own email unless `to` is given. */
export const TestEmailSchema = z.object({
  to: z.preprocess((v) => (v === '' || v === null ? undefined : v), email.optional()),
});
export type TestEmailDto = z.infer<typeof TestEmailSchema>;
