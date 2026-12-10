import { describe, expect, it } from 'vitest';
import type { Db } from '../../shared/domain/types.js';
import type { AuthUser } from '../auth/types/auth-context.js';
import { completeDb } from './books-import.js';
import { maskForRole } from './books-mask.js';

const who = (perms: Record<string, string>, employeeId: string | null = 'e1'): AuthUser =>
  ({ sessionId: 's', requestId: 'r', ip: '', userId: 'u1', name: 'Rina', roleId: 'r', roleKey: 'staff', perms, see: {}, employeeId }) as unknown as AuthUser;

const inv = (id: string, dealerId: string, soldBy: string) => ({ id, uuid: id, date: '2026-11-05', dealerId, soldBy, status: 'final', lines: [], total: 100, received: 0 });
const books = (): Db =>
  completeDb({
    v: 1, seq: { id: 0, ts: 0, inv: 1 }, company: { name: 'Co' }, users: [{ id: 'u1', employeeId: 'e1' }, { id: 'u2', employeeId: 'e2' }], roles: [], products: [], factoryOrders: [], imports: [], purchases: [], productions: [], estimates: [],
    employees: [{ id: 'e1', name: 'Rina', salary: 0 }, { id: 'e2', name: 'Karim', salary: 30000 }],
    dealers: [{ id: 'd1', name: 'Mine', salesId: 'e1' }, { id: 'd2', name: 'Other', salesId: 'e2' }],
    invoices: [inv('INV-1', 'd1', 'e2'), inv('INV-2', 'd2', 'e1'), inv('INV-3', 'd2', 'e2')],
    collections: [{ id: 'c1', dealerId: 'd1', invoiceId: 'INV-1', amount: 10, collectedBy: 'e2' }, { id: 'c2', dealerId: 'd2', invoiceId: 'INV-3', amount: 10, collectedBy: 'e2' }],
    returns: [{ id: 'r1', dealerId: 'd1', invoiceId: 'INV-1', lines: [], credit: 5 }, { id: 'r2', dealerId: 'd2', invoiceId: 'INV-3', lines: [], credit: 5 }],
    deliveries: [{ id: 'dl1', dealerId: 'd2', invoiceId: 'INV-2', lines: [] }, { id: 'dl2', dealerId: 'd2', invoiceId: 'INV-3', lines: [] }],
    payroll: [{ id: 'p1', month: '2026-11', date: '2026-11-28', method: 'Cash', lines: [{ employeeId: 'e1', kind: 'commission', amount: 4200 }, { employeeId: 'e2', kind: 'salary', amount: 30000 }] }, { id: 'p2', month: '2026-10', date: '2026-10-28', method: 'Cash', lines: [{ employeeId: 'e2', kind: 'salary', amount: 30000 }] }],
    advances: [{ id: 'a1', employeeId: 'e1', amount: 500 }, { id: 'a2', employeeId: 'e2', amount: 900 }],
  } as unknown as Db);

const ids = (xs: { id: string }[]) => xs.map((x) => x.id).sort();

describe('My work: the books a staff member sees', () => {
  it('own pay only: their payroll lines and advances, nobody else\'s', () => {
    const m = maskForRole(books(), who({ 'my-work': 'view' }));
    expect(m.payroll).toEqual([expect.objectContaining({ id: 'p1', lines: [{ employeeId: 'e1', kind: 'commission', amount: 4200 }] })]);
    expect(ids(m.advances)).toEqual(['a1']);
  });

  it('own selling: bills they sold or for their dealers, with those collections, returns, deliveries', () => {
    const m = maskForRole(books(), who({ 'my-work': 'view' }));
    expect(ids(m.invoices)).toEqual(['INV-1', 'INV-2']);
    expect(ids(m.collections)).toEqual(['c1']);
    expect(ids(m.returns ?? [])).toEqual(['r1']);
    expect(ids(m.deliveries ?? [])).toEqual(['dl1']);
  });

  it('office roles still see everything; a login with no employee sees no pay or sales', () => {
    const office = maskForRole(books(), who({ 'my-work': 'view', cashbook: 'view', sell: 'view' }));
    expect(office.payroll).toHaveLength(2);
    expect(office.invoices).toHaveLength(3);
    const none = maskForRole(books(), who({}, null));
    expect(none.payroll).toEqual([]);
    expect(none.advances).toEqual([]);
    expect(none.invoices).toEqual([]);
  });
});
