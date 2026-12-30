/**
 * Tables → the app's `Db` (docs/backend 08 §8.4). With the books in the app's own shape, the server
 * runs the app's exact calculations (src/shared/domain/calc) for insights, notifications, the
 * dashboard, the chart of accounts and the backup – so the numbers can never drift from the app.
 *
 * Ids follow the app:
 *   - records people talk about by number use that number as their id: final bills (SB-1042),
 *     FO-12, IMP-007 / EXP-003, DL-58 / CL-3, RT-9, TR-1004, estimates and dealer quotes;
 *   - everything else keeps its uuid;
 *   - every reference to a numbered record is translated the same way (refs below).
 * `ts` (order within a day) is createdAt in milliseconds.
 */
/* oxlint-disable typescript/no-explicit-any -- raw JSON rows from books-sql.ts, mapped field by field */
import type {
  Db, Delivery, Employee, Expense, FactoryOrder, Invoice, Parcel, Product, Purchase, SalesQuote, SalesReturn, Shipment, StepKey,
  StepState, Trip, TransportCostKind,
} from '../../shared/domain/types.js';
import { defaultTrade } from '../../shared/domain/tradeCatalog.js';
import type { BookRows } from './books-sql.js';
import { todayISO } from '../../common/dates.js';

type Row = Record<string, any>;

/** null → undefined, so optional fields are simply missing, as in the app's books. */
const o = <T>(v: T | null | undefined): T | undefined => (v === null ? undefined : v);
const ts = (r: Row): number => (r.createdAt ? Date.parse(r.createdAt) : 0);
const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
const onum = (v: unknown): number | undefined => (v === null || v === undefined ? undefined : Number(v));
/** DATE columns arrive as 'YYYY-MM-DD'; timestamps as ISO strings. */
const day = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 10) : '');
const oday = (v: unknown): string | undefined => (typeof v === 'string' && v ? v.slice(0, 10) : undefined);
/** A moment (timestamptz) → the business day it fell on in Asia/Dhaka. */
const tday = (v: unknown): string | undefined => (typeof v === 'string' && v ? todayISO(new Date(v)) : undefined);
const iso = (v: unknown): string => (typeof v === 'string' ? new Date(v).toISOString() : '');
const byTs = <T extends { date?: string; ts?: number }>(a: T, b: T) => (a.date ?? '').localeCompare(b.date ?? '') || (a.ts ?? 0) - (b.ts ?? 0);

function groupBy(rows: Row[], key: string): Map<string, Row[]> {
  const m = new Map<string, Row[]>();
  for (const r of rows) {
    const k = r[key] as string;
    const list = m.get(k);
    if (list) list.push(r);
    else m.set(k, [r]);
  }
  return m;
}

/** Drop undefined keys so JSON and deep comparisons match the app's books. */
function clean<T extends object>(x: T): T {
  for (const k of Object.keys(x) as (keyof T)[]) if (x[k] === undefined) delete x[k];
  return x;
}

const PARTY = ['altPhone', 'email', 'website', 'area', 'city', 'district', 'country', 'postCode', 'tradeLicense', 'taxNo', 'bank', 'note'] as const;
const party = (r: Row) => Object.fromEntries(PARTY.map((k) => [k, o(r[k])]).filter(([, v]) => v !== undefined));

/** Builds the app's books from the rows of every table. Pure: same rows, same books. */
export function toDb(t: BookRows): Db {
  const c: Row = t.Company[0] ?? {};

  // ---------------------------------------------------------------- numbered records: uuid → the app's id
  const ref = new Map<string, string>();
  for (const r of t.Invoice) ref.set(r.id, r.status === 'final' && r.no ? r.no : r.id);
  for (const tbl of ['FactoryOrder', 'Shipment', 'Delivery', 'SalesReturn', 'Trip', 'FactoryEstimate', 'SalesQuote'] as const) {
    for (const r of t[tbl]) ref.set(r.id as string, (r.no as string) || (r.id as string));
  }
  const id = (uuid: unknown): string => (typeof uuid === 'string' ? (ref.get(uuid) ?? uuid) : '');
  const oid = (uuid: unknown): string | undefined => (typeof uuid === 'string' && uuid ? id(uuid) : undefined);

  // ---------------------------------------------------------------- children grouped once
  const recipe = groupBy(t.RecipeLine, 'productId');
  const prodSuppliers = groupBy(t.ProductSupplier, 'productId');
  const prodMaterials = groupBy(t.ProductionMaterial, 'productionId');
  const estMaterials = groupBy(t.EstimateMaterial, 'estimateId');
  const orderOf = new Map(t.FactoryOrder.filter((r) => r.estimateId).map((r) => [r.estimateId as string, r.id as string]));
  const [oMat, oRec, oBill, oPay, oAmd, oSet] = ['OrderMaterial', 'FactoryReceipt', 'FactoryBill', 'FactoryPayment', 'OrderAmendment', 'MaterialSettlement'].map((k) =>
    groupBy(t[k], 'orderId'),
  );
  const steps = groupBy(t.ShipmentStep, 'shipmentId');
  const costs = groupBy(t.ShipmentCost, 'shipmentId');
  const customs = new Map(t.CustomsInfo.map((r) => [r.shipmentId as string, r]));
  const qLines = groupBy(t.QuoteLine, 'quoteId');
  const iLines = groupBy(t.InvoiceLine, 'invoiceId');
  const iTaxes = groupBy(t.InvoiceTax, 'invoiceId');
  const iCosts = groupBy(t.InvoiceOfficeCost, 'invoiceId');
  const userName = new Map(t.User.map((u) => [u.id as string, u.name as string]));
  const subLines = groupBy(t.SubInvoiceLine ?? [], 'subInvoiceId');
  const dLines = groupBy(t.DeliveryLine, 'deliveryId');
  const rLines = groupBy(t.ReturnLine, 'returnId');
  const papers = groupBy(t.VehiclePaper, 'vehicleId');
  const jobs = groupBy(t.JobEvent, 'employeeId');
  const pLines = groupBy(t.PayrollLine, 'runId');
  const deps = groupBy(t.AssetDepreciation, 'assetId');
  const pEvents = groupBy(t.ParcelEvent, 'parcelId');
  const replies = groupBy(t.ReportReply, 'reportId');
  // the app keeps "who usually makes / where we import from" on the product; here they come from the records
  const factoriesOf = new Map<string, Set<string>>();
  for (const r of t.FactoryOrder) (factoriesOf.get(r.productId) ?? factoriesOf.set(r.productId, new Set()).get(r.productId)!).add(r.factoryId);
  const importsOf = new Map<string, Set<string>>();
  for (const r of t.Shipment) if (r.direction === 'import' && r.productId) (importsOf.get(r.productId) ?? importsOf.set(r.productId, new Set()).get(r.productId)!).add(r.party);

  const lines = (rows: Row[] | undefined) =>
    (rows ?? []).sort((a, b) => num(a.position) - num(b.position)).map((l) =>
      clean({
        productId: l.productId, qty: num(l.qty), price: num(l.price),
        // docs 14: discount only when > 0; free lines, the return a replacement makes good, the day a later replacement was given
        discount: num(l.discount) > 0 ? num(l.discount) : undefined, free: o(l.free), returnId: oid(l.returnId), date: oday(l.givenOn),
        name: o(l.name), unit: o(l.unit), cost: onum(l.cost),
      }),
    );

  const seq = Object.fromEntries(t.Counter.map((r) => [r.key, num(r.next)]));

  const products: Product[] = t.Product.map((r) =>
    clean({
      id: r.id, name: r.name, code: r.code, categoryId: r.categoryId ?? '', kind: r.kind, unit: r.unit, pack: r.pack,
      cost: num(r.cost), price: num(r.price), stock: num(r.stock), lowAt: num(r.lowAt),
      sources: r.sources ?? [],
      supplierIds: (prodSuppliers.get(r.id) ?? []).map((x) => x.supplierId as string),
      factoryIds: [...(factoriesOf.get(r.id) ?? [])],
      importFrom: [...(importsOf.get(r.id) ?? [])],
      recipe: (recipe.get(r.id) ?? []).map((x) => ({ productId: x.materialId as string, qty: num(x.qty) })),
      archived: r.archived || undefined, barcode: o(r.barcode), perCarton: onum(r.perCarton), custom: r.custom ?? {},
    }),
  );

  const factoryOrders: FactoryOrder[] = t.FactoryOrder.map((r) =>
    clean({
      id: id(r.id), uuid: r.id, ts: ts(r), factoryId: r.factoryId, type: r.type === 'material_supplied' ? (1 as const) : (2 as const),
      productId: r.productId, qty: num(r.qty), rate: num(r.rate), placed: day(r.placed), expected: day(r.expected),
      materials: (oMat.get(r.id) ?? []).map((m) => ({ productId: m.productId as string, given: num(m.given) })),
      estimateId: oid(r.estimateId),
      amendments: (oAmd.get(r.id) ?? []).map((a) => ({ id: a.id, date: day(a.date), ts: ts(a), fromQty: num(a.fromQty), toQty: num(a.toQty), fromRate: num(a.fromRate), toRate: num(a.toRate), reason: a.reason })).sort(byTs),
      settlements: (oSet.get(r.id) ?? []).map((s) => ({ id: s.id, date: day(s.date), ts: ts(s), productId: s.productId, qty: num(s.qty), kind: s.kind, note: s.note })).sort(byTs),
      custom: r.custom ?? {},
      receipts: (oRec.get(r.id) ?? [])
        .map((x) => clean({ id: x.id, date: day(x.date), ts: ts(x), challan: x.challan, qty: num(x.qty), damaged: num(x.damaged), note: x.note, freight: onum(x.freight), freightInCost: o(x.freightInCost), siteId: o(x.siteId), by: o(x.by) }))
        .sort(byTs),
      bills: (oBill.get(r.id) ?? []).map((b) => ({ id: b.id, date: day(b.date), ts: ts(b), billNo: b.billNo, amount: num(b.amount), receiptId: b.receiptId ?? '' })).sort(byTs),
      payments: (oPay.get(r.id) ?? []).map((p) => clean({ id: p.id, date: day(p.date), ts: ts(p), amount: num(p.amount), method: p.method, note: p.note, attachments: o(p.attachments) })).sort(byTs),
    }),
  );

  const purchases: Purchase[] = t.Purchase.map((r) =>
    clean({
      id: r.id, date: day(r.date), ts: ts(r), billNo: r.billNo, supplierId: r.supplierId, productId: r.productId, qty: num(r.qty), rate: num(r.rate),
      terms: r.terms, tax: onum(r.tax), siteId: o(r.siteId), pending: r.pending || undefined, expected: oday(r.expected), by: o(r.enteredBy),
      recv: r.recvDate ? clean({ date: day(r.recvDate), by: r.recvBy ?? '', short: onum(r.recvShort), note: o(r.recvNote) }) : undefined,
    }),
  );

  const imports: Shipment[] = t.Shipment.map((r) => {
    const cu = customs.get(r.id);
    // older rows may hold only some terms: complete them with the app's defaults, as the app does
    const trade = r.trade ? { ...defaultTrade(r.direction), ...r.trade, sourceImportId: oid(r.trade.sourceImportId), events: r.trade.events ?? [] } : undefined;
    return clean({
      id: id(r.id), uuid: r.id, ts: ts(r), direction: r.direction, supplier: r.party, country: r.country, productId: r.productId ?? '', productName: r.productName,
      qty: num(r.qty), unit: r.unit, lcNo: r.lcNo, bank: r.bank, usd: num(r.usd), rate: num(r.rate),
      costs: (costs.get(r.id) ?? [])
        .map((x) => clean({ id: x.id, date: day(x.date), ts: ts(x), type: x.type, amount: num(x.amount), method: x.method, group: o(x.group), recoverable: x.recoverable || undefined, note: o(x.note), refundedOn: oday(x.refundedOn) }))
        .sort(byTs),
      steps: Object.fromEntries(
        (steps.get(r.id) ?? []).map((s) => [s.key as StepKey, clean({ date: oday(s.date), expected: oday(s.expected), note: o(s.note), by: o(s.by) }) as StepState]),
      ),
      customs: cu
        ? clean({
            hsCode: cu.hsCode || undefined, port: cu.port || undefined, cnf: cu.cnf || undefined, boeNo: cu.boeNo || undefined, boeDate: oday(cu.boeDate),
            container: cu.container || undefined, av: num(cu.av), rates: cu.rates ?? {}, freeUntil: oday(cu.freeUntil), demurragePerDay: onum(cu.demurragePerDay),
            stages: cu.stages ?? {}, stageNotes: cu.stageNotes ?? {}, docs: cu.docs ?? {},
          })
        : undefined,
      unitCost: onum(r.unitCost), siteId: o(r.siteId), custom: r.custom ?? {}, trade: trade && clean(trade),
    });
  });

  const invoices: Invoice[] = t.Invoice.map((r) =>
    clean({
      id: id(r.id), uuid: r.id, date: day(r.date), ts: ts(r), status: r.status, invoiceNo: o(r.requestedNo), dealerId: r.dealerId, soldBy: r.soldById ?? '', terms: r.terms,
      lines: lines(iLines.get(r.id)), discount: num(r.discount), received: num(r.received), method: r.method,
      warehouseId: r.requiresWarehouse ? r.warehouseId : undefined, warehouseSentOn: oday(r.warehouseSentOn),
      warehouseSentById: o(r.warehouseSentById), warehouseSentByName: userName.get(r.warehouseSentById), stockOnDelivery: r.stockOnDelivery, quoteId: oid(r.quoteId), sample: r.sample || undefined,
      taxes: (iTaxes.get(r.id) ?? []).map((x) => clean({ rateId: o(x.rateId), name: x.name, kind: x.kind, rate: num(x.rate), inclusive: !!x.inclusive })),
      // office copy (docs 11): masked for people who neither see costs nor approve (books-mask.ts)
      officeCosts: iCosts.has(r.id)
        ? (iCosts.get(r.id) ?? []).sort((a, b) => num(a.sort) - num(b.sort)).map((x) => clean({ kind: x.kind, head: o(x.head), label: x.label || undefined, amount: num(x.amount), method: x.method }))
        : undefined,
      officeNote: r.officeNote || undefined,
      approval: r.submittedById || r.decidedById
        ? clean({
            submittedBy: o(r.submittedById), submittedByName: r.submittedById ? userName.get(r.submittedById) : undefined, submittedOn: tday(r.submittedAt),
            decidedBy: o(r.decidedById), decidedByName: r.decidedById ? userName.get(r.decidedById) : undefined, decidedOn: tday(r.decidedAt),
            note: r.decisionNote || undefined,
          })
        : undefined,
    }),
  );

  const deliveries: Delivery[] = t.Delivery.map((r) =>
    clean({
      id: id(r.id), uuid: r.id, date: day(r.date), ts: ts(r), invoiceId: id(r.invoiceId), dealerId: r.dealerId,
      lines: (dLines.get(r.id) ?? []).map((l) => ({ productId: l.productId as string, qty: num(l.qty) })),
      siteId: o(r.siteId), subInvoiceId: o(r.subInvoiceId), via: r.via, tripId: oid(r.tripId), parcelId: o(r.parcelId), receivedBy: r.receivedBy, note: r.note,
      cancelled: r.cancelled || undefined, credit: onum(r.credit), sample: r.sample || undefined,
    }),
  );

  const returns: SalesReturn[] = t.SalesReturn.map((r) =>
    clean({
      id: id(r.id), uuid: r.id, date: day(r.date), ts: ts(r), invoiceId: id(r.invoiceId), dealerId: r.dealerId,
      lines: (rLines.get(r.id) ?? []).map((l) => ({ productId: l.productId as string, qty: num(l.qty), price: num(l.price) })),
      condition: r.condition, credit: num(r.credit), reason: r.reason, note: r.note, sample: r.sample || undefined,
    }),
  );

  const quotes: SalesQuote[] = t.SalesQuote.map((r) => {
    const inv = t.Invoice.find((i) => i.quoteId === r.id);
    return clean({
      id: id(r.id), uuid: r.id, date: day(r.date), ts: ts(r), dealerId: r.dealerId, soldBy: r.soldById ?? '', terms: r.terms, lines: lines(qLines.get(r.id)),
      discount: num(r.discount), validUntil: oday(r.validUntil) ?? '', note: r.note, status: r.status, sentOn: oday(r.sentOn),
      answeredOn: oday(r.answeredOn), answer: o(r.answer), invoiceId: inv ? id(inv.id) : undefined,
    });
  });

  const expenses: Expense[] = t.Expense.map((r) =>
    clean({
      id: r.id, date: day(r.date), ts: ts(r), head: r.head, details: r.details, amount: num(r.amount), method: r.method, attachments: o(r.attachments), invoiceId: oid(r.invoiceId),
      transport: r.transportKind
        ? clean({ kind: r.transportKind as TransportCostKind, vehicleId: o(r.vehicleId), tripId: oid(r.tripId), transporter: o(r.transporter), orderId: oid(r.factoryOrderId), odometer: onum(r.odometer) })
        : undefined,
    }),
  );

  const trips: Trip[] = t.Trip.map((r) =>
    clean({
      id: id(r.id), uuid: r.id, date: day(r.date), ts: ts(r), purpose: r.purpose, status: r.status, vehicleId: r.vehicleId ?? '',
      hire:
        r.hireTransporter || r.hireVehicleNo || r.hireFare
          ? { transporter: r.hireTransporter ?? '', vehicleNo: r.hireVehicleNo ?? '', driver: r.hireDriver ?? '', phone: r.hirePhone ?? '', fare: num(r.hireFare) }
          : undefined,
      from: r.from, to: r.to, dealerId: r.dealerId ?? '', invoiceId: r.invoiceId ? id(r.invoiceId) : '', orderId: r.factoryOrderId ? id(r.factoryOrderId) : '',
      shipmentId: r.shipmentId ? id(r.shipmentId) : '', load: r.load, kmStart: onum(r.kmStart), kmEnd: onum(r.kmEnd), doneOn: oday(r.doneOn),
      receivedBy: o(r.receivedBy), deliveryNote: o(r.deliveryNote), note: r.note,
    }),
  );

  const employees: Employee[] = t.Employee.map((r) =>
    clean({
      id: r.id, name: r.name, phone: r.phone, role: r.jobTitle, payType: r.payType, salary: num(r.salary), rate: num(r.rate), commissionOn: r.commissionOn,
      joined: day(r.joined), salesTarget: onum(r.salesTarget), department: r.department, address: r.address, nid: r.nid, emergency: r.emergency, note: r.note,
      kind: r.kind, dailyRate: onum(r.dailyRate),
      contract: r.contractAmount !== null && r.contractAmount !== undefined ? { amount: num(r.contractAmount), start: day(r.contractStart), end: day(r.contractEnd), work: r.contractWork ?? '' } : undefined,
      status: r.active ? ('active' as const) : ('left' as const), leftOn: oday(r.leftOn), extra: r.extra ?? [], custom: r.custom ?? {},
      history: (jobs.get(r.id) ?? []).map((j) => ({ id: j.id, date: day(j.date), kind: j.kind, text: j.text })).sort((a, b) => a.date.localeCompare(b.date)),
      placeId: o(r.placeId), managerId: o(r.managerId),
    }),
  );

  const parcels: Parcel[] = t.Parcel.map((r) =>
    clean({
      id: r.id, date: day(r.date), ts: ts(r), invoiceId: r.invoiceId ? id(r.invoiceId) : '', dealerId: r.dealerId ?? '', provider: r.provider,
      consignmentId: r.consignmentId, trackingCode: r.trackingCode, trackingUrl: r.trackingUrl, status: r.status, cod: num(r.cod),
      recipientName: r.recipientName, phone: r.phone, address: r.address, note: r.note,
      history: (pEvents.get(r.id) ?? []).sort((a, b) => ts(a) - ts(b)).map((e) => ({ date: day(e.date), status: e.status as string })),
      weight: onum(r.weight), areaName: o(r.areaName), charge: onum(r.charge), reference: o(r.reference), test: r.test || undefined,
    }),
  );

  const isSystem = (key: string) => key === 'superadmin' || key === 'admin';

  return {
    v: 1,
    seq: { si: seq.si, id: 0, ts: 0, fo: seq.fo ?? 1, inv: seq.inv ?? 1, imp: seq.imp ?? 1, exp: seq.exp ?? 1, pb: seq.pb ?? 1, trip: seq.trip, est: seq.est, qt: seq.qt, fa: seq.fa, pd: seq.pd },
    company: clean({
      name: c.name ?? '', tagline: c.tagline ?? '', phone: c.phone ?? '', address: c.address ?? '', invoicePrefix: c.invoicePrefix ?? '', invoiceNote: c.invoiceNote ?? '',
      logo: c.logoUrl ?? '', salesTarget: onum(c.salesTarget), courier: o(c.courierSettings), messaging: o(c.messagingSettings), tax: o(c.taxSettings),
    }),
    users: t.User.filter((r) => r.status !== 'on_hold').map((r) => ({ id: r.id, name: r.name, email: r.email ?? '', roleId: r.roleId, employeeId: r.employeeId ?? '' })),
    roles: t.Role.map((r) => clean({ id: r.id, name: r.name, system: isSystem(r.key) || undefined, perms: r.perms ?? {}, see: o(r.see) })),
    businessTypes: c.businessTypes ?? ['general'],
    fieldDefs: [...t.FieldDef].sort((a, b) => num(a.position) - num(b.position)).map((r) => ({ id: r.id, entity: r.entity, label: r.label, type: r.type, options: r.options ?? [] })),
    openingCash: num(c.openingCash),
    openingAccounts: c.openingAccounts ?? {},
    categories: t.Category.map((r) => ({ id: r.id, name: r.name, parentId: r.parentId ?? null })),
    products,
    adjustments: t.StockAdjustment.map((r) => ({ id: r.id, date: day(r.date), ts: ts(r), productId: r.productId, qty: num(r.qty), reason: r.reason, note: r.note })),
    productions: t.Production.map((r) => ({
      id: r.id, date: day(r.date), ts: ts(r), productId: r.productId, qty: num(r.qty), extraCost: num(r.extraCost), note: r.note,
      materials: (prodMaterials.get(r.id) ?? []).map((m) => ({ productId: m.productId as string, given: num(m.qty) })),
    })),
    factories: t.Factory.map((r) => clean({ id: r.id, name: r.name, contact: r.contact, phone: r.phone, address: r.address, makes: r.makes, archived: r.archived || undefined, ...party(r) })),
    estimates: t.FactoryEstimate.map((r) =>
      clean({
        id: id(r.id), uuid: r.id, date: day(r.date), ts: ts(r), factoryId: r.factoryId, type: r.type === 'material_supplied' ? (1 as const) : (2 as const), productId: r.productId,
        qty: num(r.qty), rate: num(r.rate), wanted: oday(r.wanted) ?? '', validUntil: oday(r.validUntil) ?? '',
        materials: (estMaterials.get(r.id) ?? []).map((m) => ({ productId: m.productId as string, given: num(m.qty) })),
        note: r.note, status: r.status, sentOn: oday(r.sentOn), answeredOn: oday(r.answeredOn), answer: o(r.answer), orderId: oid(orderOf.get(r.id)),
      }),
    ),
    factoryOrders,
    suppliers: t.Supplier.map((r) => clean({ id: r.id, name: r.name, contact: r.contact, phone: r.phone, address: r.address, goods: r.goods, terms: r.terms, days: num(r.days), opening: num(r.opening), custom: r.custom ?? {}, ...party(r) })),
    purchases,
    supplierPayments: t.SupplierPayment.map((r) => clean({ id: r.id, date: day(r.date), ts: ts(r), supplierId: r.supplierId, purchaseId: r.purchaseId ?? '', amount: num(r.amount), method: r.method, note: r.note, attachments: o(r.attachments) })),
    warehouses: t.WarehouseSite.map((r) => clean({ id: r.id, code: o(r.code), name: r.name, address: r.address, area: r.area, city: r.city, manager: r.manager, phone: r.phone, capacity: r.capacity, note: r.note, main: r.main || undefined })),
    stockTransfers: t.StockTransfer.map((r) => ({ id: r.id, ts: 0, date: day(r.date), from: r.fromId, to: r.toId, lines: r.lines ?? [], note: r.note, by: r.by })),
    imports,
    dealers: t.Dealer.map((r) => clean({ id: r.id, name: r.name, owner: r.owner, phone: r.phone, area: r.area, address: r.address, opening: num(r.opening), terms: r.terms, limit: num(r.creditLimit), days: num(r.days), salesId: r.salesId ?? '', courier: r.courier || undefined, sample: r.sample || undefined, custom: r.custom ?? {} })),
    invoices,
    subInvoices: (t.SubInvoice ?? []).filter(r => !r.cancelledAt && r.companyId === 1).map(r => clean({
      id: r.id, invoiceId: id(r.invoiceId), date: day(r.date), status: r.status, decidedBy: o(r.decidedById), createdBy: o(r.createdBy), createdByName: userName.get(r.createdBy),
      decidedByName: userName.get(r.decidedById), decidedOn: tday(r.decidedAt), decisionNote: r.decisionNote || undefined,
      lines: (subLines.get(r.id) ?? []).map(l => ({ productId: l.productId, qty: num(l.qty) })),
    })),
    deliveries,
    returns,
    quotes,
    collections: t.Collection.map((r) => clean({ transactionRef: o(r.transactionRef), id: r.id, date: day(r.date), ts: ts(r), dealerId: r.dealerId, invoiceId: r.invoiceId ? id(r.invoiceId) : '', amount: num(r.amount), method: r.method, collectedBy: r.collectedById ?? '', attachments: o(r.attachments) })),
    messages: t.MessageLog.map((r) => clean({ id: r.id, date: day(r.date), ts: ts(r), kind: r.kind, channel: r.channel, to: r.to, dealerId: r.dealerId ?? '', text: r.text, status: r.status, error: o(r.error), ref: o(r.ref), name: o(r.name), test: r.test || undefined })),
    expenses,
    vehicles: t.Vehicle.map((r) =>
      clean({
        id: r.id, name: r.name, regNo: r.regNo, type: r.type, capacity: r.capacity, ownership: r.ownership, owner: r.owner, monthlyRent: num(r.monthlyRent),
        driverId: r.driverId ?? '', driverName: r.driverName, driverPhone: r.driverPhone, phone: o(r.phone) || undefined, serviceKm: onum(r.serviceKm), serviceDays: onum(r.serviceDays),
        papers: Object.fromEntries((papers.get(r.id) ?? []).map((p) => [p.key, day(p.expiresOn)])), note: r.note, archived: r.archived || undefined,
      }),
    ),
    trips,
    advances: t.Advance.map((r) => clean({ id: r.id, date: day(r.date), ts: ts(r), employeeId: r.employeeId, amount: num(r.amount), method: r.method, attachments: o(r.attachments) })),
    employees,
    payroll: t.PayrollRun.map((r) => ({ id: r.id, date: day(r.date), ts: ts(r), month: r.month, method: r.method, lines: (pLines.get(r.id) ?? []).map((l) => ({ employeeId: l.employeeId as string, kind: l.kind, amount: num(l.amount) })) })),
    assets: t.FixedAsset.map((r) =>
      clean({
        id: r.id, date: day(r.date), ts: ts(r), name: r.name, category: r.category, location: r.location, vendor: r.vendor, cost: num(r.cost), salvage: num(r.salvage),
        method: r.method, lifeMonths: num(r.lifeMonths), rate: num(r.rate), paidFrom: r.paidFrom, note: r.note, status: r.status, disposedOn: oday(r.disposedOn),
        disposalAmount: onum(r.disposalAmount), disposalMethod: o(r.disposalMethod), disposalNote: o(r.disposalNote),
        depreciation: (deps.get(r.id) ?? []).map((x) => ({ id: x.id, month: x.month, date: day(x.date), amount: num(x.amount) })).sort((a, b) => a.month.localeCompare(b.month)),
      }),
    ),
    investors: t.Investor.map((r) => ({ id: r.id, name: r.name, phone: r.phone, address: r.address, note: r.note, joined: day(r.joined), status: r.status })),
    investorTxns: t.InvestorTxn.map((r) => clean({ id: r.id, date: day(r.date), ts: ts(r), investorId: r.investorId, kind: r.kind, amount: num(r.amount), method: r.method, note: r.note, distributionId: o(r.distributionId), attachments: o(r.attachments) })),
    distributions: t.ProfitDistribution.map((r) => ({ id: r.id, date: day(r.date), ts: ts(r), amount: num(r.amount), period: r.period, note: r.note })),
    transfers: t.AccountTransfer.map((r) => clean({ id: r.id, date: day(r.date), ts: ts(r), from: r.from, to: r.to, amount: num(r.amount), note: r.note, attachments: o(r.attachments) })),
    attendance: t.WorkDay.map((r) =>
      clean({
        id: r.id, date: day(r.date), employeeId: r.employeeId, status: r.status, hours: onum(r.hours), work: r.work, output: onum(r.output), note: o(r.note), leaveId: o(r.leaveId),
        inAt: o(r.inAt), outAt: o(r.outAt), source: o(r.source), lat: onum(r.lat), lng: onum(r.lng), distance: onum(r.distance), editedBy: o(r.editedBy), editedAt: r.editedAt ? iso(r.editedAt) : undefined,
      }),
    ),
    leaveRequests: t.LeaveRequest.map((r) =>
      clean({ id: r.id, uuid: r.id, number: r.number, employeeId: r.employeeId, kind: r.kind, from: day(r.fromDate), to: day(r.toDate), half: r.half || undefined, reason: r.reason, status: r.status, askedAt: iso(r.askedAt), askedBy: r.askedBy, decidedBy: o(r.decidedBy), decidedAt: r.decidedAt ? iso(r.decidedAt) : undefined, answer: o(r.answer) }),
    ),
    workReports: t.WorkReport.map((r) =>
      clean({
        id: r.id, uuid: r.id, number: r.number, employeeId: r.employeeId, kind: r.kind, from: day(r.fromDate), to: day(r.toDate), title: r.title, body: r.body, attachments: r.attachments ?? [], status: r.status,
        submittedAt: iso(r.submittedAt), version: num(r.version), reviewedBy: o(r.reviewedBy), reviewedAt: r.reviewedAt ? iso(r.reviewedAt) : undefined,
        replies: (replies.get(r.id) ?? []).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).map((x) => clean({ id: x.id, at: iso(x.at), by: x.by, byEmployee: o(x.byEmployee), text: x.text, attachments: o(x.attachments), status: o(x.status) })),
      }),
    ),
    workplaces: t.WorkPlace.map((r) =>
      clean({
        id: r.id, name: r.name, kind: r.kind, region: r.region, area: r.area, address: r.address, headId: o(r.headId), headName: o(r.headName), phone: r.phone, hours: r.hours, note: r.note,
        siteId: o(r.siteId), lat: onum(r.lat), lng: onum(r.lng), radius: onum(r.radius), startTime: o(r.startTime), graceMin: onum(r.graceMin), archived: r.archived || undefined,
      }),
    ),
    staffTransfers: t.StaffTransfer.map((r) =>
      clean({ id: r.id, uuid: r.id, number: r.number, employeeId: r.employeeId, from: r.fromId ?? '', to: r.toId, date: day(r.date), orderNo: r.orderNo, reason: r.reason, newRole: o(r.newRole), allowance: onum(r.allowance), note: r.note, by: r.by, at: iso(r.at), cancelled: r.cancelled || undefined }),
    ),
    leaveQuota: c.leaveQuota ?? {},
    taxRates: t.TaxRate.map((r) => ({ id: r.id, name: r.name, kind: r.kind, rate: num(r.rate), appliesTo: r.appliesTo, active: r.active, note: r.note })),
    taxPayments: t.TaxPayment.map((r) => clean({ id: r.id, date: day(r.date), ts: ts(r), kind: r.kind, period: r.period, amount: num(r.amount), method: r.method, ref: r.ref, note: r.note, attachments: o(r.attachments) })),
    changeNotes: t.ChangeNote.map((r) => clean({ id: r.id, date: day(r.date), ts: ts(r), area: r.area, subject: r.subject, from: o(r.from), to: o(r.to), note: r.note, by: r.by, effective: oday(r.effective) })),
    accountHeads: t.AccountHead.map((r) => clean({ id: r.id, code: r.code, name: r.name, group: r.group, note: r.note, archived: r.archived || undefined, salesCost: r.salesCost || undefined })),
    expenseAccounts: t.ExpenseAccount.map((r) => clean({ id: r.id, name: r.name, head: r.head, party: r.party, phone: r.phone, frequency: r.frequency, amount: num(r.amount), start: day(r.start), end: oday(r.end), note: r.note, active: r.active })),
    expenseEntries: t.ExpenseEntry.map((r) => clean({ id: r.id, date: day(r.date), ts: ts(r), accountId: r.accountId, kind: r.kind, period: o(r.period), amount: num(r.amount), method: r.method, note: r.note, attachments: o(r.attachments) })),
    parcels,
  } as Db;
}
