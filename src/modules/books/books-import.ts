/**
 * The app's books (`Db`, a backup file) → table rows. The exact reverse of books-projection.ts, so
 * export → restore → export gives the same books (docs/backend 08 §8.2).
 *
 * Pure: no database. books-restore.service.ts writes the rows (one INSERT per table, in foreign-key
 * order) and checks the result against the backup before it commits.
 *
 * Ids:
 *   - uuids are kept, so restoring our own export changes no id;
 *   - numbered records use their `uuid` when the backup has one (our export), else a new uuid,
 *     and the number goes to `no`;
 *   - any other id (backups made by the browser-only app) gets a new uuid. One map serves every
 *     reference, so a bill's dealer, a delivery's bill and a line's product all follow.
 */
/* oxlint-disable typescript/no-explicit-any -- rows are plain JSON for jsonb_populate_recordset */
import { randomUUID } from 'node:crypto';
import { siteStock } from '../../shared/domain/calc/warehouse.js';
import { invTaxLines, invTotal } from '../../shared/domain/calc/dealers.js';
import type { Db } from '../../shared/domain/types.js';

type Row = Record<string, any>;
export type ImportRows = Record<string, Row[]>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const nz = <T>(v: T | undefined | null | ''): T | null => (v === undefined || v === null || v === '' ? null : v);
const at = (ts: number | undefined): string | undefined => (ts && ts > 0 ? new Date(ts).toISOString() : undefined);
const PARTY = ['altPhone', 'email', 'website', 'area', 'city', 'district', 'country', 'postCode', 'tradeLicense', 'taxNo', 'bank', 'note'] as const;

/** A backup's ids → uuids; the same input always gives the same uuid within one import. */
export class IdMap {
  private readonly map = new Map<string, string>();
  /** Numbered records: remember number → its uuid (kept from our export, or new). */
  numbered(no: string, uuid?: string): string {
    const u = uuid && UUID.test(uuid) ? uuid : (this.map.get(no) ?? randomUUID());
    this.map.set(no, u);
    return u;
  }
  /** Any id or reference → uuid ('' and missing → null). */
  ref(x: unknown): string | null {
    if (typeof x !== 'string' || !x) return null;
    if (UUID.test(x)) return x;
    let u = this.map.get(x);
    if (!u) this.map.set(x, (u = randomUUID()));
    return u;
  }
  /** Like ref, for required ids. */
  id(x: unknown): string {
    return this.ref(x) ?? randomUUID();
  }
}

/** Fill in arrays missing from older books, as the app does when it loads them. */
export function completeDb(db: Db): Db {
  const lists = [
    'adjustments', 'productions', 'vehicles', 'trips', 'estimates', 'parcels', 'deliveries', 'returns', 'quotes', 'messages', 'assets', 'investors',
    'investorTxns', 'distributions', 'transfers', 'warehouses', 'attendance', 'leaveRequests', 'workReports', 'workplaces', 'staffTransfers',
    'stockTransfers', 'taxRates', 'taxPayments', 'changeNotes', 'accountHeads', 'expenseAccounts', 'expenseEntries',
  ] as const;
  const out = { ...db } as Record<string, unknown>;
  for (const k of lists) if (!Array.isArray(out[k])) out[k] = [];
  return out as unknown as Db;
}

export function fromDb(input: Db): { rows: ImportRows; counters: Record<string, number>; company: Row } {
  const db = completeDb(input);
  const ids = new IdMap();
  const rows: ImportRows = {};
  const put = (table: string, r: Row) => (rows[table] ??= []).push(r);

  // numbered records first, so every reference to SB-1042 / FO-12 / IMP-007 finds the same uuid
  const finalInv = (i: Db['invoices'][number]) => i.status === 'final';
  for (const i of db.invoices) if (finalInv(i)) ids.numbered(i.id, (i as Row).uuid);
  for (const k of ['factoryOrders', 'imports', 'deliveries', 'returns', 'trips', 'estimates', 'quotes'] as const) {
    for (const r of (db[k] ?? []) as Row[]) ids.numbered(r.id, r.uuid);
  }
  for (const k of ['leaveRequests', 'workReports', 'staffTransfers'] as const) for (const r of (db[k] ?? []) as Row[]) if (r.uuid) ids.numbered(r.id, r.uuid);

  // ---------------------------------------------------------------- master data
  for (const c of db.categories) put('Category', { id: ids.id(c.id), name: c.name, parentId: ids.ref(c.parentId), legacyId: UUID.test(c.id) ? null : c.id });
  for (const f of db.fieldDefs ?? []) put('FieldDef', { id: ids.id(f.id), entity: f.entity, label: f.label, type: f.type, options: f.options ?? [] });
  const balances = siteStock(db);
  for (const p of db.products) {
    const id = ids.id(p.id);
    put('Product', {
      id, code: p.code ?? '', name: p.name, categoryId: ids.ref(p.categoryId), kind: p.kind ?? 'finished', unit: p.unit, pack: p.pack ?? '', cost: p.cost ?? 0,
      price: p.price ?? 0, stock: p.stock ?? 0, lowAt: p.lowAt ?? 0, sources: p.sources ?? [], archived: !!p.archived, barcode: nz(p.barcode), perCarton: nz(p.perCarton),
      custom: p.custom ?? {}, legacyId: UUID.test(p.id) ? null : p.id,
    });
    for (const s of new Set(p.supplierIds ?? [])) put('ProductSupplier', { productId: id, supplierId: ids.id(s) });
    for (const r of p.recipe ?? []) put('RecipeLine', { id: randomUUID(), productId: id, materialId: ids.id(r.productId), qty: r.qty });
    // the stock ledger starts from today's stock (08 §8.2 step 7): history stays readable from the documents
    const bySite = balances.qty.get(p.id) ?? { '': p.stock ?? 0 };
    for (const [site, qty] of Object.entries(bySite)) {
      if (!qty && site !== balances.mainId) continue;
      put('StockMove', { id: randomUUID(), productId: id, siteId: site === balances.mainId ? null : ids.ref(site),
        date: new Date().toISOString().slice(0, 10), qty, kind: 'opening', refType: 'restore', refId: id, refNo: 'Restored' });
    }
  }
  for (const w of db.warehouses ?? []) put('WarehouseSite', { id: ids.id(w.id), code: nz(w.code), name: w.name, address: w.address ?? '', area: w.area ?? '', city: w.city ?? '', manager: w.manager ?? '', phone: w.phone ?? '', capacity: w.capacity ?? '', note: w.note ?? '', main: !!w.main });
  for (const e of db.employees) {
    const id = ids.id(e.id);
    put('Employee', {
      id, name: e.name, phone: e.phone ?? '', jobTitle: e.role ?? '', payType: e.payType, salary: e.salary ?? 0, rate: e.rate ?? 0, commissionOn: e.commissionOn ?? 'sales',
      joined: e.joined, salesTarget: nz(e.salesTarget), kind: e.kind ?? 'staff', department: e.department ?? '', address: e.address ?? '', nid: e.nid ?? '', emergency: e.emergency ?? '',
      note: e.note ?? '', dailyRate: nz(e.dailyRate), contractAmount: e.contract?.amount ?? null, contractStart: nz(e.contract?.start), contractEnd: nz(e.contract?.end),
      contractWork: e.contract ? (e.contract.work ?? '') : null, active: e.status !== 'left', leftOn: nz(e.leftOn), extra: e.extra ?? [], custom: e.custom ?? {},
      placeId: ids.ref(e.placeId), managerId: ids.ref(e.managerId), legacyId: UUID.test(e.id) ? null : e.id,
    });
    for (const j of e.history ?? []) put('JobEvent', { id: ids.id(j.id), employeeId: id, date: j.date, kind: j.kind, text: j.text });
  }
  for (const w of db.workplaces ?? []) {
    put('WorkPlace', {
      id: ids.id(w.id), name: w.name, kind: w.kind, region: w.region ?? '', area: w.area ?? '', address: w.address ?? '', headId: ids.ref(w.headId), headName: nz(w.headName),
      phone: w.phone ?? '', hours: w.hours ?? '', note: w.note ?? '', siteId: ids.ref(w.siteId), archived: !!w.archived, graceMin: nz(w.graceMin), lat: nz(w.lat), lng: nz(w.lng),
      radius: nz(w.radius), startTime: nz(w.startTime),
    });
  }
  const party = (r: Row) => Object.fromEntries(PARTY.map((k) => [k, nz(r[k])]));
  for (const f of db.factories) put('Factory', { id: ids.id(f.id), name: f.name, contact: f.contact ?? '', phone: f.phone ?? '', address: f.address ?? '', makes: f.makes ?? '', archived: !!f.archived, ...party(f), legacyId: UUID.test(f.id) ? null : f.id });
  for (const s of db.suppliers) {
    put('Supplier', {
      id: ids.id(s.id), name: s.name, contact: s.contact ?? '', phone: s.phone ?? '', address: s.address ?? '', goods: s.goods ?? '', terms: s.terms ?? 'credit', days: s.days ?? 0,
      opening: s.opening ?? 0, custom: s.custom ?? {}, ...party(s), legacyId: UUID.test(s.id) ? null : s.id,
    });
  }
  for (const d of db.dealers) {
    put('Dealer', {
      id: ids.id(d.id), name: d.name, owner: d.owner ?? '', phone: d.phone ?? '', area: d.area ?? '', address: d.address ?? '', opening: d.opening ?? 0, terms: d.terms ?? 'credit',
      creditLimit: d.limit ?? 0, days: d.days ?? 0, salesId: ids.ref(d.salesId), courier: !!d.courier, sample: !!d.sample, custom: d.custom ?? {}, legacyId: UUID.test(d.id) ? null : d.id,
    });
  }
  for (const v of db.vehicles ?? []) {
    const id = ids.id(v.id);
    put('Vehicle', {
      id, name: v.name, regNo: v.regNo ?? '', type: v.type, capacity: v.capacity ?? '', ownership: v.ownership ?? 'own', owner: v.owner ?? '', monthlyRent: v.monthlyRent ?? 0,
      driverId: ids.ref(v.driverId), driverName: v.driverName ?? '', driverPhone: v.driverPhone ?? '', phone: v.phone ?? '', serviceKm: nz(v.serviceKm), serviceDays: nz(v.serviceDays),
      note: v.note ?? '', archived: !!v.archived, legacyId: UUID.test(v.id) ? null : v.id,
    });
    for (const [key, expiresOn] of Object.entries(v.papers ?? {})) if (expiresOn) put('VehiclePaper', { vehicleId: id, key, expiresOn });
  }
  for (const i of db.investors ?? []) put('Investor', { id: ids.id(i.id), name: i.name, phone: i.phone ?? '', address: i.address ?? '', note: i.note ?? '', joined: i.joined, status: i.status ?? 'active' });
  for (const t of db.taxRates ?? []) put('TaxRate', { id: ids.id(t.id), name: t.name, kind: t.kind, rate: t.rate, appliesTo: t.appliesTo ?? 'sales', active: t.active !== false, note: t.note ?? '' });
  for (const h of db.accountHeads ?? []) put('AccountHead', { id: ids.id(h.id), code: h.code ?? '', name: h.name, group: h.group ?? 'expense', note: h.note ?? '', archived: !!h.archived, salesCost: !!h.salesCost && (h.group ?? 'expense') === 'expense' });
  for (const a of db.expenseAccounts ?? []) {
    put('ExpenseAccount', { id: ids.id(a.id), name: a.name, head: a.head, party: a.party ?? '', phone: a.phone ?? '', frequency: a.frequency, amount: a.amount ?? 0, start: a.start, end: nz(a.end), note: a.note ?? '', active: a.active !== false });
  }

  // ---------------------------------------------------------------- stock records
  for (const a of db.adjustments ?? []) put('StockAdjustment', { id: ids.id(a.id), date: a.date, productId: ids.id(a.productId), qty: a.qty, reason: a.reason, note: a.note ?? '', createdAt: at(a.ts) });
  for (const p of db.productions ?? []) {
    const id = ids.id(p.id);
    put('Production', { id, date: p.date, productId: ids.id(p.productId), qty: p.qty, extraCost: p.extraCost ?? 0, note: p.note ?? '', createdAt: at(p.ts) });
    for (const m of p.materials ?? []) put('ProductionMaterial', { id: randomUUID(), productionId: id, productId: ids.id(m.productId), qty: m.given });
  }
  let stNo = 0;
  for (const t of db.stockTransfers ?? []) {
    put('StockTransfer', {
      id: ids.id(t.id), number: (t as Row).number ?? `ST-${++stNo}`, date: t.date, fromId: ids.id(t.from), toId: ids.id(t.to), note: t.note ?? '', by: t.by ?? '',
      lines: (t.lines ?? []).map((l) => ({ ...l, productId: ids.id(l.productId) })),
    });
  }

  // ---------------------------------------------------------------- factory
  const type = (n: unknown) => (n === 1 ? 'material_supplied' : 'direct');
  for (const e of db.estimates ?? []) {
    const id = ids.id(e.id);
    put('FactoryEstimate', {
      id, no: e.id, date: e.date, factoryId: ids.id(e.factoryId), type: type(e.type), productId: ids.id(e.productId), qty: e.qty, rate: e.rate, wanted: nz(e.wanted),
      validUntil: nz(e.validUntil), note: e.note ?? '', status: e.status, sentOn: nz(e.sentOn), answeredOn: nz(e.answeredOn), answer: nz(e.answer), createdAt: at(e.ts),
    });
    for (const m of e.materials ?? []) put('EstimateMaterial', { id: randomUUID(), estimateId: id, productId: ids.id(m.productId), qty: m.given });
  }
  for (const o of db.factoryOrders) {
    const id = ids.id(o.id);
    put('FactoryOrder', {
      id, no: o.id, factoryId: ids.id(o.factoryId), type: type(o.type), productId: ids.id(o.productId), qty: o.qty, rate: o.rate, placed: o.placed, expected: nz(o.expected),
      estimateId: ids.ref(o.estimateId), custom: o.custom ?? {}, createdAt: at(o.ts),
    });
    for (const m of o.materials ?? []) put('OrderMaterial', { id: randomUUID(), orderId: id, productId: ids.id(m.productId), given: m.given });
    for (const r of o.receipts ?? []) {
      put('FactoryReceipt', {
        id: ids.id(r.id), orderId: id, date: r.date, challan: r.challan ?? '', qty: r.qty, damaged: r.damaged ?? 0, note: r.note ?? '', freight: nz(r.freight),
        freightInCost: r.freightInCost ?? null, siteId: ids.ref(r.siteId), by: nz(r.by), createdAt: at(r.ts),
      });
    }
    for (const b of o.bills ?? []) put('FactoryBill', { id: ids.id(b.id), orderId: id, date: b.date, billNo: b.billNo ?? '', amount: b.amount, receiptId: ids.ref(b.receiptId), createdAt: at(b.ts) });
    for (const p of o.payments ?? []) put('FactoryPayment', { id: ids.id(p.id), orderId: id, date: p.date, amount: p.amount, method: p.method, note: p.note ?? '', attachments: p.attachments ?? null, createdAt: at(p.ts) });
    for (const a of o.amendments ?? []) {
      put('OrderAmendment', { id: ids.id(a.id), orderId: id, date: a.date, fromQty: a.fromQty, toQty: a.toQty, fromRate: a.fromRate, toRate: a.toRate, reason: a.reason, createdAt: at(a.ts) });
    }
    for (const s of o.settlements ?? []) put('MaterialSettlement', { id: ids.id(s.id), orderId: id, date: s.date, productId: ids.id(s.productId), qty: s.qty, kind: s.kind, note: s.note ?? '', createdAt: at(s.ts) });
  }

  // ---------------------------------------------------------------- purchasing
  for (const p of db.purchases) {
    put('Purchase', {
      id: ids.id(p.id), billNo: p.billNo ?? '', supplierId: ids.id(p.supplierId), date: p.date, productId: ids.id(p.productId), qty: p.qty, rate: p.rate, terms: p.terms ?? 'credit',
      tax: nz(p.tax), siteId: ids.ref(p.siteId), pending: !!p.pending, expected: nz(p.expected), enteredBy: nz(p.by), recvDate: nz(p.recv?.date), recvBy: nz(p.recv?.by),
      recvShort: nz(p.recv?.short), recvNote: nz(p.recv?.note), createdAt: at(p.ts),
    });
  }
  for (const p of db.supplierPayments) {
    put('SupplierPayment', { id: ids.id(p.id), supplierId: ids.id(p.supplierId), purchaseId: ids.ref(p.purchaseId), date: p.date, amount: p.amount, method: p.method, note: p.note ?? '', attachments: p.attachments ?? null, createdAt: at(p.ts) });
  }

  // ---------------------------------------------------------------- imports and exports
  for (const s of db.imports) {
    const id = ids.id(s.id);
    const trade = s.trade ? { ...s.trade, sourceImportId: s.trade.sourceImportId ? ids.ref(s.trade.sourceImportId) : undefined } : null;
    put('Shipment', {
      id, no: s.id, direction: s.direction, party: s.supplier ?? '', country: s.country ?? '', productId: ids.ref(s.productId), productName: s.productName ?? '', qty: s.qty ?? 0,
      unit: s.unit ?? '', lcNo: s.lcNo ?? '', bank: s.bank ?? '', usd: s.usd ?? 0, rate: s.rate ?? 0, unitCost: nz(s.unitCost), custom: s.custom ?? {}, trade, siteId: ids.ref(s.siteId),
      createdAt: at(s.ts),
    });
    for (const c of s.costs ?? []) {
      put('ShipmentCost', {
        id: ids.id(c.id), shipmentId: id, date: c.date, type: c.type, amount: c.amount, method: c.method, group: c.group ?? 'other', recoverable: !!c.recoverable, note: nz(c.note),
        refundedOn: nz(c.refundedOn), createdAt: at(c.ts),
      });
    }
    for (const [key, st] of Object.entries(s.steps ?? {})) if (st) put('ShipmentStep', { shipmentId: id, key, date: nz(st.date), expected: nz(st.expected), note: nz(st.note), by: nz(st.by) });
    const cu = s.customs;
    if (cu) {
      put('CustomsInfo', {
        shipmentId: id, hsCode: cu.hsCode ?? '', port: cu.port ?? '', cnf: cu.cnf ?? '', boeNo: cu.boeNo ?? '', boeDate: nz(cu.boeDate), container: cu.container ?? '', av: cu.av ?? 0,
        rates: cu.rates ?? {}, freeUntil: nz(cu.freeUntil), demurragePerDay: nz(cu.demurragePerDay), stages: cu.stages ?? {}, docs: cu.docs ?? {}, stageNotes: cu.stageNotes ?? {},
      });
    }
  }

  // ---------------------------------------------------------------- selling
  for (const q of db.quotes ?? []) {
    const id = ids.id(q.id);
    put('SalesQuote', {
      id, no: q.id, date: q.date, dealerId: ids.id(q.dealerId), soldById: ids.ref(q.soldBy), terms: q.terms ?? 'credit', discount: q.discount ?? 0, validUntil: nz(q.validUntil),
      note: q.note ?? '', status: q.status, sentOn: nz(q.sentOn), answeredOn: nz(q.answeredOn), answer: nz(q.answer), createdAt: at(q.ts),
    });
    q.lines.forEach((l, i) => put('QuoteLine', { id: randomUUID(), quoteId: id, position: i, productId: ids.id(l.productId), qty: l.qty, price: l.price, discount: l.discount ?? 0, free: l.free ?? null, returnId: l.free === 'replacement' ? ids.ref(l.returnId) : null }));
  }
  const userRef = (u: string | undefined) => (u && UUID.test(u) ? u : null);
  const quoteOf = new Map((db.quotes ?? []).filter((q) => q.invoiceId).map((q) => [q.invoiceId!, q.id]));
  for (const inv of db.invoices) {
    const id = ids.id(inv.id);
    const final = finalInv(inv);
    put('Invoice', {
      id, no: final ? inv.id : null, requestedNo: final ? null : inv.invoiceNo || null, status: inv.status, date: inv.date, dealerId: ids.id(inv.dealerId), soldById: ids.ref(inv.soldBy), terms: inv.terms ?? 'credit',
      discount: inv.discount ?? 0, received: inv.received ?? 0, method: inv.method ?? 'Cash', total: invTotal(inv), stockOnDelivery: !!inv.stockOnDelivery,
      requiresWarehouse: inv.warehouseId !== undefined, warehouseId: ids.ref(inv.warehouseId ?? undefined),
      warehouseSentOn: inv.warehouseSentOn ?? null, warehouseSentById: userRef(inv.warehouseSentById),
      quoteId: ids.ref(inv.quoteId ?? quoteOf.get(inv.id)), sample: !!inv.sample, finalizedAt: final ? (at(inv.ts) ?? null) : null, createdAt: at(inv.ts),
      officeNote: inv.officeNote ?? '', decisionNote: inv.approval?.note ?? '',
      // approvers are users, which a restore keeps as they are: only real user ids are linked
      submittedById: userRef(inv.approval?.submittedBy), submittedAt: inv.approval?.submittedOn ? `${inv.approval.submittedOn}T06:00:00.000Z` : null,
      decidedById: userRef(inv.approval?.decidedBy), decidedAt: inv.approval?.decidedOn ? `${inv.approval.decidedOn}T06:00:00.000Z` : null,
    });
    // office costs: linked to the expense posted from each, in order (same head and amount)
    const posted = final ? db.expenses.filter((e) => e.invoiceId === inv.id) : [];
    (inv.officeCosts ?? []).forEach((c, i) => {
      const k = posted.findIndex((e) => e.amount === c.amount);
      const e = k >= 0 ? posted.splice(k, 1)[0] : undefined;
      put('InvoiceOfficeCost', { id: randomUUID(), invoiceId: id, kind: c.kind, head: nz(c.head), label: c.label ?? '', amount: c.amount, method: c.method, expenseId: e ? ids.id(e.id) : null, sort: i });
    });
    inv.lines.forEach((l, i) => put('InvoiceLine', {
      id: randomUUID(), invoiceId: id, position: i, productId: ids.id(l.productId), qty: l.qty, price: l.price, discount: l.discount ?? 0, free: l.free ?? null,
      returnId: l.free === 'replacement' ? ids.ref(l.returnId) : null, givenOn: nz(l.date), name: nz(l.name), unit: nz(l.unit), cost: l.cost ?? null,
    }));
    for (const t of invTaxLines(inv)) put('InvoiceTax', { id: randomUUID(), invoiceId: id, rateId: ids.ref(t.rateId), name: t.name, kind: t.kind ?? 'vat', rate: t.rate, inclusive: !!t.inclusive, amount: t.amount });
  }
  for (const p of db.parcels ?? []) {
    const id = ids.id(p.id);
    put('Parcel', {
      id, date: p.date, invoiceId: ids.ref(p.invoiceId), dealerId: ids.ref(p.dealerId), provider: p.provider, consignmentId: p.consignmentId ?? '', trackingCode: p.trackingCode ?? '',
      trackingUrl: p.trackingUrl ?? '', status: p.status ?? 'pending', cod: p.cod ?? 0, recipientName: p.recipientName, phone: p.phone, address: p.address, note: p.note ?? '',
      weight: nz(p.weight), areaName: nz(p.areaName), charge: nz(p.charge), reference: nz(p.reference), test: !!p.test, createdAt: at(p.ts),
    });
    (p.history ?? []).forEach((e, i) => put('ParcelEvent', { id: randomUUID(), parcelId: id, date: e.date, status: e.status, createdAt: at((p.ts || Date.now()) + i + 1) }));
  }
  for (const v of db.trips ?? []) {
    put('Trip', {
      id: ids.id(v.id), no: v.id, date: v.date, purpose: v.purpose, status: v.status, vehicleId: ids.ref(v.vehicleId), hireTransporter: nz(v.hire?.transporter),
      hireVehicleNo: nz(v.hire?.vehicleNo), hireDriver: nz(v.hire?.driver), hirePhone: nz(v.hire?.phone), hireFare: v.hire ? (v.hire.fare ?? 0) : null, from: v.from ?? '', to: v.to ?? '',
      dealerId: ids.ref(v.dealerId), invoiceId: ids.ref(v.invoiceId), factoryOrderId: ids.ref(v.orderId), shipmentId: ids.ref(v.shipmentId), load: v.load ?? '', kmStart: nz(v.kmStart),
      kmEnd: nz(v.kmEnd), doneOn: nz(v.doneOn), receivedBy: nz(v.receivedBy), deliveryNote: nz(v.deliveryNote), note: v.note ?? '', createdAt: at(v.ts),
    });
  }
  const dispatched = new Set((db.deliveries ?? []).map(d => d.subInvoiceId));
  for (const child of db.subInvoices ?? []) {
    put('SubInvoice', {
      companyId: 1,
      id: child.id, invoiceId: ids.id(child.invoiceId), date: child.date,
      status: dispatched.has(child.id) ? 'approved' : child.status ?? 'pending',
      decidedAt: child.decidedOn ? child.decidedOn + 'T06:00:00.000Z' : null,
      decisionNote: child.decisionNote ?? '', decidedById: userRef(child.decidedBy),
      createdBy: child.createdBy ?? null,
    });
    for (const l of child.lines) put('SubInvoiceLine', { subInvoiceId: child.id, productId: ids.id(l.productId), qty: l.qty });
  }
  for (const d of db.deliveries ?? []) {
    const id = ids.id(d.id);
    put('Delivery', {
      id, siteId: ids.ref(d.siteId), subInvoiceId: d.subInvoiceId ?? null, no: d.id, date: d.date, invoiceId: ids.id(d.invoiceId), dealerId: ids.id(d.dealerId), via: d.via ?? 'own', tripId: ids.ref(d.tripId), parcelId: ids.ref(d.parcelId),
      receivedBy: d.receivedBy ?? '', note: d.note ?? '', cancelled: !!d.cancelled, credit: nz(d.credit), sample: !!d.sample, createdAt: at(d.ts),
    });
    for (const l of d.lines) put('DeliveryLine', { id: randomUUID(), deliveryId: id, productId: ids.id(l.productId), qty: l.qty });
  }
  for (const r of db.returns ?? []) {
    const id = ids.id(r.id);
    put('SalesReturn', {
      id, no: r.id, date: r.date, invoiceId: ids.id(r.invoiceId), dealerId: ids.id(r.dealerId), condition: r.condition, credit: r.credit ?? 0, reason: r.reason ?? '',
      note: r.note ?? '', sample: !!r.sample, createdAt: at(r.ts),
    });
    for (const l of r.lines) put('ReturnLine', { id: randomUUID(), returnId: id, productId: ids.id(l.productId), qty: l.qty, price: l.price });
  }
  for (const c of db.collections) {
    put('Collection', {
      transactionRef: c.transactionRef?.trim() || null,
      id: ids.id(c.id), date: c.date, dealerId: ids.id(c.dealerId), invoiceId: ids.ref(c.invoiceId), amount: c.amount, method: c.method, collectedById: ids.ref(c.collectedBy),
      attachments: c.attachments ?? null, createdAt: at(c.ts),
    });
  }
  for (const m of db.messages ?? []) {
    put('MessageLog', {
      id: ids.id(m.id), date: m.date, kind: m.kind, channel: m.channel, to: m.to, dealerId: ids.ref(m.dealerId), name: nz(m.name), text: m.text, status: m.status,
      error: nz(m.error), ref: nz(m.ref), test: !!m.test, createdAt: at(m.ts),
    });
  }

  // ---------------------------------------------------------------- money
  for (const e of db.expenses) {
    const t = e.transport;
    put('Expense', {
      id: ids.id(e.id), date: e.date, head: e.head, details: e.details ?? '', amount: e.amount, method: e.method, transportKind: t?.kind ?? null, vehicleId: ids.ref(t?.vehicleId),
      tripId: ids.ref(t?.tripId), transporter: nz(t?.transporter), factoryOrderId: ids.ref(t?.orderId), odometer: nz(t?.odometer), attachments: e.attachments ?? null, createdAt: at(e.ts),
      invoiceId: ids.ref(e.invoiceId),
    });
  }
  for (const a of db.advances) put('Advance', { id: ids.id(a.id), date: a.date, employeeId: ids.id(a.employeeId), amount: a.amount, method: a.method, attachments: a.attachments ?? null, createdAt: at(a.ts) });
  for (const r of db.payroll) {
    const id = ids.id(r.id);
    put('PayrollRun', { id, month: r.month, date: r.date, method: r.method, createdAt: at(r.ts) });
    for (const l of r.lines) put('PayrollLine', { id: randomUUID(), runId: id, employeeId: ids.id(l.employeeId), kind: l.kind, amount: l.amount });
  }
  let faNo = 0;
  for (const a of db.assets ?? []) {
    const id = ids.id(a.id);
    put('FixedAsset', {
      id, no: UUID.test(a.id) ? `FA-${a.date.slice(0, 4)}-${String(++faNo).padStart(5, '0')}` : a.id, name: a.name, category: a.category ?? 'Other', location: a.location ?? '',
      vendor: a.vendor ?? '', date: a.date, cost: a.cost, salvage: a.salvage ?? 0, method: a.method, lifeMonths: a.lifeMonths ?? 0, rate: a.rate ?? 0, paidFrom: a.paidFrom ?? '',
      note: a.note ?? '', status: a.status ?? 'active', disposedOn: nz(a.disposedOn), disposalAmount: nz(a.disposalAmount), disposalMethod: nz(a.disposalMethod),
      disposalNote: nz(a.disposalNote), createdAt: at(a.ts),
    });
    for (const d of a.depreciation ?? []) put('AssetDepreciation', { id: ids.id(d.id), assetId: id, month: d.month, date: d.date, amount: d.amount });
  }
  let pdNo = 0;
  for (const d of db.distributions ?? []) put('ProfitDistribution', { id: ids.id(d.id), no: UUID.test(d.id) ? `PD-${++pdNo}` : d.id, date: d.date, amount: d.amount, period: d.period, note: d.note ?? '', createdAt: at(d.ts) });
  for (const t of db.investorTxns ?? []) {
    put('InvestorTxn', {
      id: ids.id(t.id), investorId: ids.id(t.investorId), date: t.date, kind: t.kind, amount: t.amount, method: t.method ?? '', note: t.note ?? '', distributionId: ids.ref(t.distributionId),
      attachments: t.attachments ?? null, createdAt: at(t.ts),
    });
  }
  for (const t of db.transfers ?? []) put('AccountTransfer', { id: ids.id(t.id), date: t.date, from: t.from, to: t.to, amount: t.amount, note: t.note ?? '', attachments: t.attachments ?? null, createdAt: at(t.ts) });
  for (const t of db.taxPayments ?? []) {
    put('TaxPayment', { id: ids.id(t.id), date: t.date, kind: t.kind, period: t.period, amount: t.amount, method: t.method, ref: t.ref ?? '', note: t.note ?? '', attachments: t.attachments ?? null, createdAt: at(t.ts) });
  }
  for (const n of db.changeNotes ?? []) {
    put('ChangeNote', { id: ids.id(n.id), date: n.date, area: n.area, subject: n.subject, from: nz(n.from), to: nz(n.to), note: n.note, by: n.by ?? '', effective: nz(n.effective), createdAt: at(n.ts) });
  }
  for (const e of db.expenseEntries ?? []) {
    put('ExpenseEntry', { id: ids.id(e.id), accountId: ids.id(e.accountId), date: e.date, kind: e.kind, period: nz(e.period), amount: e.amount, method: e.method ?? '', note: e.note ?? '', attachments: e.attachments ?? null, createdAt: at(e.ts) });
  }

  // ---------------------------------------------------------------- people
  for (const w of db.attendance ?? []) {
    put('WorkDay', {
      id: ids.id(w.id), employeeId: ids.id(w.employeeId), date: w.date, status: w.status, hours: nz(w.hours), work: w.work ?? '', output: nz(w.output), note: nz(w.note),
      distance: nz(w.distance), editedAt: nz(w.editedAt), editedBy: nz(w.editedBy), inAt: nz(w.inAt), lat: nz(w.lat), leaveId: ids.ref(w.leaveId), lng: nz(w.lng), outAt: nz(w.outAt),
      source: nz(w.source),
    });
  }
  let lvNo = 0;
  for (const l of db.leaveRequests ?? []) {
    put('LeaveRequest', {
      id: ids.id(l.id), number: (l as Row).number ?? `LV-${++lvNo}`, employeeId: ids.id(l.employeeId), kind: l.kind, fromDate: l.from, toDate: l.to, half: !!l.half, reason: l.reason,
      status: l.status, askedAt: l.askedAt ?? new Date().toISOString(), askedBy: l.askedBy ?? '', decidedBy: nz(l.decidedBy), decidedAt: nz(l.decidedAt), answer: nz(l.answer),
    });
  }
  let wrNo = 0;
  for (const r of db.workReports ?? []) {
    const id = ids.id(r.id);
    put('WorkReport', {
      id, number: (r as Row).number ?? `WR-${++wrNo}`, employeeId: ids.id(r.employeeId), kind: r.kind, fromDate: r.from, toDate: r.to, title: r.title, body: r.body,
      attachments: r.attachments ?? [], status: r.status, submittedAt: r.submittedAt, version: r.version ?? 1, reviewedBy: nz(r.reviewedBy), reviewedAt: nz(r.reviewedAt),
    });
    for (const x of r.replies ?? []) {
      put('ReportReply', { id: ids.id(x.id), reportId: id, at: x.at, by: x.by, byEmployee: ids.ref(x.byEmployee), text: x.text ?? '', attachments: x.attachments ?? null, status: nz(x.status) });
    }
  }
  let trNo = 0;
  for (const t of db.staffTransfers ?? []) {
    put('StaffTransfer', {
      id: ids.id(t.id), number: (t as Row).number ?? `TRF-${++trNo}`, employeeId: ids.id(t.employeeId), fromId: ids.ref(t.from), toId: ids.id(t.to), date: t.date, orderNo: t.orderNo ?? '',
      reason: t.reason, newRole: nz(t.newRole), allowance: nz(t.allowance), note: t.note ?? '', by: t.by ?? '', at: t.at ?? new Date().toISOString(), cancelled: !!t.cancelled,
    });
  }

  // ---------------------------------------------------------------- company and counters
  const c = db.company;
  const company: Row = {
    name: c.name || 'Company', tagline: c.tagline ?? '', phone: c.phone ?? '', address: c.address ?? '', invoicePrefix: c.invoicePrefix ?? '', invoiceNote: c.invoiceNote ?? '',
    logoUrl: c.logo ?? '', salesTarget: c.salesTarget ?? null, courierSettings: c.courier ?? null, messagingSettings: c.messaging ?? null, taxSettings: c.tax ?? null,
    openingCash: db.openingCash ?? 0, openingAccounts: db.openingAccounts ?? {}, leaveQuota: db.leaveQuota ?? {}, businessTypes: db.businessTypes?.length ? db.businessTypes : ['general'],
  };
  const highest = (list: { id: string }[] | undefined) => Math.max(0, ...(list ?? []).map((x) => Number(/(\d+)$/.exec(x.id)?.[1] ?? 0)));
  const s = db.seq as unknown as Record<string, number | undefined>;
  const counters: Record<string, number> = {
    inv: s.inv ?? 1, fo: s.fo ?? 1, imp: s.imp ?? 1, exp: s.exp ?? 1, pb: s.pb ?? 1, trip: s.trip ?? 1, est: s.est ?? 1, qt: s.qt ?? 1, fa: s.fa ?? 1, pd: s.pd ?? 1,
    si: Math.max(s.si ?? 1, 1 + highest(db.subInvoices)),
    dl: 1 + highest((db.deliveries ?? []).filter((d) => !d.cancelled)),
    cl: 1 + highest((db.deliveries ?? []).filter((d) => d.cancelled)),
    rt: 1 + highest(db.returns),
  };
  return { rows, counters, company };
}
