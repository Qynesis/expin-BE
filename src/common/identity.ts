/**
 * Sign-in identifiers. People sign in with an email OR a phone number, typed any way they like.
 *
 * Phones are stored as digits in international form without "+": 8801711223344.
 *   01711-223344, +880 1711 223344, 8801711223344  → 8801711223344   (Bangladesh local form)
 *   +971 50 123 4567                                → 971501234567
 */
const BD_LOCAL = /^01[3-9]\d{8}$/;

/** Normalised phone, or null when it can't be a phone number. */
export function normalizePhone(input: string): string | null {
  const raw = input.trim();
  const plus = raw.startsWith('+') || raw.startsWith('00');
  const digits = raw.replace(/\D/g, '').replace(/^00/, '');
  if (!plus && BD_LOCAL.test(digits)) return `88${digits}`;
  if (/^8801[3-9]\d{8}$/.test(digits)) return digits;
  if (plus && /^[1-9]\d{7,14}$/.test(digits)) return digits;
  return null;
}

/** Lower-cased email, or null when it is not one. */
export function normalizeEmail(input: string): string | null {
  const e = input.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 254 ? e : null;
}

export type Identifier = { kind: 'email'; value: string } | { kind: 'phone'; value: string };

/** What someone typed in the "email or phone" box. */
export function parseIdentifier(input: string): Identifier | null {
  if (input.includes('@')) {
    const value = normalizeEmail(input);
    return value ? { kind: 'email', value } : null;
  }
  const value = normalizePhone(input);
  return value ? { kind: 'phone', value } : null;
}

/** For logs: 01711••••44. Never log a full phone number (docs 05 §5.7). */
export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return '';
  return phone.length > 6 ? `${phone.slice(0, 5)}••••${phone.slice(-2)}` : '••••';
}

export function maskEmail(email: string | null | undefined): string {
  if (!email) return '';
  const [user, host] = email.split('@');
  return `${user.slice(0, 2)}•••@${host}`;
}
