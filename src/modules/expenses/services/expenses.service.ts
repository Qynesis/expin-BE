import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { seesCost } from '../../../common/access.js';
import { FREE_LINE } from '../../../shared/domain/calc/expenses.js';
import type { FreeLineKind } from '../../../shared/domain/types.js';
import { fromDbDate, todayISO, toDbDate } from '../../../common/dates.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { d } from '../../../common/money.js';
import { skipTake, toPage } from '../../../common/pagination.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { bumpBooksVersion } from '../../../infra/prisma/counters.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { AttachmentsService } from '../../files/services/attachments.service.js';
import { capToToday, ExpenseAccountsService } from './expense-accounts.service.js';
import { EXPENSE_HEADS } from '../domain/expense-calc.js';
import type { ExpenseDto, ExpenseListQueryDto, RangeQueryDto } from '../dto/expenses.dto.js';

const round2 = (n: number) => Math.round(n * 100) / 100;
const monthStart = () => `${todayISO().slice(0, 7)}-01`;

/**
 * Point 9 – one-time expenses, and the one-click views over BOTH kinds:
 *   overview()     every head between two dates, with totals, due and paid ahead
 *   headSummary()  every record of one head – click a head in the overview to get it
 * Regular accounts (rent, electricity…) live in ExpenseAccountsService.
 */
@Injectable()
export class ExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: ExpenseAccountsService,
    private readonly attachments: AttachmentsService,
    private readonly audit: AuditService,
  ) {}

  /** A one-time expense, paid when entered, with its receipts. */
  add(who: AuthUser, dto: ExpenseDto) {
    if (dto.date > todayISO()) throw DomainError.badRequest('The date cannot be in the future.');
    return this.prisma.tx(async (tx) => {
      const files = await this.attachments.refsFor(tx, dto.attachments);
      const e = await tx.expense.create({
        data: { date: toDbDate(dto.date), head: dto.head, details: dto.details, amount: d(dto.amount), method: dto.method, attachments: files as unknown as Prisma.InputJsonValue },
      });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'expense.added', target: `expense:${e.id}`, detail: { head: dto.head, amount: dto.amount } });
      return e;
    });
  }

  async list(q: ExpenseListQueryDto) {
    const where: Prisma.ExpenseWhereInput = {
      ...(q.head ? { head: q.head } : {}),
      ...(q.from || q.to ? { date: { ...(q.from ? { gte: toDbDate(q.from) } : {}), ...(q.to ? { lte: toDbDate(q.to) } : {}) } } : {}),
    };
    const [items, total, sum] = await Promise.all([
      this.prisma.expense.findMany({ where, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], ...skipTake(q) }),
      this.prisma.expense.count({ where }),
      this.prisma.expense.aggregate({ where, _sum: { amount: true } }),
    ]);
    return { ...toPage(items, total, q), totalAmount: d(sum._sum.amount) };
  }

  /** Heads to choose from: built-in, the company's own, and any already used. */
  async heads() {
    const [own, accounts, used] = await Promise.all([
      this.prisma.accountHead.findMany({ where: { group: 'expense', archived: false }, select: { name: true } }),
      this.prisma.expenseAccount.findMany({ select: { head: true }, distinct: ['head'] }),
      this.prisma.expense.findMany({ select: { head: true }, distinct: ['head'] }),
    ]);
    return [...new Set<string>([...EXPENSE_HEADS, ...own.map((h) => h.name), ...accounts.map((a) => a.head), ...used.map((e) => e.head)])];
  }

  /** Every cost between two dates, grouped by head: one-time expenses + regular charges. */
  async overview(q: RangeQueryDto) {
    const from = q.from ?? monthStart();
    const to = capToToday(q.to);
    const [oneTime, { accounts, entries }] = await Promise.all([
      this.prisma.expense.groupBy({ by: ['head'], where: { date: { gte: toDbDate(from), lte: toDbDate(to) } }, _sum: { amount: true }, _count: true }),
      this.accounts.loadAll({}, to),
    ]);

    const heads = new Map<string, { head: string; oneTime: number; regular: number; count: number }>();
    const row = (h: string) => heads.get(h) ?? heads.set(h, { head: h, oneTime: 0, regular: 0, count: 0 }).get(h)!;
    for (const g of oneTime) {
      const r = row(g.head);
      r.oneTime += d(g._sum.amount).toNumber();
      r.count += g._count;
    }
    let due = 0;
    let advance = 0;
    for (const a of accounts) {
      const c = this.accounts.calc(a, entries, to);
      const inRange = c.charges.filter((ch) => ch.date >= from && ch.date <= to);
      const r = row(a.head);
      r.regular += inRange.reduce((s, ch) => s + ch.amount, 0);
      r.count += inRange.length;
      if (c.balance > 0) due += c.balance;
      else advance -= c.balance;
    }
    const list = [...heads.values()]
      .map((r) => ({ ...r, oneTime: round2(r.oneTime), regular: round2(r.regular), total: round2(r.oneTime + r.regular) }))
      .sort((x, y) => y.total - x.total);
    return { from, to, heads: list, total: round2(list.reduce((s, r) => s + r.total, 0)), regularDue: round2(due), regularAdvance: round2(advance) };
  }

  /** "A specific expense in one click": every record of one head between two dates. */
  async headSummary(head: string, q: RangeQueryDto) {
    const from = q.from ?? monthStart();
    const to = capToToday(q.to);
    const inRange = (date: Date) => fromDbDate(date) >= from && fromDbDate(date) <= to;
    const [oneTime, { accounts, entries }] = await Promise.all([
      this.prisma.expense.findMany({ where: { head, date: { gte: toDbDate(from), lte: toDbDate(to) } }, orderBy: { date: 'desc' } }),
      this.accounts.loadAll({ head }, to),
    ]);

    const regular = accounts.map((a) => {
      const c = this.accounts.calc(a, entries, to);
      const mine = entries.filter((e) => e.accountId === a.id);
      return {
        account: { id: a.id, name: a.name, party: a.party, frequency: a.frequency, amount: a.amount, active: a.active },
        charges: c.charges.filter((ch) => ch.date >= from && ch.date <= to),
        payments: mine.filter((e) => e.kind === 'payment' && inRange(e.date)),
        adjustments: mine.filter((e) => e.kind === 'adjustment' && inRange(e.date)),
        balance: c.balance,
        status: c.status,
      };
    });

    const oneTimeTotal = oneTime.reduce((s, e) => s.plus(e.amount), d(0)).toNumber();
    const regularCharged = regular.reduce((s, r) => s + r.charges.reduce((x, ch) => x + ch.amount, 0), 0);
    const regularPaid = regular.reduce((s, r) => s + r.payments.reduce((x, p) => x + p.amount.toNumber(), 0), 0);
    return {
      head, from, to, oneTime, regular,
      totals: {
        oneTime: round2(oneTimeTotal),
        regularCharged: round2(regularCharged),
        regularPaid: round2(regularPaid),
        cost: round2(oneTimeTotal + regularCharged),
        due: round2(regular.filter((r) => r.balance > 0).reduce((s, r) => s + r.balance, 0)),
        advance: round2(regular.filter((r) => r.balance < 0).reduce((s, r) => s - r.balance, 0)),
      },
    };
  }

  /**
   * Expenses → Sales costs (docs 14 §6; the app's salesCostRows): for a period, every company cost
   * booked from a final bill (source `expense`, already in the cashbook and P&L) and the goods given
   * free on final real bills at their frozen cost (source `free`: replacements, gifts and free
   * products as an offer, already in cost of sales – shown apart, never added to expenses). A
   * replacement added after approval counts on the day it was given. `byProduct` tracks the free goods
   * per product (calc/expenses.ts freeGoodsByProduct, §7b).
   * Without "see costs" the free rows and every cost figure are left out; byProduct keeps its quantities.
   */
  async salesCosts(who: AuthUser, q: RangeQueryDto) {
    const from = q.from ?? monthStart();
    const to = capToToday(q.to);
    const range = { gte: toDbDate(from), lte: toDbDate(to) };
    const costs = seesCost(who);
    const [expenses, free] = await Promise.all([
      this.prisma.expense.findMany({
        where: { invoiceId: { not: null }, date: range },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        select: { id: true, date: true, head: true, details: true, amount: true, method: true, invoiceId: true, invoice: { select: { no: true, dealerId: true, dealer: { select: { name: true } } } } },
      }),
      this.prisma.$queryRaw<{ id: string; day: Date; invoiceId: string; no: string | null; dealerId: string; dealer: string; productId: string; free: FreeLineKind; qty: Prisma.Decimal; unit: string; name: string; cost: Prisma.Decimal }[]>`
            SELECT l.id, COALESCE(l."givenOn", i.date) AS day, i.id AS "invoiceId", i.no, i."dealerId", dl.name AS dealer, l."productId", l.free::text AS free,
                   l.qty, COALESCE(l.unit, p.unit) AS unit, COALESCE(l.name, p.name) AS name, COALESCE(l.cost, p.cost, 0) AS cost
            FROM "InvoiceLine" l
            JOIN "Invoice" i ON i.id = l."invoiceId"
            JOIN "Product" p ON p.id = l."productId"
            JOIN "Dealer" dl ON dl.id = i."dealerId"
            WHERE l.free IS NOT NULL AND i.status = 'final' AND NOT i.sample
              AND COALESCE(l."givenOn", i.date) BETWEEN ${range.gte} AND ${range.lte}
            ORDER BY day DESC, i.no, l.position`,
    ]);

    type Row = { id: string; date: string; invoiceId: string; invoiceNo: string | null; dealerId: string; dealer: string; head: string; details: string; amount: number; source: 'expense' | 'free'; method: string };
    const rows: Row[] = [
      ...expenses.map((e) => ({
        id: e.id, date: fromDbDate(e.date), invoiceId: e.invoiceId!, invoiceNo: e.invoice?.no ?? null, dealerId: e.invoice?.dealerId ?? '', dealer: e.invoice?.dealer.name ?? '',
        head: e.head, details: e.details, amount: d(e.amount).toNumber(), source: 'expense' as const, method: e.method,
      })),
      ...(costs ? free : []).map((l) => ({
        id: l.id, date: fromDbDate(l.day), invoiceId: l.invoiceId, invoiceNo: l.no, dealerId: l.dealerId, dealer: l.dealer,
        head: FREE_LINE[l.free]?.head ?? FREE_LINE.replacement.head,
        details: `Bill ${l.no ?? ''} · ${d(l.qty).toDecimalPlaces(3).toNumber()} ${l.unit} ${l.name}`.replace(/\s+/g, ' ').trim(),
        amount: round2(d(l.qty).times(l.cost).toNumber()), source: 'free' as const, method: 'From stock',
      })),
    ].sort((x, y) => (x.date === y.date ? 0 : x.date < y.date ? 1 : -1));

    const byHead = new Map<string, { head: string; amount: number; count: number; source: 'expense' | 'free' }>();
    for (const r of rows) {
      const k = `${r.source}\u0000${r.head}`;
      const g = byHead.get(k) ?? byHead.set(k, { head: r.head, amount: 0, count: 0, source: r.source }).get(k)!;
      g.amount += r.amount;
      g.count += 1;
    }
    const sumOf = (src: Row['source']) => round2(rows.filter((r) => r.source === src).reduce((a, r) => a + r.amount, 0));
    const expense = sumOf('expense');
    const freeTotal = sumOf('free');
    // free goods per product: how many went out as offers, replacements and gifts, at what cost, on how many bills
    const goods = new Map<string, { productId: string; name: string; unit: string; bonus: Prisma.Decimal; replacement: Prisma.Decimal; gift: Prisma.Decimal; cost: Prisma.Decimal; bills: Set<string> }>();
    for (const l of free) {
      const g = goods.get(l.productId) ?? goods.set(l.productId, { productId: l.productId, name: l.name, unit: l.unit, bonus: d(0), replacement: d(0), gift: d(0), cost: d(0), bills: new Set() }).get(l.productId)!;
      if (l.free in FREE_LINE) g[l.free] = g[l.free].plus(l.qty);
      g.cost = g.cost.plus(d(l.qty).times(l.cost));
      g.bills.add(l.invoiceId);
    }
    const qty3 = (x: Prisma.Decimal) => x.toDecimalPlaces(3).toNumber();
    const byProduct = [...goods.values()]
      .map((g) => ({ productId: g.productId, name: g.name, unit: g.unit, bonus: qty3(g.bonus), replacement: qty3(g.replacement), gift: qty3(g.gift), cost: round2(g.cost.toNumber()), bills: g.bills.size }))
      .sort((x, y) => y.cost - x.cost || x.name.localeCompare(y.name))
      .map(({ cost, ...g }) => (costs ? { ...g, cost } : g));
    return {
      from, to, rows,
      byHead: [...byHead.values()].map((g) => ({ ...g, amount: round2(g.amount) })).sort((x, y) => y.amount - x.amount),
      byProduct,
      totals: { expense, ...(costs ? { free: freeTotal } : {}), all: round2(expense + freeTotal), bills: new Set(rows.map((r) => r.invoiceId)).size },
    };
  }
}
