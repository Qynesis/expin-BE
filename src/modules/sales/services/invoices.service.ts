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
import { Injectable } from '@nestjs/common';
import { Prisma, type InvoiceLine, type TaxKind } from '@prisma/client';
import { hasLevel, requireLevel, seesCost, seesProfit } from '../../../common/access.js';
import { fromDbDate, toDbDate } from '../../../common/dates.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { dayRange, docNo, pastDay } from '../../../common/ledger.js';
import { d, round2, round3 } from '../../../common/money.js';
import { skipTake, toPage } from '../../../common/pagination.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { bumpBooksVersion, nextNo } from '../../../infra/prisma/counters.js';
import { PrismaService, type Tx } from '../../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { billTotals } from '../domain/sales-calc.js';
import type { InvoiceDto, InvoiceListQueryDto, QuoteDto, QuoteListQueryDto, QuoteStatusDto } from '../dto/sales.dto.js';
import { DealersService } from './dealers.service.js';
import { DeliveryService } from './delivery.service.js';

@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly delivery: DeliveryService,
    private readonly dealers: DealersService,
  ) {}

  private shapeLine(who: AuthUser, l: InvoiceLine & { product?: { name: string; unit: string } }) {
    const out = { ...l, name: l.name ?? l.product?.name ?? null, unit: l.unit ?? l.product?.unit ?? null };
    if (seesCost(who)) return out;
    const { cost: _c, ...rest } = out;
    return rest;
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
      ...(q.status ? { status: q.status } : {}),
      ...(q.dealerId ? { dealerId: q.dealerId } : {}),
      ...(q.soldById ? { soldById: q.soldById } : {}),
      ...(q.sample !== undefined ? { sample: q.sample } : {}),
      ...(dayRange(q.from, q.to) ? { date: dayRange(q.from, q.to) } : {}),
      ...(q.q ? { OR: [{ no: { contains: q.q, mode: 'insensitive' } }, { dealer: { name: { contains: q.q, mode: 'insensitive' } } }] } : {}),
    };
    if (q.pending) {
      const ids = await this.prisma.$queryRaw<{ id: string }[]>`SELECT DISTINCT "invoiceId" AS id FROM v_invoice_to_go WHERE "toGo" > 0`;
      where.id = { in: ids.map((x) => x.id) };
    }
    const [rows, total, sums] = await Promise.all([
      this.prisma.invoice.findMany({ where, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], ...skipTake(q), include: { dealer: { select: { name: true, area: true } }, soldBy: { select: { name: true } } } }),
      this.prisma.invoice.count({ where }),
      this.prisma.invoice.aggregate({ where: { ...where, status: 'final' }, _sum: { total: true, received: true } }),
    ]);
    return { ...toPage(rows, total, q), totalAmount: sums._sum.total ?? d(0), totalReceived: sums._sum.received ?? d(0) };
  }

  /** One bill with lines, taxes, deliveries, returns, collections, what is still to go and what is due. */
  async get(who: AuthUser, idOrNo: string) {
    requireLevel(who, ['sell', 'dealers', 'deliveries', 'cashbook'], 'view');
    const isId = /^[0-9a-f-]{36}$/i.test(idOrNo);
    const inv = await this.prisma.invoice.findFirst({
      where: isId ? { id: idOrNo } : { no: idOrNo },
      include: {
        dealer: { select: { id: true, name: true, phone: true, area: true, address: true, terms: true, days: true } },
        soldBy: { select: { id: true, name: true } },
        lines: { orderBy: { position: 'asc' }, include: { product: { select: { name: true, unit: true } } } },
        taxes: true,
        deliveries: { orderBy: [{ date: 'asc' }, { createdAt: 'asc' }], include: { lines: true } },
        returns: { orderBy: [{ date: 'asc' }, { createdAt: 'asc' }], include: { lines: true } },
        collections: { orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] },
        quote: { select: { id: true, no: true } },
      },
    });
    if (!inv) throw DomainError.notFound('That bill');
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
      lines: inv.lines.map((l) => this.shapeLine(who, l)),
      toGo: Object.fromEntries(toGo),
      deliveryStatus,
      due,
      net: totals.net,
      tax: totals.tax,
      ...(profit !== undefined ? { profit } : {}),
    };
  }

  /** Draft or final, new or an existing draft (id). */
  save(who: AuthUser, dto: InvoiceDto, id?: string) {
    requireLevel(who, 'sell', 'edit');
    const date = pastDay(dto.date, 'The bill date');
    if (dto.deliverNow && !dto.final) throw DomainError.badRequest('Only a final bill can be handed over now.');
    if (dto.deliverNow) requireLevel(who, ['deliveries', 'sell'], 'edit');
    return this.prisma.tx(async (tx) => {
      if (id) {
        await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${id}::uuid FOR UPDATE`;
        const cur = await tx.invoice.findUnique({ where: { id }, select: { status: true, no: true } });
        if (!cur) throw DomainError.notFound('That bill');
        if (cur.status === 'final') throw DomainError.conflict(`Bill ${cur.no} is final and cannot be changed. Record a return or close the rest instead.`);
      }
      const dealer = await tx.dealer.findUnique({ where: { id: dto.dealerId }, select: { id: true, name: true, terms: true, creditLimit: true, sample: true } });
      if (!dealer) throw DomainError.badRequest('That dealer does not exist.');
      if (dto.soldById && !(await tx.employee.findUnique({ where: { id: dto.soldById }, select: { id: true } }))) throw DomainError.badRequest('That salesperson does not exist.');
      const productIds = [...new Set(dto.lines.map((l) => l.productId))];
      const products = new Map((await tx.product.findMany({ where: { id: { in: productIds } }, select: { id: true, name: true, unit: true, cost: true, archived: true } })).map((p) => [p.id, p]));
      if (products.size !== productIds.length) throw DomainError.badRequest('One of the items does not exist.');

      const taxes = await this.resolveTaxes(tx, dto.taxes);
      const totals = billTotals(dto.lines, dto.discount, taxes);
      if (totals.total.isNegative()) throw DomainError.badRequest('The discount is more than the bill.');
      if (d(dto.received).greaterThan(totals.total)) throw DomainError.badRequest('Cash received is more than the bill.');
      const terms = dto.terms ?? dealer.terms;

      let quote: { id: string; status: string; invoiceId: string | null } | null = null;
      if (dto.quoteId) {
        const q = await tx.salesQuote.findUnique({ where: { id: dto.quoteId }, select: { id: true, status: true, dealerId: true, invoice: { select: { id: true } } } });
        if (!q || q.dealerId !== dealer.id) throw DomainError.badRequest('That estimate is not for this dealer.');
        if (q.status === 'invoiced' || (q.invoice && q.invoice.id !== id)) throw DomainError.conflict('That estimate is already billed.');
        if (dto.final && q.status !== 'approved') throw DomainError.badRequest('Only an approved estimate can be billed.');
        quote = { id: q.id, status: q.status, invoiceId: q.invoice?.id ?? null };
      }

      const no = dto.final ? `${(await tx.company.findUnique({ where: { id: 1 }, select: { invoicePrefix: true } }))?.invoicePrefix ?? ''}${await nextNo(tx, 'inv')}` : null;
      const lines = dto.lines.map((l, i) => {
        const p = products.get(l.productId)!;
        // a final bill freezes the wording and cost, so later product edits never change old bills or profit
        return { position: i, productId: l.productId, qty: round3(l.qty), price: round2(l.price), ...(dto.final ? { name: p.name, unit: p.unit, cost: p.cost } : {}) };
      });
      const data = {
        date, dealerId: dealer.id, soldById: dto.soldById ?? null, terms, discount: round2(dto.discount), received: round2(dto.received), method: dto.method,
        total: totals.total, stockOnDelivery: true, sample: dealer.sample, quoteId: quote?.id ?? null,
        ...(dto.final ? { status: 'final' as const, no, finalizedAt: new Date() } : {}),
      };
      const inv = id
        ? await tx.invoice.update({
            where: { id },
            data: { ...data, lines: { deleteMany: {}, create: lines }, taxes: { deleteMany: {}, create: totals.taxes.map(({ amount, ...t }) => ({ ...t, kind: t.kind as TaxKind, rate: d(t.rate), amount })) } },
          })
        : await tx.invoice.create({
            data: { ...data, lines: { create: lines }, taxes: { create: totals.taxes.map(({ amount, ...t }) => ({ ...t, kind: t.kind as TaxKind, rate: d(t.rate), amount })) } },
          });

      const warnings: string[] = [];
      if (dto.final) {
        if (quote) await tx.salesQuote.update({ where: { id: quote.id }, data: { status: 'invoiced' } });
        // credit limit: the person confirmed in the app, so accept and leave an audit trail (docs 04 §4.5)
        if (terms === 'credit' && dealer.creditLimit.greaterThan(0) && !dealer.sample) {
          const due = await this.dealers.dueOf(tx, dealer.id);
          if (due.greaterThan(dealer.creditLimit)) {
            warnings.push(`${dealer.name} now owes ${due.toNumber()}, above the credit limit of ${dealer.creditLimit.toNumber()}.`);
            await this.audit.inTx(tx, who, { action: 'credit-limit-exceeded', target: `invoice:${inv.id}`, detail: { dealerId: dealer.id, due: due.toString(), limit: dealer.creditLimit.toString() } });
          }
        }
        if (!dealer.sample) {
          // warn – not block – when the bill asks for more than is available (the company may be expecting goods)
          const short = await tx.$queryRaw<{ name: string; available: Prisma.Decimal }[]>`
            SELECT p.name, a.available FROM v_product_available a JOIN "Product" p ON p.id = a."productId"
            WHERE a."productId" = ANY(${productIds}::uuid[]) AND a.available < 0`;
          for (const s of short) warnings.push(`${s.name}: ${s.available.negated().toNumber()} more than is in stock is now promised.`);
        }
        if (dto.deliverNow) {
          await this.delivery.deliverInTx(tx, who, { invoiceId: inv.id, date, lines: lines.map((l) => ({ productId: l.productId, qty: l.qty })).reduce<{ productId: string; qty: ReturnType<typeof round3> }[]>((acc, l) => {
            const ex = acc.find((x) => x.productId === l.productId);
            if (ex) ex.qty = ex.qty.plus(l.qty);
            else acc.push({ ...l });
            return acc;
          }, []), via: 'pickup', receivedBy: '', note: 'Handed over with the bill' });
        }
      }
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: dto.final ? 'invoice.finalized' : id ? 'invoice.draft_updated' : 'invoice.draft_created', target: `invoice:${inv.id}`, detail: { no, total: totals.total.toString() } });
      return { id: inv.id, no: inv.no, status: inv.status, total: inv.total, net: totals.net, tax: totals.tax, warnings };
    });
  }

  removeDraft(who: AuthUser, id: string) {
    requireLevel(who, 'sell', 'edit');
    return this.prisma.tx(async (tx) => {
      const inv = await tx.invoice.findUnique({ where: { id }, select: { status: true, no: true } });
      if (!inv) throw DomainError.notFound('That bill');
      if (inv.status === 'final') throw DomainError.badRequest(`Bill ${inv.no} is final and is kept for the records.`);
      await tx.invoice.delete({ where: { id } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'invoice.draft_removed', target: `invoice:${id}` });
      return { ok: true as const };
    });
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
      const lines = dto.lines.map((l, i) => ({ position: i, productId: l.productId, qty: round3(l.qty), price: round2(l.price) }));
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
