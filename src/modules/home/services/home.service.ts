/**
 * The home screen in one answer (the app's Dashboard, Shortcuts and Today panel): every tile's
 * figure, today's sales and cash, what we owe and are owed, the last 14 days of sales, imports and
 * exports, factory orders in progress and what needs attention.
 *
 * Everything comes from the app's own calc functions over the books, so the numbers match the
 * screens exactly. A part is included only when the person can open its screen; cost and profit
 * figures follow "see costs" / "see profit".
 */
import { Injectable } from '@nestjs/common';
import { hasLevel, seesCost } from '../../../common/access.js';
import * as calc from '../../../shared/domain/calc/index.js';
import { addDays, thisMonth, todayISO } from '../../../shared/domain/format.js';
import { taxReport } from '../../../shared/domain/calc/tax.js';
import type { Db } from '../../../shared/domain/types.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { BooksService } from '../../books/books.service.js';
import { present } from '../../books/present.js';
import type { PageId } from '../../roles/domain/permissions.js';

const sumBy = <T>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);

@Injectable()
export class HomeService {
  constructor(private readonly books: BooksService) {}

  async home(who: AuthUser) {
    const db = await this.books.get();
    const can = (p: PageId | PageId[]) => hasLevel(who, p, 'view');
    const today = todayISO();
    const out: Record<string, unknown> = { date: today, company: { name: db.company.name, tagline: db.company.tagline, logo: db.company.logo } };

    out.tiles = this.tiles(db, can);

    if (can(['dashboard', 'sell', 'sales-analytics', 'reports'])) {
      const t = calc.totalsBetween(db, today, today);
      const bills = db.invoices.filter((i) => i.status === 'final' && !i.sample && i.date === today);
      const cashSales = sumBy(bills, (i) => Math.min(i.received || 0, calc.invTotal(i)));
      const book = calc.orderBook(db);
      out.today = {
        sales: t.sales, cost: t.cost, profit: t.profit, bills: t.invoices, units: t.units,
        cashSales, dueSales: Math.max(t.sales - cashSales, 0), vsYesterday: calc.change(book.today.value, book.yesterday.value),
      };
      out.orderBook = book;
      out.sales14 = Array.from({ length: 14 }, (_, i) => addDays(today, i - 13)).map((d) => {
        const x = calc.totalsBetween(db, d, d);
        return { date: d, sales: x.sales, profit: x.profit, bills: x.invoices };
      });
    }
    if (seesCost(who) && can(['dashboard', 'products', 'raw-materials', 'warehouse'])) {
      out.stockValue = sumBy(db.products.filter((p) => !p.archived && p.stock > 0), (p) => p.stock * (p.cost || 0));
    }
    if (can(['dashboard', 'cashbook'])) {
      const cash = calc.cashForDay(db, today);
      out.cash = {
        opening: cash.opening, in: cash.in, out: cash.out, closing: cash.closing,
        received: cash.entries.filter((e) => e.in > 0), paid: cash.entries.filter((e) => e.out > 0),
        accounts: calc.accountBalances(db, today),
      };
    }
    if (can(['dashboard', 'cashbook', 'dealers', 'suppliers', 'reports'])) {
      const pay = calc.payables(db);
      const rec = calc.receivables(db);
      const due = (k: string) => sumBy(pay.rows.filter((r) => r.kind === k), (r) => r.due);
      out.balances = {
        dealerDues: rec.total, supplierDues: due('supplier'), factoryDues: due('factory'), transportDues: due('transport'), weOwe: pay.total,
        owedToInvestors: can('investors') ? sumBy(calc.investorRows(db), (r) => Math.max(r.available, 0)) : undefined,
        overdueDealers: rec.rows.filter((r) => (r.days ?? 0) > 0).length, dealersOwing: rec.rows.length,
      };
      out.toCollect = rec.rows.slice(0, 10);
      out.toPay = pay.rows.slice(0, 10);
    }
    if (can(['imports', 'trade', 'customs'])) out.trade = calc.tradeOverview(db);
    if (can(['factory-orders', 'warehouse'])) {
      out.factoryOrders = db.factoryOrders
        .map((o) => ({ o, c: calc.foCalc(db, o) }))
        .filter((x) => x.c.pending > 0)
        .map(({ o, c }) => ({ id: o.id, factory: c.factory?.name ?? '', product: c.product?.name ?? '', unit: c.product?.unit ?? '', qty: o.qty, received: c.received, pending: c.pending, expected: o.expected, balance: c.balance }));
    }
    const attention: Record<string, unknown> = {};
    if (can(['products', 'raw-materials', 'warehouse'])) attention.lowStock = db.products.filter(calc.isLowStock).map((p) => ({ id: p.id, name: p.name, kind: p.kind, unit: p.unit, stock: p.stock, lowAt: p.lowAt }));
    if (can(['transport', 'deliveries'])) {
      attention.papers = calc.paperAlerts(db);
      attention.services = calc.servicesDue(db);
    }
    if (can(['insights', 'reports'])) attention.decisions = calc.decisions(db).filter((d) => d.priority === 'high').length;
    out.attention = attention;
    return present(out, who, { cost: ['balance'] });
  }

  /** The figure under each shortcut tile, for the screens this person can open. */
  private tiles(db: Db, can: (p: PageId) => boolean) {
    const tiles: Partial<Record<PageId, Record<string, number | string>>> = {};
    const lazy = <T>(f: () => T) => {
      let v: T | undefined;
      return () => (v ??= f());
    };
    const rec = lazy(() => calc.receivables(db));
    const pay = lazy(() => calc.payables(db));
    const book = lazy(() => calc.orderBook(db));
    const trade = lazy(() => calc.tradeOverview(db));
    const set = (p: PageId, f: () => Record<string, number | string>) => {
      if (!can(p)) return;
      try {
        tiles[p] = f();
      } catch {
        tiles[p] = {}; // one tile's bad record must never break the home screen
      }
    };
    set('sell', () => ({ soldToday: book().today.value, ordersToday: book().today.orders }));
    set('products', () => ({ low: db.products.filter((p) => p.kind === 'finished' && calc.isLowStock(p)).length, products: db.products.filter((p) => p.kind === 'finished' && !p.archived).length }));
    set('raw-materials', () => ({ low: db.products.filter((p) => p.kind !== 'finished' && calc.isLowStock(p)).length }));
    set('dealers', () => ({ toCollect: rec().total }));
    set('cashbook', () => ({ weOwe: pay().total, dueIn: rec().total }));
    set('deliveries', () => ({ billsToDeliver: calc.pendingDeliveries(db).filter((x) => !x.inv.sample).length }));
    set('sales-analytics', () => ({ thisMonth: book().month.value }));
    set('insights', () => ({ toActOn: calc.decisions(db).filter((d) => d.priority === 'high').length }));
    set('reports', () => ({ profitThisMonth: calc.profitAndLoss(db, thisMonth()).net }));
    set('factory-orders', () => ({ inProgress: db.factoryOrders.filter((o) => calc.foCalc(db, o).pending > 0).length }));
    set('suppliers', () => ({ weOwe: sumBy(pay().rows.filter((r) => r.kind === 'supplier'), (r) => r.due) }));
    set('imports', () => ({ imports: trade().imports.length, exports: trade().exports.length }));
    set('customs', () => ({ demurrage: trade().demurrage, dutyDue: trade().dutyDue, docsMissing: trade().docsMissing }));
    set('transport', () => ({ onTheRoad: calc.trips(db).filter((t) => t.status === 'on-the-way').length }));
    set('courier', () => ({ onTheWay: (db.parcels || []).filter((p) => !/deliver|cancel|return/i.test(p.status)).length }));
    set('messages', () => ({ today: (db.messages || []).filter((m) => m.date === todayISO()).length }));
    set('expenses', () => ({ regularDue: calc.expenseAccountTotals(db).due }));
    set('accounts', () => ({ vatToPay: Math.max(taxReport(db, '2000-01-01', todayISO()).balance, 0) }));
    set('employees', () => ({ people: db.employees.filter((e) => e.status !== 'left').length }));
    set('fixed-assets', () => ({ bookValue: calc.assetSummary(db).nbv }));
    set('investors', () => ({ active: calc.investors(db).filter((i) => i.status === 'active').length }));
    set('settings', () => ({ users: db.users.length }));
    return tiles;
  }
}
