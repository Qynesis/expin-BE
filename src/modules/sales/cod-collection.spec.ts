/**
 * docs 14 §7a: cash on delivery. The cash taken when a COD bill is delivered is an ordinary
 * collection; delivery and transport staff may record it (only that, at most the bill's due).
 */
import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { DomainError } from '../../common/errors/domain.error.js';
import type { AuthUser } from '../auth/types/auth-context.js';
import { InvoiceSchema } from './dto/sales.dto.js';
import { DealersService } from './services/dealers.service.js';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DEALER = U(1), BILL = U(2);
const who = (perms: Record<string, string>): AuthUser =>
  ({ sessionId: 's', requestId: 'r', ip: '', userId: U(9), name: 'X', roleId: 'r', roleKey: 'custom', perms, see: {}, employeeId: null }) as unknown as AuthUser;

function service(terms: 'cod' | 'credit', due: number) {
  const created = vi.fn(async ({ data }: { data: { amount: Prisma.Decimal } }) => ({ id: U(7), ...data }));
  const tx = {
    $queryRaw: vi.fn(async () => []),
    dealer: { findUnique: vi.fn(async () => ({ id: DEALER })) },
    invoice: { findUnique: vi.fn(async () => ({ dealerId: DEALER, status: 'final', terms, no: 'SB-9' })) },
    employee: { findUnique: vi.fn() },
    collection: { create: created },
    company: { update: vi.fn(), upsert: vi.fn() },
    counter: { upsert: vi.fn() },
  };
  const prisma = { tx: (fn: (t: typeof tx) => unknown) => fn(tx) };
  const svc = new DealersService(prisma as never, { inTx: vi.fn() } as never);
  vi.spyOn(svc, 'ledger').mockResolvedValue({ debts: [{ id: BILL, out: new Prisma.Decimal(due) }] } as never);
  vi.spyOn(svc, 'dueOf').mockResolvedValue(new Prisma.Decimal(due) as never);
  return { svc, created };
}
const pay = (amount: number) => ({ dealerId: DEALER, invoiceId: BILL as string | undefined, date: '2026-12-01', amount, method: 'Cash', attachments: [] });
/** The HTTP status a call ends in (the service may throw before it returns a promise; Nest handles both). */
const status = async (call: () => unknown) => Promise.resolve().then(call).then(() => 200, (e: unknown) => (e instanceof DomainError ? e.status : 500));

vi.mock('../../infra/prisma/counters.js', () => ({ bumpBooksVersion: vi.fn() }));

describe('cash on delivery (docs 14 §7a)', () => {
  const driver = who({ deliveries: 'edit' });

  it('a bill may take any advance, COD or credit; never more than the total', () => {
    const base = { dealerId: DEALER, date: '2026-12-01', lines: [{ productId: U(3), qty: 1, price: 100 }] };
    expect(InvoiceSchema.parse({ ...base, terms: 'cod', received: 30 }).received).toBe(30);
    expect(InvoiceSchema.parse({ ...base, terms: 'cod' }).received).toBe(0);
  });

  it('delivery staff collect the cash of a COD bill, up to its due', async () => {
    const { svc, created } = service('cod', 500);
    expect(await status(() => svc.collect(driver, pay(500) as never))).toBe(200);
    expect(created).toHaveBeenCalledOnce();
    await expect(svc.collect(driver, pay(500.01) as never)).rejects.toThrow('Collected now can be at most the 500 still due on SB-9.');
  });

  it('delivery staff take no other payments', async () => {
    expect(await status(() => service('credit', 500).svc.collect(driver, pay(100) as never))).toBe(403);
    expect(await status(() => service('cod', 500).svc.collect(driver, { ...pay(100), invoiceId: undefined } as never))).toBe(403);
    expect(await status(() => service('cod', 500).svc.collect(who({ deliveries: 'view' }), pay(100) as never))).toBe(403);
  });

  it('cashbook keeps taking any payment, also above a COD bill\'s due (an advance)', async () => {
    expect(await status(() => service('cod', 500).svc.collect(who({ cashbook: 'edit' }), pay(800) as never))).toBe(200);
  });
});
