import { describe, expect, it } from 'vitest';
import type { Db } from '../../shared/domain/types.js';
import type { AuthUser } from '../auth/types/auth-context.js';
import { completeDb } from '../books/books-import.js';
import type { BooksService } from '../books/books.service.js';
import { ViewsService } from './services/views.service.js';

const who = (roleKey = 'superadmin', see = { cost: true, profit: true }, perms: Record<string, string> = {}): AuthUser =>
  ({ sessionId: 's', requestId: 'r', ip: '', userId: 'u', name: 'X', roleId: 'r', roleKey, perms, see, employeeId: null }) as unknown as AuthUser;

const P = (id: string, kind: string, extra: object = {}) => ({
  id, name: id, code: id.toUpperCase(), categoryId: null, kind, unit: 'kg', pack: '', cost: 10, price: 0, stock: 100, lowAt: 0,
  sources: ['supplier'], supplierIds: [], factoryIds: [], importFrom: [], recipe: [], custom: {}, ...extra,
});

const books = (): Db =>
  completeDb({
    v: 1, seq: { id: 0, ts: 0, inv: 1 }, company: { name: 'Co', invoicePrefix: '', tagline: '', phone: '', address: '', invoiceNote: '', logo: '' },
    users: [], roles: [], businessTypes: ['general'], fieldDefs: [], openingCash: 0, openingAccounts: {}, categories: [],
    products: [
      P('resin', 'raw', { lowAt: 150 }),
      P('box', 'packaging', { stock: 40 }),
      P('old', 'raw', { archived: true }),
      P('soap', 'finished', { recipe: [{ productId: 'resin', qty: 2 }] }),
    ],
    dealers: [], invoices: [], factories: [], factoryOrders: [], suppliers: [], purchases: [], supplierPayments: [], imports: [], expenses: [], advances: [], employees: [], payroll: [], collections: [],
    assets: [{ id: 'a1', name: 'Mixer', category: 'Machinery', location: '', vendor: '', date: '2026-01-10', ts: 1, cost: 12000, salvage: 0, method: 'straight', lifeMonths: 12, rate: 0, paidFrom: '', note: '', status: 'active', depreciation: [] }],
    investors: [{ id: 'i1', name: 'Karim', phone: '', address: '', note: '', joined: '2026-01-01', status: 'active' }, { id: 'i2', name: 'Rahim', phone: '', address: '', note: '', joined: '2026-01-01', status: 'active' }],
    investorTxns: [
      { id: 't1', investorId: 'i1', kind: 'invest', amount: 75000, method: 'Cash', note: '', date: '2026-01-01', ts: 1 },
      { id: 't2', investorId: 'i2', kind: 'invest', amount: 25000, method: 'Cash', note: '', date: '2026-01-01', ts: 2 },
    ],
  } as unknown as Db);

// the read-outs return the masked answer as unknown; the test reads it loosely
// oxlint-disable-next-line typescript/no-explicit-any
const svc = (): any => new ViewsService({ get: async () => books() } as unknown as BooksService);

describe('raw materials read-out', () => {
  it('lists materials only, with the screen filters', async () => {
    const r = await svc().rawMaterials(who(), { kind: 'all' });
    expect(r.items.map((i: { id: string }) => i.id).sort()).toEqual(['box', 'resin']);
    expect(r.summary.archived).toBe(1);
    expect(r.summary.low).toBe(1);
    expect(r.sources.find((s: { source: string }) => s.source === 'supplier')?.count).toBe(2);
    const resin = r.items.find((i: { id: string }) => i.id === 'resin');
    expect(resin.goesInto).toEqual([{ id: 'soap', name: 'soap', qty: 2 }]);
    expect((await svc().rawMaterials(who(), { kind: 'low' })).items).toHaveLength(1);
    expect((await svc().rawMaterials(who(), { kind: 'packaging' })).items.map((i: { id: string }) => i.id)).toEqual(['box']);
    expect((await svc().rawMaterials(who(), { kind: 'archived' })).items.map((i: { id: string }) => i.id)).toEqual(['old']);
    expect((await svc().rawMaterials(who(), { kind: 'all', q: 'bo' })).items).toHaveLength(1);
  });

  it('hides costs from a role without see-cost', async () => {
    const r = await svc().rawMaterials(who('warehouse-staff', { cost: false, profit: false }, { 'raw-materials': 'view' }), { kind: 'all' });
    expect(r.items[0].cost).toBeUndefined();
  });
});

describe('fixed assets, capital', () => {
  it('fixed assets: totals, due depreciation and book value', async () => {
    const r = await svc().fixedAssets(who(), '2026-02');
    expect(r.summary.count).toBe(1);
    expect(r.due.items[0]).toMatchObject({ assetId: 'a1', amount: 1000 });
    expect(r.items[0].calc.nbv).toBe(12000);
    const s = await svc().assetSchedule(who(), 'a1');
    expect(s.schedule.length).toBe(12);
  });

  it('capital: ownership, split preview, statement', async () => {
    const o = await svc().capitalOverview(who());
    expect(o.totals.capital).toBe(100000);
    expect(o.items.find((r: { investor: { id: string } }) => r.investor.id === 'i1').ownership).toBe(0.75);
    const split = await svc().capitalSplit(who(), { amount: 1000 });
    expect(split.shares.find((x: { investorId: string }) => x.investorId === 'i1')).toMatchObject({ amount: 750, name: 'Karim' });
    const st = await svc().investorStatement(who(), 'i2');
    expect(st.entries.at(-1).capital).toBe(25000);
    await expect(svc().investorStatement(who(), 'nope')).rejects.toThrow(/not found/);
  });
});
