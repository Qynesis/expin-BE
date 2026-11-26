import { Injectable, Logger } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain.error.js';
import { loadEnv } from '../../../core/config/env.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { newFileId, sha256 } from '../../../infra/crypto/tokens.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { FileStore, fileKey } from '../../../infra/storage/file-store.js';
import { roleOf, type AuthUser } from '../../auth/types/auth-context.js';
import { isEditor } from '../../roles/domain/permissions.js';
import { AttachmentsService } from './attachments.service.js';
import { cleanFileName, decodeBase64, sniffType } from '../domain/file-types.js';
import type { UploadDto } from '../dto/files.dto.js';

/**
 * Stored files (receipts, slips, challans). Bytes go to Cloudinary (or the local disk in
 * development); Postgres keeps the StoredFile row.
 */
@Injectable()
export class FilesService {
  private readonly logger = new Logger('Files');
  private readonly maxBytes = loadEnv().FILE_MAX_BYTES;
  private readonly apiPrefix = loadEnv().API_PREFIX;

  constructor(
    private readonly prisma: PrismaService,
    private readonly store: FileStore,
    private readonly attachments: AttachmentsService,
    private readonly audit: AuditService,
  ) {}

  private assertEditor(who: AuthUser): void {
    if (!isEditor(roleOf(who))) throw DomainError.forbidden('Your role is view-only.');
  }

  async upload(who: AuthUser, dto: UploadDto) {
    this.assertEditor(who);

    const bytes = decodeBase64(dto.data);
    if (!bytes || bytes.length === 0) throw DomainError.badRequest('The file could not be read. Try again.');
    if (bytes.length > this.maxBytes) throw new DomainError(413, `The file is too big. The limit is ${Math.round(this.maxBytes / 1024 / 1024)} MB.`);
    const real = sniffType(bytes);
    if (!real) throw new DomainError(415, 'Only photos (JPEG, PNG, WebP, GIF) and PDF files can be attached.');
    if (real !== dto.type && !(real.startsWith('image/') && dto.type.startsWith('image/'))) {
      throw new DomainError(415, 'The file is not what its name says. Attach the original photo or PDF.');
    }

    const id = newFileId();
    const key = fileKey(id);
    await this.store.put(key, bytes, real);
    try {
      return await this.prisma.storedFile.create({
        data: { id, name: cleanFileName(dto.name), type: real, size: bytes.length, storageKey: key, sha256: sha256(bytes), uploadedBy: who.userId },
        select: { id: true, name: true, type: true, size: true },
      });
    } catch (err) {
      // no row → no orphan bytes
      await this.store.remove(key).catch((e: unknown) => this.logger.error({ err: e, key }, 'Orphan file left in storage'));
      throw err;
    }
  }

  private async find(id: string) {
    const f = await this.prisma.storedFile.findUnique({ where: { id } });
    if (!f) throw DomainError.notFound('That file');
    return f;
  }

  /** docs 03 GET /api/v1/files?id= → { name, type, data } (base64), as the app expects today. */
  async getInline(id: string) {
    const f = await this.find(id);
    const bytes = await this.store.read(f.storageKey);
    return { id: f.id, name: f.name, type: f.type, size: f.size, data: bytes.toString('base64') };
  }

  /** Raw bytes for GET /api/v1/files/:id/download. */
  async download(id: string) {
    const f = await this.find(id);
    return { name: f.name, type: f.type, bytes: await this.store.read(f.storageKey) };
  }

  /** A 5-minute signed link straight from Cloudinary, so big files skip the API. Null on local storage. */
  async link(id: string) {
    const f = await this.find(id);
    const url = await this.store.signedUrl(f.storageKey, f.name, 300);
    return { url, expiresInSeconds: url ? 300 : 0, fallback: `/${this.apiPrefix}/files/${f.id}/download` };
  }

  /** Removing a file from a form (not yet saved on a payment). Files on a payment are kept. */
  async remove(who: AuthUser, id: string) {
    this.assertEditor(who);
    const key = await this.prisma.tx(async (tx) => {
      const f = await tx.storedFile.findUnique({ where: { id } });
      if (!f) throw DomainError.notFound('That file');
      if (await this.attachments.isAttached(tx, id)) throw DomainError.conflict('This file is on a saved payment. Detach it from the payment instead.');
      await tx.storedFile.delete({ where: { id } });
      await this.audit.inTx(tx, who, { action: 'file.deleted', target: `file:${id}` });
      return f.storageKey;
    });
    await this.store.remove(key).catch((err: unknown) => this.logger.error({ err, key }, 'Could not delete file bytes'));
    return { ok: true };
  }
}
