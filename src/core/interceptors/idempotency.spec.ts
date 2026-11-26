import { describe, expect, it } from 'vitest';
import { fingerprint, stableJson } from './idempotency.interceptor.js';

describe('idempotency fingerprint', () => {
  it('ignores key order in the body', () => {
    expect(stableJson({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe(stableJson({ a: [2, { c: 2, d: 1 }], b: 1 }));
    expect(fingerprint('POST', '/invoices', { a: 1, b: 2 })).toBe(fingerprint('POST', '/invoices', { b: 2, a: 1 }));
  });
  it('differs for another body, route or method', () => {
    const base = fingerprint('POST', '/collections', { amount: 100 });
    expect(fingerprint('POST', '/collections', { amount: 101 })).not.toBe(base);
    expect(fingerprint('POST', '/expenses', { amount: 100 })).not.toBe(base);
    expect(fingerprint('PATCH', '/collections', { amount: 100 })).not.toBe(base);
  });
  it('handles empty bodies', () => {
    expect(stableJson(undefined)).toBe('null');
    expect(fingerprint('POST', '/x', undefined)).toBe(fingerprint('POST', '/x', null));
  });
});

import { Observable, firstValueFrom, timeout } from 'rxjs';
import { vi } from 'vitest';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { DomainError } from '../../common/errors/domain.error.js';
import type { PrismaService } from '../../infra/prisma/prisma.service.js';
import { IdempotencyInterceptor } from './idempotency.interceptor.js';

function setup() {
  const prisma = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    idempotencyKey: { update: vi.fn().mockResolvedValue({}), deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
  const req = { method: 'POST', url: '/api/v1/collections', route: { path: '/api/v1/collections' }, headers: { 'idempotency-key': 'key-12345678' }, body: { amount: 1 }, user: { userId: 'u1' } };
  const ctx = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
  return { prisma, ctx, interceptor: new IdempotencyInterceptor(prisma as unknown as PrismaService) };
}
/** A handler that answers after `ms` (like a slow save). Unsubscribing does not stop the save. */
const after = <T>(ms: number, fn: () => T): CallHandler => ({
  handle: () =>
    new Observable<T>((s) => {
      setTimeout(() => {
        try {
          s.next(fn());
          s.complete();
        } catch (e) {
          s.error(e);
        }
      }, ms);
    }),
});

describe('idempotency and time-outs', () => {
  it('stores the answer even when the client side timed out first', async () => {
    const { prisma, ctx, interceptor } = setup();
    const call = interceptor.intercept(ctx, after(40, () => ({ id: 'CL-1' })));
    await expect(firstValueFrom(call.pipe(timeout(5)))).rejects.toThrow();
    await new Promise((r) => setTimeout(r, 80));
    expect(prisma.idempotencyKey.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 200, response: { id: 'CL-1' } }) }));
    expect(prisma.idempotencyKey.deleteMany).not.toHaveBeenCalled();
  });
  it('releases the key when the change is refused', async () => {
    const { prisma, ctx, interceptor } = setup();
    const call = interceptor.intercept(ctx, after(1, () => { throw new DomainError(400, 'no'); }));
    await expect(firstValueFrom(call)).rejects.toThrow('no');
    expect(prisma.idempotencyKey.deleteMany).toHaveBeenCalled();
    expect(prisma.idempotencyKey.update).not.toHaveBeenCalled();
  });
});
