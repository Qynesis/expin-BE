import { InvoicesService } from './services/invoices.service.js';
import { describe, expect, it } from 'vitest';
import { todayISO } from '../../common/dates.js';
import type { Db } from '../../shared/domain/types.js';
import type { AuthUser } from '../auth/types/auth-context.js';
import { billApprovalNotices } from '../notifications/services/notifications.service.js';
import { DeclineSchema, InvoiceSchema, InvoiceListQuery } from './dto/sales.dto.js';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const who = (roleKey: string, userId = U(9)): AuthUser => ({ sessionId: 's', requestId: 'r', ip: '', userId, name: 'X', roleId: 'r', roleKey, perms: {}, see: {}, employeeId: null });
const today = todayISO();

const db = (status: string, approval: object) =>
  ({
    dealers: [{ id: U(1), name: 'Rahim Traders' }],
    invoices: [{ id: status === 'final' ? 'SB-7' : U(2), uuid: U(2), status, date: today, dealerId: U(1), lines: [{ productId: U(3), qty: 10, price: 150 }], discount: 0, approval }],
  }) as unknown as Db;

describe('bill approval alerts', () => {
  it('a waiting bill: admins see it, others do not', () => {
    const d = db('pending', { submittedBy: U(5), submittedByName: 'Karim', submittedOn: today });
    const [n] = billApprovalNotices(d, who('admin'));
    expect(n.title).toBe('Bill waiting for approval: Rahim Traders, Tk 1,500');
    expect(n.kind).toBe('sales');
    expect(billApprovalNotices(d, who('sales', U(5)))).toHaveLength(0);
  });

  it('the answer goes to the person who sent it', () => {
    const ok = db('final', { submittedBy: U(5), decidedBy: U(9), decidedByName: 'Admin', decidedOn: today });
    expect(billApprovalNotices(ok, who('sales', U(5)))[0].title).toBe('Bill SB-7 approved');
    expect(billApprovalNotices(ok, who('sales', U(6)))).toHaveLength(0);
    const no = db('declined', { submittedBy: U(5), decidedOn: today, note: 'Price too low' });
    expect(billApprovalNotices(no, who('sales', U(5)))[0].title).toBe('Bill declined: Price too low');
  });
});

describe('bill bodies', () => {
  const base = { dealerId: U(1), date: today, lines: [{ productId: U(3), qty: 1, price: 10 }] };
  it('office costs: kind, amount above zero, method', () => {
    expect(InvoiceSchema.safeParse({ ...base, officeCosts: [{ kind: 'transport', amount: 300, method: 'Cash' }] }).success).toBe(true);
    const bad = InvoiceSchema.safeParse({ ...base, officeCosts: [{ kind: 'cod', amount: 0, method: 'Cash' }] });
    expect(bad.success).toBe(false);
    expect(JSON.stringify(bad.error)).toContain('Each company cost needs an amount above zero.');
    expect(InvoiceSchema.safeParse({ ...base, officeCosts: [{ kind: 'fuel', amount: 5, method: 'Cash' }] }).success).toBe(false);
    expect(InvoiceSchema.safeParse({ ...base, officeCosts: Array.from({ length: 21 }, () => ({ kind: 'other', amount: 1, method: 'Cash' })) }).success).toBe(false);
  });
  it('submit, decline reason, list filters', () => {
    expect(InvoiceSchema.parse({ ...base, submit: true }).submit).toBe(true);
    expect(DeclineSchema.safeParse({ reason: 'no' }).success).toBe(false);
    expect(InvoiceListQuery.parse({ status: 'pending', mine: 'true' })).toMatchObject({ status: 'pending', mine: true });
  });
});

describe('invoice permissions', () => {
  const reached = new Error('transaction reached');
  const prisma = { tx: () => { throw reached; } };
  const service = new InvoicesService(prisma as never, {} as never, {} as never, {} as never);
  const bill = InvoiceSchema.parse({ dealerId: U(1), date: today, lines: [{ productId: U(3), qty: 1, price: 10 }] });

  it.each([
    ['superadmin', [], true, true],
    ['admin', ['records.edit'], true, true],
    ['admin', [], false, true],
    ['sales', ['records.edit'], false, false],
  ] as const)('%s with grants %j', async (role, grants, edit, approve) => {
    const actor: AuthUser = { ...who(role), grants, perms: { sell: 'edit', deliveries: 'edit' } };
    const editResult = edit ? reached : /Superadmin/;
    expect(() => service.save(actor, bill, U(2))).toThrow(editResult);
    await expect(service.saveReplacements(actor, U(2), { date: today, lines: [] })).rejects.toThrow(editResult);
    expect(() => service.approve(actor, U(2), { date: today, note: '' })).toThrow(approve ? reached : /Only an admin/);
    expect(() => service.save(actor, { ...bill, final: true })).toThrow(approve ? reached : /Only an admin/);
    expect(() => service.save(actor, bill)).toThrow(reached);
  });
});
