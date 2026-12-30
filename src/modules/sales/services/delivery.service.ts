/**
 * Goods leaving and coming back (docs 04 §4.3, §4.4).
 *
 *   still to go (per product on a bill) = billed − Σ delivered − Σ closed
 *   delivery    stock goes out (not for sample bills); DL-n
 *   close rest  the dealer no longer wants what is left: CL-n, no stock move, optional credit
 *   undo        goods go back to stock; refused when returns on the bill depend on them
 *   return      at most what went out minus what already came back; restock → stock in; RT-n
 */
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { checkHandoff, handoffScope, queueScope } from '../domain/warehouse-scope.js';
import { SitesService } from '../../purchasing/services/sites.service.js';
import { requireAdmin, requireLevel } from '../../../common/access.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { dayRange, docNo, pastDay } from '../../../common/ledger.js';
import { d, round2, round3, type Dec } from '../../../common/money.js';
import { skipTake, toPage } from '../../../common/pagination.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { bumpBooksVersion, lockProducts, nextNo } from '../../../infra/prisma/counters.js';
import { PrismaService, type Tx } from '../../../infra/prisma/prisma.service.js';
import { moveStockMany } from '../../../infra/prisma/stock.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import type { HandoffDto, PlanDto, ReviewDto, CloseRemainderDto, DeliveryDto, DeliveryListQueryDto, ReturnDto, ReturnListQueryDto } from '../dto/sales.dto.js';

export interface DeliverInput {
  siteId?: string | null;
  subInvoiceId?: string;
  invoiceId: string;
  date: Date;
  lines: { productId: string; qty: number | Dec }[];
  via: 'own' | 'courier' | 'pickup' | 'hired';
  tripId?: string | null;
  parcelId?: string | null;
  receivedBy: string;
  note: string;
  cancelled?: boolean;
  credit?: number;
}

const fmtQ = (q: Dec) => q.toDecimalPlaces(3).toNumber();

@Injectable()
export class DeliveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sites: SitesService,
  ) {}

  /** Per product on a bill: billed − delivered − closed. */
  async stillToGo(db: Tx | PrismaService, invoiceId: string): Promise<Map<string, Dec>> {
    const rows = await db.$queryRaw<{ productId: string; toGo: Prisma.Decimal }[]>`
      SELECT l."productId", SUM(l.qty) - COALESCE((
        SELECT SUM(dl.qty) FROM "Delivery" dv JOIN "DeliveryLine" dl ON dl."deliveryId" = dv.id
        WHERE dv."invoiceId" = ${invoiceId}::uuid AND dl."productId" = l."productId"), 0) AS "toGo"
      FROM "InvoiceLine" l WHERE l."invoiceId" = ${invoiceId}::uuid
      GROUP BY l."productId"`;
    return new Map(rows.map((r) => [r.productId, d(r.toGo)]));
  }

  /** Per product: what actually went out (real deliveries, or the billed qty on old bills) and what came back. */
  private async outAndBack(tx: Tx, invoiceId: string, stockOnDelivery: boolean) {
    const out = stockOnDelivery
      ? await tx.$queryRaw<{ productId: string; qty: Prisma.Decimal }[]>`
          SELECT dl."productId", SUM(dl.qty) AS qty FROM "Delivery" dv JOIN "DeliveryLine" dl ON dl."deliveryId" = dv.id
          WHERE dv."invoiceId" = ${invoiceId}::uuid AND NOT dv.cancelled GROUP BY dl."productId"`
      : await tx.$queryRaw<{ productId: string; qty: Prisma.Decimal }[]>`
          SELECT "productId", SUM(qty) AS qty FROM "InvoiceLine" WHERE "invoiceId" = ${invoiceId}::uuid GROUP BY "productId"`;
    const back = await tx.$queryRaw<{ productId: string; qty: Prisma.Decimal }[]>`
      SELECT rl."productId", SUM(rl.qty) AS qty FROM "SalesReturn" r JOIN "ReturnLine" rl ON rl."returnId" = r.id
      WHERE r."invoiceId" = ${invoiceId}::uuid GROUP BY rl."productId"`;
    return { out: new Map(out.map((r) => [r.productId, d(r.qty)])), back: new Map(back.map((r) => [r.productId, d(r.qty)])) };
  }

  handoff(who: AuthUser, invoiceId: string, dto: HandoffDto) {
    requireAdmin(who);
    const date = pastDay(dto.date);
    return this.prisma.tx(async tx => {
      const bill = await this.lockWarehouseBill(tx, invoiceId, true);
      if (bill.warehouseId) throw DomainError.conflict('This bill already has a warehouse.');
      if (![...(await this.stillToGo(tx, invoiceId)).values()].some(q => q.gt(0)))
        throw DomainError.conflict('There is nothing left to dispatch.');
      const [site] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "WarehouseSite" WHERE id = ${dto.siteId}::uuid AND name NOT LIKE '% (removed)' FOR SHARE`;
      if (!site) throw DomainError.badRequest('Select an active warehouse.');
      const assignment = await tx.invoice.update({
        where: { id: invoiceId },
        data: { requiresWarehouse: true, warehouseId: site.id, warehouseSentOn: date, warehouseSentById: who.userId },
        select: { id: true, warehouseId: true, warehouseSentOn: true },
      });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'invoice.sentToWarehouse', target: 'invoice:' + invoiceId, detail: { siteId: site.id, date: dto.date } });
      return assignment;
    });
  }

  private async lockWarehouseBill(tx: Tx, invoiceId: string, assigning = false) {
    await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${invoiceId}::uuid FOR UPDATE`;
    const bill = await tx.invoice.findUnique({ where: { id: invoiceId }, select: { warehouseId: true, requiresWarehouse: true, status: true, sample: true, stockOnDelivery: true } });
    if (!bill) throw DomainError.notFound('That bill');
    if (bill.status !== 'final' || !bill.stockOnDelivery || bill.sample)
      throw DomainError.conflict('Only a final warehouse bill can have sub-invoices.');
    if (!assigning && bill.requiresWarehouse && !bill.warehouseId) throw DomainError.conflict('Send the bill to a warehouse first.');
    return bill;
  }

  plan(who: AuthUser, invoiceId: string, dto: PlanDto) {
    requireLevel(who, ['sell', 'deliveries', 'warehouse'], 'edit');
    const date = pastDay(dto.date);
    if (new Set(dto.lines.map(l => l.productId)).size !== dto.lines.length)
      throw DomainError.badRequest('An item is in the list twice.');
    return this.prisma.tx(async tx => {
      await this.lockWarehouseBill(tx, invoiceId);
      await checkHandoff(tx, who, invoiceId);
      if (await tx.delivery.count({ where: { invoiceId, cancelled: false } }))
        throw DomainError.conflict('Plan all sub-invoices before the first dispatch.');
      const left = await this.stillToGo(tx, invoiceId);
      const held = await tx.subInvoiceLine.groupBy({
        by: ['productId'], _sum: { qty: true },
        where: { subInvoice: { invoiceId, cancelledAt: null, delivery: null } },
      });
      for (const row of held) left.set(row.productId, (left.get(row.productId) ?? d(0)).minus(row._sum.qty ?? 0));
      for (const line of dto.lines) {
        const free = left.get(line.productId);
        if (!free) throw DomainError.badRequest('That product is not on this bill.');
        if (free.lt(line.qty)) throw DomainError.conflict('Quantity exceeds the unallocated balance.', { productId: line.productId, available: fmtQ(free) });
      }
      const id = docNo('SI', await nextNo(tx, 'si'));
      const child = await tx.subInvoice.create({
        data: { id, invoiceId, date, createdBy: who.userId, lines: { create: dto.lines } }, include: { lines: true },
      });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'subInvoice.submitted', target: 'subInvoice:' + id, detail: { invoiceId, lines: dto.lines } });
      return child;
    });
  }

  changePlan(who: AuthUser, invoiceId: string, id: string, review?: ReviewDto) {
    if (!review) requireLevel(who, ['sell', 'deliveries', 'warehouse'], 'edit');
    return this.prisma.tx(async tx => {
      await this.lockWarehouseBill(tx, invoiceId);
      await checkHandoff(tx, who, invoiceId);
      await tx.$queryRaw`SELECT id FROM "SubInvoice" WHERE id = ${id} AND "invoiceId" = ${invoiceId}::uuid FOR UPDATE`;
      if (review) {
        // Check current grants after waiting for both locks.
        const [actor] = await tx.$queryRaw<{ key: string; grants: string[] }[]>`
          SELECT r.key, u.grants FROM "User" u JOIN "Role" r ON r.id = u."roleId"
          WHERE u.id = ${who.userId}::uuid AND u.status = 'active' FOR SHARE OF u`;
        if (actor?.key !== 'superadmin' && !(actor?.key === 'admin' && actor.grants.includes('subInvoices.approve')))
          throw DomainError.forbidden('You need permission to review sub-invoices.');
      }
      const child = await tx.subInvoice.findFirst({ where: { id, invoiceId }, include: { delivery: { select: { id: true } } } });
      if (!child) throw DomainError.notFound('That sub-invoice');
      if (child.cancelledAt || child.delivery || (review && child.status !== 'pending'))
        throw DomainError.conflict('This sub-invoice has already changed. Refresh the bill.');
      const updated = await tx.subInvoice.update({ where: { id }, include: { lines: true },
        data: review ? { status: review.decision, decidedById: who.userId, decidedAt: new Date(), decisionNote: review.reason ?? '' }
          : { cancelledAt: new Date() },
      });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'subInvoice.' + (review?.decision ?? 'cancelled'), target: 'subInvoice:' + id,
        detail: { invoiceId, reason: review?.reason ?? '' } });
      return review ? updated : { ok: true };
    });
  }

  /** The delivery rules, inside the caller's transaction (also used by "deliver now" on a new bill). */
  async deliverInTx(tx: Tx, who: AuthUser, p: DeliverInput) {
    await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${p.invoiceId}::uuid FOR UPDATE`;
    const inv = await tx.invoice.findUnique({ where: { id: p.invoiceId }, select: { id: true, no: true, status: true, stockOnDelivery: true, warehouseId: true, requiresWarehouse: true, sample: true, dealerId: true } });
    if (!inv) throw DomainError.notFound('That bill');
    if (inv.status !== 'final' || !inv.stockOnDelivery) throw DomainError.badRequest('This bill does not wait for delivery.');
    await checkHandoff(tx, who, inv.id);
    if (inv.requiresWarehouse && !inv.warehouseId) throw DomainError.conflict('Send the bill to a warehouse first.');
    if (p.siteId && p.siteId !== inv.warehouseId) throw DomainError.conflict('This bill belongs to a different warehouse.');
    if (p.tripId || p.parcelId) {
      const links = await tx.$queryRaw<{ kind: string; invoiceId: string | null; dealerId: string | null; status: string }[]>`
        WITH trip AS (SELECT "invoiceId", "dealerId", status FROM "Trip" WHERE id = ${p.tripId ?? null}::uuid FOR SHARE),
             parcel AS (SELECT "invoiceId", "dealerId", status FROM "Parcel" WHERE id = ${p.parcelId ?? null}::uuid FOR SHARE)
        SELECT 'Trip' AS kind, "invoiceId", "dealerId", status::text FROM trip
        UNION ALL
        SELECT 'Parcel', "invoiceId", "dealerId", status FROM parcel`;
      if (links.length !== Number(!!p.tripId) + Number(!!p.parcelId))
        throw DomainError.badRequest('Select an existing trip or parcel.');
      for (const link of links) {
        if (link.status === 'cancelled') throw DomainError.conflict(link.kind + ' was cancelled.');
        if ((link.invoiceId && link.invoiceId !== inv.id) || (link.dealerId && link.dealerId !== inv.dealerId))
          throw DomainError.conflict(link.kind + ' belongs to a different bill or dealer.');
      }
    }
    if (p.subInvoiceId) {
      requireLevel(who, ['deliveries', 'warehouse'], 'edit');
      const child = await tx.subInvoice.findFirst({
        where: { id: p.subInvoiceId, invoiceId: inv.id, cancelledAt: null },
        include: { lines: true, delivery: { select: { id: true } } },
      });
      if (!child) throw DomainError.notFound('That sub-invoice');
      if (p.cancelled || child.delivery || child.status !== 'approved')
        throw DomainError.conflict('Only an approved, undispatched sub-invoice can be sent.');
      const requested = new Map(p.lines.map(l => [l.productId, l.qty]));
      if (child.lines.length !== p.lines.length || child.lines.some(l => !l.qty.eq(requested.get(l.productId) ?? 0)))
        throw DomainError.conflict('Send exactly the products and quantities approved for this sub-invoice.');
    } else if (await tx.subInvoice.count({ where: { invoiceId: inv.id, cancelledAt: null, delivery: null } })) {
      throw DomainError.conflict('Dispatch or cancel outstanding sub-invoices first.');
    }
    const lines = p.lines.map((l) => ({ productId: l.productId, qty: round3(l.qty) })).filter((l) => l.qty.greaterThan(0));
    if (!lines.length) throw DomainError.badRequest(p.cancelled ? 'Nothing left to close.' : 'Nothing delivered.');
    if (new Set(lines.map((l) => l.productId)).size !== lines.length) throw DomainError.badRequest('An item is in the list twice.');

    await lockProducts(tx, lines.map((l) => l.productId));
    const left = await this.stillToGo(tx, inv.id);
    if (inv.warehouseId && !p.subInvoiceId && !p.cancelled) {
      const requested = new Map(lines.map(l => [l.productId, l.qty]));
      for (const [pid, qty] of left) {
        if (qty.gt(0) && !qty.eq(requested.get(pid) ?? 0))
          throw DomainError.conflict('Partial dispatch needs an approved sub-invoice.');
      }
    }
    const products = new Map((await tx.product.findMany({ where: { id: { in: lines.map((l) => l.productId) } }, select: { id: true, name: true, unit: true, stock: true, cost: true } })).map((x) => [x.id, x]));
    const stock = inv.warehouseId && !p.cancelled
      ? await this.sites.stockBySite(tx, [...products.keys()], [...products.values()]) : null;
    for (const l of lines) {
      const prod = products.get(l.productId);
      if (!prod) throw DomainError.badRequest('One of the items does not exist.');
      if (inv.warehouseId && stock && l.qty.gt(stock.qty.get(l.productId)?.get(inv.warehouseId) ?? 0))
        throw DomainError.conflict('Insufficient stock of ' + prod.name + ' at the assigned warehouse.');
      const togo = left.get(l.productId);
      if (!togo) throw DomainError.badRequest(`${prod.name} is not on bill ${inv.no}.`);
      if (l.qty.greaterThan(togo)) throw DomainError.badRequest(`Only ${fmtQ(togo)} ${prod.unit} of ${prod.name} is left on ${inv.no}.`);
      if (!p.cancelled && !inv.sample && l.qty.greaterThan(prod.stock)) throw DomainError.badRequest(`Only ${fmtQ(prod.stock)} ${prod.unit} of ${prod.name} in the warehouse.`);
    }
    const no = docNo(p.cancelled ? 'CL' : 'DL', await nextNo(tx, p.cancelled ? 'cl' : 'dl'));
    const dl = await tx.delivery.create({
      data: {
        no, siteId: p.cancelled ? null : inv.warehouseId, subInvoiceId: p.subInvoiceId, date: p.date, invoiceId: inv.id, dealerId: inv.dealerId, via: p.via, tripId: p.tripId ?? null, parcelId: p.parcelId ?? null,
        receivedBy: p.receivedBy, note: p.note, cancelled: !!p.cancelled, credit: p.cancelled && p.credit && p.credit > 0 ? round2(p.credit) : null,
        sample: inv.sample, createdBy: who.userId, lines: { create: lines.map((l) => ({ productId: l.productId, qty: l.qty })) },
      },
      include: { lines: true },
    });
    // sample bills only show how delivery works; they never touch real stock
    if (!p.cancelled && !inv.sample) {
      await moveStockMany(tx, lines.map((l) => ({ productId: l.productId, qty: l.qty.negated(), siteId: dl.siteId, kind: 'delivery' as const, date: p.date, refType: 'Delivery', refId: dl.id, refNo: `${no} · ${inv.no}`, unitCost: products.get(l.productId)!.cost, by: who.userId })));
    }
    return dl;
  }

  record(who: AuthUser, dto: DeliveryDto) {
    requireLevel(who, ['deliveries', 'warehouse'], 'edit');
    const date = pastDay(dto.date);
    return this.prisma.tx(async (tx) => {
      const dl = await this.deliverInTx(tx, who, { ...dto, date });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'delivery.recorded', target: `delivery:${dl.id}`, detail: { no: dl.no, invoiceId: dto.invoiceId, subInvoiceId: dto.subInvoiceId ?? null } });
      return dl;
    });
  }

  closeRemainder(who: AuthUser, invoiceId: string, dto: CloseRemainderDto) {
    requireLevel(who, ['deliveries', 'warehouse'], 'edit');
    const date = pastDay(dto.date);
    return this.prisma.tx(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${invoiceId}::uuid FOR UPDATE`;
      await checkHandoff(tx, who, invoiceId);
      const left = [...(await this.stillToGo(tx, invoiceId)).entries()].filter(([, q]) => q.greaterThan(0));
      if (!left.length) throw DomainError.badRequest('Nothing left to close.');
      const dl = await this.deliverInTx(tx, who, { invoiceId, date, lines: left.map(([productId, qty]) => ({ productId, qty })), via: 'own', receivedBy: '', note: dto.note, cancelled: true, credit: dto.credit });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'delivery.closed', target: `delivery:${dl.id}`, detail: { no: dl.no, credit: dto.credit } });
      return dl;
    });
  }

  /** Take back a delivery recorded by mistake: its goods return to stock and the bill waits again. */
  undo(who: AuthUser, id: string) {
    requireLevel(who, ['deliveries', 'warehouse'], 'edit');
    return this.prisma.tx(async (tx) => {
      const x = await tx.delivery.findUnique({ where: { id }, include: { lines: true, invoice: { select: { id: true, sample: true, stockOnDelivery: true } } } });
      if (!x) throw DomainError.notFound('That delivery');
      await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${x.invoiceId}::uuid FOR UPDATE`;
      await checkHandoff(tx, who, x.invoiceId);
      if (!x.cancelled) {
        const { out, back } = await this.outAndBack(tx, x.invoiceId, true);
        for (const l of x.lines) {
          if ((out.get(l.productId) ?? d(0)).minus(l.qty).lessThan(back.get(l.productId) ?? d(0))) {
            throw DomainError.badRequest('Goods from this delivery were returned; undo the return first.');
          }
        }
        await lockProducts(tx, x.lines.map((l) => l.productId));
        if (!x.invoice.sample) {
          await moveStockMany(tx, x.lines.map((l) => ({ productId: l.productId, qty: l.qty, siteId: x.siteId, kind: 'delivery_undo' as const, date: x.date, refType: 'Delivery', refId: x.id, refNo: `undo ${x.no}`, by: who.userId })));
        }
      }
      await tx.delivery.delete({ where: { id } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'delivery.undone', target: `delivery:${id}`, detail: { no: x.no, subInvoiceId: x.subInvoiceId } });
      return { ok: true as const };
    });
  }

  async list(who: AuthUser, q: DeliveryListQueryDto) {
    requireLevel(who, ['deliveries', 'sell', 'dealers'], 'view');
    const where: Prisma.DeliveryWhereInput = {
      AND: { invoice: await handoffScope(this.prisma, who) },
      ...(q.invoiceId ? { invoiceId: q.invoiceId } : {}),
      ...(q.dealerId ? { dealerId: q.dealerId } : {}),
      ...(q.tripId ? { tripId: q.tripId } : {}),
      ...(q.cancelled !== undefined ? { cancelled: q.cancelled } : {}),
      ...(dayRange(q.from, q.to) ? { date: dayRange(q.from, q.to) } : {}),
      ...(q.q ? { OR: [{ no: { contains: q.q, mode: 'insensitive' } }, { invoice: { no: { contains: q.q, mode: 'insensitive' } } }, { dealer: { name: { contains: q.q, mode: 'insensitive' } } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.delivery.findMany({
        where, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], ...skipTake(q),
        include: { lines: { include: { product: { select: { name: true, unit: true } } } }, dealer: { select: { name: true } }, invoice: { select: { no: true } } },
      }),
      this.prisma.delivery.count({ where }),
    ]);
    return toPage(rows, total, q);
  }

  /** The delivery queue: final bills that still have goods to go, oldest first, with what is left per item. */
  async pending(who: AuthUser, q: { page: number; size: number; q?: string; dealerId?: string }) {
    requireLevel(who, ['deliveries', 'warehouse', 'sell'], 'view');
    const scope = await queueScope(this.prisma, who);
    const search = q.q ? `%${q.q}%` : null;
    const ids = await this.prisma.$queryRaw<{ id: string; total: bigint }[]>`
      SELECT i.id, COUNT(*) OVER() AS total FROM "Invoice" i
      JOIN "Dealer" dlr ON dlr.id = i."dealerId"
      WHERE i.status = 'final' AND i."stockOnDelivery" AND (NOT i."requiresWarehouse" OR i."warehouseId" IS NOT NULL) ${scope}
        ${q.dealerId ? Prisma.sql`AND i."dealerId" = ${q.dealerId}::uuid` : Prisma.empty}
        ${search ? Prisma.sql`AND (i.no ILIKE ${search} OR dlr.name ILIKE ${search})` : Prisma.empty}
        AND EXISTS (SELECT 1 FROM v_invoice_to_go t WHERE t."invoiceId" = i.id AND t."toGo" > 0)
      ORDER BY i.date, i."finalizedAt" NULLS FIRST
      LIMIT ${q.size} OFFSET ${(q.page - 1) * q.size}`;
    const total = Number(ids[0]?.total ?? 0);
    if (!ids.length) return toPage([], total, q);
    const invs = await this.prisma.invoice.findMany({
      where: { id: { in: ids.map((x) => x.id) } },
      include: { subInvoices: { where: { cancelledAt: null }, include: { lines: true } }, dealer: { select: { name: true, phone: true, area: true, address: true } }, lines: { include: { product: { select: { name: true, unit: true, stock: true } } } } },
    });
    const togo = await this.prisma.$queryRaw<{ invoiceId: string; productId: string; toGo: Prisma.Decimal }[]>`
      SELECT "invoiceId", "productId", "toGo" FROM v_invoice_to_go WHERE "invoiceId" = ANY(${ids.map((x) => x.id)}::uuid[])`;
    const byInv = new Map<string, Map<string, Dec>>();
    for (const t of togo) {
      const m = byInv.get(t.invoiceId) ?? new Map();
      m.set(t.productId, d(t.toGo));
      byInv.set(t.invoiceId, m);
    }
    const order = new Map(ids.map((x, i) => [x.id, i]));
    const items = invs
      .sort((a, b) => order.get(a.id)! - order.get(b.id)!)
      .map((inv) => {
        const left = byInv.get(inv.id) ?? new Map();
        const seen = new Set<string>();
        const lines = inv.lines
          .filter((l) => !seen.has(l.productId) && seen.add(l.productId))
          .map((l) => ({ productId: l.productId, name: l.name ?? l.product.name, unit: l.unit ?? l.product.unit, stock: l.product.stock, toGo: left.get(l.productId) ?? d(0) }))
          .filter((l) => l.toGo.greaterThan(0));
        // per product: a product sold and also given free on the bill is one delivery row (docs 14 §5)
        const billed = new Map<string, Dec>();
        for (const l of inv.lines) billed.set(l.productId, (billed.get(l.productId) ?? d(0)).plus(l.qty));
        const delivered = [...billed].some(([pid, q]) => !(left.get(pid) ?? d(0)).equals(q));
        return { id: inv.id, warehouseId: inv.warehouseId ?? undefined, warehouseSentOn: inv.warehouseSentOn, subInvoices: inv.subInvoices, no: inv.no, date: inv.date, dealerId: inv.dealerId, dealer: inv.dealer, sample: inv.sample, status: delivered ? 'partial' : 'pending', lines };
      });
    return toPage(items, total, q);
  }

  /** Per product: still to go on real bills, current stock and the number of bills – to load the truck. */
  async loadingList(who: AuthUser) {
    requireLevel(who, ['deliveries', 'sell', 'warehouse'], 'view');
    const scope = await queueScope(this.prisma, who);
    const rows = await this.prisma.$queryRaw<{ productId: string; name: string; unit: string; stock: Prisma.Decimal; toGo: Prisma.Decimal; bills: bigint }[]>`
      SELECT p.id AS "productId", p.name, p.unit, p.stock, SUM(t."toGo") AS "toGo", COUNT(DISTINCT t."invoiceId") AS bills
      FROM v_invoice_to_go t JOIN "Invoice" i ON i.id = t."invoiceId" JOIN "Product" p ON p.id = t."productId"
      WHERE t."toGo" > 0 AND NOT i.sample AND (NOT i."requiresWarehouse" OR i."warehouseId" IS NOT NULL) ${scope}
      GROUP BY p.id, p.name, p.unit, p.stock ORDER BY p.name`;
    return rows.map((r) => ({ ...r, bills: Number(r.bills), short: d(r.toGo).greaterThan(r.stock) ? d(r.toGo).minus(r.stock) : d(0) }));
  }

  // ================================================================ returns
  recordReturn(who: AuthUser, dto: ReturnDto) {
    requireLevel(who, 'deliveries', 'edit');
    const date = pastDay(dto.date);
    const lines = dto.lines.map((l) => ({ ...l, qty: round3(l.qty) })).filter((l) => l.qty.greaterThan(0));
    if (!lines.length) throw DomainError.badRequest('Nothing returned.');
    if (new Set(lines.map((l) => l.productId)).size !== lines.length) throw DomainError.badRequest('An item is in the list twice.');
    return this.prisma.tx(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${dto.invoiceId}::uuid FOR UPDATE`;
      const inv = await tx.invoice.findUnique({ where: { id: dto.invoiceId }, select: { id: true, no: true, status: true, dealerId: true, sample: true, stockOnDelivery: true } });
      if (!inv || inv.status !== 'final') throw DomainError.notFound('That bill');
      await checkHandoff(tx, who, inv.id);
      if (inv.dealerId !== dto.dealerId) throw DomainError.badRequest('That bill belongs to another dealer.');
      const { out, back } = await this.outAndBack(tx, inv.id, inv.stockOnDelivery);
      for (const l of lines) {
        const can = (out.get(l.productId) ?? d(0)).minus(back.get(l.productId) ?? d(0));
        if (l.qty.greaterThan(can)) throw DomainError.badRequest(`Only ${fmtQ(can)} of that item can come back on ${inv.no}.`);
      }
      await lockProducts(tx, lines.map((l) => l.productId));
      const no = docNo('RT', await nextNo(tx, 'rt'));
      const r = await tx.salesReturn.create({
        data: {
          no, date, invoiceId: inv.id, dealerId: inv.dealerId, condition: dto.condition, credit: round2(dto.credit), reason: dto.reason, note: dto.note,
          sample: inv.sample, createdBy: who.userId, lines: { create: lines.map((l) => ({ productId: l.productId, qty: l.qty, price: round2(l.price) })) },
        },
        include: { lines: true },
      });
      if (dto.condition === 'restock' && !inv.sample) {
        await moveStockMany(tx, lines.map((l) => ({ productId: l.productId, qty: l.qty, kind: 'return_in' as const, date, refType: 'SalesReturn', refId: r.id, refNo: `${no} · ${inv.no}`, by: who.userId })));
      }
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'return.recorded', target: `return:${r.id}`, detail: { no, invoiceId: inv.id, credit: dto.credit } });
      return r;
    });
  }

  async listReturns(who: AuthUser, q: ReturnListQueryDto) {
    requireLevel(who, ['deliveries', 'sell', 'dealers'], 'view');
    const where: Prisma.SalesReturnWhereInput = {
      AND: { invoice: await handoffScope(this.prisma, who) },
      ...(q.dealerId ? { dealerId: q.dealerId } : {}),
      ...(q.invoiceId ? { invoiceId: q.invoiceId } : {}),
      ...(dayRange(q.from, q.to) ? { date: dayRange(q.from, q.to) } : {}),
      ...(q.q ? { OR: [{ no: { contains: q.q, mode: 'insensitive' } }, { reason: { contains: q.q, mode: 'insensitive' } }, { invoice: { no: { contains: q.q, mode: 'insensitive' } } }] } : {}),
    };
    const [rows, total, reasons] = await Promise.all([
      this.prisma.salesReturn.findMany({ where, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], ...skipTake(q), include: { lines: { include: { product: { select: { name: true, unit: true } } } }, dealer: { select: { name: true } }, invoice: { select: { no: true } } } }),
      this.prisma.salesReturn.count({ where }),
      this.prisma.salesReturn.groupBy({ by: ['reason'], where: { ...where, sample: false }, _count: { _all: true }, _sum: { credit: true } }),
    ]);
    return { ...toPage(rows, total, q), reasons: reasons.map((r) => ({ reason: r.reason, count: r._count._all, credit: r._sum.credit ?? d(0) })).sort((a, b) => b.count - a.count) };
  }

  /** Delivery status of a bill: pending, partial, delivered or closed. */
  static statusOf(lines: { qty: Dec }[], delivered: Dec, closed: Dec, toGo: Dec): 'pending' | 'partial' | 'delivered' | 'closed' {
    const billed = lines.reduce((a, l) => a.plus(l.qty), d(0));
    if (toGo.lessThanOrEqualTo(0)) return closed.greaterThan(0) ? 'closed' : 'delivered';
    return delivered.plus(closed).isZero() || billed.equals(toGo) ? 'pending' : 'partial';
  }

}
