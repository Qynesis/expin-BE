/**
 * Suppliers, their bills (purchases) and payments; receiving goods into the warehouse.
 * docs 04 §4.8 (purchases, ledger), §4.20 (party details, cost masking), §4.24 (receiving).
 */
import { Injectable } from '@nestjs/common';
import { Prisma, type Purchase } from '@prisma/client';
import { mayReceive, requireLevel, seesCost } from '../../../common/access.js';
import { fromDbDate, todayISO, toDbDate } from '../../../common/dates.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { dayRange, pastDay } from '../../../common/ledger.js';
import { d, round2, round3 } from '../../../common/money.js';
import { skipTake, toPage } from '../../../common/pagination.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { bumpBooksVersion, lockProducts, nextNo } from '../../../infra/prisma/counters.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { moveStock } from '../../../infra/prisma/stock.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { supplierLedger } from '../domain/supplier-ledger.js';
import type {
  ConfirmPurchaseDto, PaymentListQueryDto, PurchaseDto, PurchaseListQueryDto, SupplierDto, SupplierListQueryDto, SupplierPaymentDto,
} from '../dto/purchasing.dto.js';
import { SitesService } from './sites.service.js';

type PurchaseRow = Purchase & { product?: { name: string; unit: string } | null; supplier?: { name: string } | null };

@Injectable()
export class PurchasingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sites: SitesService,
  ) {}

  /** Bill rates are buying prices: removed for roles without "see costs" (docs 04 §4.20). */
  private shapePurchase(who: AuthUser, p: PurchaseRow) {
    const amount = round2(p.qty.times(p.rate).plus(p.tax ?? 0));
    const base = { ...p, received: p.pending ? null : p.qty.minus(p.recvShort ?? 0) };
    if (seesCost(who)) return { ...base, amount };
    const { rate: _r, tax: _t, ...rest } = base;
    return rest;
  }

  // ================================================================ suppliers
  async listSuppliers(who: AuthUser, q: SupplierListQueryDto) {
    requireLevel(who, ['suppliers', 'warehouse', 'imports'], 'view');
    const where: Prisma.SupplierWhereInput = q.q
      ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: q.q } }, { goods: { contains: q.q, mode: 'insensitive' } }] }
      : {};
    const [rows, total] = await Promise.all([
      this.prisma.supplier.findMany({ where, orderBy: { name: 'asc' }, ...skipTake(q), omit: { legacyId: true } }),
      this.prisma.supplier.count({ where }),
    ]);
    if (!q.withDue || rows.length === 0) return toPage(rows, total, q);
    const ids = rows.map((r) => r.id);
    // one round trip for every supplier on the page: bills and payments summed in SQL
    const sums = await this.prisma.$queryRaw<{ id: string; purchased: Prisma.Decimal; paid: Prisma.Decimal; pending: bigint }[]>`
      SELECT s.id,
        COALESCE((SELECT SUM(ROUND(p.qty * p.rate, 2) + COALESCE(p.tax, 0)) FROM "Purchase" p WHERE p."supplierId" = s.id), 0) AS purchased,
        COALESCE((SELECT SUM(sp.amount) FROM "SupplierPayment" sp WHERE sp."supplierId" = s.id), 0) AS paid,
        (SELECT COUNT(*) FROM "Purchase" p WHERE p."supplierId" = s.id AND p.pending) AS pending
      FROM "Supplier" s WHERE s.id = ANY(${ids}::uuid[])`;
    const by = new Map(sums.map((s) => [s.id, s]));
    return toPage(
      rows.map((r) => {
        const s = by.get(r.id);
        const purchased = d(r.opening).plus(s?.purchased ?? 0);
        return { ...r, purchased, paid: s?.paid ?? d(0), due: purchased.minus(s?.paid ?? 0), pendingBills: Number(s?.pending ?? 0) };
      }),
      total,
      q,
    );
  }

  /** The supplier with its ledger: bills (newest first) with what is paid and due on each. */
  async getSupplier(who: AuthUser, id: string) {
    requireLevel(who, ['suppliers', 'warehouse', 'imports'], 'view');
    const s = await this.prisma.supplier.findUnique({ where: { id }, omit: { legacyId: true } });
    if (!s) throw DomainError.notFound('That supplier');
    const [purchases, payments] = await Promise.all([
      this.prisma.purchase.findMany({ where: { supplierId: id }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }], include: { product: { select: { name: true, unit: true } } } }),
      this.prisma.supplierPayment.findMany({ where: { supplierId: id }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] }),
    ]);
    const ledger = supplierLedger(
      s.opening,
      s.days,
      purchases.map((p) => ({ id: p.id, billNo: p.billNo, date: fromDbDate(p.date), qty: p.qty, rate: p.rate, tax: p.tax, terms: p.terms, item: `${p.product.name}, ${p.qty.toNumber()} ${p.product.unit}` })),
      payments.map((p) => ({ id: p.id, purchaseId: p.purchaseId, amount: p.amount })),
    );
    return { ...s, ...ledger, payments: [...payments].reverse(), purchases: purchases.reverse().map((p) => this.shapePurchase(who, p)) };
  }

  saveSupplier(who: AuthUser, dto: SupplierDto, id?: string) {
    requireLevel(who, 'suppliers', 'edit');
    return this.prisma.tx(async (tx) => {
      const clash = await tx.supplier.findFirst({ where: { name: { equals: dto.name, mode: 'insensitive' }, ...(id ? { id: { not: id } } : {}) }, select: { id: true } });
      if (clash) throw DomainError.conflict('There is already a supplier with that name.');
      const data = { ...dto, custom: dto.custom as Prisma.InputJsonValue, opening: d(dto.opening) };
      // edit replaces the whole record, so a field cleared in the form is cleared here too (docs 04 §4.20)
      const s = id
        ? await tx.supplier.update({ where: { id }, data, omit: { legacyId: true } }).catch((e: unknown) => {
            if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') throw DomainError.notFound('That supplier');
            throw e;
          })
        : await tx.supplier.create({ data, omit: { legacyId: true } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: id ? 'supplier.updated' : 'supplier.created', target: `supplier:${s.id}` });
      return s;
    });
  }

  removeSupplier(who: AuthUser, id: string) {
    requireLevel(who, 'suppliers', 'edit');
    return this.prisma.tx(async (tx) => {
      const used = await tx.supplier.findUnique({ where: { id }, select: { name: true, _count: { select: { purchases: true, payments: true } } } });
      if (!used) throw DomainError.notFound('That supplier');
      if (used._count.purchases || used._count.payments) throw DomainError.badRequest(`${used.name} has bills or payments, so it is kept for the records.`);
      await tx.supplier.delete({ where: { id } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'supplier.removed', target: `supplier:${id}` });
      return { ok: true as const };
    });
  }

  // ================================================================ purchases
  async listPurchases(who: AuthUser, q: PurchaseListQueryDto) {
    requireLevel(who, ['suppliers', 'warehouse'], 'view');
    const where: Prisma.PurchaseWhereInput = {
      ...(q.supplierId ? { supplierId: q.supplierId } : {}),
      ...(q.productId ? { productId: q.productId } : {}),
      ...(q.pending !== undefined ? { pending: q.pending } : {}),
      ...(dayRange(q.from, q.to) ? { date: dayRange(q.from, q.to) } : {}),
      ...(q.q ? { OR: [{ billNo: { contains: q.q, mode: 'insensitive' } }, { product: { name: { contains: q.q, mode: 'insensitive' } } }, { supplier: { name: { contains: q.q, mode: 'insensitive' } } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.purchase.findMany({
        where, ...skipTake(q),
        // waiting bills: soonest expected first; otherwise newest first
        orderBy: q.pending ? [{ expected: { sort: 'asc', nulls: 'last' } }, { date: 'asc' }] : [{ date: 'desc' }, { createdAt: 'desc' }],
        include: { product: { select: { name: true, unit: true } }, supplier: { select: { name: true } } },
      }),
      this.prisma.purchase.count({ where }),
    ]);
    return toPage(rows.map((r) => this.shapePurchase(who, r)), total, q);
  }

  createPurchase(who: AuthUser, dto: PurchaseDto) {
    requireLevel(who, 'suppliers', 'edit');
    const date = pastDay(dto.date, 'The bill date');
    // only an admin or Warehouse edit may put goods straight into stock (docs 04 §4.24)
    if (!dto.pending && !mayReceive(who)) throw DomainError.forbidden('Only the warehouse can count goods into stock. Save the bill as waiting for the warehouse.');
    return this.prisma.tx(async (tx) => {
      await lockProducts(tx, [dto.productId]);
      const [supplier, product] = await Promise.all([
        tx.supplier.findUnique({ where: { id: dto.supplierId }, select: { id: true, name: true } }),
        tx.product.findUnique({ where: { id: dto.productId }, select: { id: true, name: true, unit: true, cost: true } }),
      ]);
      if (!supplier) throw DomainError.badRequest('That supplier does not exist.');
      if (!product) throw DomainError.badRequest('That item does not exist.');

      // without cost access: by quantity only, at the item's current cost, on credit (docs 04 §4.20)
      let rate = dto.rate;
      let terms = dto.terms;
      let paid = dto.paid;
      if (!seesCost(who)) {
        if (product.cost.lessThanOrEqualTo(0)) throw DomainError.badRequest(`${product.name} has no cost yet. Ask someone who can see costs to enter this bill.`);
        rate = product.cost.toNumber();
        terms = 'credit';
        paid = 0;
      }
      if (!rate) throw DomainError.badRequest('Enter the rate.');

      if (dto.billNo) {
        const dup = await tx.purchase.findFirst({ where: { supplierId: supplier.id, billNo: { equals: dto.billNo, mode: 'insensitive' } }, select: { id: true } });
        if (dup) throw DomainError.conflict(`Bill ${dto.billNo} from this supplier is already entered.`);
      }
      const siteId = await this.sites.siteForMove(tx, dto.siteId);
      await nextNo(tx, 'pb');
      const pur = await tx.purchase.create({
        data: {
          billNo: dto.billNo, supplierId: supplier.id, date, productId: product.id, qty: round3(dto.qty), rate: round2(rate), terms,
          tax: dto.tax ? round2(dto.tax) : null, siteId: dto.siteId ?? null, pending: dto.pending,
          expected: dto.pending && dto.expected ? toDbDate(dto.expected) : null, enteredBy: who.name,
          ...(dto.pending ? {} : { recvDate: date, recvBy: who.name }),
        },
      });
      if (!dto.pending) {
        await moveStock(tx, { productId: product.id, qty: pur.qty, kind: 'purchase', date, refType: 'Purchase', refId: pur.id, refNo: dto.billNo || supplier.name, unitCost: pur.rate, siteId, by: who.userId });
        await tx.product.update({ where: { id: product.id }, data: { cost: pur.rate } }); // last price (docs 04 §4.2)
      }
      if (paid > 0) {
        await tx.supplierPayment.create({
          data: { supplierId: supplier.id, purchaseId: pur.id, date, amount: round2(paid), method: dto.method, note: 'Paid on purchase', attachments: (dto.attachments ?? undefined) as Prisma.InputJsonValue | undefined },
        });
      }
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'purchase.created', target: `purchase:${pur.id}`, detail: { supplierId: supplier.id, pending: dto.pending } });
      return this.shapePurchase(who, { ...pur, product, supplier });
    });
  }

  /** The warehouse counted the goods in (docs 04 §4.24). */
  confirmPurchase(who: AuthUser, id: string, dto: ConfirmPurchaseDto) {
    if (!mayReceive(who)) throw DomainError.forbidden('Only an admin or someone with Warehouse edit access can receive goods.');
    const date = pastDay(dto.date);
    return this.prisma.tx(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Purchase" WHERE id = ${id}::uuid FOR UPDATE`;
      const x = await tx.purchase.findUnique({ where: { id }, include: { product: { select: { name: true, unit: true } }, supplier: { select: { name: true } } } });
      if (!x) throw DomainError.notFound('That bill');
      if (!x.pending) throw DomainError.conflict(`Bill ${x.billNo || ''} was already received${x.recvDate ? ` on ${fromDbDate(x.recvDate)} by ${x.recvBy ?? 'someone'}` : ''}.`.replace('Bill  ', 'This bill '));
      if (dto.date < fromDbDate(x.date)) throw DomainError.badRequest(`The goods cannot come in before the bill date, ${fromDbDate(x.date)}.`);
      const short = round3(dto.short);
      if (short.greaterThanOrEqualTo(x.qty)) throw DomainError.badRequest(`Short or damaged must be less than the ${x.qty.toNumber()} ${x.product.unit} on the bill; if nothing usable came, cancel the bill instead.`);
      await lockProducts(tx, [x.productId]);
      const siteId = dto.siteId !== undefined ? await this.sites.siteForMove(tx, dto.siteId) : await this.sites.siteForMove(tx, x.siteId);
      const updated = await tx.purchase.update({
        where: { id },
        data: { pending: false, expected: null, siteId: dto.siteId ?? x.siteId, recvDate: date, recvBy: who.name, recvShort: short.isZero() ? null : short, recvNote: dto.note || null },
      });
      await moveStock(tx, { productId: x.productId, qty: x.qty.minus(short), kind: 'purchase', date, refType: 'Purchase', refId: x.id, refNo: x.billNo || x.supplier.name, unitCost: x.rate, siteId, by: who.userId });
      await tx.product.update({ where: { id: x.productId }, data: { cost: x.rate } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'purchase.received', target: `purchase:${id}`, detail: { short: short.toString() } });
      return this.shapePurchase(who, { ...updated, product: x.product, supplier: x.supplier });
    });
  }

  /** Goods never came: only while waiting and unpaid (docs 04 §4.24). */
  cancelPurchase(who: AuthUser, id: string) {
    requireLevel(who, 'suppliers', 'edit');
    return this.prisma.tx(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Purchase" WHERE id = ${id}::uuid FOR UPDATE`;
      const x = await tx.purchase.findUnique({ where: { id }, select: { id: true, billNo: true, pending: true, _count: { select: { payments: true } } } });
      if (!x) throw DomainError.notFound('That bill');
      if (!x.pending) throw DomainError.badRequest(`Bill ${x.billNo} is already in stock; return the goods to the supplier instead.`);
      if (x._count.payments) throw DomainError.badRequest(`Money was paid on bill ${x.billNo}; settle it with the supplier first.`);
      await tx.purchase.delete({ where: { id } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'purchase.cancelled', target: `purchase:${id}`, detail: { billNo: x.billNo } });
      return { ok: true as const };
    });
  }

  // ================================================================ payments
  async listPayments(who: AuthUser, q: PaymentListQueryDto) {
    requireLevel(who, ['suppliers', 'cashbook'], 'view');
    const where: Prisma.SupplierPaymentWhereInput = {
      ...(q.supplierId ? { supplierId: q.supplierId } : {}),
      ...(dayRange(q.from, q.to) ? { date: dayRange(q.from, q.to) } : {}),
    };
    const [rows, total, sum] = await Promise.all([
      this.prisma.supplierPayment.findMany({ where, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], ...skipTake(q), include: { supplier: { select: { name: true } }, purchase: { select: { billNo: true } } } }),
      this.prisma.supplierPayment.count({ where }),
      this.prisma.supplierPayment.aggregate({ where, _sum: { amount: true } }),
    ]);
    return { ...toPage(rows, total, q), totalAmount: sum._sum.amount ?? d(0) };
  }

  pay(who: AuthUser, dto: SupplierPaymentDto) {
    requireLevel(who, ['suppliers', 'cashbook'], 'edit');
    const date = pastDay(dto.date);
    return this.prisma.tx(async (tx) => {
      const s = await tx.supplier.findUnique({ where: { id: dto.supplierId }, select: { id: true } });
      if (!s) throw DomainError.badRequest('That supplier does not exist.');
      if (dto.purchaseId) {
        const p = await tx.purchase.findUnique({ where: { id: dto.purchaseId }, select: { supplierId: true } });
        if (!p || p.supplierId !== s.id) throw DomainError.badRequest('That bill is not from this supplier.');
      }
      const pay = await tx.supplierPayment.create({
        data: { supplierId: s.id, purchaseId: dto.purchaseId ?? null, date, amount: round2(dto.amount), method: dto.method, note: dto.note, attachments: (dto.attachments ?? undefined) as Prisma.InputJsonValue | undefined },
      });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'supplier.paid', target: `supplierPayment:${pay.id}`, detail: { supplierId: s.id, amount: pay.amount.toString() } });
      return pay;
    });
  }

  // ================================================================ warehouse views
  /** What is still on the way: supplier bills waiting for check-in (soonest first). */
  toReceive(who: AuthUser, q: PurchaseListQueryDto) {
    requireLevel(who, ['warehouse', 'suppliers'], 'view');
    return this.listPurchases(who, { ...q, pending: true });
  }

  /** Overdue waiting bills, for alerts. */
  async overdueCount(): Promise<number> {
    return this.prisma.purchase.count({ where: { pending: true, expected: { lt: toDbDate(todayISO()) } } });
  }

  /** Per supplier and item: purchases, quantity, last / average / lowest / highest price (supplyRows). */
  async supplyRows(who: AuthUser, supplierId: string) {
    requireLevel(who, ['suppliers', 'warehouse'], 'view');
    const rows = await this.prisma.$queryRaw<{ productId: string; name: string; unit: string; bills: bigint; qty: Prisma.Decimal; last: Prisma.Decimal; avg: Prisma.Decimal; min: Prisma.Decimal; max: Prisma.Decimal; lastDate: Date }[]>`
      SELECT p."productId", pr.name, pr.unit, COUNT(*) AS bills, SUM(p.qty) AS qty,
        (ARRAY_AGG(p.rate ORDER BY p.date DESC, p."createdAt" DESC))[1] AS last,
        ROUND(SUM(p.qty * p.rate) / NULLIF(SUM(p.qty), 0), 2) AS avg, MIN(p.rate) AS min, MAX(p.rate) AS max, MAX(p.date) AS "lastDate"
      FROM "Purchase" p JOIN "Product" pr ON pr.id = p."productId"
      WHERE p."supplierId" = ${supplierId}::uuid
      GROUP BY p."productId", pr.name, pr.unit ORDER BY pr.name`;
    const cost = seesCost(who);
    return rows.map(({ last, avg, min, max, bills, ...r }) => ({ ...r, bills: Number(bills), ...(cost ? { last, avg, min, max } : {}) }));
  }
}
