import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { DomainError } from '../../../common/errors/domain.error.js';
import { normalizeEmail } from '../../../common/identity.js';
import { skipTake, toPage } from '../../../common/pagination.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { PrismaService, type Tx } from '../../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { isSensitiveTemplate, type TemplateData, type TemplateKey } from '../domain/email-templates.js';
import type { EmailListQueryDto } from '../dto/emails.dto.js';

export interface QueueEmail<K extends TemplateKey> {
  /** No address (a phone-only account) → nothing is queued. */
  to: string | null | undefined;
  toName?: string;
  template: K;
  data: TemplateData<K>;
  /** Who caused it; null for the system. */
  createdBy?: string | null;
}

/** What the email log shows (everything except the template data). */
const LOG_FIELDS = {
  id: true, to: true, toName: true, template: true, subject: true, status: true, attempts: true,
  nextAttemptAt: true, lastError: true, providerMessageId: true, sentAt: true, createdBy: true, createdAt: true,
} satisfies Prisma.EmailMessageSelect;

/**
 * The email outbox. Every part of the system that wants to send an email calls queue() – inside its
 * own transaction when it has one, so the email exists exactly when the change it describes does.
 * EmailSenderService delivers the rows.
 */
@Injectable()
export class EmailOutboxService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Queue an email. Pass `tx` to make it part of the caller's transaction. */
  async queue<K extends TemplateKey>(msg: QueueEmail<K>, tx?: Tx): Promise<string | null> {
    const to = msg.to ? normalizeEmail(msg.to) : null;
    if (!to) return null;
    const row = await (tx ?? this.prisma).emailMessage.create({
      data: {
        to,
        toName: msg.toName ?? '',
        template: msg.template,
        data: msg.data as Prisma.InputJsonValue,
        createdBy: msg.createdBy ?? null,
      },
      select: { id: true },
    });
    return row.id;
  }

  async list(q: EmailListQueryDto) {
    const where: Prisma.EmailMessageWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.to ? { to: { contains: q.to.toLowerCase() } } : {}),
      ...(q.template ? { template: q.template } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.emailMessage.findMany({ where, select: LOG_FIELDS, orderBy: { createdAt: 'desc' }, ...skipTake(q) }),
      this.prisma.emailMessage.count({ where }),
    ]);
    return toPage(items, total, q);
  }

  /** Put a failed email back in the queue, as if new. */
  async retry(who: AuthUser, id: string) {
    const msg = await this.prisma.emailMessage.findUnique({ where: { id }, select: { template: true } });
    if (msg && isSensitiveTemplate(msg.template)) {
      throw DomainError.badRequest('Verification-code emails cannot be sent again. The person asks for a new code.');
    }
    const r = await this.prisma.emailMessage.updateMany({
      where: { id, status: 'failed' },
      data: { status: 'queued', attempts: 0, nextAttemptAt: new Date(), lastError: null, lockedUntil: null },
    });
    if (r.count === 0) {
      const exists = await this.prisma.emailMessage.findUnique({ where: { id }, select: { status: true } });
      if (!exists) throw DomainError.notFound('That email');
      throw DomainError.badRequest(`Only failed emails can be retried (this one is ${exists.status}).`);
    }
    await this.audit.record(who, { action: 'email.retried', target: `email:${id}` });
    return this.prisma.emailMessage.findUniqueOrThrow({ where: { id }, select: LOG_FIELDS });
  }
}
