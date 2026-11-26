import { z } from 'zod';
import { name } from '../../../common/validation.js';
import { ROLE_PAGES } from '../domain/permissions.js';

const level = z.enum(['none', 'view', 'edit']);

/** { name, perms: { sell: 'edit', products: 'view' }, see: { cost?: boolean, profit?: boolean } } */
export const RoleSchema = z.object({
  name,
  perms: z.partialRecord(z.enum(ROLE_PAGES as unknown as [string, ...string[]]), level).default({}),
  see: z.object({ cost: z.boolean().optional(), profit: z.boolean().optional() }).default({}),
});
export type RoleDto = z.infer<typeof RoleSchema>;

export const UpdateRoleSchema = RoleSchema.partial();
export type UpdateRoleDto = z.infer<typeof UpdateRoleSchema>;
