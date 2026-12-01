/**
 * Reports (docs 04 §4.10, §4.25): profit and loss per month (the app's profitAndLoss), sales over time,
 * payables, and the dashboard. P&L comes from the app's own profitAndLoss over the cached books (the same
 * numbers the app shows); sales and the dashboard are summed in SQL. Profit needs "see profit".
 *
 *   P&L   sales (net of discount and inclusive tax) + export sales − cost of goods − export cost = gross;
 *         expenses = salaries + commission + wages + contract work + Transport + other heads (one-time and
 *         regular charges as they fall due) + depreciation; net = gross − expenses + gain on assets sold
 */
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { requireLevel, seesCost, seesProfit } from '../../../common/access.js';
import { addMonths, todayISO, toDbDate } from '../../../common/dates.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { d } from '../../../common/money.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { BooksService } from '../../books/books.service.js';
import { payables } from '../../../shared/domain/calc/payables.js';
import { profitAndLoss } from '../../../shared/domain/calc/reports.js';
import type { Db } from '../../../shared/domain/types.js';

const r2 = (x: number) => Math.round(x * 100) / 100;

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly books: BooksService,
  ) {}

  /**
   * profitAndLoss(month) without an access check: the app's own calculation over the cached books
   * (BooksService), so one small version query instead of a dozen queries per month, and the same
   * figures as the app to the paisa. Same answer shape as before:
   * { month, sales, invoices, cogs, exportSales, exportCost, exports, gross, expenses[], expensesTotal, assetGain, net }
   */
  async pnlFor(m: string, db?: Db) {
    const p = profitAndLoss(db ?? (await this.books.get()), m);
    const expenses = p.expenses.map((e) => ({ label: e.label, amount: r2(e.amount) }));
    const expensesTotal = r2(expenses.reduce((a, e) => a + e.amount, 0));
    return {
      month: m, sales: r2(p.sales), invoices: p.invoices, cogs: r2(p.cogs), exportSales: r2(p.exportSales), exportCost: r2(p.exportCost), exports: p.exports,
      gross: r2(p.gross), expenses, expensesTotal, assetGain: r2(p.assetGain), net: r2(p.net),
    };
  }

  /** Σ net profit of every month from `fromMonth` to `toMonth` (the investors' profit pool). */
  async netProfitBetween(fromMonth: string, toMonth: string, db?: Db): Promise<number> {
    const books = db ?? (await this.books.get());
    let total = 0;
    for (let m = fromMonth; m <= toMonth; m = addMonths(m, 1)) total += profitAndLoss(books, m).net;
    return r2(total);
  }

  async pnl(who: AuthUser, m: string) {
    requireLevel(who, ['reports', 'accounts', 'cashbook'], 'view');
    if (!seesProfit(who)) throw DomainError.forbidden('Your role cannot see profit.');
    return this.pnlFor(m);
  }

  /** Several months side by side (at most 24), oldest first. */
  async pnlMonths(who: AuthUser, from: string, to: string) {
    requireLevel(who, ['reports', 'accounts', 'cashbook'], 'view');
    if (!seesProfit(who)) throw DomainError.forbidden('Your role cannot see profit.');
    const months: string[] = [];
    for (let m = from; m <= to && months.length < 24; m = addMonths(m, 1)) months.push(m);
    const db = await this.books.get();
    return Promise.all(months.map((m) => this.pnlFor(m, db)));
  }

  /** Sales by day or month, with per-dealer / per-item / per-person breakdowns for the period. */
  async sales(who: AuthUser, q: { from: string; to: string; grain: 'day' | 'month' }) {
    requireLevel(who, ['sales-analytics', 'reports', 'sell', 'dashboard'], 'view');
    if (q.from > q.to) throw DomainError.badRequest('"From" must be on or before "To".');
    const [f, t] = [toDbDate(q.from), toDbDate(q.to)];
    const fmt = q.grain === 'month' ? 'YYYY-MM' : 'YYYY-MM-DD';
    const profit = seesProfit(who);
    const [series, byDealer, byItem, byPerson] = await Promise.all([
      this.prisma.$queryRaw<{ key: string; amount: Prisma.Decimal; cost: Prisma.Decimal; bills: bigint }[]>`
        SELECT to_char(date, ${fmt}) AS key, SUM(amount) AS amount, SUM(cost) AS cost, COUNT(DISTINCT "invoiceId") AS bills
        FROM v_sale_facts WHERE date BETWEEN ${f} AND ${t} GROUP BY 1 ORDER BY 1`,
      this.prisma.$queryRaw<{ id: string; name: string; amount: Prisma.Decimal }[]>`
        SELECT d.id, d.name, SUM(s.amount) AS amount FROM v_sale_facts s JOIN "Dealer" d ON d.id = s."dealerId"
        WHERE s.date BETWEEN ${f} AND ${t} GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 20`,
      this.prisma.$queryRaw<{ id: string; name: string; qty: Prisma.Decimal; amount: Prisma.Decimal; cost: Prisma.Decimal }[]>`
        SELECT p.id, p.name, SUM(s.qty) AS qty, SUM(s.amount) AS amount, SUM(s.cost) AS cost FROM v_sale_facts s JOIN "Product" p ON p.id = s."productId"
        WHERE s.date BETWEEN ${f} AND ${t} GROUP BY 1, 2 ORDER BY 4 DESC LIMIT 20`,
      this.prisma.$queryRaw<{ id: string | null; name: string | null; amount: Prisma.Decimal }[]>`
        SELECT e.id, e.name, SUM(s.amount) AS amount FROM v_sale_facts s LEFT JOIN "Employee" e ON e.id = s."soldById"
        WHERE s.date BETWEEN ${f} AND ${t} GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 20`,
    ]);
    const withProfit = <T extends { amount: Prisma.Decimal; cost?: Prisma.Decimal }>(r: T) => {
      const { cost, ...rest } = r;
      return profit && cost !== undefined ? { ...rest, profit: d(r.amount).minus(cost) } : rest;
    };
    return {
      series: series.map((r) => ({ ...withProfit(r), bills: Number(r.bills) })),
      total: series.reduce((a, r) => a.plus(r.amount), d(0)),
      byDealer, byItem: byItem.map(withProfit), byPerson,
    };
  }

  /** What we owe: suppliers (bills − payments) and factories (bills − payments), biggest first. */
  /**
   * What we owe (the app's payables(): calc/payables.ts, so it matches every screen): suppliers,
   * factory orders billed above what was paid (per order, as the app counts them), and hired
   * transporters' unpaid fares.
   */
  async payables(who: AuthUser) {
    requireLevel(who, ['suppliers', 'cashbook', 'reports', 'factory-orders'], 'view');
    const db = await this.books.get();
    const p = payables(db);
    const uuidOf = new Map(db.factoryOrders.map((o) => [o.id, (o as { uuid?: string }).uuid ?? o.id]));
    return {
      suppliers: p.rows.filter((r) => r.kind === 'supplier').map((r) => ({ id: r.supplierId, name: r.name, due: r.due, meta: r.meta })),
      factories: p.rows.filter((r) => r.kind === 'factory').map((r) => ({ orderId: uuidOf.get(r.orderId) ?? r.orderId, orderNo: r.orderId, name: r.name, due: r.due })),
      transporters: p.rows.filter((r) => r.kind === 'transport').map((r) => ({ name: r.name, due: r.due, meta: r.meta })),
      rows: p.rows,
      total: p.total,
    };
  }

  /** The dashboard's headline figures, in one round trip per group. */
  async dashboard(who: AuthUser) {
    requireLevel(who, 'dashboard', 'view');
    const today = todayISO();
    const m = today.slice(0, 7);
    const [t, mf] = [toDbDate(today), toDbDate(`${m}-01`)];
    const [[sales], [cash], [counts], [dues], co, stock] = await Promise.all([
      this.prisma.$queryRaw<{ today: Prisma.Decimal; month: Prisma.Decimal; bills: bigint }[]>`
        SELECT COALESCE(SUM(amount) FILTER (WHERE date = ${t}), 0) AS today, COALESCE(SUM(amount), 0) AS month, COUNT(DISTINCT "invoiceId") AS bills
        FROM v_sale_facts WHERE date >= ${mf}`,
      this.prisma.$queryRaw<{ before: Prisma.Decimal; cin: Prisma.Decimal; cout: Prisma.Decimal }[]>`
        SELECT COALESCE(SUM("in" - "out") FILTER (WHERE date < ${t}), 0) AS before,
               COALESCE(SUM("in") FILTER (WHERE date = ${t}), 0) AS cin, COALESCE(SUM("out") FILTER (WHERE date = ${t}), 0) AS cout
        FROM v_cash_entries`,
      this.prisma.$queryRaw<{ low: bigint; pending: bigint; toReceive: bigint; overdueIn: bigint }[]>`
        SELECT (SELECT COUNT(*) FROM "Product" WHERE NOT archived AND "lowAt" > 0 AND stock <= "lowAt") AS low,
               (SELECT COUNT(DISTINCT t."invoiceId") FROM v_invoice_to_go t JOIN "Invoice" i ON i.id = t."invoiceId" WHERE t."toGo" > 0 AND NOT i.sample) AS pending,
               (SELECT COUNT(*) FROM "Purchase" WHERE pending) AS "toReceive",
               (SELECT COUNT(*) FROM "Purchase" WHERE pending AND expected < ${t}) AS "overdueIn"`,
      this.prisma.$queryRaw<{ receivable: Prisma.Decimal }[]>`
        SELECT COALESCE(SUM(due), 0) AS receivable FROM (
          SELECT dl.opening
            + COALESCE((SELECT SUM(i.total - i.received) FROM "Invoice" i WHERE i."dealerId" = dl.id AND i.status = 'final'), 0)
            - COALESCE((SELECT SUM(c.amount) FROM "Collection" c WHERE c."dealerId" = dl.id), 0)
            - COALESCE((SELECT SUM(r.credit) FROM "SalesReturn" r WHERE r."dealerId" = dl.id), 0)
            - COALESCE((SELECT SUM(x.credit) FROM "Delivery" x WHERE x."dealerId" = dl.id AND x.cancelled AND x.credit IS NOT NULL), 0) AS due
          FROM "Dealer" dl WHERE NOT dl.sample) t WHERE due > 0`,
      this.prisma.company.findUnique({ where: { id: 1 }, select: { openingCash: true, salesTarget: true } }),
      seesCost(who) ? this.prisma.$queryRaw<{ v: Prisma.Decimal }[]>`SELECT COALESCE(SUM(GREATEST(stock, 0) * cost), 0) AS v FROM "Product" WHERE NOT archived` : null,
    ]);
    const opening = d(co?.openingCash ?? 0).plus(cash.before);
    return {
      date: today,
      sales: { today: sales.today, month: sales.month, bills: Number(sales.bills), target: co?.salesTarget ?? null },
      cash: { opening, in: cash.cin, out: cash.cout, closing: opening.plus(cash.cin).minus(cash.cout) },
      receivable: dues.receivable,
      lowStock: Number(counts.low),
      pendingDeliveries: Number(counts.pending),
      toReceive: Number(counts.toReceive),
      overdueToReceive: Number(counts.overdueIn),
      ...(stock ? { stockValue: stock[0].v } : {}),
    };
  }
}
