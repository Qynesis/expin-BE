import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { loadEnv } from '../../../core/config/env.js';
import { isPermanentMailError, MailDelivery } from '../../../infra/mail/mail-delivery.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { afterFailure, errorSummary } from '../domain/email-retry.js';
import { isSensitiveTemplate, renderEmail, UnknownTemplateError, type TemplateContext } from '../domain/email-templates.js';

interface Claimed {
  id: string;
  to: string;
  toName: string;
  template: string;
  data: Prisma.JsonValue;
  attempts: number;
}

const BATCH = 10;
const CLAIM_MINUTES = 5;
const HOUR = 3_600_000;

/**
 * Delivers queued emails. Runs in every server process, safely:
 *
 *   claim    one UPDATE … FOR UPDATE SKIP LOCKED marks up to 10 due emails as "sending" for 5 minutes,
 *            so two processes never take the same email; a crashed process's claim simply expires
 *   send     through nodemailer (infra/mail), with the email's id as Message-ID
 *   scrub    emails holding a secret (a verification code) lose their data once sent or failed
 *   result   sent → done; failed → retried later (1 min … 6 h), or marked failed after
 *            EMAIL_MAX_ATTEMPTS or at once for a permanent error (e.g. the address was rejected)
 *   tidy     once an hour, sent emails older than EMAIL_KEEP_DAYS are deleted
 *
 * The database being down only delays email: the next tick tries again. Nothing here can crash the server.
 */
@Injectable()
export class EmailSenderService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Email');
  private readonly env = loadEnv();
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<unknown> | null = null;
  private stopped = false;
  private lastPurge = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly delivery: MailDelivery,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => this.tick(), this.env.EMAIL_POLL_MS);
    this.timer.unref(); // never keeps the process alive on shutdown
  }

  /** Stop polling and let an email in flight finish, so nothing is half-sent. */
  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    clearInterval(this.timer);
    await this.running;
  }

  /** Send now instead of at the next tick – for emails people are waiting for (codes). */
  kick(): void {
    this.tick();
  }

  private tick(): void {
    if (this.running || this.stopped) return;
    this.running = this.runOnce()
      .catch((err: unknown) => this.logger.error({ err }, 'Email sender run failed – will try again'))
      .finally(() => (this.running = null));
  }

  /** Send what is due now. Returns how many emails were handled. */
  async runOnce(): Promise<number> {
    const batch = await this.claim();
    if (batch.length) {
      const ctx = await this.context();
      for (const m of batch) await this.deliver(m, ctx);
    }
    await this.purgeOld();
    return batch.length;
  }

  /** Deliver one queued email now and return its row (used by the admin's test email). */
  async sendNow(id: string) {
    const [m] = await this.claim(id);
    if (m) await this.deliver(m, await this.context());
    return this.prisma.emailMessage.findUniqueOrThrow({
      where: { id },
      select: { id: true, to: true, subject: true, status: true, attempts: true, lastError: true, sentAt: true },
    });
  }

  private claim(onlyId?: string): Promise<Claimed[]> {
    return this.prisma.$queryRaw<Claimed[]>`
      UPDATE "EmailMessage"
      SET status = 'sending', "lockedUntil" = now() + make_interval(mins => ${CLAIM_MINUTES}::int),
          attempts = attempts + 1, "updatedAt" = now()
      WHERE id IN (
        SELECT id FROM "EmailMessage"
        WHERE ((status = 'queued' AND "nextAttemptAt" <= now()) OR (status = 'sending' AND "lockedUntil" < now()))
          ${onlyId ? Prisma.sql`AND id = ${onlyId}::uuid` : Prisma.empty}
        ORDER BY "nextAttemptAt"
        LIMIT ${BATCH}
        FOR UPDATE SKIP LOCKED)
      RETURNING id, "to", "toName", template, data, attempts`;
  }

  private async context(): Promise<TemplateContext> {
    const company = await this.prisma.company.findUnique({ where: { id: 1 }, select: { name: true } });
    return { company: company?.name ?? this.env.COMPANY_NAME, appUrl: this.env.APP_URL };
  }

  private async deliver(m: Claimed, ctx: TemplateContext): Promise<void> {
    let subject = '';
    // an email carrying a secret (a verification code) keeps it only until it is sent or given up on
    const scrub = isSensitiveTemplate(m.template) ? { data: {} as Prisma.InputJsonValue } : {};
    try {
      const email = renderEmail(m.template, m.data, ctx);
      subject = email.subject;
      const result = await this.delivery.send({
        id: m.id,
        to: { name: m.toName || undefined, address: m.to },
        subject: email.subject,
        html: email.html,
        text: email.text,
      });
      await this.prisma.emailMessage.update({
        where: { id: m.id },
        data: { status: 'sent', subject, sentAt: new Date(), lockedUntil: null, lastError: null, providerMessageId: result.messageId, ...scrub },
      });
    } catch (err) {
      const permanent = err instanceof UnknownTemplateError || isPermanentMailError(err);
      const next = afterFailure(m.attempts, this.env.EMAIL_MAX_ATTEMPTS, permanent);
      const lastError = errorSummary(err);
      await this.prisma.emailMessage.update({
        where: { id: m.id },
        data: { ...next, subject, lockedUntil: null, lastError, ...(next.status === 'failed' ? scrub : {}) },
      });
      const log = { emailId: m.id, template: m.template, attempt: m.attempts, err: lastError };
      if (next.status === 'failed') this.logger.error(log, 'Email failed for good – an admin can retry it');
      else this.logger.warn(log, 'Email not sent – will retry');
    }
  }


  private async purgeOld(): Promise<void> {
    if (Date.now() - this.lastPurge < HOUR) return;
    this.lastPurge = Date.now();
    const before = new Date(Date.now() - this.env.EMAIL_KEEP_DAYS * 24 * HOUR);
    const r = await this.prisma.emailMessage.deleteMany({ where: { status: 'sent', createdAt: { lt: before } } });
    if (r.count) this.logger.log(`Deleted ${r.count} sent email(s) older than ${this.env.EMAIL_KEEP_DAYS} days`);
  }
}
