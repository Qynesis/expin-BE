/**
 * The books one person may see (GET /api/v1/books). The app keeps its screens and runs its own
 * calc functions on this, so the shape stays exactly `Db`; what the role may not see is removed
 * or zeroed, never sent:
 *
 *   screens    a collection is empty unless the role can open one of its screens (COLLECTION_PAGES)
 *   costs      without "see costs": cost per unit, frozen line cost, factory rates, workshop costs
 *              are 0; purchase rates, factory bills/payments and shipment money too, unless the role
 *              sees a money screen (they are cash and dues there). Numbers stay numbers, so the app's
 *              own code keeps working and simply has nothing to show.
 *   pay        without Employees: salary, rates, contract, NID, address and emergency contact go;
 *              the person's own record keeps them (My work)
 *   own only   attendance, leave and written reports: everything with Attendance / Employees /
 *              Staff reports, otherwise only the person's own (and their direct reports' reports).
 *              Pay (payroll lines, advances): everything with Employees / Cashbook / Reports /
 *              Accounts, otherwise the person's own. Bills, collections, returns, deliveries for a
 *              role whose only sales screen is My work: what they sold or collected, and the
 *              dealers they handle (for "Dealers you handle" and their dues)
 *   users      admins see every login; others only themselves
 *
 * Numbered records keep their number as `id` (the app's ids) and carry the database `uuid` too, for
 * write routes that take a uuid.
 */
import { hasLevel, isAdminUser, seesCost } from '../../common/access.js';
import { booksSite, hasSalesView, tracksHandoffsOnly } from '../sales/domain/warehouse-scope.js';
import { siteStock } from '../../shared/domain/calc/warehouse.js';
import type { Db } from '../../shared/domain/types.js';
import type { AuthUser } from '../auth/types/auth-context.js';
import type { PageId } from '../roles/domain/permissions.js';

type Collection = Exclude<keyof Db, 'v' | 'seq' | 'company' | 'businessTypes' | 'fieldDefs' | 'openingCash' | 'openingAccounts' | 'leaveQuota'>;

/** Which screens make a collection visible. Missing here = needed by most screens (kept for everyone). */
const COLLECTION_PAGES: Partial<Record<Collection, PageId[]>> = {
  investors: ['investors'],
  investorTxns: ['investors'],
  distributions: ['investors'],
  assets: ['fixed-assets', 'accounts', 'reports'],
  payroll: ['employees', 'cashbook', 'reports', 'accounts'],
  advances: ['employees', 'cashbook', 'reports', 'accounts'],
  expenses: ['cashbook', 'expenses', 'accounts', 'reports', 'transport', 'dashboard'],
  transfers: ['cashbook', 'accounts'],
  taxPayments: ['accounts', 'cashbook', 'reports'],
  changeNotes: ['accounts', 'products', 'expenses'],
  accountHeads: ['expenses', 'accounts', 'cashbook'],
  expenseAccounts: ['expenses', 'accounts', 'cashbook', 'reports'],
  expenseEntries: ['expenses', 'accounts', 'cashbook', 'reports'],
  messages: ['messages', 'dealers', 'sell'],
  parcels: ['courier', 'deliveries', 'sell', 'dashboard'],
  purchases: ['suppliers', 'warehouse', 'cashbook', 'products', 'raw-materials', 'reports', 'accounts', 'dashboard'],
  supplierPayments: ['suppliers', 'cashbook', 'reports', 'accounts', 'dashboard'],
  factoryOrders: ['factory-orders', 'warehouse', 'products', 'raw-materials', 'cashbook', 'reports', 'dashboard'],
  estimates: ['factory-orders'],
  imports: ['imports', 'trade', 'customs', 'warehouse', 'products', 'raw-materials', 'cashbook', 'reports', 'dashboard', 'accounts'],
  invoices: ['sell', 'dealers', 'deliveries', 'cashbook', 'reports', 'sales-analytics', 'insights', 'dashboard', 'courier', 'accounts', 'my-work'],
  collections: ['sell', 'dealers', 'cashbook', 'reports', 'insights', 'dashboard', 'accounts', 'my-work'],
  // (with My work only, bills and collections are cut to the person's own below)
  deliveries: ['deliveries', 'sell', 'dealers', 'warehouse', 'products', 'transport', 'dashboard'],
  returns: ['deliveries', 'sell', 'dealers', 'warehouse', 'products', 'reports'],
  quotes: ['sell', 'dealers'],
  vehicles: ['transport', 'deliveries', 'dashboard'],
  trips: ['transport', 'deliveries', 'dashboard'],
  workplaces: ['employees', 'attendance', 'staff-reports', 'my-work'],
  staffTransfers: ['employees', 'attendance', 'my-work'],
  stockTransfers: ['warehouse', 'products', 'raw-materials'],
  adjustments: ['products', 'raw-materials', 'warehouse'],
  productions: ['products', 'raw-materials', 'warehouse'],
};

const zero = <T extends object>(x: T, keys: (keyof T)[]): T => {
  const out = { ...x };
  for (const k of keys) if (typeof out[k] === 'number') (out[k] as unknown as number) = 0;
  return out;
};

export function maskForRole(db: Db, who: AuthUser): Db {
  const can = (pages: PageId[]) => hasLevel(who, pages, 'view');
  const out = { ...db } as Db & Record<string, unknown>;

  for (const [key, pages] of Object.entries(COLLECTION_PAGES) as [Collection, PageId[]][]) {
    if (!can(pages)) (out as Record<string, unknown>)[key] = [];
  }

  // own-only people records
  const me = who.employeeId;
  const team = new Set(db.employees.filter((e) => e.managerId && e.managerId === me).map((e) => e.id));
  if (!can(['attendance', 'employees'])) out.attendance = (db.attendance ?? []).filter((x) => x.employeeId === me);
  if (!can(['employees', 'attendance'])) out.leaveRequests = (db.leaveRequests ?? []).filter((x) => x.employeeId === me);
  if (!can(['staff-reports'])) out.workReports = (db.workReports ?? []).filter((x) => x.employeeId === me || team.has(x.employeeId));
  if (!can(['employees'])) {
    out.employees = db.employees.map((e) =>
      e.id === me ? e : { id: e.id, name: e.name, phone: e.phone, role: e.role, payType: e.payType, salary: 0, rate: 0, commissionOn: e.commissionOn, joined: e.joined, kind: e.kind, status: e.status, department: e.department, placeId: e.placeId, managerId: e.managerId },
    );
  }
  if (!isAdminUser(who)) out.users = db.users.filter((u) => u.id === who.userId);

  // My work: the person's own pay, and (for sales staff) their own selling, even without the office screens
  if (!can(COLLECTION_PAGES.payroll!)) {
    out.payroll = me ? db.payroll.map((p) => ({ ...p, lines: p.lines.filter((l) => l.employeeId === me) })).filter((p) => p.lines.length > 0) : [];
    out.advances = me ? db.advances.filter((a) => a.employeeId === me) : [];
  }
  if (!hasSalesView(who)) {
    if (me && can(['my-work'])) {
      const mine = new Set(db.dealers.filter((d) => d.salesId === me).map((d) => d.id));
      out.invoices = db.invoices.filter((i) => i.soldBy === me || mine.has(i.dealerId));
      const bills = new Set(out.invoices.map((i) => i.id));
      out.collections = db.collections.filter((c) => c.collectedBy === me || mine.has(c.dealerId));
      if (!can(COLLECTION_PAGES.returns!)) out.returns = (db.returns ?? []).filter((r) => mine.has(r.dealerId) || bills.has(r.invoiceId));
      if (!can(COLLECTION_PAGES.deliveries!)) out.deliveries = (db.deliveries ?? []).filter((d) => mine.has(d.dealerId) || bills.has(d.invoiceId));
    } else {
      out.invoices = [];
      out.collections = [];
    }
  }

  if (tracksHandoffsOnly(who)) {
    const site = booksSite(db, who);
    const legacy = !site && can(['deliveries']);
    out.invoices = db.invoices.filter(i => i.status === 'final' && !i.sample &&
      (site ? i.warehouseId === site : !!i.warehouseId || (legacy && i.warehouseId === undefined)));
    const bills = new Set(out.invoices.map(i => i.id));
    const dealers = new Set(out.invoices.map(i => i.dealerId));
    out.dealers = db.dealers.filter(d => dealers.has(d.id));
    out.deliveries = (db.deliveries ?? []).filter(d => bills.has(d.invoiceId));
    out.returns = (db.returns ?? []).filter(r => bills.has(r.invoiceId));
    out.trips = (out.trips ?? []).filter(t => !t.invoiceId || bills.has(t.invoiceId));
    out.collections = out.collections.filter(c => !!c.invoiceId && bills.has(c.invoiceId));
    if (site) {
      // Compute stock before hiding other sites. Otherwise the only visible site
      // would inherit the company's aggregate stock in the client calculator.
      const stock = siteStock(db);
      out.warehouses = (db.warehouses ?? []).filter(w => w.id === site);
      out.products = db.products.map(p => ({ ...p, stock: stock.qty.get(p.id)?.[site] ?? 0 }));
    }
  }

  // the office copy of bills (company costs of the sale, office note): costs people and admins (they approve)
  if (!seesCost(who) && !isAdminUser(who)) {
    out.invoices = out.invoices.map(({ officeCosts: _c, officeNote: _n, ...i }) => i);
  }

  // costs and buying prices
  if (!seesCost(who)) {
    // pure costing: never needed to see money move
    out.products = out.products.map((p) => zero(p, ['cost']));
    out.invoices = out.invoices.map((i) => ({ ...i, lines: i.lines.map((l) => (l.cost === undefined ? l : { ...l, cost: 0 })) }));
    out.factoryOrders = out.factoryOrders.map((o) => ({ ...zero(o, ['rate']), amendments: (o.amendments ?? []).map((a) => zero(a, ['fromRate', 'toRate'])) }));
    out.estimates = (out.estimates ?? []).map((e) => zero(e, ['rate']));
    out.imports = out.imports.map((s) => zero(s, ['unitCost']));
    out.productions = (out.productions ?? []).map((p) => zero(p, ['extraCost']));
    // these amounts are also cash paid and dues owed: kept for people who see the money screens
    if (!can(['cashbook', 'accounts', 'reports', 'suppliers'])) {
      out.purchases = out.purchases.map((p) => zero(p, ['rate', 'tax']));
      out.factoryOrders = out.factoryOrders.map((o) => ({ ...o, bills: o.bills.map((b) => zero(b, ['amount'])), payments: o.payments.map((p) => zero(p, ['amount'])) }));
      out.imports = out.imports.map((s) => ({ ...zero(s, ['usd']), costs: s.costs.map((c) => zero(c, ['amount'])) }));
    }
  }
  const visibleBills = new Set(out.invoices.map(i => i.id));
  out.subInvoices = (db.subInvoices ?? []).filter(s => visibleBills.has(s.invoiceId));
  return out as Db;
}
