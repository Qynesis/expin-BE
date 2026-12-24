import { Injectable } from '@nestjs/common';
import { Prisma, type Product } from '@prisma/client';
import { todayISO, toDbDate } from '../../../common/dates.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { d, round3 } from '../../../common/money.js';
import { skipTake, toPage } from '../../../common/pagination.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { bumpBooksVersion, lockProducts } from '../../../infra/prisma/counters.js';
import { PrismaService, type Tx } from '../../../infra/prisma/prisma.service.js';
import { moveStock } from '../../../infra/prisma/stock.js';
import { roleOf, type AuthUser } from '../../auth/types/auth-context.js';
import { scanKey } from '../../barcode/domain/barcode.js';
import { canSee, levelFor, type PageId } from '../../roles/domain/permissions.js';
import type { AdjustStockDto, ProductDto, ProductListQueryDto, UpdateProductDto } from '../dto/products.dto.js';

/** Raw materials have their own screen; everything else is "Products and stock". */
/** Raw materials and gift items live on the Raw materials screen (docs 14 §7); the rest on Products. */
const pageOf = (kind: string): PageId => (kind === 'raw' || kind === 'gift' ? 'raw-materials' : 'products');

/**
 * Products and stock (docs 04 §4.2). Product.stock is a cached total: every change to it writes a
 * StockMove in the same transaction, and the rows are locked in id order first.
 */
@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private assertLevel(who: AuthUser, kind: string, level: 'view' | 'edit'): void {
    const have = levelFor(roleOf(who), who.employeeId, pageOf(kind));
    if (level === 'edit' ? have !== 'edit' : have === 'none') {
      throw DomainError.forbidden(have === 'view' ? 'Your role is view-only here.' : 'You do not have access to this screen.');
    }
  }

  /** Buying prices are removed for roles without "see costs" (docs 04 §4.20) – not only hidden in the UI. */
  private shape(who: AuthUser, p: Product & { recipe?: { materialId: string; qty: Prisma.Decimal }[]; suppliers?: { supplierId: string }[] }) {
    const { cost, legacyId: _legacy, recipe, suppliers, ...rest } = p;
    const extra = {
      ...(recipe ? { recipe: recipe.map((r) => ({ productId: r.materialId, qty: r.qty })) } : {}),
      ...(suppliers ? { supplierIds: suppliers.map((x) => x.supplierId) } : {}),
    };
    return canSee(roleOf(who), 'cost') ? { ...rest, ...extra, cost } : { ...rest, ...extra };
  }

  /** Replace the recipe and/or usual suppliers when given (undefined leaves them as they are). */
  private async saveLinks(tx: Tx, productId: string, dto: { recipe?: { productId: string; qty: number }[]; supplierIds?: string[] }) {
    if (dto.recipe) {
      if (dto.recipe.some((r) => r.productId === productId)) throw DomainError.badRequest('A product cannot be a material of itself.');
      const ids = dto.recipe.map((r) => r.productId);
      if (ids.length && (await tx.product.count({ where: { id: { in: ids } } })) !== ids.length) throw DomainError.badRequest('One of the materials does not exist.');
      await tx.recipeLine.deleteMany({ where: { productId } });
      if (ids.length) await tx.recipeLine.createMany({ data: dto.recipe.map((r) => ({ productId, materialId: r.productId, qty: round3(r.qty) })) });
    }
    if (dto.supplierIds) {
      const ids = [...new Set(dto.supplierIds)];
      if (ids.length && (await tx.supplier.count({ where: { id: { in: ids } } })) !== ids.length) throw DomainError.badRequest('One of the suppliers does not exist.');
      await tx.productSupplier.deleteMany({ where: { productId } });
      if (ids.length) await tx.productSupplier.createMany({ data: ids.map((supplierId) => ({ productId, supplierId })) });
    }
  }

  private links = { recipe: { select: { materialId: true, qty: true } }, suppliers: { select: { supplierId: true } } } as const;

  /** A barcode or code belongs to one product only (also enforced by unique indexes). */
  private async assertCodesFree(tx: Tx, codes: { code?: string; barcode?: string | null }, exceptId?: string) {
    for (const value of [codes.barcode, codes.code]) {
      if (!value) continue;
      const key = scanKey(value);
      const rows = await tx.$queryRaw<{ name: string }[]>`
        SELECT name FROM "Product"
        WHERE (lower(replace(coalesce(barcode, ''), ' ', '')) = ${key} OR lower(replace(code, ' ', '')) = ${key})
          ${exceptId ? Prisma.sql`AND id <> ${exceptId}::uuid` : Prisma.empty}
        LIMIT 1`;
      if (rows.length) throw DomainError.conflict(`"${value}" is already used by ${rows[0].name}.`);
    }
  }

  private async assertCategory(tx: Tx, categoryId: string) {
    if (!(await tx.category.findUnique({ where: { id: categoryId }, select: { id: true } }))) throw DomainError.badRequest('That category does not exist.');
  }

  /** The kinds this person may see: raw materials need the raw-materials screen, the rest need products. */
  private visibleKinds(who: AuthUser): ('finished' | 'raw' | 'packaging' | 'gift')[] {
    const can = (kind: string) => levelFor(roleOf(who), who.employeeId, pageOf(kind)) !== 'none';
    return (['finished', 'packaging', 'raw', 'gift'] as const).filter(can);
  }

  async list(who: AuthUser, q: ProductListQueryDto) {
    if (q.kind) this.assertLevel(who, q.kind, 'view');
    const kinds = q.kind ? [q.kind] : this.visibleKinds(who);
    if (kinds.length === 0) throw DomainError.forbidden('You do not have access to this screen.');
    const where: Prisma.ProductWhereInput = {
      archived: q.archived ?? false,
      kind: { in: kinds },
      ...(q.categoryId ? { categoryId: q.categoryId } : {}),
      ...(q.lowStock ? { lowAt: { gt: 0 }, stock: { lte: this.prisma.product.fields.lowAt } } : {}),
      ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { code: { contains: q.q, mode: 'insensitive' } }, { barcode: q.q }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.product.findMany({ where, orderBy: { name: 'asc' }, ...skipTake(q) }),
      this.prisma.product.count({ where }),
    ]);
    return toPage(rows.map((p) => this.shape(who, p)), total, q);
  }

  async get(who: AuthUser, id: string) {
    const p = await this.prisma.product.findUnique({ where: { id }, include: this.links });
    if (!p) throw DomainError.notFound('That product');
    this.assertLevel(who, p.kind, 'view');
    return this.shape(who, p);
  }

  create(who: AuthUser, dto: ProductDto) {
    this.assertLevel(who, dto.kind, 'edit');
    return this.prisma.tx(async (tx) => {
      await this.assertCodesFree(tx, dto);
      if (dto.categoryId) await this.assertCategory(tx, dto.categoryId);
      const p = await tx.product.create({
        data: {
          code: dto.code, name: dto.name, categoryId: dto.categoryId ?? null, kind: dto.kind, unit: dto.unit, pack: dto.pack,
          cost: d(dto.cost ?? 0), price: d(dto.price), lowAt: d(dto.lowAt), sources: dto.sources,
          barcode: dto.barcode ?? null, perCarton: dto.perCarton == null ? null : d(dto.perCarton),
          custom: dto.custom as Prisma.InputJsonValue,
        },
      });
      await this.saveLinks(tx, p.id, dto);
      if (dto.openingStock && dto.openingStock > 0) {
        // goods already on the shelf: an opening move keeps SUM(StockMove) = stock (docs 04 §4.2)
        await moveStock(tx, { productId: p.id, qty: dto.openingStock, kind: 'opening', date: toDbDate(todayISO()), refType: 'Product', refId: p.id, refNo: 'Opening stock', unitCost: dto.cost ?? 0, by: who.userId });
      }
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'product.created', target: `product:${p.id}` });
      return this.shape(who, await tx.product.findUniqueOrThrow({ where: { id: p.id }, include: this.links }));
    });
  }

  update(who: AuthUser, id: string, dto: UpdateProductDto) {
    return this.prisma.tx(async (tx) => {
      const cur = await tx.product.findUnique({ where: { id } });
      if (!cur) throw DomainError.notFound('That product');
      // edit rights on the product as it is AND on what it becomes (finished ↔ raw are different screens)
      this.assertLevel(who, cur.kind, 'edit');
      if (dto.kind && dto.kind !== cur.kind) this.assertLevel(who, dto.kind, 'edit');
      if (dto.cost !== undefined && !canSee(roleOf(who), 'cost')) throw DomainError.forbidden('Your role cannot change costs.');
      await this.assertCodesFree(tx, { code: dto.code, barcode: dto.barcode }, id);
      if (dto.categoryId) await this.assertCategory(tx, dto.categoryId);

      const data: Prisma.ProductUncheckedUpdateInput = {};
      for (const k of ['code', 'name', 'categoryId', 'kind', 'unit', 'pack', 'sources', 'barcode'] as const) {
        if (dto[k] !== undefined) (data as Record<string, unknown>)[k] = dto[k];
      }
      if (dto.cost !== undefined) data.cost = d(dto.cost);
      if (dto.price !== undefined) data.price = d(dto.price);
      if (dto.lowAt !== undefined) data.lowAt = d(dto.lowAt);
      if (dto.perCarton !== undefined) data.perCarton = dto.perCarton == null ? null : d(dto.perCarton);
      if (dto.custom !== undefined) data.custom = dto.custom as Prisma.InputJsonValue;

      if (dto.recipe?.length && (dto.kind ?? cur.kind) === 'raw') throw DomainError.badRequest('A raw material has no recipe.');
      const p = await tx.product.update({ where: { id }, data, include: this.links });
      await this.saveLinks(tx, id, dto);
      if (dto.cost !== undefined && !d(dto.cost).equals(cur.cost)) {
        // docs 04 §4.15: a cost change always leaves an update note
        await tx.changeNote.create({
          data: { date: toDbDate(todayISO()), area: 'costing', subject: `Cost of ${p.name}`, from: cur.cost.toString(), to: p.cost.toString(), note: 'Changed on the product form', by: who.name },
        });
      }
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'product.updated', target: `product:${id}`, detail: { fields: [...Object.keys(data), ...(dto.recipe ? ['recipe'] : []), ...(dto.supplierIds ? ['supplierIds'] : [])] } });
      return this.shape(who, dto.recipe || dto.supplierIds ? await tx.product.findUniqueOrThrow({ where: { id }, include: this.links }) : p);
    });
  }

  /** Products that were used are archived, never deleted (docs 02 §2.2). */
  setArchived(who: AuthUser, id: string, archived: boolean) {
    return this.prisma.tx(async (tx) => {
      const cur = await tx.product.findUnique({ where: { id }, select: { kind: true } });
      if (!cur) throw DomainError.notFound('That product');
      this.assertLevel(who, cur.kind, 'edit');
      const p = await tx.product.update({ where: { id }, data: { archived } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: archived ? 'product.archived' : 'product.restored', target: `product:${id}` });
      return this.shape(who, p);
    });
  }

  /**
   * Delete a product that was never used: no stock moves, bills, purchases, orders or shipments.
   * Anything with a history is kept for the records – archive it instead.
   */
  remove(who: AuthUser, id: string) {
    return this.prisma.tx(async (tx) => {
      const cur = await tx.product.findUnique({ where: { id }, select: { kind: true, name: true } });
      if (!cur) throw DomainError.notFound('That product');
      this.assertLevel(who, cur.kind, 'edit');
      try {
        await tx.product.delete({ where: { id } });
      } catch (e) {
        // a foreign key from any record that uses it (P2003), or a required relation (P2014)
        if (e instanceof Prisma.PrismaClientKnownRequestError && (e.code === 'P2003' || e.code === 'P2014')) {
          throw DomainError.badRequest(`${cur.name} is used in records, so it is kept. Archive it instead.`);
        }
        throw e;
      }
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'product.removed', target: `product:${id}`, detail: { name: cur.name } });
      return { ok: true as const };
    });
  }

  /** docs 03 adjustStock: + or − with a reason. May go below zero (a warning, docs 02 §2.3). */
  adjustStock(who: AuthUser, dto: AdjustStockDto) {
    if (dto.date > todayISO()) throw DomainError.badRequest('The date cannot be in the future.');
    return this.prisma.tx(async (tx) => {
      await lockProducts(tx, [dto.productId]);
      const p = await tx.product.findUnique({ where: { id: dto.productId } });
      if (!p) throw DomainError.notFound('That product');
      this.assertLevel(who, p.kind, 'edit');

      const q = round3(dto.qty);
      const date = toDbDate(dto.date);
      const adj = await tx.stockAdjustment.create({ data: { date, productId: p.id, qty: q, reason: dto.reason, note: dto.note } });
      await tx.stockMove.create({
        data: { productId: p.id, date, qty: q, kind: 'adjustment', unitCost: p.cost, refType: 'StockAdjustment', refId: adj.id, refNo: dto.reason.slice(0, 40), createdBy: who.userId },
      });
      const updated = await tx.product.update({ where: { id: p.id }, data: { stock: { increment: q } } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'stock.adjusted', target: `product:${p.id}`, detail: { qty: q.toString(), reason: dto.reason } });
      return { id: adj.id, productId: p.id, stock: updated.stock, warning: updated.stock.isNegative() ? `${p.name} is now below zero.` : null };
    });
  }

  /** Stock history: the StockMove ledger for one product, newest first. */
  async stockMoves(who: AuthUser, id: string, q: { page: number; size: number }) {
    const p = await this.prisma.product.findUnique({ where: { id }, select: { kind: true } });
    if (!p) throw DomainError.notFound('That product');
    this.assertLevel(who, p.kind, 'view');
    const showCost = canSee(roleOf(who), 'cost');
    const [rows, total] = await Promise.all([
      this.prisma.stockMove.findMany({ where: { productId: id }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], ...skipTake(q) }),
      this.prisma.stockMove.count({ where: { productId: id } }),
    ]);
    return toPage(rows.map(({ unitCost, ...m }) => (showCost ? { ...m, unitCost } : m)), total, q);
  }

  /**
   * The stock check (docs 04 §4.2, 07 §7.7): every product's stock must equal the sum of its stock
   * ledger. Any row here means a change moved one without the other – investigate before it grows.
   * One query; cheap enough to run on demand or from a daily job.
   */
  async stockCheck(who: AuthUser) {
    const role = roleOf(who);
    if (!(['products', 'raw-materials', 'warehouse'] as PageId[]).some((pg) => levelFor(role, who.employeeId, pg) !== 'none')) {
      throw DomainError.forbidden('You do not have access to this screen.');
    }
    const rows = await this.prisma.$queryRaw<{ id: string; name: string; code: string; unit: string; stock: Prisma.Decimal; ledger: Prisma.Decimal; moves: bigint }[]>`
      SELECT p.id, p.name, p.code, p.unit, p.stock, COALESCE(m.total, 0) AS ledger, COALESCE(m.n, 0) AS moves
      FROM "Product" p
      LEFT JOIN (SELECT "productId", SUM(qty) AS total, COUNT(*) AS n FROM "StockMove" GROUP BY "productId") m ON m."productId" = p.id
      WHERE p.stock <> COALESCE(m.total, 0)
      ORDER BY abs(p.stock - COALESCE(m.total, 0)) DESC`;
    const [{ n }] = await this.prisma.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM "Product"`;
    return {
      ok: rows.length === 0,
      checked: Number(n),
      differences: rows.map((r) => ({ productId: r.id, name: r.name, code: r.code, unit: r.unit, stock: r.stock, ledger: r.ledger, difference: r.stock.minus(r.ledger), moves: Number(r.moves) })),
    };
  }
}
