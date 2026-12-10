import { z } from 'zod';
import { email, name, password, phone, uuid } from '../../../common/validation.js';

export const LoginSchema = z.object({
  /** Email or phone number, typed any way: "01711-223344", "+8801711223344", "Rahim@Shop.com". */
  login: z.string().trim().min(3, 'Enter your email or phone number').max(254),
  password: z.string().min(1, 'Enter your password').max(128),
});
export type LoginDto = z.infer<typeof LoginSchema>;

export const ChangeOwnPasswordSchema = z.object({
  current: z.string().min(1, 'Enter your current password').max(128),
  next: password,
});
export type ChangeOwnPasswordDto = z.infer<typeof ChangeOwnPasswordSchema>;

/** PATCH /api/v1/me – the Superadmin's own name, email, phone ('' or null clears them) and linked employee. */
export const UpdateOwnProfileSchema = z.object({
  name: name.optional(),
  email: z.preprocess((v) => (v === '' ? null : v), z.union([z.null(), email]).optional()),
  phone: z.preprocess((v) => (v === '' ? null : v), z.union([z.null(), phone]).optional()),
  /** Link the Superadmin's own login to an employee (opens My work); null unlinks. */
  employeeId: z.preprocess((v) => (v === '' ? null : v), z.union([z.null(), uuid]).optional()),
});
export type UpdateOwnProfileDto = z.infer<typeof UpdateOwnProfileSchema>;
