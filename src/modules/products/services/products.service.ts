import { Injectable } from '@nestjs/common';
import { Prisma, type Product } from '@prisma/client';
import { todayISO, toDbDate } from '../../../common/dates.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { d, round3 } from '../../../common/money.js';
import { skipTake, toPage } from '../../../common/pagination.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { bumpBooksVersion, lockProducts } from '../../../infra/prisma/counters.js';
import { PrismaService, type Tx } from '../../../infra/prisma/prisma.service.js';
import { roleOf, type AuthUser } from '../../auth/types/auth-context.js';
import { scanKey } from '../../barcode/domain/barcode.js';
import { canSee, levelFor, type PageId } from '../../roles/domain/permissions.js';
import type { AdjustStockDto, ProductDto, ProductListQueryDto, UpdateProductDto } from '../dto/products.dto.js';

/** Raw materials have their own screen; everything else is "Products and stock". */
const pageOf = (kind: string): PageId => (kind === 'raw' ? 'raw-materials' : 'products');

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
  private shape(who: AuthUser, p: Product) {
    const { cost, legacyId: _legacy, ...rest } = p;
    return canSee(roleOf(who), 'cost') ? { ...rest, cost } : rest;
  }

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
  private visibleKinds(who: AuthUser): ('finished' | 'raw' | 'packaging')[] {
    const can = (kind: string) => levelFor(roleOf(who), who.employeeId, pageOf(kind)) !== 'none';
    return (['finished', 'packaging', 'raw'] as const).filter(can);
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
    const p = await this.prisma.product.findUnique({ where: { id } });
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
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'product.created', target: `product:${p.id}` });
      return this.shape(who, p);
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

      const p = await tx.product.update({ where: { id }, data });
      if (dto.cost !== undefined && !d(dto.cost).equals(cur.cost)) {
        // docs 04 §4.15: a cost change always leaves an update note
        await tx.changeNote.create({
          data: { date: toDbDate(todayISO()), area: 'costing', subject: `Cost of ${p.name}`, from: cur.cost.toString(), to: p.cost.toString(), note: 'Changed on the product form', by: who.name },
        });
      }
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'product.updated', target: `product:${id}`, detail: { fields: Object.keys(data) } });
      return this.shape(who, p);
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
      return { productId: p.id, stock: updated.stock, warning: updated.stock.isNegative() ? `${p.name} is now below zero.` : null };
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
}
