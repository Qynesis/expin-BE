import { describe, expect, it } from 'vitest';
import { mayCorrect, requireCorrection } from '../../common/access.js';
import type { AuthUser } from '../auth/types/auth-context.js';
import { CollectionEditSchema, RemoveQuery, TransferEditSchema } from './dto/corrections.dto.js';

const who = (roleKey: string, grants: string[] = []): AuthUser => ({
  sessionId: 's', requestId: 'r', ip: '', userId: 'u', name: 'X', roleId: 'r', roleKey, perms: {}, see: {}, employeeId: null, grants,
});

describe('who may correct saved records', () => {
  it('the Superadmin always may', () => {
    expect(mayCorrect(who('superadmin'), 'records.edit')).toBe(true);
    expect(mayCorrect(who('superadmin'), 'records.delete')).toBe(true);
  });

  it('an admin only with the grant, each right on its own', () => {
    expect(mayCorrect(who('admin'), 'records.edit')).toBe(false);
    expect(mayCorrect(who('admin', ['records.edit']), 'records.edit')).toBe(true);
    expect(mayCorrect(who('admin', ['records.edit']), 'records.delete')).toBe(false);
    expect(mayCorrect(who('admin', ['records.edit', 'records.delete']), 'records.delete')).toBe(true);
  });

  it('nobody else, even holding a grant', () => {
    expect(mayCorrect(who('accountant', ['records.edit', 'records.delete']), 'records.edit')).toBe(false);
    expect(() => requireCorrection(who('accountant'), 'records.delete')).toThrow(/Only the Superadmin, or an admin they allow, can remove/);
    expect(() => requireCorrection(who('admin'), 'records.edit')).toThrow(/unless they allow you/);
  });
});

describe('correction bodies', () => {
  it('need a reason and at least one change', () => {
    expect(CollectionEditSchema.safeParse({ amount: 500 }).success).toBe(false); // no reason
    expect(CollectionEditSchema.safeParse({ reason: 'typed wrong' }).success).toBe(false); // nothing to change
    expect(CollectionEditSchema.safeParse({ amount: 500, reason: 'typed wrong' }).success).toBe(true);
    expect(CollectionEditSchema.safeParse({ amount: 0, reason: 'typed wrong' }).success).toBe(false);
    expect(CollectionEditSchema.safeParse({ invoiceId: null, reason: 'not for that bill' }).success).toBe(true);
  });

  it('removal needs a reason', () => {
    expect(RemoveQuery.safeParse({}).success).toBe(false);
    expect(RemoveQuery.safeParse({ reason: 'no' }).success).toBe(false);
    expect(RemoveQuery.safeParse({ reason: 'entered twice' }).success).toBe(true);
  });

  it('transfer fields', () => {
    expect(TransferEditSchema.safeParse({ to: 'Bank', reason: 'wrong account' }).success).toBe(true);
  });
});
