/**
 * Verification codes for "forgot password". Pure functions, tested in reset-code.spec.ts.
 *
 *   code   6 digits from a cryptographic random source (randomInt), e.g. "042917"
 *   store  only HMAC-SHA256(AUTH_CODE_SECRET, resetId + ":" + code). Six digits are easy to try
 *          one by one against a plain hash; with the secret key a stolen database row is useless.
 *   check  constant-time comparison, so response timing reveals nothing about the code
 */
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

export const CODE_LENGTH = 6;

export function newCode(): string {
  return String(randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, '0');
}

export function hashCode(secret: string, resetId: string, code: string): string {
  return createHmac('sha256', secret).update(`${resetId}:${code}`).digest('hex');
}

export function codeMatches(secret: string, resetId: string, code: string, storedHash: string): boolean {
  const actual = Buffer.from(hashCode(secret, resetId, code), 'hex');
  const expected = Buffer.from(storedHash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** What people type: spaces and dashes are ignored ("042 917", "042-917"). */
export const cleanCode = (input: string): string => input.replace(/[\s-]/g, '');
