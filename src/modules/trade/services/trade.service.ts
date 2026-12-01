/**
 * Imports (IMP-007) and exports (EXP-003): steps, costs, trade terms, tracking, customs and export
 * proceeds (docs 04 §4.8, §4.20b, §4.23). Stock moves at one step only: an import entering the
 * warehouse (at landed cost per unit), an export leaving (its unit cost is frozen then).
 * Shipment money (invoice value, rate, costs, duty) is removed for roles without "see costs".
 */
import { Injectable } from '@nestjs/common';
import { defaultTrade } from '../../../shared/domain/tradeCatalog.js';
import { Prisma, type Direction } from '@prisma/client';
import { hasLevel, requireLevel, seesCost } from '../../../common/access.js';
import { fromDbDate, todayISO, toDbDate } from '../../../common/dates.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { dayRange, docNo, pastDay } from '../../../common/ledger.js';
import { d, round2, round3 } from '../../../common/money.js';
import { skipTake, toPage } from '../../../common/pagination.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { bumpBooksVersion, lockProducts, nextNo } from '../../../infra/prisma/counters.js';
import { PrismaService, type Tx } from '../../../infra/prisma/prisma.service.js';
import { moveStock } from '../../../infra/prisma/stock.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { SitesService } from '../../purchasing/services/sites.service.js';
import {
  assertStepInOrder, CUSTOMS_STAGES, customsValuation, dutyQuote, groupOf, regimeFor, shipmentCalc, STEP_LABEL, stepKeys, stockStep,
  type CustomsStage, type Dir, type DutyKey, type StepKey,
} from '../domain/trade-calc.js';
import type {
  BasicsDto, CostDto, CustomsDto, DutiesDto, EventDto, RealiseDto, RefundDto, ShipmentDto, ShipmentListQueryDto, StageDto, StepDateDto, StepDoneDto, TradeDto,
} from '../dto/trade.dto.js';

const toDb = (dir: Dir): Direction => (dir === 'export' ? 'outbound' : 'inbound');
const fromDb = (dir: Direction): Dir => (dir === 'outbound' ? 'export' : 'import');
const INCLUDE = {
  costs: { orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] },
  steps: true,
  customs: true,
  product: { select: { id: true, name: true, unit: true, cost: true } },
} satisfies Prisma.ShipmentInclude;
type Full = Prisma.ShipmentGetPayload<{ include: typeof INCLUDE }>;
type Trade = { incoterm?: string; freight?: number; insurance?: number; procedure?: string; claimTax?: boolean; sourceImportId?: string; realisedFc?: number; realisedRate?: number; realisedOn?: string; currency?: string; events?: { id: string; date: string; place: string; text: string }[]; [k: string]: unknown };


/**
 * A shipment's terms to change: what is saved, on top of the app's defaults (defaultTrade), so a
 * shipment that never had its terms filled in still gets a complete TradeInfo – never a partial one.
 */
const tradeOf = (s: { direction: string; trade: Prisma.JsonValue | null }): Trade => ({
  ...(defaultTrade(s.direction === 'outbound' ? 'export' : 'import') as unknown as Trade),
  ...((s.trade ?? {}) as Trade),
});
@Injectable()
export class TradeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sites: SitesService,
  ) {}

  private async regime(db: Tx | PrismaService) {
    const c = await db.company.findUnique({ where: { id: 1 }, select: { taxSettings: true } });
    return regimeFor((c?.taxSettings as { country?: string } | null)?.country);
  }

  private stepMap(s: Full) {
    return Object.fromEntries(s.steps.map((x) => [x.key, x.date ? fromDbDate(x.date) : null])) as Partial<Record<string, string | null>>;
  }

  private async load(db: Tx | PrismaService, idOrNo: string): Promise<Full> {
    const isId = /^[0-9a-f-]{36}$/i.test(idOrNo);
    const s = await db.shipment.findFirst({ where: isId ? { id: idOrNo } : { no: idOrNo }, include: INCLUDE });
    if (!s) throw DomainError.notFound('That shipment');
    return s;
  }

  private async lock(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM "Shipment" WHERE id = ${id}::uuid FOR UPDATE`;
    return this.load(tx, id);
  }

  /** Landed cost per unit of the import a re-export came in on. */
  /** Landed cost per unit of each re-export's source import, in ONE query for any number of shipments. */
  private async sourcesPerUnit(db: Tx | PrismaService, shipments: readonly { direction: Full['direction']; trade: Full['trade'] }[]): Promise<Map<string, number | null>> {
    const ids = [...new Set(shipments.filter((x) => x.direction === 'outbound').map((x) => (x.trade as Trade | null)?.sourceImportId).filter((id): id is string => !!id))];
    const out = new Map<string, number | null>();
    if (ids.length === 0) return out;
    const sources = await db.shipment.findMany({ where: { id: { in: ids } }, select: { id: true, direction: true, qty: true, usd: true, rate: true, costs: { select: { amount: true, recoverable: true } } } });
    for (const src of sources) {
      out.set(src.id, src.direction !== 'inbound' ? null : shipmentCalc({ direction: 'import', qty: src.qty.toNumber(), usd: src.usd.toNumber(), rate: src.rate.toNumber(), costs: src.costs.map((c) => ({ amount: c.amount.toNumber(), recoverable: c.recoverable })), steps: {} }).perUnit);
    }
    return out;
  }

  /**
   * One shipment as the app sees it. `pre` carries what a list already loaded once for every row
   * (the customs regime, source imports), so a page of 50 costs 2 extra queries, not 100.
   */
  private async view(who: AuthUser, s: Full, db: Tx | PrismaService = this.prisma, pre?: { regime: Awaited<ReturnType<TradeService['regime']>>; sources: Map<string, number | null> }) {
    const dir = fromDb(s.direction);
    const trade = (s.trade ?? null) as Trade | null;
    const steps = this.stepMap(s);
    const [regime, sources] = pre ? [pre.regime, pre.sources] : await Promise.all([this.regime(db), this.sourcesPerUnit(db, [s])]);
    const calc = shipmentCalc({
      direction: dir, qty: s.qty.toNumber(), usd: s.usd.toNumber(), rate: s.rate.toNumber(), unitCost: s.unitCost?.toNumber(), productCost: s.product?.cost.toNumber(),
      sourcePerUnit: dir === 'export' && trade?.sourceImportId ? (sources.get(trade.sourceImportId) ?? null) : null,
      costs: s.costs.map((c) => ({ amount: c.amount.toNumber(), recoverable: c.recoverable })), steps,
    });
    const cu = s.customs;
    const val = customsValuation({ direction: dir, usd: s.usd.toNumber(), rate: s.rate.toNumber(), costs: s.costs.map((c) => ({ type: c.type, amount: c.amount.toNumber() })) }, trade, regime);
    const duty = dutyQuote({ ...val, exportShipment: dir === 'export', rates: (cu?.rates ?? {}) as Partial<Record<DutyKey, number>>, avOverride: cu?.av.toNumber(), regime, procedure: trade?.procedure });
    const stages = (cu?.stages ?? {}) as Partial<Record<CustomsStage, string>>;
    const arrived = dir === 'export' ? steps.ready : steps.port;
    const released = !!stages.release;
    const overDays = cu?.freeUntil && arrived && !released ? Math.max(Math.round((Date.parse(todayISO()) - cu.freeUntil.getTime()) / 864e5), 0) : 0;
    const customs = {
      ...(cu ?? { stages: {}, docs: {}, rates: {} }),
      next: CUSTOMS_STAGES.find((k) => !stages[k]) ?? null, released,
      daysAtPort: arrived && !released ? Math.max(Math.round((Date.parse(todayISO()) - Date.parse(arrived)) / 864e5), 0) : null,
      overDays, demurrage: overDays * (cu?.demurragePerDay?.toNumber() ?? 0),
      ...(seesCost(who) ? { valuation: { ...val, ...duty } } : {}),
    };
    const stepList = stepKeys(dir).map((k) => {
      const row = s.steps.find((x) => x.key === k);
      return { key: k, label: STEP_LABEL[k](dir), date: row?.date ?? null, expected: row?.expected ?? null, note: row?.note ?? null, by: row?.by ?? null };
    });
    const base = { ...s, direction: dir, steps: stepList, customs, trade, status: calc.last, next: calc.next };
    if (seesCost(who)) return { ...base, calc };
    const { usd: _u, rate: _r, unitCost: _c, costs: _k, product, ...rest } = base;
    const { cost: _pc, ...prod } = product ?? { cost: null };
    return { ...rest, product: product ? prod : null, calc: { next: calc.next, last: calc.last, done: calc.done } };
  }

  // ================================================================ list and read
  async list(who: AuthUser, q: ShipmentListQueryDto) {
    requireLevel(who, ['imports', 'trade', 'customs', 'warehouse'], 'view');
    const where: Prisma.ShipmentWhereInput = {
      ...(q.direction ? { direction: toDb(q.direction) } : {}),
      ...(dayRange(q.from, q.to) ? { createdAt: { gte: q.from ? new Date(`${q.from}T00:00:00Z`) : undefined, lte: q.to ? new Date(`${q.to}T23:59:59Z`) : undefined } } : {}),
      ...(q.q ? { OR: [{ no: { contains: q.q, mode: 'insensitive' } }, { party: { contains: q.q, mode: 'insensitive' } }, { productName: { contains: q.q, mode: 'insensitive' } }, { lcNo: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    if (q.next || q.open !== undefined) {
      // the next step is the first one without a date; open = the stock step is not done yet
      const rows = await this.prisma.$queryRaw<{ id: string; next: string | null; open: boolean }[]>`
        SELECT s.id,
          (SELECT st.key FROM "ShipmentStep" st WHERE st."shipmentId" = s.id AND st.date IS NULL
            ORDER BY array_position(CASE WHEN s.direction = 'export' THEN ARRAY['contract','ready','customs','shipped','paid'] ELSE ARRAY['lc','shipped','port','customs','warehouse'] END, st.key) LIMIT 1) AS next,
          NOT EXISTS (SELECT 1 FROM "ShipmentStep" st WHERE st."shipmentId" = s.id AND st.date IS NOT NULL
            AND st.key = CASE WHEN s.direction = 'export' THEN 'shipped' ELSE 'warehouse' END) AS open
        FROM "Shipment" s`;
      where.id = { in: rows.filter((r) => (!q.next || r.next === q.next) && (q.open === undefined || r.open === q.open)).map((r) => r.id) };
    }
    const [rows, total, regime] = await Promise.all([
      this.prisma.shipment.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(q), include: INCLUDE }),
      this.prisma.shipment.count({ where }),
      this.regime(this.prisma),
    ]);
    const pre = { regime, sources: await this.sourcesPerUnit(this.prisma, rows) };
    const items = await Promise.all(rows.map((s) => this.view(who, s, this.prisma, pre)));
    return toPage(items, total, q);
  }

  async get(who: AuthUser, idOrNo: string) {
    requireLevel(who, ['imports', 'trade', 'customs', 'warehouse'], 'view');
    return this.view(who, await this.load(this.prisma, idOrNo));
  }

  // ================================================================ create and edit
  create(who: AuthUser, dto: ShipmentDto) {
    requireLevel(who, ['imports', 'trade'], 'edit');
    const start = pastDay(dto.startDate, 'The first step');
    return this.prisma.tx(async (tx) => {
      const prod = dto.productId ? await tx.product.findUnique({ where: { id: dto.productId }, select: { id: true, name: true, unit: true } }) : null;
      if (dto.productId && !prod) throw DomainError.badRequest('That item does not exist.');
      // the item and quantity may come later (saveShipmentBasics); the stock step checks them
      const exp = dto.direction === 'export';
      const no = docNo(exp ? 'EXP' : 'IMP', await nextNo(tx, exp ? 'exp' : 'imp'), 3);
      const keys = stepKeys(dto.direction);
      const expectedKey: StepKey = exp ? 'shipped' : 'port';
      const s = await tx.shipment.create({
        data: {
          no, direction: toDb(dto.direction), party: dto.party, country: dto.country, productId: prod?.id ?? null, productName: prod?.name ?? dto.productName,
          qty: round3(dto.qty), unit: prod?.unit ?? dto.unit, lcNo: dto.lcNo, bank: dto.bank, usd: round2(dto.usd), rate: d(dto.rate).toDecimalPlaces(4),
          custom: dto.custom as Prisma.InputJsonValue,
          steps: { create: keys.map((key, i) => ({ key, date: i === 0 ? start : null, expected: key === expectedKey && dto.expected ? toDbDate(dto.expected) : null, by: i === 0 ? who.name : null })) },
          customs: { create: {} },
        },
      });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'shipment.created', target: `shipment:${s.id}`, detail: { no } });
      return this.view(who, await this.load(tx, s.id), tx);
    });
  }

  /** Item, quantity, unit (locked once stock moved) and HS code. */
  saveBasics(who: AuthUser, id: string, dto: BasicsDto) {
    requireLevel(who, ['imports', 'trade'], 'edit');
    return this.prisma.tx(async (tx) => {
      const s = await this.lock(tx, id);
      const dir = fromDb(s.direction);
      const moved = !!this.stepMap(s)[stockStep(dir)];
      if (moved && ((dto.productId ?? null) !== s.productId || !round3(dto.qty).equals(s.qty))) {
        throw DomainError.badRequest(dir === 'export' ? 'The goods have left stock; the item and quantity can no longer change.' : 'The goods are in stock; the item and quantity can no longer change.');
      }
      const prod = dto.productId ? await tx.product.findUnique({ where: { id: dto.productId }, select: { id: true, name: true, unit: true } }) : null;
      if (dto.productId && !prod) throw DomainError.badRequest('That item does not exist.');
      // the item and quantity may come later (saveShipmentBasics); the stock step checks them
      await tx.shipment.update({ where: { id }, data: { productId: prod?.id ?? null, productName: prod?.name ?? dto.productName, qty: round3(dto.qty), unit: prod?.unit ?? dto.unit } });
      await tx.customsInfo.upsert({ where: { shipmentId: id }, create: { shipmentId: id, hsCode: dto.hsCode }, update: { hsCode: dto.hsCode } });
      return this.finish(tx, who, id, 'shipment.basics_saved');
    });
  }

  /** Transport, terms, LC and export details (saveTrade). */
  saveTrade(who: AuthUser, id: string, dto: TradeDto) {
    requireLevel(who, ['imports', 'trade'], 'edit');
    return this.prisma.tx(async (tx) => {
      const s = await this.lock(tx, id);
      const dir = fromDb(s.direction);
      const old = (s.trade ?? {}) as Trade;
      const t = dto.trade;
      if (t.sourceImportId) {
        if (dir !== 'export') throw DomainError.badRequest('Only an export can be a re-export of an import.');
        const src = await tx.shipment.findUnique({ where: { id: t.sourceImportId }, select: { direction: true } });
        if (!src || src.direction !== 'inbound') throw DomainError.badRequest('The linked import does not exist.');
      }
      const trade = {
        ...t,
        containers: t.containers.filter((c) => c.no).map((c) => ({ ...c, no: c.no.toUpperCase() })),
        // tracking events live with the terms and are edited separately
        events: old.events ?? [],
      };
      await tx.shipment.update({
        where: { id },
        data: {
          trade: trade as Prisma.InputJsonValue,
          ...(dto.lcNo != null ? { lcNo: dto.lcNo } : {}), ...(dto.bank != null ? { bank: dto.bank } : {}),
          ...(dto.usd != null ? { usd: round2(dto.usd) } : {}), ...(dto.rate != null ? { rate: d(dto.rate).toDecimalPlaces(4) } : {}),
          ...(dto.party != null ? { party: dto.party } : {}), ...(dto.country != null ? { country: dto.country } : {}),
        },
      });
      // the customs papers follow the port of arrival or loading
      const home = dir === 'export' ? t.loadPort : t.dischargePort;
      if (home) await tx.customsInfo.upsert({ where: { shipmentId: id }, create: { shipmentId: id, port: home }, update: { port: home } });
      return this.finish(tx, who, id, 'shipment.trade_saved');
    });
  }

  // ================================================================ steps
  /** Confirm a step with the day it happened (in order, not in the future). The stock step moves stock. */
  markStep(who: AuthUser, id: string, key: string, dto: StepDoneDto) {
    const date = pastDay(dto.date, 'A done step');
    return this.prisma.tx(async (tx) => {
      const s = await this.lock(tx, id);
      const dir = fromDb(s.direction);
      if (!stepKeys(dir).includes(key as StepKey)) throw DomainError.badRequest('No such step.');
      const k = key as StepKey;
      const isStock = k === stockStep(dir);
      // the warehouse may confirm an arrival; everything else is the imports screen
      if (isStock && dir === 'import') requireLevel(who, ['warehouse', 'imports'], 'edit');
      else requireLevel(who, ['imports', 'trade'], 'edit');
      const steps = this.stepMap(s);
      if (steps[k]) throw DomainError.conflict(`“${STEP_LABEL[k](dir)}” is already done.`);
      assertStepInOrder(dir, steps, k, dto.date);
      await tx.shipmentStep.upsert({
        where: { shipmentId_key: { shipmentId: id, key: k } },
        create: { shipmentId: id, key: k, date, note: dto.note || null, by: who.name },
        update: { date, note: dto.note || null, by: who.name },
      });
      if (isStock && s.productId && !s.qty.greaterThan(0)) throw DomainError.badRequest('Enter the quantity before the goods move in or out of stock.');
      if (isStock && s.productId) {
        await lockProducts(tx, [s.productId]);
        const prod = await tx.product.findUnique({ where: { id: s.productId }, select: { cost: true } });
        if (dir === 'import') {
          // imported goods enter stock at their landed cost
          const calc = shipmentCalc({ direction: 'import', qty: s.qty.toNumber(), usd: s.usd.toNumber(), rate: s.rate.toNumber(), costs: s.costs.map((c) => ({ amount: c.amount.toNumber(), recoverable: c.recoverable })), steps });
          const siteId = await this.sites.siteForMove(tx, dto.siteId);
          const unit = round2(calc.perUnit);
          await tx.shipment.update({ where: { id }, data: { siteId: dto.siteId ?? null } });
          await moveStock(tx, { productId: s.productId, qty: s.qty, kind: 'import_in', date, refType: 'Shipment', refId: s.id, refNo: s.no, unitCost: unit, siteId, by: who.userId });
          await tx.product.update({ where: { id: s.productId }, data: { cost: unit } });
        } else {
          // the export's cost of goods is frozen when they leave
          await tx.shipment.update({ where: { id }, data: { unitCost: prod?.cost ?? 0 } });
          await moveStock(tx, { productId: s.productId, qty: s.qty.negated(), kind: 'export_out', date, refType: 'Shipment', refId: s.id, refNo: s.no, unitCost: prod?.cost, by: who.userId });
        }
      }
      return this.finish(tx, who, id, `shipment.step_${k}`);
    });
  }

  /** Change a done date or an expected date. A step that moved stock keeps its date. */
  setStepDate(who: AuthUser, id: string, key: string, dto: StepDateDto) {
    requireLevel(who, ['imports', 'trade'], 'edit');
    if (dto.date) pastDay(dto.date, 'A done step');
    return this.prisma.tx(async (tx) => {
      const s = await this.lock(tx, id);
      const dir = fromDb(s.direction);
      if (!stepKeys(dir).includes(key as StepKey)) throw DomainError.badRequest('No such step.');
      const k = key as StepKey;
      const cur = s.steps.find((x) => x.key === k);
      const isStock = k === stockStep(dir);
      if (isStock && cur?.date && !dto.date) throw DomainError.badRequest('This step moved stock; it cannot be undone here. Adjust stock instead.');
      if (!cur?.date && dto.date) throw DomainError.badRequest('Use "Mark done" to complete a step.');
      if (dto.date && cur?.date) assertStepInOrder(dir, this.stepMap(s), k, dto.date);
      await tx.shipmentStep.upsert({
        where: { shipmentId_key: { shipmentId: id, key: k } },
        create: { shipmentId: id, key: k, expected: dto.expected ? toDbDate(dto.expected) : null },
        update: {
          date: cur?.date && dto.date ? toDbDate(dto.date) : null,
          expected: dto.expected ? toDbDate(dto.expected) : null,
          ...(cur?.date && dto.date ? (dto.note !== undefined ? { note: dto.note || null } : {}) : { note: null, by: null }),
        },
      });
      return this.finish(tx, who, id, `shipment.step_${k}_dated`);
    });
  }

  // ================================================================ costs
  addCost(who: AuthUser, id: string, dto: CostDto) {
    requireLevel(who, ['imports', 'trade', 'customs'], 'edit');
    const date = pastDay(dto.date);
    return this.prisma.tx(async (tx) => {
      await this.lock(tx, id);
      await tx.shipmentCost.create({ data: { shipmentId: id, date, type: dto.type, amount: round2(dto.amount), method: dto.method, group: dto.group ?? groupOf(dto.type), recoverable: dto.recoverable, note: dto.note || null } });
      return this.finish(tx, who, id, 'shipment.cost_added');
    });
  }

  updateCost(who: AuthUser, id: string, costId: string, dto: CostDto) {
    requireLevel(who, ['imports', 'trade', 'customs'], 'edit');
    const date = pastDay(dto.date);
    return this.prisma.tx(async (tx) => {
      await this.lock(tx, id);
      const n = await tx.shipmentCost.updateMany({ where: { id: costId, shipmentId: id }, data: { date, type: dto.type, amount: round2(dto.amount), method: dto.method, group: dto.group ?? groupOf(dto.type), recoverable: dto.recoverable, note: dto.note || null } });
      if (!n.count) throw DomainError.notFound('That cost');
      return this.finish(tx, who, id, 'shipment.cost_updated');
    });
  }

  removeCost(who: AuthUser, id: string, costId: string) {
    requireLevel(who, ['imports', 'trade', 'customs'], 'edit');
    return this.prisma.tx(async (tx) => {
      await this.lock(tx, id);
      const n = await tx.shipmentCost.deleteMany({ where: { id: costId, shipmentId: id } });
      if (!n.count) throw DomainError.notFound('That cost');
      return this.finish(tx, who, id, 'shipment.cost_removed');
    });
  }

  /** Pay the assessed duty: one cost line per duty (CD/RD/SD in cost; VAT/AT/AIT recoverable when claimed back). */
  postDuties(who: AuthUser, id: string, dto: DutiesDto) {
    requireLevel(who, ['customs', 'imports'], 'edit');
    const date = pastDay(dto.date);
    return this.prisma.tx(async (tx) => {
      const s = await this.lock(tx, id);
      if (s.direction === 'outbound') throw DomainError.badRequest('Exports do not pay import duty.');
      const already = s.costs.filter((c) => c.group === 'duty');
      if (already.length && !dto.replace) throw DomainError.conflict('Duty is already in the costs. Send replace: true to replace it.');
      const regime = await this.regime(tx);
      const trade = (s.trade ?? null) as Trade | null;
      const val = customsValuation({ direction: 'import', usd: s.usd.toNumber(), rate: s.rate.toNumber(), costs: s.costs.map((c) => ({ type: c.type, amount: c.amount.toNumber() })) }, trade, regime);
      const q = dutyQuote({ ...val, rates: (s.customs?.rates ?? {}) as Partial<Record<DutyKey, number>>, avOverride: s.customs?.av.toNumber(), regime, procedure: trade?.procedure });
      if (!q.duties.length) throw DomainError.badRequest('Set the duty rates first.');
      if (q.suspended) throw DomainError.badRequest('Duty and VAT are suspended for goods in a free zone or in transit; record them when the goods leave for the local market.');
      await tx.shipmentCost.deleteMany({ where: { id: { in: already.map((c) => c.id) } } });
      const note = `AV ${q.av}`;
      if (q.deposit > 0) {
        // re-export: the duty is a deposit, refunded when the goods leave the country
        await tx.shipmentCost.create({ data: { shipmentId: id, date, type: 'Customs deposit (refundable)', amount: d(q.deposit), method: dto.method, group: 'duty', recoverable: true, note } });
      } else {
        const claim = trade?.claimTax ?? true;
        for (const x of q.duties) {
          if (x.amount <= 0) continue;
          await tx.shipmentCost.create({ data: { shipmentId: id, date, type: x.label, amount: d(x.amount), method: dto.method, group: 'duty', recoverable: claim && regime.recoverable.includes(x.key), note: `${x.rate}% · ${note}` } });
        }
      }
      const stages = { ...((s.customs?.stages ?? {}) as Record<string, string>) };
      if (!stages.duty) stages.duty = dto.date;
      await tx.customsInfo.upsert({ where: { shipmentId: id }, create: { shipmentId: id, stages }, update: { stages } });
      return this.finish(tx, who, id, 'shipment.duties_posted');
    });
  }

  refundDeposit(who: AuthUser, id: string, costId: string, dto: RefundDto) {
    requireLevel(who, ['customs', 'imports'], 'edit');
    const date = pastDay(dto.date);
    return this.prisma.tx(async (tx) => {
      const s = await this.lock(tx, id);
      const c = s.costs.find((x) => x.id === costId);
      if (!c) throw DomainError.notFound('That cost');
      if (!/deposit/i.test(c.type)) throw DomainError.badRequest('Only a customs deposit can be refunded.');
      if (c.refundedOn) throw DomainError.conflict('Already refunded.');
      if (dto.date < fromDbDate(c.date)) throw DomainError.badRequest('The refund is before the deposit.');
      await tx.shipmentCost.update({ where: { id: costId }, data: { refundedOn: date } });
      return this.finish(tx, who, id, 'shipment.deposit_refunded');
    });
  }

  // ================================================================ customs
  saveCustoms(who: AuthUser, id: string, dto: CustomsDto) {
    requireLevel(who, ['customs', 'imports'], 'edit');
    return this.prisma.tx(async (tx) => {
      await this.lock(tx, id);
      const data: Prisma.CustomsInfoUncheckedUpdateInput = {};
      for (const k of ['hsCode', 'port', 'cnf', 'boeNo', 'container'] as const) if (dto[k] !== undefined) data[k] = dto[k];
      if (dto.boeDate !== undefined) data.boeDate = dto.boeDate ? toDbDate(dto.boeDate) : null;
      if (dto.freeUntil !== undefined) data.freeUntil = dto.freeUntil ? toDbDate(dto.freeUntil) : null;
      if (dto.av !== undefined) data.av = round2(dto.av);
      if (dto.demurragePerDay !== undefined) data.demurragePerDay = dto.demurragePerDay == null ? null : round2(dto.demurragePerDay);
      if (dto.rates !== undefined) data.rates = dto.rates as Prisma.InputJsonValue;
      await tx.customsInfo.upsert({ where: { shipmentId: id }, create: { ...(data as Omit<Prisma.CustomsInfoUncheckedCreateInput, 'shipmentId'>), shipmentId: id }, update: data });
      return this.finish(tx, who, id, 'shipment.customs_saved');
    });
  }

  toggleDoc(who: AuthUser, id: string, name: string) {
    requireLevel(who, ['customs', 'imports'], 'edit');
    return this.prisma.tx(async (tx) => {
      const s = await this.lock(tx, id);
      const docs = { ...((s.customs?.docs ?? {}) as Record<string, boolean>) };
      docs[name] = !docs[name];
      await tx.customsInfo.upsert({ where: { shipmentId: id }, create: { shipmentId: id, docs }, update: { docs } });
      return this.finish(tx, who, id, 'shipment.customs_doc');
    });
  }

  /** A customs stage, not before the previous done stage. Release also marks the shipment's customs step. */
  markStage(who: AuthUser, id: string, stage: string, dto: StageDto) {
    requireLevel(who, ['customs', 'imports'], 'edit');
    if (!(CUSTOMS_STAGES as readonly string[]).includes(stage)) throw DomainError.badRequest('No such customs stage.');
    const date = pastDay(dto.date, 'A done stage');
    return this.prisma.tx(async (tx) => {
      const s = await this.lock(tx, id);
      const stages = { ...((s.customs?.stages ?? {}) as Record<string, string>) };
      const order = CUSTOMS_STAGES.slice(0, CUSTOMS_STAGES.indexOf(stage as CustomsStage));
      const before = order.map((k) => stages[k]).filter(Boolean).sort().pop();
      if (before && dto.date < before) throw DomainError.badRequest(`This stage cannot be before the one done on ${before}.`);
      stages[stage] = dto.date;
      const notes = { ...((s.customs?.stageNotes ?? {}) as Record<string, unknown>), [stage]: { note: dto.note || undefined, by: who.name } };
      await tx.customsInfo.upsert({ where: { shipmentId: id }, create: { shipmentId: id, stages, stageNotes: notes as Prisma.InputJsonValue }, update: { stages, stageNotes: notes as Prisma.InputJsonValue } });
      if (stage === 'release' && !this.stepMap(s).customs) {
        await tx.shipmentStep.upsert({
          where: { shipmentId_key: { shipmentId: id, key: 'customs' } },
          create: { shipmentId: id, key: 'customs', date, note: dto.note || null, by: who.name },
          update: { date, note: dto.note || null, by: who.name },
        });
      }
      return this.finish(tx, who, id, `shipment.customs_${stage}`);
    });
  }

  // ================================================================ tracking timeline
  private async events(tx: Tx, id: string, fn: (list: NonNullable<Trade['events']>) => NonNullable<Trade['events']>) {
    const s = await this.lock(tx, id);
    const trade = tradeOf(s);
    trade.events = fn([...(trade.events ?? [])]).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    await tx.shipment.update({ where: { id }, data: { trade: trade as Prisma.InputJsonValue } });
  }

  addEvent(who: AuthUser, id: string, dto: EventDto) {
    requireLevel(who, ['imports', 'trade'], 'edit');
    return this.prisma.tx(async (tx) => {
      await this.events(tx, id, (list) => {
        if (list.length >= 200) throw DomainError.badRequest('A shipment keeps at most 200 tracking updates.');
        return [...list, { id: crypto.randomUUID(), ...dto }];
      });
      return this.finish(tx, who, id, 'shipment.event_added');
    });
  }

  updateEvent(who: AuthUser, id: string, eventId: string, dto: EventDto) {
    requireLevel(who, ['imports', 'trade'], 'edit');
    return this.prisma.tx(async (tx) => {
      await this.events(tx, id, (list) => {
        if (!list.some((e) => e.id === eventId)) throw DomainError.notFound('That update');
        return list.map((e) => (e.id === eventId ? { ...e, ...dto } : e));
      });
      return this.finish(tx, who, id, 'shipment.event_updated');
    });
  }

  removeEvent(who: AuthUser, id: string, eventId: string) {
    requireLevel(who, ['imports', 'trade'], 'edit');
    return this.prisma.tx(async (tx) => {
      await this.events(tx, id, (list) => list.filter((e) => e.id !== eventId));
      return this.finish(tx, who, id, 'shipment.event_removed');
    });
  }

  // ================================================================ export proceeds and removal
  /** Money received at the bank (all or part); the rate is averaged; fully received marks it paid. */
  realise(who: AuthUser, id: string, dto: RealiseDto) {
    requireLevel(who, ['imports', 'trade', 'cashbook'], 'edit');
    const date = pastDay(dto.date);
    return this.prisma.tx(async (tx) => {
      const s = await this.lock(tx, id);
      if (s.direction !== 'outbound') throw DomainError.badRequest('Only exports have proceeds to realise.');
      const t = tradeOf(s);
      const before = t.realisedFc ?? 0;
      const invoiced = s.usd.toNumber();
      if (before + dto.amountFc > invoiced * 1.05) throw DomainError.badRequest(`That is more than the ${t.currency ?? 'USD'} ${invoiced} invoiced.`);
      t.realisedRate = Math.round((((t.realisedRate ?? dto.rate) * before + dto.rate * dto.amountFc) / (before + dto.amountFc)) * 100) / 100;
      t.realisedFc = Math.round((before + dto.amountFc) * 100) / 100;
      t.realisedOn = dto.date;
      await tx.shipment.update({ where: { id }, data: { trade: t as Prisma.InputJsonValue } });
      if (dto.bankCharge > 0) await tx.shipmentCost.create({ data: { shipmentId: id, date, type: 'Export bill collection charge', amount: round2(dto.bankCharge), method: dto.method, group: 'bank' } });
      if (t.realisedFc >= invoiced - 0.01 && !this.stepMap(s).paid) {
        await tx.shipmentStep.upsert({ where: { shipmentId_key: { shipmentId: id, key: 'paid' } }, create: { shipmentId: id, key: 'paid', date, by: who.name }, update: { date, by: who.name } });
      }
      return this.finish(tx, who, id, 'shipment.realised');
    });
  }

  remove(who: AuthUser, id: string) {
    requireLevel(who, ['imports', 'trade'], 'edit');
    return this.prisma.tx(async (tx) => {
      const s = await this.lock(tx, id);
      const dir = fromDb(s.direction);
      if (this.stepMap(s)[stockStep(dir)]) throw DomainError.badRequest('Goods of this shipment have moved stock; it cannot be removed.');
      if (await tx.trip.count({ where: { shipmentId: id } })) throw DomainError.badRequest('A transport trip is booked for this shipment; remove the trip first.');
      const linked = await tx.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM "Shipment" WHERE trade->>'sourceImportId' = ${id}`;
      if (Number(linked[0].n)) throw DomainError.badRequest('A re-export is linked to this shipment.');
      await tx.shipment.delete({ where: { id } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'shipment.removed', target: `shipment:${id}`, detail: { no: s.no } });
      return { ok: true as const };
    });
  }

  /** Alerts for the hub: LC expiring, last shipment passed, ETA late, demurrage, proceeds overdue (docs 04 §4.20b). */
  async alerts(who: AuthUser) {
    requireLevel(who, ['imports', 'trade', 'customs'], 'view');
    const today = todayISO();
    const rows = await this.prisma.shipment.findMany({ include: INCLUDE, orderBy: { createdAt: 'desc' }, take: 500 });
    const out: { shipmentId: string; no: string; level: 'urgent' | 'warn'; text: string }[] = [];
    const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
    for (const s of rows) {
      const dir = fromDb(s.direction);
      const steps = this.stepMap(s);
      const t = (s.trade ?? {}) as Trade & { lc?: { expiry?: string; lastShipment?: string; retired?: string }; eta?: string };
      const done = !!steps[stockStep(dir)];
      if (t.lc?.expiry && !t.lc.retired && !done) {
        const left = days(today, t.lc.expiry);
        if (left < 0) out.push({ shipmentId: s.id, no: s.no, level: 'urgent', text: `LC expired ${-left} days ago` });
        else if (left <= 15) out.push({ shipmentId: s.id, no: s.no, level: 'warn', text: `LC expires in ${left} days` });
      }
      if (t.lc?.lastShipment && !steps.shipped && t.lc.lastShipment < today) out.push({ shipmentId: s.id, no: s.no, level: 'urgent', text: 'Last shipment date has passed' });
      if (dir === 'import' && t.eta && !steps.port && t.eta < today) out.push({ shipmentId: s.id, no: s.no, level: 'warn', text: `Arrival is ${days(t.eta, today)} days late` });
      const cu = s.customs;
      if (cu?.freeUntil && !((cu.stages ?? {}) as Record<string, string>).release && fromDbDate(cu.freeUntil) < today && (dir === 'export' ? steps.ready : steps.port)) {
        out.push({ shipmentId: s.id, no: s.no, level: 'urgent', text: `Demurrage running for ${days(fromDbDate(cu.freeUntil), today)} days` });
      }
      if (dir === 'export' && steps.shipped && !steps.paid) {
        const waited = days(steps.shipped, today);
        if (waited > 120) out.push({ shipmentId: s.id, no: s.no, level: 'urgent', text: `Export proceeds overdue: ${waited} days since shipment` });
        else if (waited > 90) out.push({ shipmentId: s.id, no: s.no, level: 'warn', text: `Export proceeds not in after ${waited} days` });
      }
    }
    return out.sort((a, b) => (a.level === b.level ? 0 : a.level === 'urgent' ? -1 : 1));
  }

  private async finish(tx: Tx, who: AuthUser, id: string, action: string) {
    await bumpBooksVersion(tx);
    await this.audit.inTx(tx, who, { action, target: `shipment:${id}` });
    return this.view(who, await this.load(tx, id), tx);
  }

  static mayEditCustoms(who: AuthUser) {
    return hasLevel(who, ['customs', 'imports'], 'edit');
  }
}
