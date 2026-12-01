import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DomainError } from '../../../common/errors/domain.error.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { bumpBooksVersion } from '../../../infra/prisma/counters.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import type { CategoryDto } from '../dto/categories.dto.js';

/** Product categories, as a tree (parentId). */
@Injectable()
export class CategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  list() {
    return this.prisma.category.findMany({ select: { id: true, name: true, parentId: true }, orderBy: { name: 'asc' } });
  }

  create(who: AuthUser, dto: CategoryDto) {
    return this.prisma.tx(async (tx) => {
      if (dto.parentId && !(await tx.category.findUnique({ where: { id: dto.parentId }, select: { id: true } }))) {
        throw DomainError.badRequest('That parent category does not exist.');
      }
      const c = await tx.category.create({ data: { name: dto.name, parentId: dto.parentId ?? null }, select: { id: true, name: true, parentId: true } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'category.created', target: `category:${c.id}` });
      return c;
    });
  }

  /** Rename or move. A category that has sub categories stays at the top level (one level deep, as the app). */
  update(who: AuthUser, id: string, dto: CategoryDto) {
    return this.prisma.tx(async (tx) => {
      const cur = await tx.category.findUnique({ where: { id }, select: { id: true, _count: { select: { children: true } } } });
      if (!cur) throw DomainError.notFound('That category');
      let parentId = dto.parentId ?? null;
      if (parentId === id) throw DomainError.badRequest('A category cannot be its own parent.');
      if (parentId && cur._count.children > 0) throw DomainError.badRequest('This category has sub categories, so it stays at the top level.');
      if (parentId) {
        const parent = await tx.category.findUnique({ where: { id: parentId }, select: { parentId: true } });
        if (!parent) throw DomainError.badRequest('That parent category does not exist.');
        if (parent.parentId) parentId = parent.parentId; // sub categories are one level deep
      }
      const c = await tx.category.update({ where: { id }, data: { name: dto.name, parentId }, select: { id: true, name: true, parentId: true } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'category.updated', target: `category:${id}` });
      return c;
    });
  }

  /** Only an empty category: no products and no sub categories. */
  remove(who: AuthUser, id: string) {
    return this.prisma.tx(async (tx) => {
      const cur = await tx.category.findUnique({ where: { id }, select: { name: true, _count: { select: { children: true, products: true } } } });
      if (!cur) throw DomainError.notFound('That category');
      if (cur._count.products || cur._count.children) {
        throw DomainError.badRequest(`${cur.name} is not empty: move its ${cur._count.products ? 'products' : 'sub categories'} first.`);
      }
      try {
        await tx.category.delete({ where: { id } });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') throw DomainError.notFound('That category');
        throw e;
      }
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'category.removed', target: `category:${id}` });
      return { ok: true as const };
    });
  }
}
