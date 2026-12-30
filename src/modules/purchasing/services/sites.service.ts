/**
 * Warehouse sites, stock per site and transfers between sites (docs 04 §4.20, §4.23).
 * Moves into a site other than the main one carry StockMove.siteId; see domain/site-stock.ts.
 */
import { Injectable } from '@nestjs/common';
import { Prisma, type WarehouseSite } from '@prisma/client';
import { requireLevel, seesCost } from '../../../common/access.js';
import { fromDbDate } from '../../../common/dates.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { dayRange, docNo, pastDay } from '../../../common/ledger.js';
import { d, round3, type Dec } from '../../../common/money.js';
import { skipTake, toPage } from '../../../common/pagination.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { bumpBooksVersion, lockProducts, nextNo } from '../../../infra/prisma/counters.js';
import { PrismaService, type Tx } from '../../../infra/prisma/prisma.service.js';
import { moveStockMany } from '../../../infra/prisma/stock.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { isAdminUser } from '../../../common/access.js';
import { allocateSiteStock } from '../domain/site-stock.js';
import type { SiteDto, StockQueryDto, TransferDto, TransferListQueryDto } from '../dto/purchasing.dto.js';

export const siteLabel = (w: Pick<WarehouseSite, 'name' | 'code'>) => (w.code ? `${w.code} · ${w.name}` : w.name);

@Injectable()
export class SitesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Main first, then the rest by name – the order shortfalls are taken in. */
  async sites(db: Tx | PrismaService = this.prisma): Promise<WarehouseSite[]> {
    const list = await db.warehouseSite.findMany({ orderBy: [{ main: 'desc' }, { name: 'asc' }] });
    return list;
  }

  /** A site id for a stock move: null for the main site (or none given); 400 for an unknown one. */
  async siteForMove(tx: Tx, siteId: string | undefined | null): Promise<string | null> {
    if (!siteId) return null;
    const s = await tx.warehouseSite.findUnique({ where: { id: siteId }, select: { id: true, main: true } });
    if (!s) throw DomainError.badRequest('That warehouse does not exist.');
    return s.main ? null : s.id;
  }

  /**
   * Stock per product per site. One round trip: the sites, the moves into non-main sites and the
   * products' stock are read side by side (pass `known` stock to skip the last one).
   */
  async stockBySite(db: Tx | PrismaService, productIds?: string[], known?: { id: string; stock: Prisma.Decimal }[]): Promise<{ mainId: string; sites: WarehouseSite[]; qty: Map<string, Map<string, Dec>> }> {
    const filter = productIds ? Prisma.sql`AND "productId" = ANY(${productIds}::uuid[])` : Prisma.empty;
    const [sites, allSums, products] = await Promise.all([
      this.sites(db),
      db.$queryRaw<{ productId: string; siteId: string; qty: Prisma.Decimal }[]>`
        SELECT "productId", "siteId", SUM(qty) AS qty FROM "StockMove"
        WHERE "siteId" IS NOT NULL ${filter}
        GROUP BY "productId", "siteId"`,
      known ?? db.product.findMany({ where: productIds ? { id: { in: productIds } } : {}, select: { id: true, stock: true } }),
    ]);
    const main = sites[0];
    const mainId = main?.id ?? 'main';
    const others = sites.filter((s) => s.id !== main?.id);
    const otherIds = new Set(others.map((s) => s.id));
    const sums = allSums.filter((r) => otherIds.has(r.siteId)); // moves into the main site count as main
    const bySite = new Map<string, Map<string, Prisma.Decimal>>();
    for (const r of sums) {
      const m = bySite.get(r.productId) ?? new Map();
      m.set(r.siteId, r.qty);
      bySite.set(r.productId, m);
    }
    const qty = new Map<string, Map<string, Dec>>();
    for (const p of products) {
      const own = bySite.get(p.id);
      qty.set(p.id, allocateSiteStock(p.stock, mainId, others.map((s) => ({ siteId: s.id, qty: own?.get(s.id) ?? 0 }))));
    }
    return { mainId, sites, qty };
  }

  // ---------------------------------------------------------------- sites
  async list(who: AuthUser) {
    requireLevel(who, ['warehouse', 'products', 'suppliers', 'imports'], 'view');
    const { sites, qty, mainId } = await this.stockBySite(this.prisma);
    const cost = seesCost(who);
    const products = cost ? await this.prisma.product.findMany({ select: { id: true, cost: true } }) : [];
    const costOf = new Map(products.map((p) => [p.id, p.cost]));
    return sites.map((s) => {
      let units = d(0);
      let value = d(0);
      let items = 0;
      for (const [pid, m] of qty) {
        const q = m.get(s.id) ?? d(0);
        if (q.isZero()) continue;
        items++;
        units = units.plus(q);
        if (cost) value = value.plus(q.times(costOf.get(pid) ?? 0));
      }
      return { ...s, label: siteLabel(s), main: s.id === mainId, items, units, ...(cost ? { value } : {}) };
    });
  }

  save(who: AuthUser, dto: SiteDto, id?: string) {
    requireLevel(who, 'warehouse', 'edit');
    return this.prisma.tx(async (tx) => {
      const cur = id ? await tx.warehouseSite.findUnique({ where: { id } }) : null;
      if (id && !cur) throw DomainError.notFound('That warehouse');
      const code = dto.code === undefined ? cur?.code ?? null : dto.code || null;
      if (code !== (cur?.code ?? null) && !isAdminUser(who)) throw DomainError.forbidden('Only an admin can set a warehouse code.');
      if (code) {
        const clash = await tx.warehouseSite.findFirst({ where: { code, ...(id ? { id: { not: id } } : {}) }, select: { name: true } });
        if (clash) throw DomainError.conflict(`${clash.name} already has the code ${code}.`);
      }
      const count = await tx.warehouseSite.count();
      // the first site is the main one; making another main moves the flag (one_main_site index)
      const main = dto.main || count === 0 || (cur?.main ?? false);
      if (dto.main) await tx.warehouseSite.updateMany({ where: { main: true, ...(id ? { id: { not: id } } : {}) }, data: { main: false } });
      const data = { name: dto.name, address: dto.address, area: dto.area, city: dto.city, manager: dto.manager, phone: dto.phone, capacity: dto.capacity, note: dto.note, main, code };
      const site = cur ? await tx.warehouseSite.update({ where: { id: cur.id }, data }) : await tx.warehouseSite.create({ data });
      if (dto.main && cur && !cur.main) await this.rehomeMainMoves(tx, site.id);
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: cur ? 'warehouse.updated' : 'warehouse.created', target: `warehouse:${site.id}` });
      return { ...site, label: siteLabel(site) };
    });
  }

  /** A site became main: its own moves now count as "main" (null), so nothing is counted twice. */
  private async rehomeMainMoves(tx: Tx, newMainId: string) {
    await tx.stockMove.updateMany({ where: { siteId: newMainId }, data: { siteId: null } });
  }

  remove(who: AuthUser, id: string) {
    requireLevel(who, 'warehouse', 'edit');
    return this.prisma.tx(async (tx) => {
      const site = await tx.warehouseSite.findUnique({ where: { id } });
      if (!site) throw DomainError.notFound('That warehouse');
      if (await tx.invoice.count({ where: { warehouseId: id } }))
        throw DomainError.conflict('This warehouse is linked to dealer invoices and cannot be removed.');
      if (!site.main) {
        // what the site really holds after shortfalls at the main site are taken from it
        const { qty } = await this.stockBySite(tx);
        const holds = [...qty.values()].some((m) => !(m.get(id) ?? d(0)).isZero());
        if (holds) throw DomainError.badRequest(`${site.name} still holds stock. Move it to another warehouse first.`);
      }
      const used = await tx.stockTransfer.count({ where: { OR: [{ fromId: id }, { toId: id }] } });
      await tx.stockMove.updateMany({ where: { siteId: id }, data: { siteId: null } });
      if (used === 0) await tx.warehouseSite.delete({ where: { id } });
      else await tx.warehouseSite.update({ where: { id }, data: { name: `${site.name} (removed)`, main: false, code: null } });
      if (site.main) {
        // the next site becomes main; its goods now count as the main site's
        const next = await tx.warehouseSite.findFirst({ where: { id: { not: id } }, orderBy: { name: 'asc' } });
        if (next) {
          await tx.warehouseSite.update({ where: { id: next.id }, data: { main: true } });
          await this.rehomeMainMoves(tx, next.id);
        }
      }
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'warehouse.removed', target: `warehouse:${id}` });
      return { ok: true as const };
    });
  }

  // ---------------------------------------------------------------- stock per site
  async stock(who: AuthUser, q: StockQueryDto) {
    requireLevel(who, ['warehouse', 'products'], 'view');
    const where: Prisma.ProductWhereInput = {
      archived: false,
      ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { code: { contains: q.q, mode: 'insensitive' } }] } : {}),
      ...(q.supplierId ? { purchases: { some: { supplierId: q.supplierId } } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.product.findMany({ where, orderBy: { name: 'asc' }, ...skipTake(q), select: { id: true, code: true, name: true, unit: true, kind: true, stock: true, lowAt: true, cost: true } }),
      this.prisma.product.count({ where }),
    ]);
    const { qty, sites } = await this.stockBySite(this.prisma, rows.map((r) => r.id), rows);
    const cost = seesCost(who);
    const items = rows.map(({ cost: c, ...p }) => {
      const per = qty.get(p.id) ?? new Map<string, Dec>();
      const bySite = Object.fromEntries(sites.map((s) => [s.id, per.get(s.id) ?? d(0)]));
      return { ...p, bySite, ...(q.siteId ? { here: bySite[q.siteId] ?? d(0) } : {}), ...(cost ? { cost: c, value: p.stock.times(c) } : {}) };
    });
    return { ...toPage(items, total, q), sites: sites.map((s) => ({ id: s.id, label: siteLabel(s), main: s.main })) };
  }

  // ---------------------------------------------------------------- transfers
  async transfers(who: AuthUser, q: TransferListQueryDto) {
    requireLevel(who, ['warehouse', 'products'], 'view');
    const where: Prisma.StockTransferWhereInput = {
      ...(dayRange(q.from, q.to) ? { date: dayRange(q.from, q.to) } : {}),
      ...(q.siteId ? { OR: [{ fromId: q.siteId }, { toId: q.siteId }] } : {}),
      ...(q.q ? { number: { contains: q.q, mode: 'insensitive' } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.stockTransfer.findMany({ where, orderBy: [{ date: 'desc' }, { number: 'desc' }], ...skipTake(q) }),
      this.prisma.stockTransfer.count({ where }),
    ]);
    return toPage(rows, total, q);
  }

  transfer(who: AuthUser, dto: TransferDto) {
    requireLevel(who, 'warehouse', 'edit');
    if (dto.fromId === dto.toId) throw DomainError.badRequest('Pick two different warehouses.');
    if (new Set(dto.lines.map((l) => l.productId)).size !== dto.lines.length) throw DomainError.badRequest('An item is in the list twice.');
    const date = pastDay(dto.date);
    return this.prisma.tx(async (tx) => {
      const ids = dto.lines.map((l) => l.productId);
      await lockProducts(tx, ids);
      const [from, to] = await Promise.all([tx.warehouseSite.findUnique({ where: { id: dto.fromId } }), tx.warehouseSite.findUnique({ where: { id: dto.toId } })]);
      if (!from || !to) throw DomainError.badRequest('That warehouse does not exist.');
      const { qty } = await this.stockBySite(tx, ids);
      const products = new Map((await tx.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, unit: true } })).map((p) => [p.id, p]));
      for (const l of dto.lines) {
        const p = products.get(l.productId);
        if (!p) throw DomainError.badRequest('One of the items does not exist.');
        const have = qty.get(p.id)?.get(from.id) ?? d(0);
        if (round3(l.qty).greaterThan(have)) throw DomainError.badRequest(`Only ${have.toNumber()} ${p.unit} of ${p.name} in ${siteLabel(from)}.`);
      }
      const number = docNo('TR', await nextNo(tx, 'transfer'), 3);
      const t = await tx.stockTransfer.create({ data: { number, date, fromId: from.id, toId: to.id, note: dto.note, by: who.name, lines: dto.lines } });
      const fromSite = from.main ? null : from.id;
      const toSite = to.main ? null : to.id;
      // −qty at the source and +qty at the destination: Product.stock does not change
      await moveStockMany(tx, dto.lines.flatMap((l) => [
        { productId: l.productId, qty: -l.qty, kind: 'transfer_out' as const, date, refType: 'StockTransfer', refId: t.id, refNo: number, siteId: fromSite, by: who.userId },
        { productId: l.productId, qty: l.qty, kind: 'transfer_in' as const, date, refType: 'StockTransfer', refId: t.id, refNo: number, siteId: toSite, by: who.userId },
      ]));
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'stock.transferred', target: `transfer:${t.id}`, detail: { number, from: from.id, to: to.id } });
      return t;
    });
  }

  /** Undo a move while the goods are still in the warehouse they went to. */
  cancelTransfer(who: AuthUser, id: string) {
    requireLevel(who, 'warehouse', 'edit');
    return this.prisma.tx(async (tx) => {
      const t = await tx.stockTransfer.findUnique({ where: { id } });
      if (!t) throw DomainError.notFound('That transfer');
      const lines = t.lines as { productId: string; qty: number }[];
      await lockProducts(tx, lines.map((l) => l.productId));
      const { qty } = await this.stockBySite(tx, lines.map((l) => l.productId));
      for (const l of lines) {
        if ((qty.get(l.productId)?.get(t.toId) ?? d(0)).lessThan(round3(l.qty))) {
          throw DomainError.badRequest('Some goods from this move have already left the warehouse; move them back instead.');
        }
      }
      await tx.stockMove.deleteMany({ where: { refType: 'StockTransfer', refId: t.id } });
      await tx.stockTransfer.delete({ where: { id: t.id } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'stock.transfer_cancelled', target: `transfer:${t.id}`, detail: { number: t.number, date: fromDbDate(t.date) } });
      return { ok: true as const };
    });
  }
}
