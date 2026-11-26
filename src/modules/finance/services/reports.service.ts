/**
 * Reports (docs 04 §4.10, §4.25): profit and loss per month (the app's profitAndLoss), sales over time,
 * payables, and the dashboard. Every figure is summed in SQL from the records; profit needs "see profit".
 *
 *   P&L   sales (net of discount and inclusive tax) + export sales − cost of goods − export cost = gross;
 *         expenses = salaries + commission + wages + contract work + Transport + other heads (one-time and
 *         regular charges as they fall due) + depreciation; net = gross − expenses + gain on assets sold
 */
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { requireLevel, seesCost, seesProfit } from '../../../common/access.js';
import { addDays, addMonths, todayISO, toDbDate } from '../../../common/dates.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { d } from '../../../common/money.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { ExpensesService } from '../../expenses/services/expenses.service.js';
import { StaffService } from '../../people/services/staff.service.js';

const monthRange = (m: string) => ({ from: `${m}-01`, to: addDays(`${addMonths(m, 1)}-01`, -1) });
const n = (x: Prisma.Decimal | number | null | undefined) => Number(x ?? 0);
const r2 = (x: number) => Math.round(x * 100) / 100;

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly expenses: ExpensesService,
    private readonly staff: StaffService,
  ) {}

  /** profitAndLoss(month) without an access check (investors' profit pool uses it). */
  async pnlFor(m: string) {
    const { from, to } = monthRange(m);
    const [f, t] = [toDbDate(from), toDbDate(to)];
    const [[sales], [exp], [dep], gains, pr, ex] = await Promise.all([
      this.prisma.$queryRaw<{ sales: Prisma.Decimal; cogs: Prisma.Decimal; invoices: bigint }[]>`
        SELECT COALESCE(SUM((SELECT COALESCE(SUM(l.qty * l.price), 0) FROM "InvoiceLine" l WHERE l."invoiceId" = i.id) - i.discount
                 - (SELECT COALESCE(SUM(x.amount), 0) FROM "InvoiceTax" x WHERE x."invoiceId" = i.id AND x.inclusive)), 0) AS sales,
               COALESCE(SUM((SELECT COALESCE(SUM(l.qty * COALESCE(l.cost, 0)), 0) FROM "InvoiceLine" l WHERE l."invoiceId" = i.id)), 0) AS cogs,
               COUNT(*) AS invoices
        FROM "Invoice" i WHERE i.status = 'final' AND NOT i.sample AND i.date BETWEEN ${f} AND ${t}`,
      this.prisma.$queryRaw<{ sales: Prisma.Decimal; cost: Prisma.Decimal; count: bigint }[]>`
        SELECT COALESCE(SUM(s.usd * s.rate), 0) AS sales,
               COALESCE(SUM(s.qty * COALESCE(s."unitCost", 0) + (SELECT COALESCE(SUM(c.amount), 0) FROM "ShipmentCost" c WHERE c."shipmentId" = s.id)), 0) AS cost,
               COUNT(*) AS count
        FROM "Shipment" s JOIN "ShipmentStep" st ON st."shipmentId" = s.id AND st.key = 'shipped'
        WHERE s.direction = 'export' AND st.date BETWEEN ${f} AND ${t}`,
      this.prisma.$queryRaw<{ amount: Prisma.Decimal }[]>`SELECT COALESCE(SUM(amount), 0) AS amount FROM "AssetDepreciation" WHERE month = ${m}`,
      this.prisma.$queryRaw<{ gain: Prisma.Decimal }[]>`
        SELECT COALESCE(a."disposalAmount", 0) - (a.cost - COALESCE((SELECT SUM(x.amount) FROM "AssetDepreciation" x WHERE x."assetId" = a.id), 0)) AS gain
        FROM "FixedAsset" a WHERE a.status = 'disposed' AND a."disposedOn" BETWEEN ${f} AND ${t}`,
      this.staff.payrollFor(m),
      // the current month counts charges up to today only, as the app does
      this.expenses.overview({ from, to: to > todayISO() ? todayISO() : to }),
    ]);
    const gross = r2(n(sales.sales) + n(exp.sales) - n(sales.cogs) - n(exp.cost));
    const transport = n(ex.heads.find((h) => h.head === 'Transport')?.total);
    const lines = [
      { label: 'Salaries', amount: n(pr.totals.salary) },
      { label: 'Sales commission', amount: n(pr.totals.commission) },
      ...(n(pr.totals.wages) ? [{ label: 'Workers’ daily wages', amount: n(pr.totals.wages) }] : []),
      ...(n(pr.totals.contractPaid) ? [{ label: 'Contract work', amount: n(pr.totals.contractPaid) }] : []),
      { label: 'Transport', amount: transport },
      ...ex.heads.filter((h) => h.head !== 'Transport').map((h) => ({ label: h.head, amount: n(h.total) })),
      ...(n(dep.amount) > 0 ? [{ label: 'Depreciation of fixed assets', amount: n(dep.amount) }] : []),
    ];
    const assetGain = r2(gains.reduce((a, g) => a + n(g.gain), 0));
    const expensesTotal = r2(lines.reduce((a, l) => a + l.amount, 0));
    return {
      month: m, sales: r2(n(sales.sales)), invoices: Number(sales.invoices), cogs: r2(n(sales.cogs)),
      exportSales: r2(n(exp.sales)), exportCost: r2(n(exp.cost)), exports: Number(exp.count),
      gross, expenses: lines, expensesTotal, assetGain, net: r2(gross - expensesTotal + assetGain),
    };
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
    const rows = [];
    for (const m of months) rows.push(await this.pnlFor(m));
    return rows;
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
  async payables(who: AuthUser) {
    requireLevel(who, ['suppliers', 'cashbook', 'reports', 'factory-orders'], 'view');
    const [suppliers, factories] = await Promise.all([
      this.prisma.$queryRaw<{ id: string; name: string; due: Prisma.Decimal }[]>`
        SELECT s.id, s.name,
          s.opening + COALESCE((SELECT SUM(ROUND(p.qty * p.rate, 2) + COALESCE(p.tax, 0)) FROM "Purchase" p WHERE p."supplierId" = s.id), 0)
          - COALESCE((SELECT SUM(x.amount) FROM "SupplierPayment" x WHERE x."supplierId" = s.id), 0) AS due
        FROM "Supplier" s`,
      this.prisma.$queryRaw<{ id: string; name: string; due: Prisma.Decimal }[]>`
        SELECT f.id, f.name,
          COALESCE((SELECT SUM(b.amount) FROM "FactoryBill" b JOIN "FactoryOrder" o ON o.id = b."orderId" WHERE o."factoryId" = f.id), 0)
          - COALESCE((SELECT SUM(p.amount) FROM "FactoryPayment" p JOIN "FactoryOrder" o ON o.id = p."orderId" WHERE o."factoryId" = f.id), 0) AS due
        FROM "Factory" f`,
    ]);
    const owe = <T extends { due: Prisma.Decimal }>(rows: T[]) => rows.filter((r) => d(r.due).greaterThan(0)).sort((a, b) => d(b.due).comparedTo(d(a.due)));
    const s = owe(suppliers);
    const f2 = owe(factories);
    return { suppliers: s, factories: f2, total: [...s, ...f2].reduce((a, r) => a.plus(r.due), d(0)) };
  }

  /** The dashboard's headline figures, in one round trip per group. */
  async dashboard(who: AuthUser) {
    requireLevel(who, 'dashboard', 'view');
    const today = todayISO();
    const m = today.slice(0, 7);
    const [t, mf] = [toDbDate(today), toDbDate(`${m}-01`)];
    const [[sales], [cash], [counts], [dues], co] = await Promise.all([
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
      ...(seesCost(who) ? { stockValue: (await this.prisma.$queryRaw<{ v: Prisma.Decimal }[]>`SELECT COALESCE(SUM(GREATEST(stock, 0) * cost), 0) AS v FROM "Product" WHERE NOT archived`)[0].v } : {}),
    };
  }
}
