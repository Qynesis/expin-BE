import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain.error.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import type { UpdateCompanyDto } from '../dto/company.dto.js';

const PROFILE = {
  name: true, tagline: true, phone: true, address: true, invoicePrefix: true, invoiceNote: true,
  logoUrl: true, businessTypes: true, booksVersion: true, updatedAt: true,
} as const;

/** The company profile – the single Company row (id = 1), created on first start. */
@Injectable()
export class CompanyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async get() {
    const c = await this.prisma.company.findUnique({ where: { id: 1 }, select: PROFILE });
    if (!c) throw new DomainError(503, 'The company is not set up yet. Restart the server once the database is ready.');
    return c;
  }

  update(who: AuthUser, dto: UpdateCompanyDto) {
    return this.prisma.tx(async (tx) => {
      const c = await tx.company.update({ where: { id: 1 }, data: { ...dto, booksVersion: { increment: 1 } }, select: PROFILE });
      await this.audit.inTx(tx, who, { action: 'company.updated', target: 'company', detail: { fields: Object.keys(dto) } });
      return c;
    });
  }
}
