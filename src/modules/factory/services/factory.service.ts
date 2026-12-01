/**
 * Factories, estimates (EST-n), orders (FO-n), lots received, bills, payments, amendments and
 * material settlements (docs 04 §4.7), plus workshop production (§4.2).
 * Rates, bills and payments are buying prices: masked for roles without "see costs".
 */
import { Injectable } from '@nestjs/common';
import { Prisma, type FactoryOrderType } from '@prisma/client';
import { mayReceive, requireLevel, seesCost } from '../../../common/access.js';
import { fromDbDate, toDbDate } from '../../../common/dates.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { dayRange, docNo, pastDay } from '../../../common/ledger.js';
import { d, round2, round3 } from '../../../common/money.js';
import { skipTake, toPage } from '../../../common/pagination.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { bumpBooksVersion, lockProducts, nextNo } from '../../../infra/prisma/counters.js';
import { PrismaService, type Tx } from '../../../infra/prisma/prisma.service.js';
import { moveStock, moveStockMany } from '../../../infra/prisma/stock.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { SitesService } from '../../purchasing/services/sites.service.js';
import { costAfterLot, orderCalc, productionCost } from '../domain/factory-calc.js';
import type {
  AmendDto, EstimateDto, EstimateListQueryDto, EstimateStatusDto, FactoryBillDto, FactoryDto, FactoryListQueryDto, FactoryPayDto,
  OrderDto, OrderListQueryDto, ProduceDto, ProductionListQueryDto, ReceiptDto, SettleDto,
} from '../dto/factory.dto.js';

const PAGE = 'factory-orders' as const;
const ORDER_INCLUDE = {
  factory: { select: { id: true, name: true } },
  product: { select: { id: true, name: true, unit: true } },
  materials: { include: { product: { select: { name: true, unit: true } } } },
  receipts: { orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] },
  bills: { orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] },
  payments: { orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] },
  amendments: { orderBy: { createdAt: 'asc' } },
  settlements: { orderBy: { createdAt: 'asc' } },
  estimate: { select: { id: true, no: true } },
} satisfies Prisma.FactoryOrderInclude;
type OrderFull = Prisma.FactoryOrderGetPayload<{ include: typeof ORDER_INCLUDE }>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class FactoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sites: SitesService,
  ) {}

  /** The order with foCalc figures; money removed for roles without "see costs". */
  private shapeOrder(who: AuthUser, o: OrderFull) {
    const c = orderCalc({
      qty: o.qty, rate: o.rate, receipts: o.receipts, bills: o.bills, payments: o.payments,
      materials: o.materials, settlements: o.settlements, firstQty: o.amendments[0]?.fromQty,
    });
    const names = new Map(o.materials.map((m) => [m.productId, m.product]));
    const calc = { ...c, materials: c.materials.map((m) => ({ ...m, name: names.get(m.productId)?.name ?? 'Material', unit: names.get(m.productId)?.unit ?? '' })) };
    if (seesCost(who)) return { ...o, calc };
    const { rate: _r, bills: _b, payments: _p, amendments, ...rest } = o;
    const { billed: _bi, paid: _pa, balance: _ba, balanceText: _bt, unbilled: _u, freight: _f, freightInCost: _fc, ...safeCalc } = calc;
    return { ...rest, amendments: amendments.map(({ fromRate: _a, toRate: _b2, ...a }) => a), receipts: o.receipts.map(({ freight: _fr, ...r }) => r), calc: safeCalc };
  }

  private async loadOrder(db: Tx | PrismaService, idOrNo: string) {
    const isId = /^[0-9a-f-]{36}$/i.test(idOrNo);
    const o = await db.factoryOrder.findFirst({ where: isId ? { id: idOrNo } : { no: idOrNo }, include: ORDER_INCLUDE });
    if (!o) throw DomainError.notFound('That factory order');
    return o;
  }

  private async lockOrder(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM "FactoryOrder" WHERE id = ${id}::uuid FOR UPDATE`;
    return this.loadOrder(tx, id);
  }

  // ================================================================ factories
  async listFactories(who: AuthUser, q: FactoryListQueryDto) {
    requireLevel(who, [PAGE, 'warehouse', 'products'], 'view');
    const where: Prisma.FactoryWhereInput = {
      archived: q.archived ?? false,
      ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { makes: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: q.q } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.factory.findMany({ where, orderBy: { name: 'asc' }, ...skipTake(q), omit: { legacyId: true } }),
      this.prisma.factory.count({ where }),
    ]);
    if (!q.withTotals || !rows.length) return toPage(rows, total, q);
    // factoryRows: orders, open orders, pending qty, billed, paid, balance – summed in SQL for the page
    const sums = await this.prisma.$queryRaw<{ id: string; orders: bigint; open: bigint; pending: Prisma.Decimal; billed: Prisma.Decimal; paid: Prisma.Decimal }[]>`
      SELECT f.id,
        (SELECT COUNT(*) FROM "FactoryOrder" o WHERE o."factoryId" = f.id) AS orders,
        (SELECT COUNT(*) FROM "FactoryOrder" o WHERE o."factoryId" = f.id
           AND o.qty > COALESCE((SELECT SUM(r.qty) FROM "FactoryReceipt" r WHERE r."orderId" = o.id), 0)) AS open,
        COALESCE((SELECT SUM(GREATEST(o.qty - COALESCE((SELECT SUM(r.qty) FROM "FactoryReceipt" r WHERE r."orderId" = o.id), 0), 0))
           FROM "FactoryOrder" o WHERE o."factoryId" = f.id), 0) AS pending,
        COALESCE((SELECT SUM(b.amount) FROM "FactoryBill" b JOIN "FactoryOrder" o ON o.id = b."orderId" WHERE o."factoryId" = f.id), 0) AS billed,
        COALESCE((SELECT SUM(p.amount) FROM "FactoryPayment" p JOIN "FactoryOrder" o ON o.id = p."orderId" WHERE o."factoryId" = f.id), 0) AS paid
      FROM "Factory" f WHERE f.id = ANY(${rows.map((r) => r.id)}::uuid[])`;
    const by = new Map(sums.map((s) => [s.id, s]));
    const cost = seesCost(who);
    return toPage(
      rows.map((r) => {
        const s = by.get(r.id);
        const money = cost && s ? { billed: s.billed, paid: s.paid, balance: d(s.paid).minus(s.billed) } : {};
        return { ...r, orders: Number(s?.orders ?? 0), openOrders: Number(s?.open ?? 0), pending: s?.pending ?? d(0), ...money };
      }),
      total,
      q,
    );
  }

  async getFactory(who: AuthUser, id: string) {
    requireLevel(who, [PAGE, 'warehouse', 'products'], 'view');
    const f = await this.prisma.factory.findUnique({ where: { id }, omit: { legacyId: true } });
    if (!f) throw DomainError.notFound('That factory');
    const orders = await this.prisma.factoryOrder.findMany({ where: { factoryId: id }, orderBy: [{ placed: 'desc' }, { createdAt: 'desc' }], take: 100, include: ORDER_INCLUDE });
    return { ...f, orders: orders.map((o) => this.shapeOrder(who, o)) };
  }

  saveFactory(who: AuthUser, dto: FactoryDto, id?: string) {
    requireLevel(who, PAGE, 'edit');
    return this.prisma.tx(async (tx) => {
      const clash = await tx.factory.findFirst({ where: { name: { equals: dto.name, mode: 'insensitive' }, ...(id ? { id: { not: id } } : {}) }, select: { id: true } });
      if (clash) throw DomainError.conflict('There is already a factory with that name.');
      if (id && !(await tx.factory.findUnique({ where: { id }, select: { id: true } }))) throw DomainError.notFound('That factory');
      // edit replaces the whole record (docs 04 §4.20)
      const f = id ? await tx.factory.update({ where: { id }, data: dto, omit: { legacyId: true } }) : await tx.factory.create({ data: dto, omit: { legacyId: true } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: id ? 'factory.updated' : 'factory.created', target: `factory:${f.id}` });
      return f;
    });
  }

  /** Out of the pickers; orders and history stay. */
  archiveFactory(who: AuthUser, id: string, archived: boolean) {
    requireLevel(who, PAGE, 'edit');
    return this.prisma.tx(async (tx) => {
      const f = await tx.factory.update({ where: { id }, data: { archived }, omit: { legacyId: true } }).catch(() => {
        throw DomainError.notFound('That factory');
      });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: archived ? 'factory.archived' : 'factory.restored', target: `factory:${id}` });
      return f;
    });
  }

  /**
   * Delete a factory order nothing came of yet (exin-app docs/backend/12-deletes.md): no goods
   * received, no factory bill, no material taken back or written off. In one transaction the
   * materials handed over come back into stock, the order's payments (the advance) are removed and
   * leave the cashbook, the estimate it came from goes back to approved, and linked trips and
   * transport costs are unlinked.
   */
  removeOrder(who: AuthUser, id: string) {
    requireLevel(who, PAGE, 'edit');
    return this.prisma.tx(async (tx) => {
      await this.lockOrder(tx, id);
      const o = await tx.factoryOrder.findUnique({
        where: { id },
        select: { no: true, estimateId: true, _count: { select: { receipts: true, bills: true, settlements: true, payments: true } } },
      });
      if (!o) throw DomainError.notFound('That factory order');
      if (o._count.receipts) throw DomainError.conflict(`${o.no} has goods received. It cannot be deleted; use Change order to stop waiting for the rest.`);
      if (o._count.bills) throw DomainError.conflict(`${o.no} has a factory bill. It cannot be deleted; correct the bill under Correct records first.`);
      if (o._count.settlements) throw DomainError.conflict(`${o.no} has material taken back or written off. It cannot be deleted.`);

      // the materials handed over come back: each stock move of the order put back, same item, warehouse and date
      const moves = await tx.stockMove.findMany({ where: { refType: 'FactoryOrder', refId: id } });
      if (moves.length) await lockProducts(tx, moves.map((m) => m.productId));
      const stockMoves = await moveStockMany(tx, moves.map((m) => ({
        productId: m.productId, qty: m.qty.neg(), kind: m.kind, date: m.date, refType: 'FactoryOrder', refId: id,
        refNo: `${o.no} deleted`.slice(0, 60), unitCost: m.unitCost, siteId: m.siteId, by: who.userId,
      })));
      const paid = await tx.factoryPayment.aggregate({ where: { orderId: id }, _sum: { amount: true } });
      const removedPayments = o._count.payments;
      await tx.trip.updateMany({ where: { factoryOrderId: id }, data: { factoryOrderId: null } });
      await tx.expense.updateMany({ where: { factoryOrderId: id }, data: { factoryOrderId: null } });
      // payments, materials and amendments go with the order (cascade)
      await tx.factoryOrder.delete({ where: { id } });
      if (o.estimateId) await tx.factoryEstimate.update({ where: { id: o.estimateId }, data: { status: 'approved' } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, {
        action: 'factory_order.removed', target: `factoryOrder:${id}`,
        detail: { no: o.no, stockMoves, removedPayments, paidBack: (paid._sum.amount ?? d(0)).toString(), estimateId: o.estimateId },
      });
      return { ok: true as const, stockMoves, removedPayments };
    });
  }

  // ================================================================ estimates
  async listEstimates(who: AuthUser, q: EstimateListQueryDto) {
    requireLevel(who, PAGE, 'view');
    const where: Prisma.FactoryEstimateWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.factoryId ? { factoryId: q.factoryId } : {}),
      ...(dayRange(q.from, q.to) ? { date: dayRange(q.from, q.to) } : {}),
      ...(q.q ? { OR: [{ no: { contains: q.q, mode: 'insensitive' } }, { factory: { name: { contains: q.q, mode: 'insensitive' } } }, { product: { name: { contains: q.q, mode: 'insensitive' } } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.factoryEstimate.findMany({ where, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], ...skipTake(q), include: { factory: { select: { name: true } }, product: { select: { name: true, unit: true } }, materials: true, order: { select: { id: true, no: true } } } }),
      this.prisma.factoryEstimate.count({ where }),
    ]);
    const cost = seesCost(who);
    return toPage(rows.map(({ rate, ...e }) => (cost ? { ...e, rate, value: round2(e.qty.times(rate)) } : e)), total, q);
  }

  saveEstimate(who: AuthUser, dto: EstimateDto, id?: string) {
    requireLevel(who, PAGE, 'edit');
    return this.prisma.tx(async (tx) => {
      await this.assertParties(tx, dto.factoryId, [dto.productId, ...dto.materials.map((m) => m.productId)]);
      const materials = dto.materials.map((m) => ({ productId: m.productId, qty: round3(m.qty) }));
      const data = {
        date: toDbDate(dto.date), factoryId: dto.factoryId, type: dto.type as FactoryOrderType, productId: dto.productId, qty: round3(dto.qty), rate: round2(dto.rate),
        wanted: dto.wanted ? toDbDate(dto.wanted) : null, validUntil: dto.validUntil ? toDbDate(dto.validUntil) : null, note: dto.note,
      };
      let e;
      if (id) {
        const cur = await tx.factoryEstimate.findUnique({ where: { id }, select: { status: true } });
        if (!cur) throw DomainError.notFound('That estimate');
        if (cur.status === 'ordered') throw DomainError.conflict('Estimate already confirmed.');
        // a changed estimate has to be sent and approved again
        e = await tx.factoryEstimate.update({ where: { id }, data: { ...data, status: 'draft', sentOn: null, answeredOn: null, answer: null, materials: { deleteMany: {}, create: materials } }, include: { materials: true } });
      } else {
        e = await tx.factoryEstimate.create({ data: { ...data, no: docNo('EST', 100 + (await nextNo(tx, 'est'))), materials: { create: materials } }, include: { materials: true } });
      }
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: id ? 'estimate.updated' : 'estimate.created', target: `estimate:${e.id}` });
      return e;
    });
  }

  setEstimateStatus(who: AuthUser, id: string, dto: EstimateStatusDto) {
    requireLevel(who, PAGE, 'edit');
    return this.prisma.tx(async (tx) => {
      const e = await tx.factoryEstimate.findUnique({ where: { id }, select: { status: true, date: true } });
      if (!e) throw DomainError.notFound('That estimate');
      if (e.status === 'ordered') throw DomainError.conflict('Estimate already confirmed.');
      if (dto.date < fromDbDate(e.date)) throw DomainError.badRequest('The date cannot be before the estimate date.');
      const day = pastDay(dto.date);
      const answered = dto.status === 'approved' || dto.status === 'rejected';
      const est = await tx.factoryEstimate.update({
        where: { id },
        data: {
          status: dto.status,
          ...(dto.status === 'sent' ? { sentOn: day } : {}),
          ...(answered ? { answeredOn: day, answer: dto.answer || null } : {}),
          // the factory may come back with its own price or quantity
          ...(answered && dto.rate ? { rate: round2(dto.rate) } : {}),
          ...(answered && dto.qty ? { qty: round3(dto.qty) } : {}),
        },
      });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: `estimate.${dto.status}`, target: `estimate:${id}` });
      return est;
    });
  }

  removeEstimate(who: AuthUser, id: string) {
    requireLevel(who, PAGE, 'edit');
    return this.prisma.tx(async (tx) => {
      const e = await tx.factoryEstimate.findUnique({ where: { id }, select: { status: true } });
      if (!e) throw DomainError.notFound('That estimate');
      if (e.status === 'ordered') throw DomainError.badRequest('A confirmed estimate is kept with its order.');
      await tx.factoryEstimate.delete({ where: { id } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'estimate.removed', target: `estimate:${id}` });
      return { ok: true as const };
    });
  }

  // ================================================================ orders
  async listOrders(who: AuthUser, q: OrderListQueryDto) {
    requireLevel(who, [PAGE, 'warehouse'], 'view');
    const where: Prisma.FactoryOrderWhereInput = {
      ...(q.factoryId ? { factoryId: q.factoryId } : {}),
      ...(q.productId ? { productId: q.productId } : {}),
      ...(dayRange(q.from, q.to) ? { placed: dayRange(q.from, q.to) } : {}),
      ...(q.q ? { OR: [{ no: { contains: q.q, mode: 'insensitive' } }, { factory: { name: { contains: q.q, mode: 'insensitive' } } }, { product: { name: { contains: q.q, mode: 'insensitive' } } }] } : {}),
    };
    if (q.open) {
      const open = await this.prisma.$queryRaw<{ id: string }[]>`
        SELECT o.id FROM "FactoryOrder" o WHERE o.qty > COALESCE((SELECT SUM(r.qty) FROM "FactoryReceipt" r WHERE r."orderId" = o.id), 0)`;
      where.id = { in: open.map((x) => x.id) };
    }
    const [rows, total] = await Promise.all([
      this.prisma.factoryOrder.findMany({ where, orderBy: [{ placed: 'desc' }, { createdAt: 'desc' }], ...skipTake(q), include: ORDER_INCLUDE }),
      this.prisma.factoryOrder.count({ where }),
    ]);
    return toPage(rows.map((o) => this.shapeOrder(who, o)), total, q);
  }

  async getOrder(who: AuthUser, idOrNo: string) {
    requireLevel(who, [PAGE, 'warehouse'], 'view');
    return this.shapeOrder(who, await this.loadOrder(this.prisma, idOrNo));
  }

  private async assertParties(tx: Tx, factoryId: string, productIds: string[]) {
    const ids = [...new Set(productIds)];
    const [f, n] = await Promise.all([tx.factory.findUnique({ where: { id: factoryId }, select: { archived: true } }), tx.product.count({ where: { id: { in: ids } } })]);
    if (!f) throw DomainError.badRequest('That factory does not exist.');
    if (n !== ids.length) throw DomainError.badRequest('One of the items does not exist.');
  }

  /** FO-n. Type 1 materials leave stock now; an advance is the first payment. */
  placeOrder(who: AuthUser, dto: OrderDto) {
    requireLevel(who, PAGE, 'edit');
    const placed = pastDay(dto.placed, 'The order date');
    return this.prisma.tx(async (tx) => {
      await this.assertParties(tx, dto.factoryId, [dto.productId, ...dto.materials.map((m) => m.productId)]);
      let estimateId: string | null = null;
      if (dto.estimateId) {
        const e = await tx.factoryEstimate.findFirst({ where: UUID_RE.test(dto.estimateId) ? { id: dto.estimateId } : { no: dto.estimateId }, select: { id: true, status: true, factoryId: true } });
        if (!e) throw DomainError.badRequest(`Estimate ${dto.estimateId} was not found.`, { field: 'estimateId' });
        if (e.factoryId !== dto.factoryId) throw DomainError.badRequest('That estimate is not from this factory.', { field: 'estimateId' });
        if (e.status !== 'approved') throw DomainError.badRequest(e.status === 'ordered' ? 'That estimate is already an order.' : 'Only an approved estimate can become an order.', { field: 'estimateId' });
        estimateId = e.id;
      }
      if (dto.materials.length) await lockProducts(tx, dto.materials.map((m) => m.productId));
      const no = docNo('FO', await nextNo(tx, 'fo'));
      const o = await tx.factoryOrder.create({
        data: {
          no, factoryId: dto.factoryId, type: dto.type as FactoryOrderType, productId: dto.productId, qty: round3(dto.qty), rate: round2(dto.rate),
          placed, expected: dto.expected ? toDbDate(dto.expected) : null, estimateId, custom: dto.custom as Prisma.InputJsonValue,
          materials: { create: dto.materials.map((m) => ({ productId: m.productId, given: round3(m.given) })) },
          ...(dto.advance > 0 ? { payments: { create: [{ date: placed, amount: round2(dto.advance), method: dto.method, note: `Advance for ${no}` }] } } : {}),
        },
      });
      await moveStockMany(tx, dto.materials.map((m) => ({ productId: m.productId, qty: -m.given, kind: 'factory_material_out' as const, date: placed, refType: 'FactoryOrder', refId: o.id, refNo: no, by: who.userId })));
      if (estimateId) await tx.factoryEstimate.update({ where: { id: estimateId }, data: { status: 'ordered' } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'factory_order.placed', target: `factoryOrder:${o.id}`, detail: { no } });
      return this.shapeOrder(who, await this.loadOrder(tx, o.id));
    });
  }

  /** Change qty or rate while the factory works – never below what has arrived. */
  amend(who: AuthUser, id: string, dto: AmendDto) {
    requireLevel(who, PAGE, 'edit');
    const date = pastDay(dto.date);
    return this.prisma.tx(async (tx) => {
      const o = await this.lockOrder(tx, id);
      const received = o.receipts.reduce((a, r) => a.plus(r.qty), d(0));
      if (round3(dto.qty).lessThan(received)) throw DomainError.badRequest(`Below what has arrived (${received.toNumber()}).`);
      await tx.orderAmendment.create({ data: { orderId: o.id, date, fromQty: o.qty, toQty: round3(dto.qty), fromRate: o.rate, toRate: round2(dto.rate), reason: dto.reason } });
      await tx.factoryOrder.update({ where: { id: o.id }, data: { qty: round3(dto.qty), rate: round2(dto.rate) } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'factory_order.amended', target: `factoryOrder:${o.id}`, detail: { reason: dto.reason } });
      return this.shapeOrder(who, await this.loadOrder(tx, o.id));
    });
  }

  /** A lot arrives (docs 04 §4.7, §4.24): warehouse edit or admin. */
  receive(who: AuthUser, id: string, dto: ReceiptDto) {
    if (!mayReceive(who)) throw DomainError.forbidden('Only an admin or someone with Warehouse edit access can receive goods.');
    const date = pastDay(dto.date);
    return this.prisma.tx(async (tx) => {
      const o = await this.lockOrder(tx, id);
      const due = o.qty.minus(o.receipts.reduce((a, r) => a.plus(r.qty), d(0)));
      const q = round3(dto.qty);
      if (q.greaterThan(due)) throw DomainError.badRequest(`Only ${Math.max(due.toNumber(), 0)} are still due on ${o.no}; change the order first if the factory sent more.`);
      if (dto.date < fromDbDate(o.placed)) throw DomainError.badRequest(`The goods cannot come in before the order was placed, ${fromDbDate(o.placed)}.`);
      await lockProducts(tx, [o.productId]);
      const siteId = await this.sites.siteForMove(tx, dto.siteId);
      const freight = round2(dto.freight);
      const r = await tx.factoryReceipt.create({
        data: { orderId: o.id, date, challan: dto.challan, qty: q, damaged: round3(dto.damaged), note: dto.note, freight: freight.greaterThan(0) ? freight : null, freightInCost: freight.greaterThan(0) ? dto.freightInCost : null, siteId: dto.siteId ?? null, by: who.name },
      });
      if (freight.greaterThan(0)) {
        // freight is a Transport expense; with "in cost" it also goes into the product's cost (docs 04 §4.2)
        await tx.expense.create({
          data: { date, head: 'Transport', amount: freight, method: dto.method, transportKind: 'freight_warehouse', factoryOrderId: o.id, details: `Freight to warehouse · ${o.no}${dto.challan ? ` · ${dto.challan}` : ''}` },
        });
      }
      const p = await tx.product.findUnique({ where: { id: o.productId }, select: { stock: true, cost: true } });
      if (p && freight.greaterThan(0) && dto.freightInCost) {
        await tx.product.update({ where: { id: o.productId }, data: { cost: costAfterLot(p.stock, p.cost, q, o.rate, freight) } });
      }
      await moveStock(tx, { productId: o.productId, qty: q, kind: 'factory_receipt', date, refType: 'FactoryReceipt', refId: r.id, refNo: `${o.no}${dto.challan ? ` · ${dto.challan}` : ''}`, unitCost: o.rate, siteId, by: who.userId });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'factory_order.received', target: `factoryOrder:${o.id}`, detail: { qty: q.toString(), challan: dto.challan } });
      return this.shapeOrder(who, await this.loadOrder(tx, o.id));
    });
  }

  bill(who: AuthUser, id: string, dto: FactoryBillDto) {
    requireLevel(who, PAGE, 'edit');
    const date = pastDay(dto.date);
    return this.prisma.tx(async (tx) => {
      const o = await this.lockOrder(tx, id);
      if (dto.receiptId && !o.receipts.some((r) => r.id === dto.receiptId)) throw DomainError.badRequest('That lot is not on this order.');
      await tx.factoryBill.create({ data: { orderId: o.id, date, billNo: dto.billNo, amount: round2(dto.amount), receiptId: dto.receiptId ?? null } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'factory_order.billed', target: `factoryOrder:${o.id}`, detail: { amount: dto.amount } });
      return this.shapeOrder(who, await this.loadOrder(tx, o.id));
    });
  }

  pay(who: AuthUser, id: string, dto: FactoryPayDto) {
    requireLevel(who, [PAGE, 'cashbook'], 'edit');
    const date = pastDay(dto.date);
    return this.prisma.tx(async (tx) => {
      const o = await this.lockOrder(tx, id);
      await tx.factoryPayment.create({ data: { orderId: o.id, date, amount: round2(dto.amount), method: dto.method, note: dto.note, attachments: (dto.attachments ?? undefined) as Prisma.InputJsonValue | undefined } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'factory_order.paid', target: `factoryOrder:${o.id}`, detail: { amount: dto.amount } });
      return this.shapeOrder(who, await this.loadOrder(tx, o.id));
    });
  }

  /** Leftover material back into stock, or written off as wasted at the factory. */
  settle(who: AuthUser, id: string, dto: SettleDto) {
    requireLevel(who, PAGE, 'edit');
    const date = pastDay(dto.date);
    return this.prisma.tx(async (tx) => {
      const o = await this.lockOrder(tx, id);
      const c = orderCalc({ qty: o.qty, rate: o.rate, receipts: o.receipts, bills: [], payments: [], materials: o.materials, settlements: o.settlements });
      const m = c.materials.find((x) => x.productId === dto.productId);
      if (!m) throw DomainError.badRequest('That material was not given for this order.');
      if (round3(dto.qty).greaterThan(m.left)) throw DomainError.badRequest(`Only ${m.left.toNumber()} of that material is left at the factory.`);
      const s = await tx.materialSettlement.create({ data: { orderId: o.id, date, productId: dto.productId, qty: round3(dto.qty), kind: dto.kind, note: dto.note } });
      if (dto.kind === 'returned') {
        await lockProducts(tx, [dto.productId]);
        await moveStock(tx, { productId: dto.productId, qty: dto.qty, kind: 'factory_material_back', date, refType: 'MaterialSettlement', refId: s.id, refNo: o.no, by: who.userId });
      }
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: `factory_order.material_${dto.kind}`, target: `factoryOrder:${o.id}` });
      return this.shapeOrder(who, await this.loadOrder(tx, o.id));
    });
  }

  // ================================================================ workshop production
  produce(who: AuthUser, dto: ProduceDto) {
    requireLevel(who, ['products', 'raw-materials'], 'edit');
    const date = pastDay(dto.date);
    if (dto.materials.some((m) => m.productId === dto.productId)) throw DomainError.badRequest('An item cannot be made from itself.');
    return this.prisma.tx(async (tx) => {
      const ids = [dto.productId, ...dto.materials.map((m) => m.productId)];
      await lockProducts(tx, ids);
      const products = new Map((await tx.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, cost: true } })).map((p) => [p.id, p]));
      if (products.size !== new Set(ids).size) throw DomainError.badRequest('One of the items does not exist.');
      const cost = productionCost(dto.materials.map((m) => ({ qty: m.given, cost: products.get(m.productId)!.cost })), dto.extraCost, dto.qty);
      const prod = await tx.production.create({
        data: { date, productId: dto.productId, qty: round3(dto.qty), extraCost: round2(dto.extraCost), note: dto.note, materials: { create: dto.materials.map((m) => ({ productId: m.productId, qty: round3(m.given) })) } },
        include: { materials: true },
      });
      await moveStockMany(tx, [
        ...dto.materials.map((m) => ({ productId: m.productId, qty: -m.given, kind: 'production_material_out' as const, date, refType: 'Production', refId: prod.id, refNo: products.get(dto.productId)!.name, unitCost: products.get(m.productId)!.cost, by: who.userId })),
        { productId: dto.productId, qty: dto.qty, kind: 'production_in' as const, date, refType: 'Production', refId: prod.id, refNo: 'Workshop', unitCost: cost, by: who.userId },
      ]);
      await tx.product.update({ where: { id: dto.productId }, data: { cost } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'production.recorded', target: `production:${prod.id}` });
      return seesCost(who) ? { ...prod, unitCost: cost } : prod;
    });
  }

  async productions(who: AuthUser, q: ProductionListQueryDto) {
    requireLevel(who, ['products', 'raw-materials'], 'view');
    const where: Prisma.ProductionWhereInput = { ...(q.productId ? { productId: q.productId } : {}), ...(dayRange(q.from, q.to) ? { date: dayRange(q.from, q.to) } : {}) };
    const [rows, total] = await Promise.all([
      this.prisma.production.findMany({ where, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], ...skipTake(q), include: { product: { select: { name: true, unit: true } }, materials: { include: { product: { select: { name: true, unit: true } } } } } }),
      this.prisma.production.count({ where }),
    ]);
    return toPage(seesCost(who) ? rows : rows.map(({ extraCost: _e, ...r }) => r), total, q);
  }

  /** Per product: still due from factories and our material lying at them (atFactory). */
  async atFactory(who: AuthUser, productId: string) {
    requireLevel(who, [PAGE, 'products', 'raw-materials', 'warehouse'], 'view');
    const orders = await this.prisma.factoryOrder.findMany({
      where: { OR: [{ productId }, { materials: { some: { productId } } }] },
      include: { factory: { select: { name: true } }, receipts: { select: { qty: true } }, materials: true, settlements: true },
    });
    let due = d(0);
    const lying: { qty: number; factory: string; orderNo: string }[] = [];
    for (const o of orders) {
      const c = orderCalc({ qty: o.qty, rate: o.rate, receipts: o.receipts, bills: [], payments: [], materials: o.materials, settlements: o.settlements });
      if (o.productId === productId) due = due.plus(c.pending);
      for (const m of c.materials) if (m.productId === productId && m.left.greaterThan(0)) lying.push({ qty: m.left.toNumber(), factory: o.factory.name, orderNo: o.no });
    }
    return { due, lying, lyingQty: lying.reduce((a, l) => a + l.qty, 0) };
  }
}
