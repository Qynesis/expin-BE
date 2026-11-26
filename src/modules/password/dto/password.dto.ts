import { z } from 'zod';
import { password } from '../../../common/validation.js';
import { cleanCode } from '../domain/reset-code.js';

/** Email or phone, as on the sign-in screen. */
const login = z.string().trim().min(3, 'Enter your email or phone number').max(254);
const code = z
  .string()
  .transform(cleanCode)
  .pipe(z.string().regex(/^\d{6}$/, 'Enter the 6-digit code from the email'));

/** Step 1: send a code to the account's email. */
export const ForgotPasswordSchema = z.object({ login });
export type ForgotPasswordDto = z.infer<typeof ForgotPasswordSchema>;

/** Step 2 (optional): is this code right? Lets the app move to the "new password" screen. */
export const VerifyCodeSchema = z.object({ login, code });
export type VerifyCodeDto = z.infer<typeof VerifyCodeSchema>;

/** Step 3: set the new password with the code. */
export const ResetPasswordSchema = z.object({ login, code, password });
export type ResetPasswordDto = z.infer<typeof ResetPasswordSchema>;
