import { hashPassword, needsRehash, verifyPassword } from './password.js';

describe('password hashing (scrypt)', () => {
  it('verifies the right password and refuses a wrong one', async () => {
    const h = await hashPassword('Correct horse 1');
    expect(h.startsWith('scrypt$32768$8$1$')).toBe(true);
    expect(await verifyPassword('Correct horse 1', h)).toBe(true);
    expect(await verifyPassword('correct horse 1', h)).toBe(false);
  });

  it('salts every hash', async () => {
    expect(await hashPassword('same')).not.toBe(await hashPassword('same'));
  });

  it('refuses malformed or abusive stored hashes instead of crashing', async () => {
    expect(await verifyPassword('x', 'plain-text')).toBe(false);
    expect(await verifyPassword('x', 'scrypt$999999999$8$1$AA==$AA==')).toBe(false);
  });

  it('asks for a rehash when parameters are weaker than today', () => {
    expect(needsRehash('scrypt$16384$8$1$AA==$AA==')).toBe(true);
    expect(needsRehash('scrypt$32768$8$1$AA==$AA==')).toBe(false);
  });
});
