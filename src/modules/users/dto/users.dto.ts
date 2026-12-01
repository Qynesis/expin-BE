import { z } from 'zod';
import { email, name, password, phone, uuid } from '../../../common/validation.js';
import { GRANTS } from '../../../common/access.js';

/** '' and null from a form mean "not given". */
const blankToUndef = (v: unknown) => (v === '' || v === null ? undefined : v);
/** In an update: '' or null means "clear it", missing means "leave it". */
const blankToNull = (v: unknown) => (v === '' ? null : v);

const loginFields = {
  name,
  email: z.preprocess(blankToUndef, email.optional()),
  phone: z.preprocess(blankToUndef, phone.optional()),
  /** Set by the Superadmin or an admin and given to the person; they sign in with it. */
  password,
};

export const CreateUserSchema = z
  .object({ ...loginFields, roleId: uuid, employeeId: z.preprocess(blankToUndef, uuid.optional()) })
  .refine((u) => u.email || u.phone, { message: 'Give an email or a phone number (or both)', path: ['email'] });
export type CreateUserDto = z.infer<typeof CreateUserSchema>;

/** POST /api/v1/admins – the role is always Admin. */
export const CreateAdminSchema = z
  .object(loginFields)
  .refine((u) => u.email || u.phone, { message: 'Give an email or a phone number (or both)', path: ['email'] });
export type CreateAdminDto = z.infer<typeof CreateAdminSchema>;

export const UpdateUserSchema = z.object({
  name: name.optional(),
  email: z.preprocess(blankToNull, z.union([z.null(), email]).optional()),
  phone: z.preprocess(blankToNull, z.union([z.null(), phone]).optional()),
  roleId: uuid.optional(),
  employeeId: z.preprocess(blankToNull, z.union([z.null(), uuid]).optional()),
});
export type UpdateUserDto = z.infer<typeof UpdateUserSchema>;

export const SetPasswordSchema = z.object({ password });
export type SetPasswordDto = z.infer<typeof SetPasswordSchema>;

export const HoldSchema = z.object({
  reason: z.string().trim().min(3, 'Say why the account is put on hold').max(500),
});
export type HoldDto = z.infer<typeof HoldSchema>;

export const UserListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(200).default(25),
  q: z.string().trim().max(100).optional(),
  status: z.enum(['active', 'on_hold']).optional(),
  roleId: uuid.optional(),
});
export type UserListQueryDto = z.infer<typeof UserListQuery>;

/** PUT /admins/:id/grants – the whole list; [] removes every right. */
export const GrantsSchema = z.object({ grants: z.array(z.enum(GRANTS)).max(GRANTS.length) });
export type GrantsDto = z.infer<typeof GrantsSchema>;
