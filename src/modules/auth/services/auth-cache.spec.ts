import { describe, expect, it } from 'vitest';
import { AuthCache, forgetSignedInUsers, onForgetSignedInUsers, type CachedUser } from './auth-cache.js';

const user = { sessionId: 's', userId: 'u', name: 'A', roleId: 'r', roleKey: 'admin', perms: {}, see: {}, employeeId: null } as unknown as CachedUser;

describe('AuthCache', () => {
  it('remembers a sign-in for the TTL only', () => {
    const c = new AuthCache(1000);
    c.set('d', user, 10_000, 0);
    expect(c.get('d', 999)).toBe(user);
    expect(c.get('d', 1000)).toBeNull();
  });
  it('never outlives the session itself', () => {
    const c = new AuthCache(60_000);
    c.set('d', user, 500, 0);
    expect(c.get('d', 499)).toBe(user);
    expect(c.get('d', 500)).toBeNull();
  });
  it('TTL 0 turns it off', () => {
    const c = new AuthCache(0);
    c.set('d', user, 10_000, 0);
    expect(c.get('d', 1)).toBeNull();
  });
  it('a user, role or session change clears every cache at once', () => {
    const c = new AuthCache(60_000);
    const off = onForgetSignedInUsers(() => c.clear());
    c.set('d', user, Date.now() + 60_000);
    forgetSignedInUsers();
    expect(c.get('d')).toBeNull();
    off();
  });
  it('stays bounded', () => {
    const c = new AuthCache(60_000);
    for (let i = 0; i < 6000; i++) c.set(`d${i}`, user, 1e15, 0);
    expect(c.size).toBeLessThanOrEqual(5000);
    expect(c.get('d5999', 1)).toBe(user);
  });
});
