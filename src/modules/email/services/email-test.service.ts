import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain.error.js';
import { loadEnv } from '../../../core/config/env.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import type { TestEmailDto } from '../dto/emails.dto.js';
import { EmailOutboxService } from './email-outbox.service.js';
import { EmailSenderService } from './email-sender.service.js';

/**
 * "Send a test email" for admins setting up SMTP/Resend: it goes through the real queue and
 * sender, and answers with the actual result – sent, or the provider's error – right away.
 */
@Injectable()
export class EmailTestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: EmailOutboxService,
    private readonly sender: EmailSenderService,
    private readonly audit: AuditService,
  ) {}

  async sendTest(who: AuthUser, dto: TestEmailDto) {
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: who.userId }, select: { email: true, name: true } });
    const to = dto.to ?? me.email;
    if (!to) throw DomainError.badRequest('Your account has no email. Give an address to send the test to.');

    const id = await this.outbox.queue({ to, toName: me.name, template: 'test', data: { name: me.name }, createdBy: who.userId });
    await this.audit.record(who, { action: 'email.test', target: `email:${id}` });
    const result = await this.sender.sendNow(id!);
    return { ...result, driver: loadEnv().MAIL_DRIVER };
  }
}
