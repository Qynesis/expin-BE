import { describe, expect, it } from 'vitest';
import { completeDb, fromDb, IdMap } from './books-import.js';
import { toDb } from './books-projection.js';
import { BOOK_TABLES, type BookRows } from './books-sql.js';
import type { Db } from '../../shared/domain/types.js';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** The rows fromDb produces, read back as the database would hand them to the projection. */
function asTables(rows: Record<string, Record<string, unknown>[]>, company: Record<string, unknown>): BookRows {
  const t = Object.fromEntries(Object.keys(BOOK_TABLES).map((k) => [k, JSON.parse(JSON.stringify(rows[k] ?? []))])) as unknown as BookRows;
  t.Company = [{ id: 1, ...company }];
  return t;
}

const backup = (): Db =>
  completeDb({
    v: 1,
    seq: { id: 0, ts: 0, fo: 2, inv: 3, imp: 1, exp: 1, pb: 1 },
    company: { name: 'Star Bangla', tagline: '', phone: '', address: '', invoicePrefix: 'INV-', invoiceNote: '', logo: '' },
    users: [], roles: [], businessTypes: ['general'], fieldDefs: [], openingCash: 500, openingAccounts: {},
    categories: [{ id: 'c1', name: 'Soaps', parentId: null }],
    products: [{ id: 'p1', name: 'Soap', code: 'S', categoryId: 'c1', kind: 'finished', unit: 'ctn', pack: '', cost: 80, price: 100, stock: 7, lowAt: 0, sources: [], supplierIds: [], factoryIds: [], importFrom: [], recipe: [], custom: {} }],
    dealers: [{ id: 'd1', name: 'Rahman', owner: '', phone: '', area: '', address: '', opening: 0, terms: 'credit', limit: 0, days: 30, salesId: '', custom: {} }],
    invoices: [
      { id: 'INV-1', date: '2026-11-20', ts: 1, status: 'final', dealerId: 'd1', soldBy: '', terms: 'credit', lines: [{ productId: 'p1', qty: 3, price: 100, name: 'Soap', unit: 'ctn', cost: 80 }], discount: 0, received: 100, method: 'Cash', stockOnDelivery: true },
    ],
    deliveries: [{ id: 'DL-1', date: '2026-11-21', ts: 2, invoiceId: 'INV-1', dealerId: 'd1', lines: [{ productId: 'p1', qty: 2 }], via: 'own', receivedBy: 'R', note: '' }],
    collections: [{ id: 'col1', date: '2026-11-22', ts: 3, dealerId: 'd1', invoiceId: 'INV-1', amount: 50, method: 'Cash', collectedBy: '' }],
    factories: [], factoryOrders: [], suppliers: [], purchases: [], supplierPayments: [], imports: [], expenses: [], advances: [], employees: [], payroll: [],
  } as unknown as Db);

describe('fromDb (a backup → table rows)', () => {
  const { rows, counters, company } = fromDb(backup());

  it('gives non-uuid ids a uuid and keeps the old id as legacyId', () => {
    expect(rows.Product[0].id).toMatch(/^[0-9a-f-]{36}$/);
    expect(rows.Product[0].legacyId).toBe('p1');
  });
  it('points every reference at the same uuid', () => {
    const inv = rows.Invoice[0];
    expect(inv.no).toBe('INV-1');
    expect(rows.InvoiceLine[0].productId).toBe(rows.Product[0].id);
    expect(rows.Delivery[0].invoiceId).toBe(inv.id);
    expect(rows.Collection[0].invoiceId).toBe(inv.id);
    expect(rows.Collection[0].dealerId).toBe(rows.Dealer[0].id);
  });
  it('starts the stock ledger from today\'s stock', () => {
    expect(rows.StockMove).toHaveLength(1);
    expect(rows.StockMove[0]).toMatchObject({ kind: 'opening', qty: 7, productId: rows.Product[0].id });
  });
  it('stores the bill total and derives delivery counters from the numbers', () => {
    expect(rows.Invoice[0].total).toBe(300);
    expect(counters).toMatchObject({ inv: 3, fo: 2, dl: 2, cl: 1, rt: 1 });
    expect(company.openingCash).toBe(500);
  });

  it('round trip: backup → rows → books keeps every figure', () => {
    const again = toDb(asTables(rows, company));
    expect(again.invoices[0].id).toBe('INV-1');
    expect(again.invoices[0].lines).toEqual(backup().invoices[0].lines.map((l) => ({ ...l, productId: rows.Product[0].id })));
    expect(again.deliveries![0].invoiceId).toBe('INV-1');
    expect(again.collections[0].invoiceId).toBe('INV-1');
    expect(again.products[0].stock).toBe(7);
    expect(again.openingCash).toBe(500);
  });

  it('keeps uuids and numbered uuids from our own export unchanged', () => {
    const ids = new IdMap();
    expect(ids.numbered('INV-9', U(5))).toBe(U(5));
    expect(ids.ref('INV-9')).toBe(U(5));
    expect(ids.ref(U(7))).toBe(U(7));
    expect(ids.ref('')).toBeNull();
  });
});

it('restores the same child numbers, dispatch links, counter and payment references', () => {
  const db = backup();
  db.seq.si = 9;
  db.subInvoices = [{ id: 'SI-2', invoiceId: 'INV-1', date: '2026-11-20', status: 'approved', lines: [{ productId: 'p1', qty: 2 }] }];
  db.deliveries![0].subInvoiceId = 'SI-2';
  db.collections[0].transactionRef = '0002';
  const { rows, company, counters } = fromDb(db);
  expect(counters.si).toBe(9);
  const restored = toDb(asTables(rows, company));
  expect(restored.subInvoices).toMatchObject([{ id: 'SI-2', invoiceId: 'INV-1', status: 'approved', lines: [{ qty: 2 }] }]);
  expect(restored.deliveries![0].subInvoiceId).toBe('SI-2');
  expect(restored.collections[0].transactionRef).toBe('0002');
});

it('keeps null for awaiting handoff and omits it for legacy bills', () => {
  const db = backup();
  for (const warehouseId of [null, undefined]) {
    db.invoices[0].warehouseId = warehouseId;
    const { rows, company } = fromDb(db);
    expect(toDb(asTables(rows, company)).invoices[0].warehouseId).toBe(warehouseId);
  }
});
