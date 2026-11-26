import { maskEmail, maskPhone, normalizeEmail, normalizePhone, parseIdentifier } from './identity.js';

describe('normalizePhone', () => {
  it.each([
    ['01711223344', '8801711223344'],
    ['01711-223344', '8801711223344'],
    ['017 1122 3344', '8801711223344'],
    ['+8801711223344', '8801711223344'],
    ['8801711223344', '8801711223344'],
    ['008801711223344', '8801711223344'],
    ['+971 50 123 4567', '971501234567'],
  ])('%s → %s', (input, out) => expect(normalizePhone(input)).toBe(out));

  it.each(['12345', '01211223344', 'abc', '', '+12'])('rejects %s', (input) => expect(normalizePhone(input)).toBeNull());
});

describe('normalizeEmail', () => {
  it('lower-cases and trims', () => expect(normalizeEmail('  Rahim@Shop.COM ')).toBe('rahim@shop.com'));
  it.each(['rahim', 'rahim@', '@shop.com', 'a b@shop.com', 'r@shop'])('rejects %s', (e) => expect(normalizeEmail(e)).toBeNull());
});

describe('parseIdentifier', () => {
  it('an @ means email', () => expect(parseIdentifier('X@Y.com')).toEqual({ kind: 'email', value: 'x@y.com' }));
  it('otherwise phone', () => expect(parseIdentifier('01711223344')).toEqual({ kind: 'phone', value: '8801711223344' }));
  it('garbage is null', () => expect(parseIdentifier('hello')).toBeNull());
});

describe('masking for logs', () => {
  it('never shows a whole phone', () => expect(maskPhone('8801711223344')).toBe('88017••••44'));
  it('never shows a whole email', () => expect(maskEmail('rahim@shop.com')).toBe('ra•••@shop.com'));
});
