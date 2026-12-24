/**
 * Read-only screens worked out from the books with the app's own calc functions
 * (src/shared/domain/calc): the warehouse log and sources, product details, transport, trade,
 * the chart of accounts, sales analytics, staff and workplaces.
 *
 * Pattern for every method:  check access → books.get() → calc function(s) → present(…, who)
 * (present() removes cost/profit figures the role may not see and makes Maps/Sets JSON).
 * To add a screen: add a method here and a route in views.controller.ts. Writes never go here.
 */
import { Injectable } from '@nestjs/common';
import { hasLevel, requireLevel } from '../../../common/access.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import * as calc from '../../../shared/domain/calc/index.js';
import { taxReport } from '../../../shared/domain/calc/tax.js';
import { addMonths, thisMonth as currentMonth, todayISO } from '../../../shared/domain/format.js';
import type { Db, ProductKind } from '../../../shared/domain/types.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { BooksService } from '../../books/books.service.js';
import { present } from '../../books/present.js';
import type { PageId } from '../../roles/domain/permissions.js';
import type { CustomsQueryDto, InboundQueryDto, ProductOverviewQueryDto, RangeQueryDto, RawMaterialsQueryDto, SalesOverviewQueryDto, SourcesQueryDto, SplitQueryDto } from '../dto/views.dto.js';
import { regimeOf } from '../../../shared/domain/tradeCatalog.js';

const WAREHOUSE: PageId[] = ['warehouse', 'products', 'raw-materials', 'suppliers', 'imports', 'factory-orders'];
const PRODUCTS: PageId[] = ['products', 'raw-materials', 'warehouse'];
const TRADE: PageId[] = ['imports', 'trade', 'customs'];
const MATERIALS: PageId[] = ['raw-materials', 'products', 'warehouse'];
const ASSETS: PageId[] = ['fixed-assets', 'accounts'];
const CAPITAL: PageId[] = ['investors'];
const CUSTOMS: PageId[] = ['customs', 'imports'];
/** The Raw materials screen: raw materials, packaging and gift items (docs 14 §7). */
const MATERIAL_KINDS = ['raw', 'packaging', 'gift'] as const;
const like = (q: string | undefined, ...xs: (string | undefined)[]) => !q || xs.some((x) => (x ?? '').toLowerCase().includes(q.toLowerCase()));

@Injectable()
export class ViewsService {
  constructor(private readonly books: BooksService) {}

  private async db(who: AuthUser, pages: PageId[]): Promise<Db> {
    requireLevel(who, pages, 'view');
    return this.books.get();
  }

  // ================================================================ warehouse
  /** The four cards at the top of the Warehouse screen. */
  async warehouseOverview(who: AuthUser) {
    const db = await this.db(who, WAREHOUSE);
    const expected = calc.expectedIn(db);
    const monthStart = `${todayISO().slice(0, 7)}-01`;
    const received = calc.inboundLog(db).filter((r) => r.date >= monthStart);
    const sources = calc.sourceDirectory(db);
    const count = (k: string) => expected.filter((e) => e.source === k).length;
    return present(
      {
        onTheWay: { total: expected.length, supplier: count('supplier'), factory: count('factory'), import: count('import') },
        receivedThisMonth: { entries: received.length, units: received.reduce((s, r) => s + r.qty, 0) },
        sources: { total: sources.length, supplier: sources.filter((s) => s.kind === 'supplier').length, factory: sources.filter((s) => s.kind === 'factory').length, import: sources.filter((s) => s.kind === 'import').length },
        warehouses: calc.siteSummaries(db),
      },
      who,
    );
  }

  /** "Received": everything that came in, newest first – purchases, factory lots, imports, restocked returns, workshop. */
  async inbound(who: AuthUser, q: InboundQueryDto) {
    const db = await this.db(who, WAREHOUSE);
    const rows = calc
      .inboundLog(db)
      .filter((r) => (!q.kind || r.kind === q.kind) && (!q.from || r.date >= q.from) && (!q.to || r.date <= q.to) && (!q.month || r.date.startsWith(q.month)))
      .filter((r) => !q.siteId || (r as { siteId?: string }).siteId === q.siteId)
      .filter((r) => like(q.q, r.productName, r.sourceName, r.ref, r.note));
    return present({ items: rows, entries: rows.length, units: rows.reduce((s, r) => s + r.qty, 0) }, who);
  }

  /** "To receive": factory quantities still due, imports not in yet, supplier bills waiting for check-in. */
  async expected(who: AuthUser) {
    const db = await this.db(who, WAREHOUSE);
    const today = todayISO();
    const items = calc.expectedIn(db).map((e) => {
      const p = db.products.find((x) => x.id === e.productId);
      return { ...e, productName: p?.name ?? '', unit: p?.unit ?? '', late: !!e.expected && e.expected < today };
    });
    return present({ items, late: items.filter((i) => i.late).length }, who);
  }

  /** "Sources": every supplier, factory and overseas supplier with address, items and what is still to come. */
  async sources(who: AuthUser, q: SourcesQueryDto) {
    const db = await this.db(who, WAREHOUSE);
    const rows = calc.sourceDirectory(db).filter((s) => (!q.kind || s.kind === q.kind) && like(q.q, s.name, s.address, s.phone, s.country, ...s.items));
    return present({ items: rows }, who);
  }

  /** What one source sent us: received in total and into each warehouse, and what we hold now. */
  async sourceStock(who: AuthUser, kind: 'supplier' | 'factory' | 'import', id: string) {
    const db = await this.db(who, WAREHOUSE);
    return present({ kind, id, warehouses: db.warehouses ?? [], items: calc.sourceStock(db, kind, id) }, who);
  }

  // ================================================================ products
  /** The Products / Raw materials screens: summary cards and, per item, how long stock lasts and what is on the way. */
  async productsOverview(who: AuthUser, q: ProductOverviewQueryDto) {
    const db = await this.db(who, PRODUCTS);
    const kinds = q.kind === 'materials' ? [...MATERIAL_KINDS] : q.kind ? [q.kind] : ['finished', ...MATERIAL_KINDS];
    const incoming = calc.incomingStock(db, kinds as ProductKind[]);
    const rows = db.products
      .filter((p) => !p.archived && kinds.includes(p.kind))
      .map((p) => {
        const use = calc.usageRate(db, p.id, q.days);
        const coming = incoming.filter((i) => i.productId === p.id);
        const atFactory = calc.atFactory(db, p.id);
        return {
          id: p.id, name: p.name, code: p.code, kind: p.kind, unit: p.unit, stock: p.stock, lowAt: p.lowAt, low: calc.isLowStock(p),
          cost: p.cost, price: p.price, available: calc.availableQty(db, p), reserved: calc.reservedQty(db, p.id),
          sources: calc.productSources(db, p), usage: use, lasts: calc.lastsFor(use.daysLeft),
          onTheWay: coming.reduce((s, i) => s + i.qty, 0), incoming: coming, atFactory,
          recipe: (p.recipe ?? []).length > 0, usedIn: p.kind !== 'finished' ? calc.usedIn(db, p.id).map((u) => ({ id: u.product.id, name: u.product.name, qty: u.qty })) : [],
        };
      });
    return present({ summary: calc.stockSummary(db), incoming, items: rows }, who);
  }

  /** One product: where it comes from, suppliers and prices, recipe, where it is used, pace, origins, history. */
  async productDetails(who: AuthUser, id: string) {
    const db = await this.db(who, PRODUCTS);
    const p = db.products.find((x) => x.id === id);
    if (!p) throw DomainError.notFound('That product');
    const use = calc.usageRate(db, p.id);
    return present(
      {
        product: p,
        category: p.categoryId ? calc.categoryPath(db, p.categoryId) : '',
        sources: calc.productSources(db, p),
        suppliers: calc.productSuppliers(db, p),
        recipe: calc.recipeInfo(db, p),
        usedIn: calc.usedIn(db, p.id).map((u) => ({ id: u.product.id, name: u.product.name, unit: u.product.unit, qty: u.qty })),
        usage: use,
        lasts: calc.lastsFor(use.daysLeft),
        available: calc.availableQty(db, p),
        reserved: calc.reservedQty(db, p.id),
        incoming: calc.incomingStock(db, [p.kind]).filter((i) => i.productId === p.id),
        atFactory: calc.atFactory(db, p.id),
        origins: calc.productOrigins(db, p.id),
        history: calc.stockHistory(db, p.id),
        inUse: calc.productInUse(db, p.id),
      },
      who,
      { cost: ['price'] /* supplier prices in productSuppliers */ },
    );
  }

  // ================================================================ transport
  /** The Transport screen for a month: cost, own vs hired, share of sales, trips, owed to transporters, by-month chart. */
  async transportOverview(who: AuthUser, m: string | undefined) {
    const db = await this.db(who, ['transport', 'deliveries']);
    const mk = m ?? currentMonth();
    const [from, to] = calc.monthRange(mk);
    const totals = calc.transportBetween(db, from, to);
    const sales = calc.totalsBetween(db, from, to).sales;
    const transporters = calc.transporters(db);
    return present(
      {
        month: mk, totals, shareOfSales: sales > 0 ? totals.total / sales : null,
        months: calc.transportMonths(db, mk),
        trips: calc.trips(db).filter((t) => t.date >= from && t.date <= to).length,
        onTheRoad: calc.trips(db).filter((t) => t.status === 'on-the-way').length,
        owedToTransporters: transporters.reduce((s, t) => s + Math.max(t.due, 0), 0),
        papers: calc.paperAlerts(db), services: calc.servicesDue(db),
      },
      who,
    );
  }

  /** Hired transporters: trips, fares, paid and owed. */
  async transporters(who: AuthUser) {
    const db = await this.db(who, ['transport', 'deliveries', 'cashbook']);
    return present({ items: calc.transporters(db) }, who);
  }

  /** Vehicles with who is driving and whether they are out on a trip now. */
  async fleet(who: AuthUser) {
    const db = await this.db(who, ['transport', 'deliveries']);
    return present(
      {
        items: calc.vehicles(db).map((v) => ({ vehicle: v, busyWith: calc.busyWith(db, v.id) ?? null, service: calc.serviceDue(db, v), papers: calc.paperAlerts(db).filter((a) => a.vehicle?.id === v.id) })),
      },
      who,
    );
  }

  // ================================================================ trade
  /** Imports and exports at a glance: order book, LC pipeline, arriving this week, customs, export money to come, alerts. */
  async tradeOverview(who: AuthUser) {
    const db = await this.db(who, TRADE);
    return present({ overview: calc.tradeOverview(db), totals: calc.tradeTotals(db), alerts: calc.tradeAlerts(db), orderBook: hasLevel(who, ['sell', 'sales-analytics', 'dashboard'], 'view') ? calc.orderBook(db) : undefined }, who, {
      omit: ['s'],
    });
  }

  // ================================================================ reports and accounts
  /** Chart of accounts (docs 04 §4.17): assets, liabilities, equity, income, cost of sales, expenses, costing, VAT. */
  async chartOfAccounts(who: AuthUser, q: RangeQueryDto) {
    const db = await this.db(who, ['accounts', 'reports']);
    const to = q.to ?? todayISO();
    const from = q.from ?? `${to.slice(0, 4)}-01-01`;
    if (from > to) throw DomainError.badRequest('"From" must be on or before "To".');
    return present({ from, to, groups: calc.ACCOUNT_GROUPS, accounts: calc.chartOfAccounts(db, from, to), vat: taxReport(db, from, to) }, who);
  }

  /** Sales analytics for one period: series, running totals against the period before, breakdowns, targets, pace. */
  async salesOverview(who: AuthUser, q: SalesOverviewQueryDto) {
    const db = await this.db(who, ['sales-analytics', 'reports', 'sell', 'dashboard']);
    const anchor = q.anchor ?? calc.currentAnchor(q.grain);
    const p = calc.periodOf(db, q.grain, anchor);
    const prev = calc.previousPeriod(db, p);
    const now = calc.totalsBetween(db, p.from, p.to > todayISO() ? todayISO() : p.to);
    const before = prev ? calc.totalsBetween(db, prev.from, prev.to) : null;
    return present(
      {
        period: p, previous: prev, totals: now, previousTotals: before, change: before ? calc.change(now.sales, before.sales) : null,
        series: calc.salesSeries(db, p), running: calc.runningTotals(db, p), breakdown: calc.breakdown(db, p.from, p.to),
        targets: calc.targetsFor(db, p), pace: calc.salesPace(db), nextAnchor: calc.nextAnchor(p, 1), prevAnchor: calc.nextAnchor(p, -1),
      },
      who,
    );
  }

  /** P&L month by month for a chart, without loading each month separately (12 months by default). */
  async profitMonths(who: AuthUser, m: string | undefined) {
    const db = await this.db(who, ['reports', 'accounts', 'cashbook']);
    const end = m ?? currentMonth();
    const months = Array.from({ length: 12 }, (_, i) => addMonths(end, i - 11));
    return present({ months: months.map((mk) => calc.profitAndLoss(db, mk)) }, who, { profit: ['net', 'expensesTotal'] });
  }

  // ================================================================ people
  /** An employee's six-month profile: sales, bills, collections, commission, target, pay, advances, dealers. */
  async employeeProfile(who: AuthUser, id: string) {
    const own = who.employeeId === id;
    if (!own) requireLevel(who, ['employees'], 'view');
    const db = await this.books.get();
    if (!db.employees.some((e) => e.id === id)) throw DomainError.notFound('That employee');
    return present({ profile: calc.employeeProfile(db, id), posting: calc.postingOf(db, db.employees.find((e) => e.id === id)!) }, who);
  }

  /** Workplaces with who works there now and who is coming, transfer orders, and people with no posting. */
  async workplaces(who: AuthUser) {
    const db = await this.db(who, ['employees', 'attendance', 'staff-reports']);
    return present({ places: calc.placeRows(db), transfers: calc.transferRows(db), unposted: calc.unposted(db).map((e) => ({ id: e.id, name: e.name, role: e.role })), kinds: calc.PLACE_KINDS }, who);
  }

  /** Staff list for a day: posting, today's attendance, pay basis (pay figures need Employees). */
  async staff(who: AuthUser, date: string | undefined) {
    const db = await this.db(who, ['employees', 'attendance']);
    const rows = calc.staffRows(db, date ?? todayISO(), (n) => String(n));
    return present({ items: rows }, who, hasLevel(who, 'employees', 'view') ? {} : { omit: ['salary', 'pay', 'payText', 'rate', 'dailyRate'] });
  }

  // ================================================================ delivery and returns
  /** The four cards on the Delivery screen, plus returns by dealer, product and reason for a window. */
  async deliveriesOverview(who: AuthUser, days: number) {
    const db = await this.db(who, ['deliveries', 'sell', 'dealers']);
    const pending = calc.pendingDeliveries(db);
    const [from30, to] = calc.lastNDays(30);
    const [from] = calc.lastNDays(days);
    const last30 = calc.returnsBetween(db, from30, to);
    return present(
      {
        waiting: { bills: pending.length, units: pending.reduce((s, x) => s + x.d.remainingUnits, 0), over3Days: pending.filter((x) => x.d.waitingDays > 3).length },
        partDelivered: pending.filter((x) => x.d.status === 'partial').length,
        delivered30Days: (db.deliveries ?? []).filter((x) => x.date >= from30 && !x.cancelled).length,
        returns30Days: { credit: last30.credit, count: last30.count, units: last30.units },
        samplesLoaded: db.dealers.some((d) => d.sample),
        returns: { days, from, to, ...calc.returnsBetween(db, from, to) },
      },
      who,
    );
  }

  // ================================================================ courier
  /** The four cards on the Courier screen (same rules as the app's parcel tones). */
  async courierOverview(who: AuthUser) {
    const db = await this.db(who, ['courier', 'deliveries']);
    const all = db.parcels ?? [];
    const done = (s: string) => /^(delivered|partial_delivered|cancel|returned|return|paid_return)/.test(s) && !s.endsWith('approval_pending');
    const out = all.filter((p) => !done(p.status));
    const monthStart = `${todayISO().slice(0, 7)}-01`;
    const delivered = all.filter((p) => p.status.startsWith('delivered') && (p.history.at(-1)?.date ?? p.date) >= monthStart);
    const since = calc.lastNDays(30)[0];
    const returned = all.filter((p) => /cancel|return/.test(p.status) && p.date >= since);
    return {
      testMode: !!db.company.courier?.testMode,
      onTheWay: { count: out.length, waitingForPickup: out.filter((p) => ['in_review', 'pickup-pending', 'pickup_requested'].includes(p.status)).length },
      deliveredThisMonth: { count: delivered.length, collected: delivered.reduce((s, p) => s + p.cod, 0) },
      cashToCome: out.reduce((s, p) => s + p.cod, 0),
      returned30Days: returned.length,
      samplesLoaded: all.some((p) => p.test),
    };
  }

  /** One parcel with its status history, invoice and dealer, for the parcel sheet. */
  async parcel(who: AuthUser, id: string) {
    const db = await this.db(who, ['courier', 'deliveries', 'sell']);
    const p = (db.parcels ?? []).find((x) => x.id === id);
    if (!p) throw DomainError.notFound('That parcel');
    const inv = db.invoices.find((i) => i.id === p.invoiceId);
    const dealer = db.dealers.find((d) => d.id === p.dealerId);
    return { parcel: p, history: [...p.history].reverse(), invoice: inv ? { id: inv.id, uuid: (inv as { uuid?: string }).uuid ?? null, date: inv.date } : null, dealer: dealer ? { id: dealer.id, name: dealer.name, phone: dealer.phone } : null };
  }

  // ================================================================ cashbook dues
  /** "Dues to collect" and "Dues to pay" on the Cashbook: dealers with overdue days, suppliers, factory bills, hired transport, and advances lying with factories. */
  async cashbookDues(who: AuthUser) {
    const db = await this.db(who, ['cashbook', 'accounts', 'reports']);
    const r = calc.receivables(db);
    const p = calc.payables(db);
    return {
      collect: {
        total: r.total,
        rows: r.rows.map((l) => ({ dealerId: l.dealer.id, name: l.dealer.name, due: l.due, days: l.days, overdue: l.overdue, status: l.statusText, oldestBill: l.open.find((d) => d.date)?.id ?? null })),
      },
      pay: { total: p.total, rows: p.rows, advances: p.advances, advanceTotal: p.advanceTotal },
    };
  }

  // ================================================================ employees
  /** The four cards on Employees and workers. Pay totals need Employees or Cashbook. */
  async employeesOverview(who: AuthUser) {
    const db = await this.db(who, ['employees', 'attendance']);
    const today = todayISO();
    const active = calc.staffRows(db, today, String).filter((r) => !r.left);
    const marked = active.filter((r) => r.today);
    const pr = calc.payrollFor(db, currentMonth());
    const seesPay = hasLevel(who, ['employees', 'cashbook'], 'view');
    return {
      staff: { count: active.filter((r) => r.kind === 'staff').length, canSignIn: active.filter((r) => r.hasLogin).length },
      workers: { count: active.filter((r) => r.kind === 'worker').length, daily: active.filter((r) => r.e.payType === 'daily').length, contract: active.filter((r) => r.e.payType === 'contract').length },
      today: { date: today, marked: marked.length, present: marked.filter((r) => calc.DAY_WEIGHT[r.today!.status] > 0).length },
      toPay: seesPay ? { month: currentMonth(), salary: pr.salaryToPay, commission: pr.commissionToPay, wages: pr.wagesToPay, contracts: pr.contractToPay, total: pr.salaryToPay + pr.commissionToPay + pr.wagesToPay } : null,
      leaveWaiting: (db.leaveRequests ?? []).filter((x) => x.status === 'pending').length,
    };
  }

  /** The three cards on the Leave tab. */
  async leaveOverview(who: AuthUser) {
    const db = await this.db(who, ['employees', 'attendance']);
    const today = todayISO();
    const all = db.leaveRequests ?? [];
    const away = all.filter((x) => x.status === 'approved' && x.from <= today && x.to >= today);
    const year = all.filter((x) => x.status === 'approved' && x.from.slice(0, 4) === today.slice(0, 4));
    const name = (id: string) => db.employees.find((e) => e.id === id)?.name ?? '';
    return {
      waiting: all.filter((x) => x.status === 'pending').length,
      awayToday: { count: away.length, names: away.map((x) => name(x.employeeId)).filter(Boolean) },
      approvedThisYear: { count: year.length, days: year.reduce((s, x) => s + calc.leaveDays(x), 0) },
      quota: db.leaveQuota ?? {},
    };
  }

  /** The month grid on Attendance and "at a glance" on the daily register: one cell per person per day, with totals. */
  async attendanceMonth(who: AuthUser, m: string | undefined) {
    const db = await this.db(who, ['attendance', 'employees']);
    const { days, rows } = calc.attendanceMonth(db, m ?? currentMonth(), todayISO());
    const pr = hasLevel(who, ['employees', 'cashbook'], 'view') ? calc.payrollFor(db, m ?? currentMonth()) : null;
    return present(
      {
        month: m ?? currentMonth(),
        days,
        rows: rows.map(({ e, ...r }) => ({ employeeId: e.id, name: e.name, role: e.role, kind: e.kind ?? 'staff', payType: e.payType, ...r, wages: pr?.daily.find((x) => x.e.id === e.id) ?? null })),
      },
      who,
      { omit: ['e'] },
    );
  }

  // ================================================================ raw materials
  /**
   * The Raw materials screen in one call: the four tiles, the three source cards, the list with the
   * screen's filters (kind, source, category, search) and everything on the way.
   */
  async rawMaterials(who: AuthUser, q: RawMaterialsQueryDto) {
    const db = await this.db(who, MATERIALS);
    const everything = db.products.filter((p) => (MATERIAL_KINDS as readonly string[]).includes(p.kind));
    const materials = everything.filter((p) => !p.archived);
    const incoming = calc.incomingStock(db, MATERIAL_KINDS);
    const sum = calc.stockSummary(db);
    const lying = (id: string) => calc.atFactory(db, id).lyingQty;
    const bySource = (src: string) => materials.filter((p) => (calc.productSources(db, p) as string[]).includes(src)).length;
    const pick = q.kind === 'archived' ? everything.filter((p) => p.archived) : materials;
    const items = pick
      .filter((p) =>
        (q.kind === 'all' || q.kind === 'archived' || (q.kind === 'low' ? calc.isLowStock(p) : p.kind === q.kind)) &&
        (!q.source || (calc.productSources(db, p) as string[]).includes(q.source)) &&
        (!q.categoryId || calc.inCategory(db, p, q.categoryId)) &&
        like(q.q, p.name, p.code))
      .map((p) => {
        const pace = calc.usageRate(db, p.id);
        const coming = incoming.filter((i) => i.productId === p.id);
        const offers = calc.productSuppliers(db, p);
        return {
          id: p.id, name: p.name, code: p.code, kind: p.kind, unit: p.unit, archived: !!p.archived,
          category: p.categoryId ? calc.categoryPath(db, p.categoryId) : '', categoryId: p.categoryId ?? null,
          sources: calc.productSources(db, p), usualSupplier: offers.find((o) => o.preferred)?.name ?? null,
          stock: p.stock, lowAt: p.lowAt, low: calc.isLowStock(p),
          usage: pace, lasts: calc.lastsFor(pace.daysLeft),
          onTheWay: coming.reduce((s, i) => s + i.qty, 0), incoming: coming,
          atFactories: lying(p.id),
          goesInto: calc.usedIn(db, p.id).map((u) => ({ id: u.product.id, name: u.product.name, qty: u.qty })),
          cost: p.cost, value: Math.max(p.stock, 0) * p.cost,
        };
      });
    const low = materials.filter(calc.isLowStock).length;
    return present(
      {
        summary: {
          stockValue: sum.value.raw + sum.value.packaging, raw: sum.count.raw, packaging: sum.count.packaging,
          onTheWay: { total: incoming.length, supplier: incoming.filter((i) => i.source === 'supplier').length, import: incoming.filter((i) => i.source === 'import').length, factory: incoming.filter((i) => i.source === 'factory').length },
          lyingAtFactoriesValue: materials.reduce((s, p) => s + lying(p.id) * p.cost, 0),
          low, archived: everything.length - materials.length,
        },
        sources: (['import', 'supplier', 'factory'] as const).map((src) => ({ source: src, count: bySource(src) })),
        incoming,
        items,
      },
      who,
    );
  }

  // ================================================================ fixed assets
  /** The Fixed assets screen: totals and by category, depreciation still to book for a month, every asset with its book value. */
  async fixedAssets(who: AuthUser, month?: string) {
    const db = await this.db(who, ASSETS);
    const m = month ?? currentMonth();
    const due = calc.depreciationDue(db, m);
    return present(
      {
        month: m,
        summary: calc.assetSummary(db),
        due: { month: m, total: due.reduce((s, d) => s + d.amount, 0), items: due.map((d) => ({ assetId: d.asset.id, name: d.asset.name, amount: d.amount })) },
        items: calc.assets(db).map((a) => ({ ...a, calc: calc.assetCalc(a) })),
      },
      who,
    );
  }

  /** One asset's month-by-month schedule: booked months and the ones still to come, with the value left. */
  async assetSchedule(who: AuthUser, id: string) {
    const db = await this.db(who, ASSETS);
    const a = calc.assets(db).find((x) => x.id === id);
    if (!a) throw DomainError.notFound('That asset');
    return present({ asset: a, calc: calc.assetCalc(a), schedule: calc.depreciationSchedule(a) }, who);
  }

  // ================================================================ investors
  /** The Investors screen: each investor's capital, ownership and profit waiting, and the profit pool. */
  async capitalOverview(who: AuthUser) {
    const db = await this.db(who, CAPITAL);
    const rows = calc.investorRows(db);
    return present(
      {
        pool: calc.profitPool(db),
        totals: {
          capital: rows.reduce((s, r) => s + r.capital, 0),
          waiting: rows.reduce((s, r) => s + Math.max(r.available, 0), 0),
          active: rows.filter((r) => r.investor.status === 'active').length,
        },
        items: rows,
      },
      who,
    );
  }

  /** What each investor would get if `amount` were shared out today (the distribution form's preview). Nothing is saved. */
  async capitalSplit(who: AuthUser, q: SplitQueryDto) {
    const db = await this.db(who, CAPITAL);
    const pool = calc.profitPool(db);
    const names = new Map(calc.investors(db).map((i) => [i.id, i.name]));
    return present(
      {
        amount: q.amount, pool: pool.pool, fits: q.amount <= pool.pool,
        shares: calc.splitProfit(db, q.amount).map((s) => ({ ...s, name: names.get(s.investorId) ?? '' })),
      },
      who,
    );
  }

  /** One investor's money, oldest first, with capital and profit waiting after each entry. */
  async investorStatement(who: AuthUser, id: string) {
    const db = await this.db(who, CAPITAL);
    const inv = calc.investors(db).find((i) => i.id === id);
    if (!inv) throw DomainError.notFound('That investor');
    const row = calc.investorRows(db).find((r) => r.investor.id === id);
    return present({ investor: inv, now: row ?? null, entries: calc.investorStatement(db, id) }, who);
  }

  // ================================================================ customs
  /**
   * The Customs screen: every import at customs with its stage, valuation (CIF, assessable value),
   * duty and tax worked out by the company's customs regime, papers, days at port and demurrage.
   */
  async customsOverview(who: AuthUser, q: CustomsQueryDto) {
    const db = await this.db(who, CUSTOMS);
    const regime = regimeOf(db);
    const rows = db.imports
      .filter((s) => s.direction === 'import' && like(q.q, s.id, s.supplier, s.productName, s.lcNo))
      .map((s) => {
        const c = calc.customsCalc(db, s);
        const { cu: _cu, regime: _r, ...rest } = c;
        return { id: s.id, uuid: (s as { uuid?: string }).uuid, supplier: s.supplier, country: s.country, productName: s.productName, qty: s.qty, unit: s.unit, lcNo: s.lcNo, customs: s.customs ?? null, calc: rest };
      })
      .filter((r) => q.show === 'all' || !r.calc.released);
    return present(
      {
        regime: { code: regime.code, label: regime.label, country: regime.country, duties: regime.duties },
        summary: {
          open: rows.filter((r) => !r.calc.released).length,
          dutyEstimate: rows.filter((r) => !r.calc.released).reduce((s, r) => s + r.calc.dutyTotal, 0),
          demurrage: rows.reduce((s, r) => s + r.calc.demurrage, 0),
          overFreeDays: rows.filter((r) => r.calc.overDays > 0).length,
        },
        items: rows,
      },
      who,
    );
  }
}
