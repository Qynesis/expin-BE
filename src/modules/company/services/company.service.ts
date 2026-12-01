import { Injectable, Logger } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain.error.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { loadEnv } from '../../../core/config/env.js';
import { newFileId } from '../../../infra/crypto/tokens.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { FileStore } from '../../../infra/storage/file-store.js';
import { decodeBase64, sniffType } from '../../files/domain/file-types.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import type { LogoDto, UpdateCompanyDto } from '../dto/company.dto.js';

const LOGO_MAX = 512 * 1024;
const logoKey = (id: string) => `logos/${id}`;

const PROFILE = {
  name: true, tagline: true, phone: true, address: true, invoicePrefix: true, invoiceNote: true,
  logoUrl: true, businessTypes: true, booksVersion: true, updatedAt: true,
} as const;

/** The company profile – the single Company row (id = 1), created on first start. */
@Injectable()
export class CompanyService {
  private readonly logger = new Logger('Company');
  private readonly prefix = `/${loadEnv().API_PREFIX}/company/logo/`;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly store: FileStore,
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

  // ---------------------------------------------------------------- logo
  /**
   * Upload the logo shown in the menu and printed on invoices. The bytes go to file storage
   * (never Postgres); Company.logoUrl becomes a public link `/api/v1/company/logo/<id>`, so an
   * <img> tag can show it without a token. The previous logo is removed after the switch.
   */
  async setLogo(who: AuthUser, dto: LogoDto) {
    const bytes = decodeBase64(dto.data);
    if (!bytes?.length) throw DomainError.badRequest('The picture could not be read. Try again.');
    if (bytes.length > LOGO_MAX) throw new DomainError(413, 'The logo is too big. Use a picture under 512 KB.');
    const real = sniffType(bytes);
    if (real !== 'image/png' && real !== 'image/jpeg' && real !== 'image/webp') throw new DomainError(415, 'The logo must be a PNG, JPEG or WebP picture.');
    const id = newFileId();
    await this.store.put(logoKey(id), bytes, real);
    try {
      const { old, company } = await this.prisma.tx(async (tx) => {
        const cur = await tx.company.findUnique({ where: { id: 1 }, select: { logoUrl: true } });
        const company = await tx.company.update({ where: { id: 1 }, data: { logoUrl: this.prefix + id, booksVersion: { increment: 1 } }, select: PROFILE });
        await this.audit.inTx(tx, who, { action: 'company.logo_set', target: 'company', detail: { size: bytes.length, type: real } });
        return { old: cur?.logoUrl ?? '', company };
      });
      await this.dropStored(old);
      return company;
    } catch (err) {
      await this.store.remove(logoKey(id)).catch((e: unknown) => this.logger.error({ err: e }, 'Orphan logo left in storage'));
      throw err;
    }
  }

  async removeLogo(who: AuthUser) {
    const { old, company } = await this.prisma.tx(async (tx) => {
      const cur = await tx.company.findUnique({ where: { id: 1 }, select: { logoUrl: true } });
      const company = await tx.company.update({ where: { id: 1 }, data: { logoUrl: '', booksVersion: { increment: 1 } }, select: PROFILE });
      await this.audit.inTx(tx, who, { action: 'company.logo_removed', target: 'company' });
      return { old: cur?.logoUrl ?? '', company };
    });
    await this.dropStored(old);
    return company;
  }

  /** The logo's bytes (public: the logo is printed on every invoice anyway). */
  async logo(id: string) {
    const c = await this.prisma.company.findUnique({ where: { id: 1 }, select: { logoUrl: true } });
    if (c?.logoUrl !== this.prefix + id) throw DomainError.notFound('That logo');
    const bytes = await this.store.read(logoKey(id));
    return { bytes, type: sniffType(bytes) ?? 'application/octet-stream' };
  }

  private async dropStored(url: string) {
    if (!url.startsWith(this.prefix)) return; // an old data URL or outside link: nothing stored
    await this.store.remove(logoKey(url.slice(this.prefix.length))).catch((e: unknown) => this.logger.warn({ err: e }, 'Old logo could not be removed from storage'));
  }
}
