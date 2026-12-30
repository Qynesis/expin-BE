import { describe, expect, it } from 'vitest';
import type { AuthUser } from '../auth/types/auth-context.js';
import { maskForRole } from './books-mask.js';
import { BOOK_TABLES, booksSql, type BookRows } from './books-sql.js';
import { toDb } from './books-projection.js';
import { present } from './present.js';

const empty = (): BookRows => Object.fromEntries(Object.keys(BOOK_TABLES).map((t) => [t, []])) as unknown as BookRows;
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function rows(): BookRows {
  const t = empty();
  t.Company = [{ id: 1, name: 'Star Bangla', tagline: '', phone: '', address: '', invoicePrefix: 'INV-', invoiceNote: '', logoUrl: null, openingCash: 1000, openingAccounts: {}, leaveQuota: {}, businessTypes: ['general'], salesTarget: null }];
  t.Product = [{ id: U(1), code: 'P1', name: 'Soap', categoryId: null, kind: 'finished', unit: 'ctn', pack: '', cost: 80, price: 100, stock: 10, lowAt: 0, archived: false, sources: ['factory'], custom: {}, createdAt: '2026-11-01T00:00:00Z' }];
  t.Dealer = [{ id: U(2), name: 'Rahman', owner: '', phone: '', area: '', address: '', opening: 0, terms: 'credit', creditLimit: 0, days: 30, salesId: null, courier: false, sample: false, custom: {} }];
  t.Invoice = [
    { id: U(3), no: 'INV-1', status: 'final', date: '2026-11-20', dealerId: U(2), soldById: null, terms: 'credit', discount: 0, received: 0, method: 'Cash', total: 200, stockOnDelivery: true, quoteId: null, sample: false, createdAt: '2026-11-20T05:00:00Z' },
    { id: U(4), no: null, status: 'draft', date: '2026-11-21', dealerId: U(2), soldById: null, terms: 'credit', discount: 0, received: 0, method: 'Cash', total: 0, stockOnDelivery: true, quoteId: null, sample: false, createdAt: '2026-11-21T05:00:00Z' },
  ];
  t.InvoiceLine = [{ id: U(5), invoiceId: U(3), position: 0, productId: U(1), qty: 2, price: 100, name: 'Soap', unit: 'ctn', cost: 80 }];
  t.Collection = [{ id: U(6), date: '2026-11-22', dealerId: U(2), invoiceId: U(3), amount: 50, method: 'Cash', collectedById: null, attachments: null, createdAt: '2026-11-22T05:00:00Z' }];
  t.Shipment = [{ id: U(7), no: 'EXP-001', direction: 'export', party: 'Nepal', country: 'NP', productId: U(1), productName: 'Soap', qty: 5, unit: 'ctn', lcNo: '', bank: '', usd: 100, rate: 120, unitCost: null, siteId: null, custom: {}, trade: { realisedFc: 50 }, createdAt: '2026-11-01T00:00:00Z' }];
  t.Investor = [{ id: U(8), name: 'A', phone: '', address: '', note: '', joined: '2026-11-01', status: 'active' }];
  t.Employee = [
    { id: U(9), name: 'Jamal', phone: '1', jobTitle: 'Sales', payType: 'salary', salary: 30000, rate: 2, commissionOn: 'sales', joined: '2026-01-01', kind: 'staff', department: '', address: 'Home', nid: '123', emergency: 'x', note: '', active: true, extra: [], custom: {} },
    { id: U(10), name: 'Rina', phone: '2', jobTitle: 'Sales', payType: 'salary', salary: 25000, rate: 2, commissionOn: 'sales', joined: '2026-01-01', kind: 'staff', department: '', address: 'Home', nid: '456', emergency: 'y', note: '', active: true, extra: [], custom: {} },
  ];
  t.WorkDay = [
    { id: U(11), employeeId: U(9), date: '2026-11-27', status: 'present', work: '' },
    { id: U(12), employeeId: U(10), date: '2026-11-27', status: 'absent', work: '' },
  ];
  return t;
}

const who = (over: Partial<AuthUser> = {}): AuthUser => ({ sessionId: 's', requestId: 'r', ip: '', userId: U(99), name: 'X', roleId: 'r', roleKey: 'sales', perms: {}, see: {}, employeeId: null, ...over });

describe('books SQL', () => {
  it('reads every table in one statement, never the password hash', () => {
    const sql = booksSql();
    expect(sql.startsWith('SELECT (jsonb_build_object(')).toBe(true);
    expect(sql).toContain('"Invoice"');
    expect(sql).not.toContain('passwordHash');
  });
});

describe('toDb (tables → the app\'s books)', () => {
  const db = toDb(rows());
  it('final bills use their number as id and carry the uuid; drafts keep the uuid', () => {
    expect(db.invoices.map((i) => i.id)).toEqual(['INV-1', U(4)]);
    expect((db.invoices[0] as unknown as { uuid: string }).uuid).toBe(U(3));
  });
  it('references to numbered records are translated the same way', () => {
    expect(db.collections[0].invoiceId).toBe('INV-1');
  });
  it('maps money, dates and line details', () => {
    expect(db.invoices[0].lines).toEqual([{ productId: U(1), qty: 2, price: 100, name: 'Soap', unit: 'ctn', cost: 80 }]);
    expect(db.openingCash).toBe(1000);
    expect(db.collections[0].date).toBe('2026-11-22');
  });
  it('docs 14: line discount, free lines with their return and day, sales-cost heads', () => {
    const t = rows();
    t.SalesReturn = [{ id: U(20), no: 'RT-4', date: '2026-11-25', invoiceId: U(3), dealerId: U(2), condition: 'damaged', credit: 0, reason: 'Broken', note: '', sample: false, createdAt: '2026-11-25T05:00:00Z' }];
    t.InvoiceLine = [
      { id: U(5), invoiceId: U(3), position: 0, productId: U(1), qty: 2, price: 100, discount: 20, free: null, returnId: null, givenOn: null, name: 'Soap', unit: 'ctn', cost: 80 },
      { id: U(21), invoiceId: U(3), position: 1, productId: U(1), qty: 1, price: 0, discount: 0, free: 'replacement', returnId: U(20), givenOn: '2026-11-26', name: 'Soap', unit: 'ctn', cost: 80 },
    ];
    t.InvoiceOfficeCost = [{ id: U(22), invoiceId: U(3), kind: 'other', head: 'Dealer meeting', label: 'lunch', amount: 300, method: 'Cash', expenseId: null, sort: 0 }];
    t.AccountHead = [{ id: U(23), code: '', name: 'Dealer meeting', group: 'expense', note: '', archived: false, salesCost: true }];
    const b = toDb(t);
    expect(b.invoices[0].lines).toEqual([
      { productId: U(1), qty: 2, price: 100, discount: 20, name: 'Soap', unit: 'ctn', cost: 80 },
      { productId: U(1), qty: 1, price: 0, free: 'replacement', returnId: 'RT-4', date: '2026-11-26', name: 'Soap', unit: 'ctn', cost: 80 },
    ]);
    expect(b.invoices[0].officeCosts).toEqual([{ kind: 'other', head: 'Dealer meeting', label: 'lunch', amount: 300, method: 'Cash' }]);
    expect(b.accountHeads?.[0].salesCost).toBe(true);
  });
  it('completes partial trade terms with the app defaults', () => {
    expect(db.imports[0].trade?.payment).toBe('lc-sight');
    expect(db.imports[0].trade?.realisedFc).toBe(50);
    expect(db.imports[0].trade?.events).toEqual([]);
  });
  it('optional fields are missing, not null', () => {
    expect('unitCost' in db.imports[0]).toBe(false);
    expect('barcode' in db.products[0]).toBe(false);
  });
});

describe('maskForRole', () => {
  const db = toDb(rows());
  it('a sales role sees bills but not investors, and no costs', () => {
    const m = maskForRole(db, who({ perms: { sell: 'edit' } }));
    expect(m.invoices).toHaveLength(2);
    expect(m.investors).toEqual([]);
    expect(m.products[0].cost).toBe(0);
    expect(m.invoices[0].lines[0].cost).toBe(0);
  });
  it('without Employees: others lose pay and personal details; own record and own attendance stay', () => {
    const m = maskForRole(db, who({ perms: { sell: 'edit' }, employeeId: U(9) }));
    const me = m.employees.find((e) => e.id === U(9))!;
    const other = m.employees.find((e) => e.id === U(10))!;
    expect(me.salary).toBe(30000);
    expect(other.salary).toBe(0);
    expect('nid' in other).toBe(false);
    expect(m.attendance?.map((a) => a.employeeId)).toEqual([U(9)]);
  });
  it('an admin with costs sees everything', () => {
    const m = maskForRole(db, who({ roleKey: 'admin', perms: {}, see: { cost: true, profit: true } }));
    expect(m.investors).toHaveLength(1);
    expect(m.products[0].cost).toBe(80);
  });
});

describe('present', () => {
  it('turns Maps into objects and drops cost/profit keys the role may not see', () => {
    const out = present({ m: new Map([['a', { cost: 1, sales: 2, profit: 3 }]]) }, who()) as { m: Record<string, object> };
    expect(out.m.a).toEqual({ sales: 2 });
  });
});

describe('warehouse tracking', () => {
  it('shows closed and dispatched handoffs with actor names, hiding other sites and the user directory', () => {
    const t = rows();
    t.User = [{ id: U(21), name: 'Sender' }, { id: U(22), name: 'Planner' }, { id: U(23), name: 'Reviewer' }];
    t.Employee[0].placeId = U(24);
    t.WorkPlace = [{ id: U(24), siteId: U(25), kind: 'warehouse' }];
    t.WarehouseSite = [{ id: U(25), name: 'East' }, { id: U(26), name: 'West', main: true }];
    Object.assign(t.Invoice[0], { requiresWarehouse: true, warehouseId: U(25), warehouseSentById: U(21), warehouseSentOn: '2026-11-21' });
    t.Invoice.push({ ...t.Invoice[0], id: U(27), no: 'INV-2', warehouseId: U(26) });
    t.SubInvoice = [U(3), U(27)].map((invoiceId, i) => ({
      id: 'SI-' + (i + 1), invoiceId, companyId: 1, date: '2026-11-22', createdBy: U(22),
      status: 'approved', decidedById: U(23), decidedAt: '2026-11-23T01:00:00Z',
    }));
    t.Delivery = [U(3), U(27), U(3)].map((invoiceId, i) => ({
      id: U(30 + i), invoiceId, no: 'DL-' + i, date: '2026-11-24', cancelled: i === 2,
      siteId: i === 1 ? U(26) : U(25), subInvoiceId: i === 2 ? null : 'SI-' + (i + 1), receivedBy: 'Amin',
    }));
    const db = toDb(t);
    for (const perms of [{ warehouse: 'view' }, { deliveries: 'view' }] as const) {
      const result = maskForRole(db, who({ perms, employeeId: U(9) }));
      expect(result.invoices).toMatchObject([{ id: 'INV-1', warehouseSentByName: 'Sender', warehouseSentOn: '2026-11-21' }]);
      expect(result.subInvoices).toMatchObject([{ id: 'SI-1', createdByName: 'Planner', decidedByName: 'Reviewer', decidedOn: '2026-11-23' }]);
      expect(result.deliveries).toMatchObject([{ subInvoiceId: 'SI-1', receivedBy: 'Amin' }, { cancelled: true }]);
      expect(result.warehouses).toMatchObject([{ name: 'East' }]);
      expect(result.users).toEqual([]);
      expect(result.products[0].stock).toBe(0);
    }
    expect(db.products[0].stock).toBe(10);
    expect(db.invoices).toHaveLength(3);
  });

  it('keeps drafts, unassigned bills and unrelated dispatches out of a warehouse-only view', () => {
    const t = rows();
    t.Invoice[0].requiresWarehouse = true;
    t.Invoice[0].warehouseId = null;
    t.Delivery = [{ id: U(44), invoiceId: U(3), no: 'DL-1' }];
    const result = maskForRole(toDb(t), who({ perms: { warehouse: 'view' } }));
    expect(result.invoices).toEqual([]);
    expect(result.deliveries).toEqual([]);
    expect(result.dealers).toEqual([]);
  });
});

it('uses the current transfer, excluding future and cancelled orders, for handoff visibility', () => {
  const t = rows();
  t.Employee[0].placeId = U(20);
  t.WorkPlace = [{ id: U(20), siteId: U(30) }, { id: U(21), siteId: U(31) }];
  t.StaffTransfer = [
    { employeeId: U(9), toId: U(21), date: '2020-01-01' },
    { employeeId: U(9), toId: U(20), date: '2021-01-01', cancelled: true },
    { employeeId: U(9), toId: U(20), date: '2099-01-01' },
  ];
  Object.assign(t.Invoice[0], { requiresWarehouse: true, warehouseId: U(31) });
  t.Invoice.push({ ...t.Invoice[0], id: U(32), no: 'INV-2', warehouseId: U(30) });
  const result = maskForRole(toDb(t), who({ perms: { warehouse: 'view' }, employeeId: U(9) }));
  expect(result.invoices.map(i => i.id)).toEqual(['INV-1']);
});
