import { expect, it, vi } from 'vitest';
import { d } from '../../common/money.js';
import type { AuthUser } from '../auth/types/auth-context.js';
import { CollectionSchema, PlanSchema, ReviewSchema } from './dto/sales.dto.js';
import { DeliveryService } from './services/delivery.service.js';

const who = { roleKey: 'superadmin', userId: 'actor' } as AuthUser;
const date = '2025-01-01';
const productId = '00000000-0000-4000-8000-000000000001';
const lines = [{ productId, qty: 4 }];

function setup(status = 'approved', grants: string[] = []) {
  const tx = {
    $queryRaw: vi.fn(async () => [{ key: 'admin', grants }]),
    invoice: { findUnique: async () => ({ id: 'bill', status: 'final', stockOnDelivery: true }) },
    subInvoiceLine: { groupBy: async () => [{ productId, _sum: { qty: d(7) } }] },
    subInvoice: {
      findFirst: async () => ({ status, lines: [{ productId, qty: d(3) }] }),
      count: async () => 1,
      update: vi.fn(),
    },
    delivery: { count: async () => 0 },
  };
  const svc = new DeliveryService({ tx: (fn: (db: typeof tx) => unknown) => fn(tx) } as never, {} as never, {} as never);
  vi.spyOn(svc, 'stillToGo').mockResolvedValue(new Map([[productId, d(10)]]));
  return { svc, tx };
}

it('validates quantities, decline reasons and textual payment references', () => {
  expect(PlanSchema.safeParse({ date, lines: [{ productId, qty: 0 }] }).success).toBe(false);
  expect(ReviewSchema.safeParse({ decision: 'declined', reason: '  no ' }).success).toBe(false);
  expect(CollectionSchema.parse({ dealerId: productId, date, amount: 10, method: 'Cash', transactionRef: ' 001 ' }).transactionRef).toBe('001');
});

it('subtracts earlier allocations before accepting another child', async () => {
  await expect(setup().svc.plan(who, 'bill', { date, lines })).rejects.toMatchObject({ status: 409 });
});

it('checks live grants even if the session still says superadmin', async () => {
  const { svc, tx } = setup('pending', ['records.edit']);
  await expect(svc.changePlan(who, 'bill', 'SI-1', { decision: 'approved' })).rejects.toMatchObject({ status: 403 });
  expect(tx.subInvoice.update).not.toHaveBeenCalled();
});

it('rejects a stale decision', async () => {
  const { svc } = setup('approved', ['subInvoices.approve']);
  await expect(svc.changePlan(who, 'bill', 'SI-1', { decision: 'approved' })).rejects.toMatchObject({ status: 409 });
});

it.each(['pending', 'declined', 'approved'])('blocks %s shipments with mismatched quantities and direct dispatch', async status => {
  const { svc, tx } = setup(status);
  const input = { invoiceId: 'bill', date: new Date(date), lines, via: 'courier' as const, receivedBy: '', note: '' };
  await expect(svc.deliverInTx(tx as never, who, input)).rejects.toMatchObject({ status: 409 });
  await expect(svc.deliverInTx(tx as never, who, { ...input, subInvoiceId: 'SI-1' })).rejects.toMatchObject({ status: 409 });
});

it('rejects reassignment and blocks unassigned dispatch', async () => {
  const { svc, tx } = setup();
  tx.invoice.findUnique = async () => ({ id: 'bill', status: 'final', stockOnDelivery: true, warehouseId: 'site' });
  await expect(svc.handoff(who, 'bill', { siteId: 'other', date })).rejects.toMatchObject({ status: 409 });
  tx.invoice.findUnique = async () => ({ id: 'bill', status: 'final', stockOnDelivery: true, requiresWarehouse: true });
  await expect(svc.plan(who, 'bill', { date, lines })).rejects.toThrow('Send the bill to a warehouse first');
});

it('requires a child for partial shipment from an assigned warehouse', async () => {
  const { svc, tx } = setup();
  tx.invoice.findUnique = async () => ({ id: 'bill', status: 'final', stockOnDelivery: true, warehouseId: 'site' });
  tx.subInvoice.count = async () => 0;
  await expect(svc.deliverInTx(tx as never, who, {
    invoiceId: 'bill', date: new Date(date), lines, via: 'own', receivedBy: '', note: '',
  })).rejects.toThrow('Partial dispatch needs an approved sub-invoice');
});

it('debits the assigned site for the approved lines and refuses a second dispatch', async () => {
  const { tx } = setup();
  const create = vi.fn(async ({ data }) => ({ ...data, id: 'dl' }));
  const moves = vi.fn();
  const db = {
    ...tx,
    $queryRaw: async () => [{ n: 1 }],
    $executeRaw: vi.fn(),
    invoice: { findUnique: async () => ({ id: 'bill', status: 'final', stockOnDelivery: true, warehouseId: 'site' }) },
    delivery: { create },
    product: { findMany: async () => [{ id: productId, stock: d(10), name: 'Soap' }] },
    stockMove: { createMany: moves },
  };
  const stockBySite = vi.fn(async () => ({ qty: new Map([[productId, new Map([['site', d(3)]])]]) }));
  const svc = new DeliveryService({} as never, {} as never, { stockBySite } as never);
  vi.spyOn(svc, 'stillToGo').mockResolvedValue(new Map([[productId, d(10)]]));
  const shipment = {
    invoiceId: 'bill', date: new Date(date), subInvoiceId: 'SI-2',
    lines: [{ productId, qty: 3 }], via: 'own' as const, receivedBy: '', note: '',
  };
  await expect(svc.deliverInTx(db as never, who, shipment)).resolves.toMatchObject({ subInvoiceId: 'SI-2', siteId: 'site' });
  expect(moves.mock.calls[0][0].data[0]).toMatchObject({ siteId: 'site', qty: d(-3) });
  const child = await tx.subInvoice.findFirst();
  tx.subInvoice.findFirst = async () => ({ ...child, delivery: { id: 'dl' } });
  await expect(svc.deliverInTx(db as never, who, shipment)).rejects.toMatchObject({ status: 409 });
  expect(create).toHaveBeenCalledOnce();
});

it.each(['Trip', 'Parcel'])('rejects a %s for another bill before moving stock', async kind => {
  const { svc, tx } = setup();
  const linked = { ...tx, $queryRaw: async () => [{ kind, invoiceId: 'another', status: 'planned' }] };
  await expect(svc.deliverInTx(linked as never, who, {
    invoiceId: 'bill', date: new Date(date), lines, via: 'own', receivedBy: '', note: '',
    ...(kind === 'Trip' ? { tripId: 'trip' } : { parcelId: 'parcel' }),
  })).rejects.toThrow('belongs to a different bill or dealer');
});

it('checks a warehouse editor’s current site before allowing a plan', async () => {
  const { svc, tx } = setup();
  const editor = { ...who, roleKey: 'staff', employeeId: 'employee', perms: { warehouse: 'edit' as const } };
  const findFirst = vi.fn().mockResolvedValue(null);
  Object.assign(tx.invoice, { findFirst });
  tx.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ siteId: 'east' }] as never);
  await expect(svc.plan(editor, 'west-bill', { date, lines })).rejects.toMatchObject({ status: 403 });
  expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ warehouseId: 'east' }) }));
});
