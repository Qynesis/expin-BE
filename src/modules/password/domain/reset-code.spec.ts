import { cleanCode, codeMatches, hashCode, newCode } from './reset-code.js';

const SECRET = 'a'.repeat(40);

describe('verification codes', () => {
  it('are always 6 digits, leading zeros kept', () => {
    for (let i = 0; i < 500; i++) expect(newCode()).toMatch(/^\d{6}$/);
  });

  it('are spread out (no obvious repeats in a small sample)', () => {
    expect(new Set(Array.from({ length: 200 }, newCode)).size).toBeGreaterThan(190);
  });

  it('match only the same code for the same reset', () => {
    const hash = hashCode(SECRET, 'reset-1', '042917');
    expect(codeMatches(SECRET, 'reset-1', '042917', hash)).toBe(true);
    expect(codeMatches(SECRET, 'reset-1', '042918', hash)).toBe(false);
    expect(codeMatches(SECRET, 'reset-2', '042917', hash)).toBe(false); // a code is bound to its reset
  });

  it('cannot be checked without the secret key', () => {
    const hash = hashCode(SECRET, 'reset-1', '042917');
    expect(codeMatches('b'.repeat(40), 'reset-1', '042917', hash)).toBe(false);
  });

  it('never store the code itself', () => {
    expect(hashCode(SECRET, 'r', '042917')).not.toContain('042917');
  });

  it('a damaged stored hash is a mismatch, not a crash', () => {
    expect(codeMatches(SECRET, 'r', '042917', 'zz')).toBe(false);
  });

  it('ignore spaces and dashes people type', () => {
    expect(cleanCode(' 042 917 ')).toBe('042917');
    expect(cleanCode('042-917')).toBe('042917');
  });
});
