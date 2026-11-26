import { Injectable } from '@nestjs/common';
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
}
