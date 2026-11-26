import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain.error.js';
import { parseIdentifier } from '../../../common/identity.js';
import { loadEnv } from '../../../core/config/env.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { hashPassword } from '../../../infra/crypto/password.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { SessionService, type ClientMeta } from '../../auth/services/session.service.js';
import { EmailOutboxService } from '../../email/services/email-outbox.service.js';
import { EmailSenderService } from '../../email/services/email-sender.service.js';
import { codeMatches, hashCode, newCode } from '../domain/reset-code.js';
import type { ForgotPasswordDto, ResetPasswordDto, VerifyCodeDto } from '../dto/password.dto.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** At most one code a minute, five an hour, per account. */
const COOLDOWN_MS = MINUTE;
const MAX_PER_HOUR = 5;

const SENT = 'If an account with that email or phone number exists, we have sent a 6-digit code to its email.';
const WRONG = 'The code is wrong or has expired. Ask for a new one.';
const TOO_MANY = 'Too many wrong codes. Ask for a new one.';

type Found = { user: { id: string; name: string; email: string | null; status: string }; reset: { id: string; codeHash: string } };

/**
 * "Forgot password" with an emailed 6-digit code:
 *
 *   forgot      always the same answer, so nobody can find out which emails/phones have accounts;
 *               a code is sent only to an active account with an email, at most 1/minute and
 *               5/hour; a new code cancels the previous one
 *   verify      checks a code without using it (the app's "next" step)
 *   reset       checks it again, sets the new password, ends every session, and emails a notice
 *
 * Codes expire after RESET_CODE_MINUTES, allow RESET_CODE_MAX_ATTEMPTS tries, work once, and are
 * stored only as a keyed hash. Every step is in the audit log; codes never are.
 */
@Injectable()
export class PasswordResetService {
  private readonly env = loadEnv();

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly emails: EmailOutboxService,
    private readonly sender: EmailSenderService,
    private readonly audit: AuditService,
  ) {}

  private where(login: string) {
    const id = parseIdentifier(login);
    if (!id) throw DomainError.badRequest('Enter a valid email or phone number.');
    return id.kind === 'email' ? { email: id.value } : { phone: id.value };
  }

  // ---------------------------------------------------------------- step 1

  async forgot(dto: ForgotPasswordDto, meta: ClientMeta) {
    const answer = { ok: true as const, message: SENT, expiresInMinutes: this.env.RESET_CODE_MINUTES };
    const user = await this.prisma.user.findUnique({ where: this.where(dto.login), select: { id: true, name: true, email: true, status: true } });

    if (!user || !user.email || user.status !== 'active') {
      const reason = !user ? 'unknown' : !user.email ? 'no_email' : 'on_hold';
      await this.audit.record(null, { action: 'password.forgot.ignored', target: user ? `user:${user.id}` : '', detail: { reason } }, meta);
      return answer;
    }

    const now = Date.now();
    const recent = await this.prisma.passwordReset.findMany({
      where: { userId: user.id, createdAt: { gte: new Date(now - HOUR) } },
      select: { createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
    if (recent.length >= MAX_PER_HOUR || (recent[0] && now - recent[0].createdAt.getTime() < COOLDOWN_MS)) {
      await this.audit.record(null, { action: 'password.forgot.throttled', target: `user:${user.id}` }, meta);
      return answer;
    }

    const resetId = randomUUID();
    const code = newCode();
    await this.prisma.tx(async (tx) => {
      // only the newest code works (rows are kept, expired, so the hourly limit still counts them)
      await tx.passwordReset.updateMany({ where: { userId: user.id, usedAt: null, expiresAt: { gt: new Date(now) } }, data: { expiresAt: new Date(now) } });
      await tx.passwordReset.create({
        data: {
          id: resetId,
          userId: user.id,
          codeHash: hashCode(this.env.AUTH_CODE_SECRET, resetId, code),
          expiresAt: new Date(now + this.env.RESET_CODE_MINUTES * MINUTE),
          ip: meta.ip.slice(0, 64),
        },
      });
      await this.emails.queue(
        { to: user.email, toName: user.name, template: 'password.reset_code', data: { name: user.name, code, minutes: this.env.RESET_CODE_MINUTES } },
        tx,
      );
    });
    // housekeeping: codes older than a day are useless
    await this.prisma.passwordReset.deleteMany({ where: { expiresAt: { lt: new Date(now - 24 * HOUR) } } });
    await this.audit.record(null, { action: 'password.forgot.sent', target: `user:${user.id}` }, meta);
    this.sender.kick(); // people wait for this email – don't wait for the next tick
    return answer;
  }

  // ---------------------------------------------------------------- steps 2 and 3

  /**
   * Finds the account's current code and checks it. The try is counted BEFORE comparing (one atomic
   * update), so parallel guesses cannot get more tries than allowed.
   */
  private async check(login: string, code: string, meta: ClientMeta): Promise<Found> {
    const user = await this.prisma.user.findUnique({ where: this.where(login), select: { id: true, name: true, email: true, status: true } });
    const reset = user
      ? await this.prisma.passwordReset.findFirst({
          where: { userId: user.id, usedAt: null, expiresAt: { gt: new Date() } },
          orderBy: { createdAt: 'desc' },
          select: { id: true, codeHash: true },
        })
      : null;
    if (!user || !reset) {
      codeMatches(this.env.AUTH_CODE_SECRET, 'none', code, '00'.repeat(32)); // same work as a real check
      throw DomainError.badRequest(WRONG);
    }

    const { attempts } = await this.prisma.passwordReset.update({ where: { id: reset.id }, data: { attempts: { increment: 1 } }, select: { attempts: true } });
    const max = this.env.RESET_CODE_MAX_ATTEMPTS;
    if (attempts > max) throw DomainError.badRequest(TOO_MANY);

    if (!codeMatches(this.env.AUTH_CODE_SECRET, reset.id, code, reset.codeHash)) {
      if (attempts >= max) {
        await this.prisma.passwordReset.update({ where: { id: reset.id }, data: { expiresAt: new Date() } });
        await this.audit.record(null, { action: 'password.code.blocked', target: `user:${user.id}` }, meta);
        throw DomainError.badRequest(TOO_MANY);
      }
      const left = max - attempts;
      throw DomainError.badRequest(`The code is wrong. ${left} ${left === 1 ? 'try' : 'tries'} left.`);
    }
    return { user, reset };
  }

  async verify(dto: VerifyCodeDto, meta: ClientMeta) {
    await this.check(dto.login, dto.code, meta);
    return { ok: true as const };
  }

  async reset(dto: ResetPasswordDto, meta: ClientMeta) {
    const { user, reset } = await this.check(dto.login, dto.code, meta);
    if (user.status !== 'active') throw DomainError.forbidden('Your account is on hold. Contact your admin.');

    const passwordHash = await hashPassword(dto.password); // ~60 ms of CPU, outside the transaction
    await this.prisma.tx(async (tx) => {
      const now = new Date();
      // use the code exactly once, even if two resets race
      const used = await tx.passwordReset.updateMany({ where: { id: reset.id, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
      if (used.count === 0) throw DomainError.badRequest(WRONG);
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, passwordChangedAt: now, failedLogins: 0, lockedUntil: null },
      });
      await tx.passwordReset.updateMany({ where: { userId: user.id, usedAt: null }, data: { expiresAt: now } });
      await this.emails.queue({ to: user.email, toName: user.name, template: 'account.password_changed', data: { name: user.name } }, tx);
    });

    const ended = await this.sessions.revokeUser(user.id);
    await this.audit.record(null, { action: 'password.reset.done', target: `user:${user.id}`, detail: { sessionsEnded: ended } }, meta);
    this.sender.kick();
    return { ok: true as const, message: 'Your password has been changed. Sign in with the new one.' };
  }
}
