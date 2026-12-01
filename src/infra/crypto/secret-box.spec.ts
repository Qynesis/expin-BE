import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SecretBox } from './secret-box.js';

describe('SecretBox', () => {
  it('seals and opens, with a fresh IV each time', () => {
    const box = new SecretBox(randomBytes(32));
    const a = box.seal({ apiKey: 'k-1234' });
    expect(a.startsWith('v1:')).toBe(true);
    expect(a).not.toBe(box.seal({ apiKey: 'k-1234' }));
    expect(box.open(a)).toEqual({ apiKey: 'k-1234' });
  });
  it('reads values sealed with the old key while rotating', () => {
    const oldKey = randomBytes(32);
    const sealed = new SecretBox(oldKey).seal({ token: 't' });
    expect(new SecretBox(randomBytes(32), oldKey).open(sealed)).toEqual({ token: 't' });
    expect(() => new SecretBox(randomBytes(32)).open(sealed)).toThrow(/SECRETS_KEY/);
  });
  it('refuses a tampered value', () => {
    const box = new SecretBox(randomBytes(32));
    const parts = box.seal({ a: 1 }).split(':');
    parts[3] = Buffer.from('tampered').toString('base64');
    expect(() => box.open(parts.join(':'))).toThrow();
  });
});
