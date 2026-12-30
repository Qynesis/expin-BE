import { expect, it, vi } from 'vitest';
import { automaticInvoiceNo, ensureNumberAvailable } from './domain/invoice-number.js';
import { InvoiceSchema } from './dto/sales.dto.js';
import { actions, nextInvoiceNumber } from '../../shared/domain/actions.js';
import type { Db, Invoice } from '../../shared/domain/types.js';

const id = '00000000-0000-4000-8000-000000000001';
const sale = { invoiceNo: '  SHOP-001  ', date: '2026-01-01', dealerId: id, lines: [{ productId: id, qty: 1, price: 10 }] };

it('trims a chosen invoice number, accepts automatic reset and rejects ambiguous ids', () => {
  expect(InvoiceSchema.parse(sale).invoiceNo).toBe('SHOP-001');
  expect(InvoiceSchema.parse({ ...sale, invoiceNo: null }).invoiceNo).toBeNull();
  for (const invoiceNo of [id, 'A/B', 'A'.repeat(61)]) expect(InvoiceSchema.safeParse({ ...sale, invoiceNo }).success).toBe(false);
});

it('reports a reserved number as a field conflict', async () => {
  const tx = { $queryRaw: async () => [{ id }] };
  await expect(ensureNumberAvailable(tx as never, 'SHOP-001')).rejects.toMatchObject({ status: 409, code: 'DUPLICATE' });
});

it('advances the counter past reserved numbers in one update', async () => {
  const update = vi.fn();
  const tx = { $queryRaw: vi.fn().mockResolvedValueOnce([{ n: 1 }]).mockResolvedValueOnce([{ n: 4, no: 'INV-4' }]), counter: { update } };
  expect(await automaticInvoiceNo(tx as never)).toBe('INV-4');
  expect(update).toHaveBeenCalledWith({ where: { key: 'inv' }, data: { next: 5 } });
});

it('keeps the chosen number through review and skips reserved numbers on the next bill', () => {
  const invoice = { ...sale, id: 'draft', invoiceNo: 'INV-1', status: 'pending' } as Invoice;
  const db = { company: { invoicePrefix: 'INV-' }, seq: { inv: 1, ts: 1 }, invoices: [invoice], products: [{ id, name: 'Soap', stock: 5, cost: 1, unit: 'pcs' }], dealers: [{ id }], deliveries: [], quotes: [] } as unknown as Db;
  expect(nextInvoiceNumber(db).number).toBe('INV-2');
  expect(nextInvoiceNumber(db, 'draft').number).toBe('INV-1');
  actions.approveInvoice(db, { id: 'draft', date: sale.date });
  expect(invoice.id).toBe('INV-1');
  expect(invoice.invoiceNo).toBeUndefined();
  expect(nextInvoiceNumber(db).number).toBe('INV-2');
});
