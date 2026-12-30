/**
 * Dealers, what they owe (docs 04 §4.6) and the money they pay (collections).
 *
 * The total due is one SQL sum (fast, for lists and the credit-limit check); the bill-by-bill
 * ledger with due dates and overdue days runs the same allocation as the app (domain/sales-calc.ts).
 */
import { handoffScope, tracksHandoffsOnly } from '../domain/warehouse-scope.js';
import { collectionReceipts } from '../../files/services/attachments.service.js';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { requireLevel } from '../../../common/access.js';
import { fromDbDate, todayISO } from '../../../common/dates.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { dayRange, pastDay } from '../../../common/ledger.js';
import { d, round2, type Dec } from '../../../common/money.js';
import { skipTake, toPage } from '../../../common/pagination.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { bumpBooksVersion } from '../../../infra/prisma/counters.js';
import { PrismaService, type Tx } from '../../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { dealerLedger } from '../domain/sales-calc.js';
import type { CollectionDto, CollectionListQueryDto, DealerDto, DealerListQueryDto } from '../dto/sales.dto.js';

type Db = Tx | PrismaService;
export type Ledger = ReturnType<DealersService['build']>;

/** Σ due per dealer in one statement: opening + bills − cash on bills − collections − credits. */
const DUE_SQL = (ids: string[] | null) => Prisma.sql`
  SELECT dl.id,
    dl.opening
    + COALESCE((SELECT SUM(i.total - i.received) FROM "Invoice" i WHERE i."dealerId" = dl.id AND i.status = 'final'), 0)
    - COALESCE((SELECT SUM(c.amount) FROM "Collection" c WHERE c."dealerId" = dl.id), 0)
    - COALESCE((SELECT SUM(r.credit) FROM "SalesReturn" r WHERE r."dealerId" = dl.id), 0)
    - COALESCE((SELECT SUM(x.credit) FROM "Delivery" x WHERE x."dealerId" = dl.id AND x.cancelled AND x.credit IS NOT NULL), 0) AS due
  FROM "Dealer" dl ${ids ? Prisma.sql`WHERE dl.id = ANY(${ids}::uuid[])` : Prisma.empty}`;

@Injectable()
export class DealersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async dueOf(db: Db, dealerId: string): Promise<Dec> {
    const rows = await db.$queryRaw<{ id: string; due: Prisma.Decimal }[]>(DUE_SQL([dealerId]));
    return d(rows[0]?.due ?? 0);
  }

  /** Ledgers for many dealers with 4 queries in total (not 4 per dealer). */
  async ledgers(db: Db, dealerIds: string[]): Promise<Map<string, Ledger>> {
    if (!dealerIds.length) return new Map<string, Ledger>();
    const ids = { in: dealerIds };
    const [dealers, invoices, collections, returns, closed] = await Promise.all([
      db.dealer.findMany({ where: { id: ids }, select: { id: true, opening: true, days: true } }),
      db.invoice.findMany({ where: { dealerId: ids, status: 'final' }, select: { id: true, dealerId: true, no: true, date: true, terms: true, total: true, received: true, createdAt: true } }),
      db.collection.findMany({ where: { dealerId: ids }, select: { id: true, dealerId: true, date: true, invoiceId: true, amount: true, method: true, createdAt: true } }),
      db.salesReturn.findMany({ where: { dealerId: ids, credit: { gt: 0 } }, select: { id: true, dealerId: true, no: true, date: true, invoiceId: true, credit: true, createdAt: true } }),
      db.delivery.findMany({ where: { dealerId: ids, cancelled: true, credit: { gt: 0 } }, select: { id: true, dealerId: true, no: true, date: true, invoiceId: true, credit: true, createdAt: true } }),
    ]);
    const group = <T extends { dealerId: string }>(rows: T[]) => {
      const m = new Map<string, T[]>();
      for (const r of rows) m.set(r.dealerId, [...(m.get(r.dealerId) ?? []), r]);
      return m;
    };
    const [gi, gc, gr, gx] = [group(invoices), group(collections), group(returns), group(closed)];
    const today = todayISO();
    const out = new Map<string, Ledger>();
    for (const dealer of dealers) {
      out.set(dealer.id, this.build(dealer, gi.get(dealer.id) ?? [], gc.get(dealer.id) ?? [], gr.get(dealer.id) ?? [], gx.get(dealer.id) ?? [], today));
    }
    return out;
  }

  private build(
    dealer: { opening: Prisma.Decimal; days: number },
    invoices: { id: string; no: string | null; date: Date; terms: string; total: Prisma.Decimal; received: Prisma.Decimal; createdAt: Date }[],
    collections: { id: string; date: Date; invoiceId: string | null; amount: Prisma.Decimal; method: string; createdAt: Date }[],
    returns: { id: string; no: string; date: Date; invoiceId: string; credit: Prisma.Decimal; createdAt: Date }[],
    closed: { id: string; no: string; date: Date; invoiceId: string; credit: Prisma.Decimal | null; createdAt: Date }[],
    today: string,
  ) {
    const credits = [
      ...collections.map((c) => ({ id: c.id, date: fromDbDate(c.date), invoiceId: c.invoiceId, amount: c.amount, method: c.method, label: `Collection · ${c.method}`, createdAt: c.createdAt })),
      // return and closed-remainder credits pay off debts like a collection, without cash (never in the cashbook)
      ...returns.map((r) => ({ id: r.id, date: fromDbDate(r.date), invoiceId: r.invoiceId, amount: r.credit, method: 'Return credit', label: `Goods returned (credit) · ${r.no}`, createdAt: r.createdAt })),
      ...closed.map((x) => ({ id: x.id, date: fromDbDate(x.date), invoiceId: x.invoiceId, amount: x.credit ?? 0, method: 'Return credit', label: `Rest closed (credit) · ${x.no}`, createdAt: x.createdAt })),
    ];
    const l = dealerLedger(
      dealer,
      invoices.map((i) => ({ id: i.id, no: i.no ?? '', date: fromDbDate(i.date), terms: i.terms, total: i.total, received: i.received, createdAt: i.createdAt })),
      credits,
      today,
    );
    const payments = [
      ...credits.map((c) => ({ amount: d(c.amount), date: c.date, label: c.label, at: c.createdAt })),
      ...invoices.filter((i) => i.received.greaterThan(0)).map((i) => ({ amount: i.received, date: fromDbDate(i.date), label: `Received on ${i.no}`, at: i.createdAt })),
    ].sort((a, b) => (a.date === b.date ? b.at.getTime() - a.at.getTime() : a.date < b.date ? 1 : -1));
    return { ...l, debts: [...l.debts].reverse(), payments, lastPayment: payments[0] ?? null };
  }

  /** The bill-by-bill ledger for one dealer. */
  async ledger(db: Db, dealerId: string): Promise<Ledger> {
    const l = (await this.ledgers(db, [dealerId])).get(dealerId);
    if (!l) throw DomainError.notFound('That dealer');
    return l;
  }

  async invoiceDue(dealerId: string, invoiceId: string): Promise<Dec> {
    const l = await this.ledger(this.prisma, dealerId);
    return l.debts.find((x) => x.id === invoiceId)?.out ?? d(0);
  }

  // ================================================================ dealers
  async list(who: AuthUser, q: DealerListQueryDto) {
    requireLevel(who, ['dealers', 'sell', 'deliveries', 'cashbook'], 'view');
    const restricted = tracksHandoffsOnly(who);
    if (restricted && (q.withDue || q.owing)) throw DomainError.forbidden('Dealer balances require access to sales or accounts.');
    const where: Prisma.DealerWhereInput = {
      ...(restricted ? { invoices: { some: await handoffScope(this.prisma, who) } } : {}),
      ...(q.area ? { area: { equals: q.area, mode: 'insensitive' } } : {}),
      ...(q.salesId ? { salesId: q.salesId } : {}),
      ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { owner: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: q.q } }, { area: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    if (q.owing) {
      const owing = await this.prisma.$queryRaw<{ id: string }[]>`SELECT id FROM (${DUE_SQL(null)}) t WHERE due > 0`;
      where.id = { in: owing.map((x) => x.id) };
    }
    const [rows, total] = await Promise.all([
      this.prisma.dealer.findMany({ where, orderBy: { name: 'asc' }, ...skipTake(q), omit: { legacyId: true }, include: { salesPerson: { select: { name: true } } } }),
      this.prisma.dealer.count({ where }),
    ]);
    if (!(q.withDue || q.owing) || !rows.length) return toPage(rows, total, q);
    const dues = new Map((await this.prisma.$queryRaw<{ id: string; due: Prisma.Decimal }[]>(DUE_SQL(rows.map((r) => r.id)))).map((x) => [x.id, d(x.due)]));
    return toPage(rows.map((r) => ({ ...r, due: dues.get(r.id) ?? d(0), overLimit: r.creditLimit.greaterThan(0) && (dues.get(r.id) ?? d(0)).greaterThan(r.creditLimit) })), total, q);
  }

  async get(who: AuthUser, id: string) {
    requireLevel(who, ['dealers', 'sell', 'deliveries', 'cashbook'], 'view');
    if (tracksHandoffsOnly(who)) {
      const contact = await this.prisma.dealer.findFirst({
        where: { id, invoices: { some: await handoffScope(this.prisma, who) } },
        select: { id: true, name: true, phone: true, owner: true, address: true, area: true },
      });
      if (!contact) throw DomainError.notFound('That dealer');
      return contact;
    }
    const dealer = await this.prisma.dealer.findUnique({ where: { id }, omit: { legacyId: true }, include: { salesPerson: { select: { id: true, name: true } } } });
    if (!dealer) throw DomainError.notFound('That dealer');
    return { ...dealer, ledger: await this.ledger(this.prisma, id) };
  }

  save(who: AuthUser, dto: DealerDto, id?: string) {
    requireLevel(who, 'dealers', 'edit');
    return this.prisma.tx(async (tx) => {
      if (dto.salesId && !(await tx.employee.findUnique({ where: { id: dto.salesId }, select: { id: true } }))) throw DomainError.badRequest('That salesperson does not exist.');
      const data = { ...dto, salesId: dto.salesId ?? null, opening: round2(dto.opening), creditLimit: round2(dto.creditLimit), custom: dto.custom as Prisma.InputJsonValue };
      let dealer;
      if (id) {
        const cur = await tx.dealer.findUnique({ where: { id }, select: { sample: true } });
        if (!cur) throw DomainError.notFound('That dealer');
        dealer = await tx.dealer.update({ where: { id }, data, omit: { legacyId: true } });
      } else {
        dealer = await tx.dealer.create({ data, omit: { legacyId: true } });
      }
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: id ? 'dealer.updated' : 'dealer.created', target: `dealer:${dealer.id}` });
      return dealer;
    });
  }

  remove(who: AuthUser, id: string) {
    requireLevel(who, 'dealers', 'edit');
    return this.prisma.tx(async (tx) => {
      const x = await tx.dealer.findUnique({ where: { id }, select: { name: true, _count: { select: { invoices: true, collections: true, quotes: true, returns: true, deliveries: true } } } });
      if (!x) throw DomainError.notFound('That dealer');
      if (Object.values(x._count).some((n) => n > 0)) throw DomainError.badRequest(`${x.name} has bills or payments, so it is kept for the records.`);
      await tx.dealer.delete({ where: { id } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'dealer.removed', target: `dealer:${id}` });
      return { ok: true as const };
    });
  }

  /** Dealers who owe money, biggest first, with overdue days (sample dealers left out). */
  async receivables(who: AuthUser) {
    requireLevel(who, ['dealers', 'cashbook', 'reports', 'sell'], 'view');
    const owing = await this.prisma.$queryRaw<{ id: string; due: Prisma.Decimal }[]>`
      SELECT t.id, t.due FROM (${DUE_SQL(null)}) t JOIN "Dealer" dl ON dl.id = t.id WHERE t.due > 0 AND NOT dl.sample ORDER BY t.due DESC`;
    const ids = owing.map((o) => o.id);
    const [list, ledgers] = await Promise.all([
      this.prisma.dealer.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, phone: true, area: true, creditLimit: true } }),
      this.ledgers(this.prisma, ids),
    ]);
    const dealers = new Map(list.map((x) => [x.id, x]));
    const rows = owing.map((o) => {
      const l = ledgers.get(o.id)!;
      return { dealer: dealers.get(o.id), due: l.due, days: l.days, overdue: l.overdue, statusText: l.statusText, openBills: l.open.length, lastPayment: l.lastPayment };
    });
    return { rows, total: rows.reduce((a, r) => a.plus(r.due), d(0)) };
  }

  // ================================================================ collections
  async listCollections(who: AuthUser, q: CollectionListQueryDto) {
    requireLevel(who, ['cashbook', 'sell', 'dealers'], 'view');
    const where: Prisma.CollectionWhereInput = {
      ...(q.dealerId ? { dealerId: q.dealerId } : {}),
      ...(q.collectedById ? { collectedById: q.collectedById } : {}),
      ...(dayRange(q.from, q.to) ? { date: dayRange(q.from, q.to) } : {}),
      ...(q.q ? { dealer: { name: { contains: q.q, mode: 'insensitive' } } } : {}),
    };
    const [rows, total, sum] = await Promise.all([
      this.prisma.collection.findMany({ where, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], ...skipTake(q), include: { dealer: { select: { name: true } }, invoice: { select: { no: true } }, collectedBy: { select: { name: true } } } }),
      this.prisma.collection.count({ where }),
      this.prisma.collection.aggregate({ where, _sum: { amount: true } }),
    ]);
    return { ...toPage(rows, total, q), totalAmount: sum._sum.amount ?? d(0) };
  }

  collect(who: AuthUser, dto: CollectionDto) {
    requireLevel(who, ['cashbook', 'sell'], 'edit');
    const date = pastDay(dto.date);
    return this.prisma.tx(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Dealer" WHERE id = ${dto.dealerId}::uuid FOR UPDATE`;
      const dealer = await tx.dealer.findUnique({ where: { id: dto.dealerId }, select: { id: true } });
      if (!dealer) throw DomainError.badRequest('That dealer does not exist.');
      const transactionRef = dto.transactionRef?.trim() || null;
      if (transactionRef) {
        const [duplicate] = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "Collection" WHERE "dealerId" = ${dealer.id}::uuid AND method = ${dto.method}
          AND lower("transactionRef") = lower(${transactionRef}) LIMIT 1`;
        if (duplicate) throw DomainError.conflict('This dealer already has a payment with that method and reference.', { field: 'transactionRef' });
      }
      if (dto.invoiceId) {
        // locked, so two deliveries of one bill cannot both collect what is due
        await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${dto.invoiceId}::uuid FOR UPDATE`;
        const inv = await tx.invoice.findUnique({ where: { id: dto.invoiceId }, select: { dealerId: true, status: true, no: true } });
        if (!inv || inv.dealerId !== dealer.id || inv.status !== 'final') throw DomainError.badRequest('That bill is not a final bill of this dealer.');
        const due = (await this.ledger(tx, dealer.id)).debts.find((x) => x.id === dto.invoiceId)?.out ?? d(0);
        if (round2(dto.amount).greaterThan(due)) {
          throw DomainError.badRequest(`Collected now can be at most the ${Prisma.Decimal.max(due, 0).toNumber()} still due on ${inv.no}.`, { field: 'amount' });
        }
      }
      if (dto.collectedById && !(await tx.employee.findUnique({ where: { id: dto.collectedById }, select: { id: true } }))) throw DomainError.badRequest('That person does not exist.');
      const receipts = dto.attachments && await collectionReceipts(tx, who, dto.attachments.map(f => f.id));
      const c = await tx.collection.create({
        data: { dealerId: dealer.id, invoiceId: dto.invoiceId ?? null, date, amount: round2(dto.amount), method: dto.method, collectedById: dto.collectedById ?? null, transactionRef, attachments: receipts },
      });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'dealer.collected', target: `collection:${c.id}`, detail: { dealerId: dealer.id, amount: c.amount.toString() } });
      return { ...c, due: await this.dueOf(tx, dealer.id) };
    });
  }
}
