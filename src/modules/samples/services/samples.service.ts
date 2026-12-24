/**
 * Sample data for trying the delivery and courier screens (docs 04 §4.21), made by the app's own
 * builders (src/shared/domain/sampleDelivery.ts, sampleParcels.ts) so it looks exactly as in the app:
 *
 *   deliveries  a "Sample Dealer (test)", bills SMP-1…6, their deliveries SDL-/SCL- and returns SRT-
 *   parcels     14 parcels across every courier and outcome, marked test, with courier test mode on
 *
 * Sample rows NEVER move stock and never count in sales, profit, cash, dues or reports: every report
 * query leaves out `sample` / `test` rows. Removing them leaves the books exactly as they were.
 */
import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { requireLevel } from '../../../common/access.js';
import { toDbDate } from '../../../common/dates.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { d } from '../../../common/money.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { bumpBooksVersion } from '../../../infra/prisma/counters.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { addSampleDelivery, hasSampleDelivery, SAMPLE_DEALER_ID } from '../../../shared/domain/sampleDelivery.js';
import { sampleParcels } from '../../../shared/domain/sampleParcels.js';
import { todayISO } from '../../../shared/domain/format.js';
import { lineAmount } from '../../../shared/domain/calc/dealers.js';
import type { Db } from '../../../shared/domain/types.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { BooksService } from '../../books/books.service.js';

@Injectable()
export class SamplesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly books: BooksService,
    private readonly audit: AuditService,
  ) {}

  async status(who: AuthUser) {
    requireLevel(who, ['deliveries', 'courier', 'sell'], 'view');
    const [bills, parcels] = await Promise.all([this.prisma.invoice.count({ where: { sample: true } }), this.prisma.parcel.count({ where: { test: true } })]);
    return { deliveries: bills > 0, sampleBills: bills, sampleParcels: parcels };
  }

  /** SMP-1…6 with partial deliveries, a closed remainder and returns, for a made-up dealer. */
  async loadDeliveries(who: AuthUser) {
    requireLevel(who, 'deliveries', 'edit');
    const db: Db = structuredClone(await this.books.get());
    if (hasSampleDelivery(db)) throw DomainError.conflict('Sample data is already loaded.');
    let tick = Date.now();
    try {
      addSampleDelivery(db, todayISO(), () => ++tick);
    } catch (e) {
      throw DomainError.badRequest(e instanceof Error ? e.message : 'Could not make the sample data.');
    }
    const dealer = db.dealers.find((x) => x.id === SAMPLE_DEALER_ID)!;
    const bills = db.invoices.filter((i) => i.sample);
    const deliveries = (db.deliveries ?? []).filter((x) => x.invoiceId.startsWith('SMP-'));
    const returns = (db.returns ?? []).filter((x) => x.invoiceId.startsWith('SMP-'));

    await this.prisma.tx(async (tx) => {
      const dl = await tx.dealer.create({
        data: { name: dealer.name, owner: dealer.owner, phone: dealer.phone, area: dealer.area, address: dealer.address, opening: d(0), terms: 'credit', creditLimit: d(dealer.limit), days: dealer.days, sample: true },
      });
      const invoiceId = new Map<string, string>();
      for (const b of bills) {
        const total = b.lines.reduce((s, l) => s + lineAmount(l), 0) - b.discount;
        const inv = await tx.invoice.create({
          data: {
            no: b.id, status: 'final', date: toDbDate(b.date), dealerId: dl.id, terms: 'credit', discount: d(0), received: d(0), method: 'Cash', total: d(total),
            stockOnDelivery: true, sample: true, finalizedAt: new Date(),
            lines: { create: b.lines.map((l, i) => ({ position: i, productId: l.productId, qty: d(l.qty), price: d(l.price), discount: d(l.discount ?? 0), free: l.free ?? null, name: l.name ?? null, unit: l.unit ?? null, cost: l.cost == null ? null : d(l.cost) })) },
          },
        });
        invoiceId.set(b.id, inv.id);
      }
      for (const x of deliveries) {
        await tx.delivery.create({
          data: {
            no: x.id, date: toDbDate(x.date), invoiceId: invoiceId.get(x.invoiceId)!, dealerId: dl.id, via: x.via, receivedBy: x.receivedBy, note: x.note,
            cancelled: !!x.cancelled, credit: x.credit == null ? null : d(x.credit), sample: true, createdBy: who.userId,
            lines: { create: x.lines.map((l) => ({ productId: l.productId, qty: d(l.qty) })) },
          },
        });
      }
      for (const r of returns) {
        await tx.salesReturn.create({
          data: {
            no: r.id, date: toDbDate(r.date), invoiceId: invoiceId.get(r.invoiceId)!, dealerId: dl.id, condition: r.condition, credit: d(r.credit), reason: r.reason, note: r.note, sample: true, createdBy: who.userId,
            lines: { create: r.lines.map((l) => ({ productId: l.productId, qty: d(l.qty), price: d(l.price) })) },
          },
        });
      }
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'sample.delivery.loaded', target: 'sample:delivery', detail: { bills: bills.length } });
    });
    return { loaded: true, bills: bills.length, deliveries: deliveries.length, returns: returns.length };
  }

  /** Every sample row in one transaction; real records are untouched. */
  removeDeliveries(who: AuthUser) {
    requireLevel(who, 'deliveries', 'edit');
    return this.prisma.tx(async (tx) => {
      const bills = await tx.invoice.findMany({ where: { sample: true }, select: { id: true } });
      const ids = bills.map((b) => b.id);
      // lines cascade with their parents
      const del = await tx.delivery.deleteMany({ where: { OR: [{ invoiceId: { in: ids } }, { sample: true }] } });
      const retWhere = { OR: [{ invoiceId: { in: ids } }, { sample: true }] };
      const retIds = (await tx.salesReturn.findMany({ where: retWhere, select: { id: true } })).map((r) => r.id);
      // a real bill's replacement may point to a sample return: keep the line, drop the link
      if (retIds.length) {
        await tx.invoiceLine.updateMany({ where: { returnId: { in: retIds } }, data: { returnId: null } });
        await tx.quoteLine.updateMany({ where: { returnId: { in: retIds } }, data: { returnId: null } });
      }
      const ret = await tx.salesReturn.deleteMany({ where: retWhere });
      await tx.collection.deleteMany({ where: { invoiceId: { in: ids } } });
      const inv = await tx.invoice.deleteMany({ where: { id: { in: ids } } });
      await tx.dealer.deleteMany({ where: { sample: true, invoices: { none: {} } } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'sample.delivery.removed', target: 'sample:delivery', detail: { bills: inv.count } });
      return { removed: { bills: inv.count, deliveries: del.count, returns: ret.count } };
    });
  }

  /** 14 sample parcels; turns courier test mode on so nothing reaches a real courier. */
  async loadParcels(who: AuthUser) {
    requireLevel(who, 'courier', 'edit');
    const db = await this.books.get();
    const list = sampleParcels(db, todayISO());
    const invoices = await this.prisma.invoice.findMany({ where: { no: { in: list.map((p) => p.invoiceId).filter(Boolean) } }, select: { id: true, no: true } });
    const byNo = new Map(invoices.map((i) => [i.no!, i.id]));
    await this.prisma.tx(async (tx) => {
      for (const p of list) {
        await tx.parcel.create({
          data: {
            date: toDbDate(p.date), invoiceId: byNo.get(p.invoiceId) ?? null, dealerId: p.dealerId || null, provider: p.provider, consignmentId: p.consignmentId, trackingCode: p.trackingCode,
            trackingUrl: p.trackingUrl, status: p.status, cod: d(p.cod), recipientName: p.recipientName, phone: p.phone, address: p.address, note: p.note,
            weight: p.weight == null ? null : d(p.weight), areaName: p.areaName ?? null, charge: p.charge == null ? null : d(p.charge), reference: p.reference ?? null, test: true,
            events: { create: p.history.map((h) => ({ date: toDbDate(h.date), status: h.status })) },
          },
        });
      }
      const c = await tx.company.findUniqueOrThrow({ where: { id: 1 }, select: { courierSettings: true } });
      const cur = (c.courierSettings ?? {}) as { provider?: string; autoBook?: boolean };
      await tx.company.update({
        where: { id: 1 },
        data: { courierSettings: { provider: cur.provider || 'steadfast', autoBook: cur.autoBook || false, enabled: ['steadfast', 'pathao', 'redx', 'manual', 'demo'], testMode: true } as Prisma.InputJsonValue },
      });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'sample.parcels.loaded', target: 'sample:parcels', detail: { parcels: list.length } });
    });
    return { loaded: list.length, testMode: true };
  }
}
