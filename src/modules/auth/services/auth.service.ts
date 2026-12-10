import { Injectable } from '@nestjs/common';
import type { Role, User } from '@prisma/client';
import { DomainError } from '../../../common/errors/domain.error.js';
import { maskEmail, maskPhone, parseIdentifier, type Identifier } from '../../../common/identity.js';
import { loadEnv } from '../../../core/config/env.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { dummyHash, hashPassword, needsRehash, verifyPassword } from '../../../infra/crypto/password.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { bumpBooksVersion } from '../../../infra/prisma/counters.js';
import { canSee, isAdmin, isSuperadmin, levelsFor, parsePerms, parseSee } from '../../roles/domain/permissions.js';
import type { AuthUser } from '../types/auth-context.js';
import { forgetSignedInUsers } from './auth-cache.js';
import type { ChangeOwnPasswordDto, LoginDto, UpdateOwnProfileDto } from '../dto/auth.dto.js';
import { EmailOutboxService } from '../../email/services/email-outbox.service.js';
import { SessionService, type ClientMeta } from './session.service.js';
import { GRANTS } from '../../../common/access.js';

const WRONG = 'Wrong email/phone or password.';

/**
 * Sign-in for everyone – Superadmin, admins and staff – with an email OR a phone number and the
 * password they were given. Unknown accounts, wrong passwords and locked accounts take the same
 * time, so the answer never reveals which accounts exist (docs 05 §5.2).
 */
@Injectable()
export class AuthService {
  private readonly env = loadEnv();

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly emails: EmailOutboxService,
  ) {}

  private masked(id: Identifier): string {
    return id.kind === 'email' ? maskEmail(id.value) : maskPhone(id.value);
  }

  async login(dto: LoginDto, meta: ClientMeta) {
    const id = parseIdentifier(dto.login);
    if (!id) throw DomainError.badRequest('Enter a valid email or phone number.');

    const user = await this.prisma.user.findUnique({
      where: id.kind === 'email' ? { email: id.value } : { phone: id.value },
      include: { role: true },
    });
    if (!user) {
      await verifyPassword(dto.password, await dummyHash()); // same time as a real check
      await this.audit.record(null, { action: 'login.failed', target: this.masked(id), detail: { reason: 'unknown' } }, meta);
      throw DomainError.unauthorized(WRONG);
    }

    await this.checkPassword(user, dto.password, id, meta);

    // only after the right password, so a hold doesn't reveal which accounts exist
    if (user.status !== 'active') {
      await this.audit.record(null, { action: 'login.refused', target: `user:${user.id}`, detail: { reason: 'on_hold' } }, meta);
      throw DomainError.forbidden('Your account is on hold. Contact your admin.');
    }

    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const token = await this.sessions.create(user.id, meta);
    await this.audit.record(null, { action: 'login.ok', target: `user:${user.id}` }, meta);
    return { token, user: this.profile(user) };
  }

  /** Lock check, password check, counting wrong tries, and silent rehash of old hashes. */
  private async checkPassword(user: User, password: string, id: Identifier, meta: ClientMeta): Promise<void> {
    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      await verifyPassword(password, await dummyHash());
      const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
      throw new DomainError(429, `Too many wrong passwords. Wait ${minutes} minute${minutes === 1 ? '' : 's'} and try again.`);
    }

    if (!(await verifyPassword(password, user.passwordHash))) {
      // atomic +1 in the database: parallel wrong guesses can't all read the same old count
      const { failedLogins } = await this.prisma.user.update({
        where: { id: user.id },
        data: { failedLogins: { increment: 1 } },
        select: { failedLogins: true },
      });
      const lock = failedLogins >= this.env.LOGIN_MAX_FAILS;
      if (lock) {
        await this.prisma.user.update({
          where: { id: user.id },
          data: { failedLogins: 0, lockedUntil: new Date(Date.now() + this.env.LOGIN_LOCK_MINUTES * 60_000) },
        });
        await this.emails.queue({ to: user.email, toName: user.name, template: 'account.locked', data: { name: user.name, minutes: this.env.LOGIN_LOCK_MINUTES } });
      }
      await this.audit.record(null, { action: lock ? 'login.locked' : 'login.failed', target: `user:${user.id}`, detail: { via: this.masked(id) } }, meta);
      throw DomainError.unauthorized(WRONG);
    }

    const rehash = needsRehash(user.passwordHash) ? await hashPassword(password) : undefined;
    if (user.failedLogins > 0 || user.lockedUntil || rehash) {
      await this.prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, ...(rehash ? { passwordHash: rehash } : {}) } });
    }
  }

  async logout(who: AuthUser): Promise<void> {
    await this.sessions.revoke(who.sessionId);
    await this.audit.record(who, { action: 'logout', target: `user:${who.userId}` });
  }

  /** The person's own signed-in devices, newest use first ("Where you're signed in"). */
  async mySessions(who: AuthUser) {
    const rows = await this.prisma.session.findMany({
      where: { userId: who.userId, expiresAt: { gt: new Date() } },
      orderBy: { lastSeenAt: 'desc' },
      select: { id: true, createdAt: true, lastSeenAt: true, expiresAt: true, ip: true, userAgent: true },
    });
    return { items: rows.map((r) => ({ ...r, current: r.id === who.sessionId })) };
  }

  /** Sign out one of the person's other devices. The current one uses POST /logout. */
  async endSession(who: AuthUser, id: string) {
    if (id === who.sessionId) throw DomainError.badRequest('This is the device you are using. Use Sign out instead.');
    const s = await this.prisma.session.findUnique({ where: { id }, select: { userId: true } });
    if (!s || s.userId !== who.userId) throw DomainError.notFound('That sign-in');
    await this.sessions.revoke(id);
    await this.audit.record(who, { action: 'session.ended', target: `user:${who.userId}` });
    return { ok: true as const };
  }

  /** "Sign out everywhere else". */
  logoutOthers(who: AuthUser): Promise<number> {
    return this.sessions.revokeUser(who.userId, who.sessionId);
  }

  /** Who am I, with every screen's access level, so the app's menus match the server. */
  async me(who: AuthUser) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: who.userId }, include: { role: true } });
    return this.profile(user);
  }

  private profile(user: User & { role: Role }) {
    const role = { key: user.role.key, perms: parsePerms(user.role.perms), see: parseSee(user.role.see) };
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      employeeId: user.employeeId,
      lastLoginAt: user.lastLoginAt,
      role: { id: user.role.id, key: user.role.key, name: user.role.name },
      isSuperadmin: isSuperadmin(role),
      isAdmin: isAdmin(role),
      // saved records: what this person may correct (common/access.ts) – for the edit/delete buttons
      grants: isSuperadmin(role) ? [...GRANTS] : isAdmin(role) ? GRANTS.filter((g) => (user.grants ?? []).includes(g)) : [],
      records: {
        edit: isSuperadmin(role) || (isAdmin(role) && (user.grants ?? []).includes('records.edit')),
        delete: isSuperadmin(role) || (isAdmin(role) && (user.grants ?? []).includes('records.delete')),
      },
      see: { cost: canSee(role, 'cost'), profit: canSee(role, 'profit') },
      access: levelsFor(role, user.employeeId),
    };
  }

  /**
   * The Superadmin's own name, email, phone and linked employee (so an owner on the staff list gets
   * My work). Everyone else is updated by whoever manages them
   * (admins by the Superadmin, staff by admins), so only the Superadmin needs this.
   */
  async updateOwnProfile(who: AuthUser, dto: UpdateOwnProfileDto) {
    const { employeeId, ...fields } = dto;
    const user = await this.prisma.tx(async (tx) => {
      if (employeeId) {
        const e = await tx.employee.findUnique({ where: { id: employeeId }, select: { active: true, leftOn: true } });
        if (!e) throw DomainError.notFound('That employee');
        if (!e.active || e.leftOn) throw DomainError.badRequest('That employee has left.', { field: 'employeeId' });
        const taken = await tx.user.findFirst({ where: { employeeId, id: { not: who.userId } }, select: { name: true } });
        if (taken) throw DomainError.conflict(`That employee already has a login (${taken.name}).`, { field: 'employeeId' });
      }
      const before = employeeId === undefined ? undefined : (await tx.user.findUniqueOrThrow({ where: { id: who.userId }, select: { employeeId: true } })).employeeId;
      const u = await tx.user.update({ where: { id: who.userId }, data: { ...fields, ...(employeeId !== undefined ? { employeeId } : {}) }, include: { role: true } });
      if (!u.email && !u.phone) throw DomainError.badRequest('Keep an email or a phone number to sign in with.');
      await bumpBooksVersion(tx); // users[] in the books (name, email, linked employee)
      if (Object.keys(fields).length) await this.audit.inTx(tx, who, { action: 'profile.updated.self', target: `user:${who.userId}`, detail: { fields: Object.keys(fields) } });
      if (employeeId !== undefined && employeeId !== before) {
        await this.audit.inTx(tx, who, { action: employeeId ? 'user.linked' : 'user.unlinked', target: `user:${who.userId}`, detail: { employeeId: employeeId ?? before } });
      }
      return u;
    });
    forgetSignedInUsers(); // the name on every cached sign-in of this person
    return this.profile(user);
  }

  /** A signed-in person changes their own password; their other sessions end. */
  async changeOwnPassword(who: AuthUser, dto: ChangeOwnPasswordDto): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: who.userId } });
    if (!(await verifyPassword(dto.current, user.passwordHash))) throw DomainError.badRequest('Your current password is not right.');
    if (dto.current === dto.next) throw DomainError.badRequest('Choose a password different from the current one.');
    await this.prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(dto.next), passwordChangedAt: new Date() } });
    await this.sessions.revokeUser(user.id, who.sessionId);
    await this.audit.record(who, { action: 'password.changed.self', target: `user:${user.id}` });
    await this.emails.queue({ to: user.email, toName: user.name, template: 'account.password_changed', data: { name: user.name }, createdBy: user.id });
  }
}
