/**
 * Quotes and bills (docs 04 §4.5).
 *
 *   draft   saved any number of times, no number, editable, deletable
 *   final   next number (invoicePrefix + n); line name/unit/cost frozen; stockOnDelivery = true;
 *           total = what the dealer pays (with exclusive taxes); can no longer change – corrections
 *           are a return or a closed remainder. "deliverNow" hands everything over at once (pickup).
 *   quote   draft → sent → approved | rejected → invoiced; editing a sent/approved quote sends it
 *           back to draft; an invoiced quote is locked.
 * Buying cost and profit are left out for roles without "see costs" / "see profit".
 */
import { checkHandoff, handoffScope } from '../domain/warehouse-scope.js';
import { automaticInvoiceNo, ensureNumberAvailable } from '../domain/invoice-number.js';
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma, type InvoiceLine, type TaxKind } from '@prisma/client';
import { hasLevel, isAdminUser, mayCorrect, requireLevel, seesCost, seesProfit } from '../../../common/access.js';
import { fromDbDate, toDbDate } from '../../../common/dates.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { dayRange, docNo, pastDay } from '../../../common/ledger.js';
import { d, round2, round3 } from '../../../common/money.js';
import { skipTake, toPage } from '../../../common/pagination.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { bumpBooksVersion, lockProducts, nextNo } from '../../../infra/prisma/counters.js';
import { PrismaService, type Tx } from '../../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { officeCostHead, officeCostWhat } from '../../../shared/domain/calc/expenses.js';
import { checkBillLines, returnIdsOf, type LineIn } from '../domain/bill-lines.js';
import { billTotals } from '../domain/sales-calc.js';
import type { ApproveDto, DeclineDto, InvoiceDto, InvoiceListQueryDto, QuoteDto, QuoteListQueryDto, QuoteStatusDto, ReplacementsDto } from '../dto/sales.dto.js';
import { DealersService } from './dealers.service.js';
import { DeliveryService } from './delivery.service.js';

/** Quantities in messages: 3 decimals at most, no trailing zeros. */
const fmtQty = (q: Prisma.Decimal | number) => d(q).toDecimalPlaces(3).toNumber();

@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly delivery: DeliveryService,
    private readonly dealers: DealersService,
  ) {}

  private shapeLine(who: AuthUser, l: InvoiceLine & { product?: { name: string; unit: string } }) {
    // givenOn is the API's `date` (a replacement added after approval: the day it was given)
    const { givenOn, ...line } = l;
    const out = { ...line, date: givenOn ? fromDbDate(givenOn) : null, name: l.name ?? l.product?.name ?? null, unit: l.unit ?? l.product?.unit ?? null };
    if (seesCost(who)) return out;
    const { cost: _c, ...rest } = out;
    return rest;
  }

  /** The office copy of a bill (company costs, office note): people who see costs, and admins (they approve). */
  private seesOffice(who: AuthUser): boolean {
    return seesCost(who) || isAdminUser(who);
  }

  /**
   * The line rules (docs 14 §4): products and the returns replacements point to are loaded once,
   * then checkBillLines gives the app's own messages. Returns the rows to store.
   */
  private async checkedLines(tx: Tx, lines: readonly LineIn[]) {
    const productIds = [...new Set(lines.map((l) => l.productId))];
    const retIds = returnIdsOf(lines);
    const [products, returns] = await Promise.all([
      tx.product.findMany({ where: { id: { in: productIds } }, select: { id: true, name: true, kind: true } }),
      retIds.length ? tx.salesReturn.findMany({ where: { id: { in: retIds } }, select: { id: true } }) : Promise.resolve([]),
    ]);
    if (products.length !== productIds.length) throw DomainError.badRequest('One of the items does not exist.');
    checkBillLines(lines, new Map(products.map((p) => [p.id, p])), new Set(returns.map((r) => r.id)));
    return lines.map((l, i) => ({
      position: i, productId: l.productId, qty: round3(l.qty),
      price: l.free ? d(0) : round2(l.price), discount: l.free ? d(0) : round2(l.discount ?? 0),
      free: l.free ?? null, returnId: l.free === 'replacement' ? (l.returnId ?? null) : null,
    }));
  }

  /** Server copies of tax rates the bill names by id; free-typed taxes are kept as given. */
  private async resolveTaxes(tx: Tx, taxes: InvoiceDto['taxes']) {
    const ids = taxes.map((t) => t.rateId).filter((x): x is string => !!x);
    const rates = ids.length ? new Map((await tx.taxRate.findMany({ where: { id: { in: ids } } })).map((r) => [r.id, r])) : new Map();
    return taxes.map((t) => {
      const r = t.rateId ? rates.get(t.rateId) : undefined;
      if (t.rateId && !r) throw DomainError.badRequest('One of the tax rates no longer exists.');
      return r ? { rateId: r.id, name: r.name, kind: r.kind, rate: r.rate.toNumber(), inclusive: t.inclusive } : { rateId: null, name: t.name, kind: t.kind, rate: t.rate, inclusive: t.inclusive };
    });
  }

  // ================================================================ invoices
  async list(who: AuthUser, q: InvoiceListQueryDto) {
    requireLevel(who, ['sell', 'dealers', 'deliveries', 'cashbook'], 'view');
    const where: Prisma.InvoiceWhereInput = {
      AND: await handoffScope(this.prisma, who),
      ...(q.status ? { status: q.status } : {}),
      ...(q.mine ? { submittedById: who.userId } : {}),
      ...(q.dealerId ? { dealerId: q.dealerId } : {}),
      ...(q.soldById ? { soldById: q.soldById } : {}),
      ...(q.sample !== undefined ? { sample: q.sample } : {}),
      ...(dayRange(q.from, q.to) ? { date: dayRange(q.from, q.to) } : {}),
      ...(q.q ? { OR: [{ no: { contains: q.q, mode: 'insensitive' } }, { dealer: { name: { contains: q.q, mode: 'insensitive' } } }] } : {}),
    };
    if (q.pending) {
      const ids = await this.prisma.$queryRaw<{ id: string }[]>`SELECT DISTINCT t."invoiceId" AS id FROM v_invoice_to_go t JOIN "Invoice" i ON i.id=t."invoiceId" WHERE t."toGo" > 0 AND (NOT i."requiresWarehouse" OR i."warehouseId" IS NOT NULL)`;
      where.id = { in: ids.map((x) => x.id) };
    }
    const [rows, total, sums] = await Promise.all([
      this.prisma.invoice.findMany({ where, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], ...skipTake(q), include: { dealer: { select: { name: true, area: true } }, soldBy: { select: { name: true } } } }),
      this.prisma.invoice.count({ where }),
      this.prisma.invoice.aggregate({ where: { ...where, status: 'final' }, _sum: { total: true, received: true } }),
    ]);
    const office = this.seesOffice(who);
    const bills = rows.map(r => ({ ...r, warehouseId: r.requiresWarehouse ? r.warehouseId : undefined }));
    return { ...toPage(office ? bills : bills.map(({ officeNote: _n, ...r }) => r), total, q), totalAmount: sums._sum.total ?? d(0), totalReceived: sums._sum.received ?? d(0) };
  }

  /** One bill with lines, taxes, deliveries, returns, collections, what is still to go and what is due. */
  async get(who: AuthUser, idOrNo: string) {
    requireLevel(who, ['sell', 'dealers', 'deliveries', 'cashbook'], 'view');
    const isId = /^[0-9a-f-]{36}$/i.test(idOrNo);
    const inv = await this.prisma.invoice.findFirst({
      where: { ...(isId ? { id: idOrNo } : { no: idOrNo }), AND: await handoffScope(this.prisma, who) },
      include: {
        dealer: { select: { id: true, name: true, phone: true, area: true, address: true, terms: true, days: true } },
        soldBy: { select: { id: true, name: true } },
        lines: { orderBy: { position: 'asc' }, include: { product: { select: { name: true, unit: true } } } },
        taxes: true,
        subInvoices: { where: { cancelledAt: null }, orderBy: { createdAt: 'asc' }, include: { lines: true } },
        deliveries: { orderBy: [{ date: 'asc' }, { createdAt: 'asc' }], include: { lines: true } },
        returns: { orderBy: [{ date: 'asc' }, { createdAt: 'asc' }], include: { lines: true } },
        collections: { orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] },
        quote: { select: { id: true, no: true } },
        officeCosts: { orderBy: { sort: 'asc' } },
      },
    });
    if (!inv) throw DomainError.notFound('That bill');
    // the office copy (company costs, office note) only for people who see costs, and admins
    if (!this.seesOffice(who)) {
      (inv as { officeCosts?: unknown }).officeCosts = undefined;
      (inv as { officeNote?: unknown }).officeNote = undefined;
    }
    const toGo = inv.status === 'final' && inv.stockOnDelivery ? await this.delivery.stillToGo(this.prisma, inv.id) : new Map();
    const delivered = inv.deliveries.filter((x) => !x.cancelled).flatMap((x) => x.lines).reduce((a, l) => a.plus(l.qty), d(0));
    const closed = inv.deliveries.filter((x) => x.cancelled).flatMap((x) => x.lines).reduce((a, l) => a.plus(l.qty), d(0));
    const left = [...toGo.values()].reduce((a, q) => a.plus(q.greaterThan(0) ? q : 0), d(0));
    const deliveryStatus = inv.status !== 'final' ? null : !inv.stockOnDelivery ? 'delivered' : DeliveryService.statusOf(inv.lines, delivered, closed, left);
    const due = inv.status === 'final' ? await this.dealers.invoiceDue(inv.dealerId, inv.id) : d(0);
    const totals = billTotals(inv.lines, inv.discount, inv.taxes.map((t) => ({ ...t })));
    const profit = seesProfit(who) && inv.status === 'final'
      ? round2(totals.net.minus(inv.lines.reduce((a, l) => a.plus(l.qty.times(l.cost ?? 0)), d(0))))
      : undefined;
    return {
      ...inv,
      warehouseId: inv.requiresWarehouse ? inv.warehouseId : undefined,
      lines: inv.lines.map((l) => this.shapeLine(who, l)),
      toGo: Object.fromEntries(toGo),
      deliveryStatus,
      due,
      net: totals.net,
      tax: totals.tax,
      ...(profit !== undefined ? { profit } : {}),
    };
  }

  /**
   * Save a bill (docs 11):
   *   neither final nor submit  → draft
   *   submit                    → pending: waits for an admin (approve / decline)
   *   final                     → final at once – admins only; anyone else gets 403
   * Changing is allowed while draft, pending or declined – by the person who sent it, or an admin.
   */
  save(who: AuthUser, dto: InvoiceDto, id?: string) {
    requireLevel(who, 'sell', 'edit');
    if (dto.final && !isAdminUser(who)) throw DomainError.forbidden('Only an admin can make a bill final. Send it for approval.');
    const date = pastDay(dto.date, 'The bill date');
    if (dto.deliverNow && !dto.final) throw DomainError.badRequest('Only a final bill can be handed over now.');
    if (dto.deliverNow) requireLevel(who, ['deliveries', 'sell'], 'edit');
    return this.prisma.tx(async (tx) => {
      let wasPending = false;
      if (id) {
        await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${id}::uuid FOR UPDATE`;
        const cur = await tx.invoice.findUnique({ where: { id }, select: { status: true, no: true, submittedById: true } });
        if (!cur) throw DomainError.notFound('That bill');
        if (cur.status === 'final') throw DomainError.conflict('This bill is already approved. Correct it under Correct records, or record a return.');
        this.assertMakerOrAdmin(who, cur.submittedById);
        wasPending = cur.status === 'pending';
      }
      const dealer = await tx.dealer.findUnique({ where: { id: dto.dealerId }, select: { id: true, name: true, terms: true, sample: true } });
      if (!dealer) throw DomainError.badRequest('That dealer does not exist.');
      if (dto.soldById && !(await tx.employee.findUnique({ where: { id: dto.soldById }, select: { id: true } }))) throw DomainError.badRequest('That salesperson does not exist.');
      const lines = await this.checkedLines(tx, dto.lines);

      const taxes = await this.resolveTaxes(tx, dto.taxes);
      const totals = billTotals(lines, dto.discount, taxes);
      if (totals.total.isNegative()) throw DomainError.badRequest('The discount is more than the bill.');
      // docs 14 §7a: received is what was actually paid with the bill – full, an advance / part, or 0 –
      // for COD and credit alike. COD no longer means received = total: the rest stays due on the bill.
      if (d(dto.received).greaterThan(totals.total)) throw DomainError.badRequest('Received now cannot be more than the invoice total.', { field: 'received' });
      const terms = dto.terms ?? dealer.terms;

      let quoteId: string | null = null;
      if (dto.quoteId) {
        const q = await tx.salesQuote.findUnique({ where: { id: dto.quoteId }, select: { id: true, status: true, dealerId: true, invoice: { select: { id: true } } } });
        if (!q || q.dealerId !== dealer.id) throw DomainError.badRequest('That estimate is not for this dealer.');
        if (q.status === 'invoiced' || (q.invoice && q.invoice.id !== id)) throw DomainError.conflict('That estimate is already billed.');
        quoteId = q.id;
      }

      if (dto.invoiceNo) await ensureNumberAvailable(tx, dto.invoiceNo, id);
      const taxRows = totals.taxes.map(({ amount, ...t }) => ({ ...t, kind: t.kind as TaxKind, rate: d(t.rate), amount }));
      const costRows = dto.officeCosts.map((c, i) => ({ kind: c.kind, head: c.head ?? null, label: c.label, amount: round2(c.amount), method: c.method, sort: i }));
      const status = dto.submit && !dto.final ? ('pending' as const) : ('draft' as const);
      const data = {
        date, dealerId: dealer.id, soldById: dto.soldById ?? null, terms, discount: round2(dto.discount), received: round2(dto.received), method: dto.method,
        ...(dto.invoiceNo !== undefined ? { requestedNo: dto.invoiceNo || null } : {}),
        total: totals.total, stockOnDelivery: true, sample: dealer.sample, quoteId, officeNote: dto.officeNote, status,
        // sent (again) for approval: who and when; the earlier decision is cleared
        ...(status === 'pending' ? { submittedById: who.userId, submittedAt: new Date(), decidedById: null, decidedAt: null, decisionNote: '' } : {}),
      };
      const inv = id
        ? await tx.invoice.update({ where: { id }, data: { ...data, lines: { deleteMany: {}, create: lines }, taxes: { deleteMany: {}, create: taxRows }, officeCosts: { deleteMany: {}, create: costRows } } })
        : await tx.invoice.create({ data: { ...data, lines: { create: lines }, taxes: { create: taxRows }, officeCosts: { create: costRows } } });

      if (dto.final) {
        const done = await this.finalizeInTx(tx, who, inv.id, { deliverNow: dto.deliverNow });
        await this.audit.inTx(tx, who, { action: 'invoice.finalized', target: `invoice:${inv.id}`, detail: { no: done.no, total: totals.total.toString(), officeCosts: costRows.length } });
        await bumpBooksVersion(tx);
        return { id: inv.id, no: done.no, status: 'final' as const, warehouseId: dto.deliverNow || dealer.sample ? undefined : null, total: inv.total, net: totals.net, tax: totals.tax, warnings: done.warnings };
      }
      await bumpBooksVersion(tx);
      const action = status === 'pending' ? 'invoice.submitted' : wasPending ? 'invoice.withdrawn' : id ? 'invoice.draft_updated' : 'invoice.draft_created';
      await this.audit.inTx(tx, who, { action, target: `invoice:${inv.id}`, detail: { total: totals.total.toString(), dealerId: dealer.id } });
      return { id: inv.id, no: null, invoiceNo: inv.requestedNo, status, total: inv.total, net: totals.net, tax: totals.tax, warnings: [] as string[] };
    });
  }

  /** An admin approves a bill waiting for approval: it becomes final, numbered and waits in Delivery. */
  approve(who: AuthUser, id: string, dto: ApproveDto) {
    requireLevel(who, 'sell', 'view');
    if (!isAdminUser(who)) throw DomainError.forbidden('Only an admin can approve bills.');
    pastDay(dto.date, 'The approval date');
    return this.prisma.tx(async (tx) => {
      await this.lockPending(tx, id, 'approved');
      await tx.invoice.update({ where: { id }, data: { decidedById: who.userId, decidedAt: new Date(), decisionNote: dto.note } });
      const done = await this.finalizeInTx(tx, who, id, {});
      await this.audit.inTx(tx, who, { action: 'invoice.approved', target: `invoice:${id}`, detail: { no: done.no, note: dto.note || undefined } });
      await bumpBooksVersion(tx);
      return { ...(await this.brief(tx, id)), warnings: done.warnings };
    });
  }

  /** An admin sends a waiting bill back with a reason; its maker can change it and send it again, or delete it. */
  decline(who: AuthUser, id: string, dto: DeclineDto) {
    requireLevel(who, 'sell', 'view');
    if (!isAdminUser(who)) throw DomainError.forbidden('Only an admin can decline bills.');
    return this.prisma.tx(async (tx) => {
      await this.lockPending(tx, id, 'declined');
      await tx.invoice.update({ where: { id }, data: { status: 'declined', decidedById: who.userId, decidedAt: new Date(), decisionNote: dto.reason } });
      await this.audit.inTx(tx, who, { action: 'invoice.declined', target: `invoice:${id}`, detail: { reason: dto.reason } });
      await bumpBooksVersion(tx);
      return this.brief(tx, id);
    });
  }

  /**
   * Replacements on an approved bill (docs 14 §4a; the app's saveReplacements). `dto.lines` is the
   * whole new list of the bill's replacement lines; sold and gift lines stay as they are. They are
   * free, so the dealer's due, taxes and office costs never change. One transaction:
   *   1. the bill is final and not a sample                                        → else 409
   *   2. each line: a finished product, the return it points to exists            → else 400
   *   3. per product: sold + replacement ≥ delivered + closed on this bill        → else 400
   *   4. per product: the increase ≤ free stock (stock − held on all final bills) → else 400
   *   5. the replacement lines are swapped, name/unit/cost frozen now; audited.
   * New goods wait in Delivery (and show in the deliveries alerts) like any line.
   */
  async saveReplacements(who: AuthUser, id: string, dto: ReplacementsDto) {
    requireLevel(who, ['sell', 'deliveries'], 'edit');
    const date = pastDay(dto.date, 'The replacement date');
    const wanted = dto.lines.filter((l) => l.qty > 0).map((l) => ({ ...l, qty: round3(l.qty), day: l.date ? pastDay(l.date, 'The replacement date') : date }));
    await this.prisma.tx(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${id}::uuid FOR UPDATE`;
      const inv = await tx.invoice.findUnique({ where: { id }, select: { id: true, no: true, status: true, sample: true, stockOnDelivery: true, lines: { orderBy: { position: 'asc' } } } });
      if (!inv) throw DomainError.notFound('That bill');
      if (inv.status !== 'final') throw DomainError.conflict('Add replacements while making the bill; this one is not approved yet.');
      await checkHandoff(tx, who, id);
      if (inv.sample) throw DomainError.conflict('Sample bills cannot take replacements.');
      if (!inv.stockOnDelivery) throw DomainError.conflict(`Bill ${inv.no} is an old bill whose stock left when it was billed. Record the replacement on a new bill.`);

      const old = inv.lines.filter((l) => l.free === 'replacement');
      const kept = inv.lines.filter((l) => l.free !== 'replacement');
      const ids = [...new Set([...old, ...wanted].map((l) => l.productId))];
      if (!ids.length) return; // nothing before, nothing now
      await lockProducts(tx, ids);

      const retIds = returnIdsOf(wanted);
      const [products, returns, gone, free] = await Promise.all([
        tx.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, unit: true, kind: true, cost: true } }),
        retIds.length ? tx.salesReturn.findMany({ where: { id: { in: retIds } }, select: { id: true } }) : Promise.resolve([]),
        // delivered and closed (cancelled) on this bill, per product
        tx.$queryRaw<{ productId: string; qty: Prisma.Decimal }[]>`
          SELECT dl."productId", SUM(dl.qty) AS qty FROM "Delivery" dv JOIN "DeliveryLine" dl ON dl."deliveryId" = dv.id
          WHERE dv."invoiceId" = ${id}::uuid AND dl."productId" = ANY(${ids}::uuid[]) GROUP BY dl."productId"`,
        // free stock: stock − held for delivery on every real final bill (this one included)
        tx.$queryRaw<{ productId: string; available: Prisma.Decimal }[]>`
          SELECT "productId", available FROM v_product_available WHERE "productId" = ANY(${ids}::uuid[])`,
      ]);
      const prod = new Map(products.map((p) => [p.id, p]));
      const hasReturn = new Set(returns.map((r) => r.id));
      for (const l of wanted) {
        const p = prod.get(l.productId);
        if (!p) throw DomainError.badRequest('One of the items does not exist.');
        if (p.kind !== 'finished') throw DomainError.badRequest(`${p.name} cannot be given as a replacement.`);
        if (l.returnId && !hasReturn.has(l.returnId)) throw DomainError.badRequest('The return this replacement is for no longer exists.');
      }

      const sumBy = (rows: readonly { productId: string; qty: Prisma.Decimal.Value }[]) => {
        const m = new Map<string, Prisma.Decimal>();
        for (const r of rows) m.set(r.productId, (m.get(r.productId) ?? d(0)).plus(r.qty));
        return m;
      };
      const before = sumBy(old), after = sumBy(wanted), sold = sumBy(kept), out = sumBy(gone);
      const held = await tx.subInvoiceLine.groupBy({
        by: ['productId'], _sum: { qty: true },
        where: { subInvoice: { invoiceId: id, cancelledAt: null, delivery: null } },
      });
      for (const row of held) out.set(row.productId, (out.get(row.productId) ?? d(0)).plus(row._sum.qty ?? 0));
      const avail = new Map(free.map((f) => [f.productId, d(f.available)]));
      for (const pid of ids) {
        const p = prod.get(pid)!;
        const went = out.get(pid) ?? d(0);
        if ((sold.get(pid) ?? d(0)).plus(after.get(pid) ?? 0).lessThan(went)) {
          throw DomainError.badRequest(`${fmtQty(went)} ${p.unit} of ${p.name} already shipped, closed or allocated on this bill; the replacement cannot be less.`);
        }
        const more = (after.get(pid) ?? d(0)).minus(before.get(pid) ?? 0);
        const room = avail.get(pid) ?? d(0);
        if (more.greaterThan(0) && more.greaterThan(room)) {
          throw DomainError.badRequest(`Only ${fmtQty(Prisma.Decimal.max(room, 0))} ${p.unit} of ${p.name} is free in stock.`);
        }
      }

      const start = kept.reduce((m, l) => Math.max(m, l.position + 1), 0);
      await tx.invoiceLine.deleteMany({ where: { invoiceId: id, free: 'replacement' } });
      if (wanted.length) {
        await tx.invoiceLine.createMany({
          data: wanted.map((l, i) => {
            const p = prod.get(l.productId)!;
            return {
              invoiceId: id, position: start + i, productId: p.id, qty: l.qty, price: d(0), discount: d(0), free: 'replacement' as const,
              returnId: l.returnId ?? null, givenOn: l.day, name: p.name, unit: p.unit, cost: p.cost,
            };
          }),
        });
      }
      const brief = (m: Map<string, Prisma.Decimal>) => Object.fromEntries([...m].map(([k, v]) => [k, v.toNumber()]));
      await this.audit.inTx(tx, who, { action: 'invoice.replacements', target: `invoice:${id}`, detail: { no: inv.no, before: brief(before), after: brief(after) } });
      await bumpBooksVersion(tx);
    });
    return this.get(who, id);
  }

  private async lockPending(tx: Tx, id: string, verb: 'approved' | 'declined') {
    await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${id}::uuid FOR UPDATE`;
    const cur = await tx.invoice.findUnique({ where: { id }, select: { status: true } });
    if (!cur) throw DomainError.notFound('That bill');
    if (cur.status !== 'pending') throw DomainError.conflict(`Only a bill waiting for approval can be ${verb}.`);
  }

  private brief(tx: Tx, id: string) {
    return tx.invoice.findUniqueOrThrow({
      where: { id },
      select: { id: true, no: true, status: true, date: true, dealerId: true, total: true, warehouseId: true, warehouseSentOn: true, submittedById: true, submittedAt: true, decidedById: true, decidedAt: true, decisionNote: true },
    });
  }

  /** Changing or deleting a bill that is not final: the person who sent it, or an admin. A draft nobody sent: anyone with Sell edit. */
  private assertMakerOrAdmin(who: AuthUser, submittedById: string | null) {
    if (submittedById && submittedById !== who.userId && !isAdminUser(who)) {
      throw DomainError.forbidden('Only the person who sent this bill, or an admin, can change it.');
    }
  }

  /**
   * Make a saved bill final, inside the caller's transaction (docs 11 "Making a bill final"):
   * free stock covers every line (items locked, so two approvals cannot promise the same goods),
   * the next number, frozen line wording and cost, each office cost posted as an expense of the bill
   * date, the estimate billed, the credit-limit warning, and deliverNow handed over.
   */
  private async finalizeInTx(tx: Tx, who: AuthUser, id: string, o: { deliverNow?: boolean }) {
    const inv = await tx.invoice.findUniqueOrThrow({
      where: { id },
      include: { lines: true, officeCosts: { orderBy: { sort: 'asc' } }, dealer: { select: { id: true, name: true, terms: true, creditLimit: true, sample: true } }, quote: { select: { id: true, status: true } } },
    });
    if (inv.quote && inv.quote.status !== 'approved') throw DomainError.badRequest('Only an approved estimate can be billed.');
    // a cash-on-delivery dealer gets no credit: a bill on credit terms is paid in full (same check as the app).
    // A COD bill takes any advance; the rest is collected on delivery (docs 14 §7a).
    if (!inv.dealer.sample && inv.terms === 'credit' && inv.dealer.terms === 'cod' && inv.total.minus(inv.received).greaterThan(0)) {
      throw DomainError.badRequest(`${inv.dealer.name} is cash on delivery only. Take the full amount or change the dealer's terms.`);
    }
    const need = new Map<string, Prisma.Decimal>();
    for (const l of inv.lines) need.set(l.productId, (need.get(l.productId) ?? d(0)).plus(l.qty));
    const productIds = [...need.keys()];
    await lockProducts(tx, productIds);
    if (!inv.sample) {
      const free = await tx.$queryRaw<{ id: string; name: string; unit: string; stock: Prisma.Decimal; reserved: Prisma.Decimal; available: Prisma.Decimal }[]>`
        SELECT p.id, p.name, p.unit, a.stock, a.reserved, a.available FROM v_product_available a JOIN "Product" p ON p.id = a."productId"
        WHERE a."productId" = ANY(${productIds}::uuid[])`;
      for (const f of free) {
        if (f.available.lessThan(need.get(f.id)!)) {
          throw DomainError.badRequest(`Only ${Prisma.Decimal.max(f.available, 0).toNumber()} ${f.unit} of ${f.name} is free to sell (${f.stock.toNumber()} in the warehouse, ${f.reserved.toNumber()} waiting for delivery).`);
        }
      }
    }
    const no = inv.requestedNo ?? await automaticInvoiceNo(tx);
    // freeze wording and cost from the items, so later item edits never change this bill or its profit
    await tx.$executeRaw`
      UPDATE "InvoiceLine" l SET name = p.name, unit = p.unit, cost = p.cost
      FROM "Product" p WHERE l."invoiceId" = ${id}::uuid AND p.id = l."productId"`;
    await tx.invoice.update({ where: { id }, data: { status: 'final', no, requestedNo: null, finalizedAt: new Date(), stockOnDelivery: true, requiresWarehouse: !o.deliverNow && !inv.sample } });

    if (inv.officeCosts.length) {
      const posted = inv.officeCosts.map((c) => ({ cost: c.id, expense: randomUUID(), row: c }));
      // head: the name written on the bill, or the kind's built-in head (calc/expenses.ts officeCostHead).
      // Free lines post no expense: their cost is already cost of the sale.
      await tx.expense.createMany({
        data: posted.map(({ expense, row }) => {
          const c = { kind: row.kind, head: row.head ?? undefined, label: row.label, amount: row.amount.toNumber(), method: row.method };
          return {
            id: expense, date: inv.date, head: officeCostHead(c), details: [`Bill ${no}`, officeCostWhat(c)].filter(Boolean).join(' · ').slice(0, 500),
            amount: row.amount, method: row.method, invoiceId: id,
          };
        }),
      });
      await tx.$executeRaw`
        UPDATE "InvoiceOfficeCost" c SET "expenseId" = v.e
        FROM (SELECT unnest(${posted.map((p) => p.cost)}::uuid[]) AS c, unnest(${posted.map((p) => p.expense)}::uuid[]) AS e) v
        WHERE c.id = v.c`;
    }
    if (inv.quote) await tx.salesQuote.update({ where: { id: inv.quote.id }, data: { status: 'invoiced' } });

    const warnings: string[] = [];
    // credit limit: warn, and leave an audit trail (docs 04 §4.5)
    if (inv.terms === 'credit' && inv.dealer.creditLimit.greaterThan(0) && !inv.dealer.sample) {
      const due = await this.dealers.dueOf(tx, inv.dealer.id);
      if (due.greaterThan(inv.dealer.creditLimit)) {
        warnings.push(`${inv.dealer.name} now owes ${due.toNumber()}, above the credit limit of ${inv.dealer.creditLimit.toNumber()}.`);
        await this.audit.inTx(tx, who, { action: 'credit-limit-exceeded', target: `invoice:${id}`, detail: { dealerId: inv.dealer.id, due: due.toString(), limit: inv.dealer.creditLimit.toString() } });
      }
    }
    if (o.deliverNow) {
      await this.delivery.deliverInTx(tx, who, { invoiceId: id, date: inv.date, lines: [...need].map(([productId, qty]) => ({ productId, qty })), via: 'pickup', receivedBy: '', note: 'Handed over with the bill' });
    }
    return { no, warnings };
  }

  /**
   * Draft, pending or declined: anyone with Sell edit who made it (or an admin), no reason.
   * A final bill: only the Superadmin or an admin they allowed ('records.delete', with ?reason=), and
   * only while nothing hangs on it – no delivery or closed remainder, return, payment against it,
   * parcel or trip. Its number is not reused; the estimate it came from goes back to approved; the
   * office costs posted as expenses go with it. The cash taken with the bill leaves the cashbook with it.
   */
  removeDraft(who: AuthUser, id: string, reason?: string) {
    requireLevel(who, 'sell', 'edit');
    return this.prisma.tx(async (tx) => {
      const inv = await tx.invoice.findUnique({ where: { id }, select: { status: true, no: true, submittedById: true } });
      if (!inv) throw DomainError.notFound('That bill');
      if (inv.status === 'final') {
        if (!mayCorrect(who, 'records.delete')) throw DomainError.forbidden('An approved bill is not deleted here. Use Correct records (Superadmin, or an admin they allow).');
        return this.removeFinal(tx, who, id, reason);
      }
      this.assertMakerOrAdmin(who, inv.submittedById);
      await tx.invoice.delete({ where: { id } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'invoice.draft_removed', target: `invoice:${id}`, detail: { status: inv.status } });
      return { ok: true as const };
    });
  }

  private async removeFinal(tx: Tx, who: AuthUser, id: string, reason?: string) {
    if (!reason || reason.trim().length < 3) throw DomainError.badRequest('Say why this final bill is removed (?reason=, at least 3 characters).', { field: 'reason' });
    await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${id}::uuid FOR UPDATE`;
    const inv = await tx.invoice.findUniqueOrThrow({
      where: { id },
      select: {
        no: true, dealerId: true, total: true, received: true, stockOnDelivery: true, quoteId: true, date: true,
        _count: { select: { subInvoices: true, deliveries: true, returns: true, collections: true, parcels: true, trips: true } },
      },
    });
    const c = inv._count;
    if (c.subInvoices) throw DomainError.conflict('This bill has sub-invoice history and cannot be deleted.');
    const hangs = [c.deliveries && 'deliveries', c.returns && 'returns', c.collections && 'payments against it', c.parcels && 'a courier parcel', c.trips && 'a trip'].filter(Boolean);
    if (hangs.length) throw DomainError.conflict(`Bill ${inv.no} has ${hangs.join(', ')}. Remove those first.`);
    if (!inv.stockOnDelivery) throw DomainError.conflict(`Bill ${inv.no} is an old bill whose stock left when it was billed. It cannot be removed.`);
    const costs = await tx.expense.deleteMany({ where: { invoiceId: id } });
    await tx.invoice.delete({ where: { id } });
    if (inv.quoteId) await tx.salesQuote.update({ where: { id: inv.quoteId }, data: { status: 'approved' } });
    await bumpBooksVersion(tx);
    await this.audit.inTx(tx, who, {
      action: 'invoice.final_removed', target: `invoice:${id}`,
      detail: { reason: reason.trim(), no: inv.no, dealerId: inv.dealerId, total: inv.total.toString(), received: inv.received.toString(), date: inv.date.toISOString().slice(0, 10), officeCostExpenses: costs.count },
    });
    return { ok: true as const, no: inv.no, removedExpenses: costs.count };
  }

  // ================================================================ quotes
  async listQuotes(who: AuthUser, q: QuoteListQueryDto) {
    requireLevel(who, ['sell', 'dealers'], 'view');
    const where: Prisma.SalesQuoteWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.dealerId ? { dealerId: q.dealerId } : {}),
      ...(dayRange(q.from, q.to) ? { date: dayRange(q.from, q.to) } : {}),
      ...(q.q ? { OR: [{ no: { contains: q.q, mode: 'insensitive' } }, { dealer: { name: { contains: q.q, mode: 'insensitive' } } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.salesQuote.findMany({ where, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], ...skipTake(q), include: { dealer: { select: { name: true } }, lines: { orderBy: { position: 'asc' } }, invoice: { select: { id: true, no: true } } } }),
      this.prisma.salesQuote.count({ where }),
    ]);
    return toPage(rows.map((r) => ({ ...r, total: billTotals(r.lines, r.discount, []).total })), total, q);
  }

  saveQuote(who: AuthUser, dto: QuoteDto, id?: string) {
    requireLevel(who, 'sell', 'edit');
    const date = toDbDate(dto.date);
    if (dto.validUntil && dto.validUntil < dto.date) throw DomainError.badRequest('"Valid until" cannot be before the estimate date.');
    return this.prisma.tx(async (tx) => {
      const dealer = await tx.dealer.findUnique({ where: { id: dto.dealerId }, select: { id: true } });
      if (!dealer) throw DomainError.badRequest('That dealer does not exist.');
      const lines = await this.checkedLines(tx, dto.lines);
      if (billTotals(lines, dto.discount, []).total.isNegative()) throw DomainError.badRequest('The discount is more than the estimate.');
      const data = { date, dealerId: dealer.id, soldById: dto.soldById ?? null, terms: dto.terms, discount: round2(dto.discount), validUntil: dto.validUntil ? toDbDate(dto.validUntil) : null, note: dto.note };
      let quote;
      if (id) {
        const cur = await tx.salesQuote.findUnique({ where: { id }, select: { status: true } });
        if (!cur) throw DomainError.notFound('That estimate');
        if (cur.status === 'invoiced') throw DomainError.conflict('Estimate already billed.');
        // a changed estimate has to be sent and approved again
        quote = await tx.salesQuote.update({ where: { id }, data: { ...data, status: 'draft', sentOn: null, answeredOn: null, answer: null, lines: { deleteMany: {}, create: lines } }, include: { lines: true } });
      } else {
        const no = docNo('QT', 100 + (await nextNo(tx, 'qt')));
        quote = await tx.salesQuote.create({ data: { ...data, no, lines: { create: lines } }, include: { lines: true } });
      }
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: id ? 'quote.updated' : 'quote.created', target: `quote:${quote.id}` });
      return quote;
    });
  }

  setQuoteStatus(who: AuthUser, id: string, dto: QuoteStatusDto) {
    requireLevel(who, 'sell', 'edit');
    return this.prisma.tx(async (tx) => {
      const q = await tx.salesQuote.findUnique({ where: { id }, select: { status: true, date: true } });
      if (!q) throw DomainError.notFound('That estimate');
      if (q.status === 'invoiced') throw DomainError.conflict('Estimate already billed.');
      if (dto.date < fromDbDate(q.date)) throw DomainError.badRequest('The date cannot be before the estimate date.');
      const day = pastDay(dto.date);
      const quote = await tx.salesQuote.update({
        where: { id },
        data: dto.status === 'sent' ? { status: 'sent', sentOn: day } : { status: dto.status, answeredOn: day, answer: dto.answer || null },
      });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: `quote.${dto.status}`, target: `quote:${id}` });
      return quote;
    });
  }

  removeQuote(who: AuthUser, id: string) {
    requireLevel(who, 'sell', 'edit');
    return this.prisma.tx(async (tx) => {
      const q = await tx.salesQuote.findUnique({ where: { id }, select: { status: true } });
      if (!q) throw DomainError.notFound('That estimate');
      if (q.status === 'invoiced') throw DomainError.badRequest('A billed estimate is kept with its bill.');
      await tx.salesQuote.delete({ where: { id } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'quote.removed', target: `quote:${id}` });
      return { ok: true as const };
    });
  }

  /** May this person take money on a bill? (collect: cashbook edit or sell edit) */
  static mayCollect(who: AuthUser) {
    return hasLevel(who, ['cashbook', 'sell'], 'edit');
  }
}
