import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { DomainError } from '../../../common/errors/domain.error.js';
import { skipTake, toPage } from '../../../common/pagination.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { hashPassword } from '../../../infra/crypto/password.js';
import { PrismaService, type Tx } from '../../../infra/prisma/prisma.service.js';
import { bumpBooksVersion } from '../../../infra/prisma/counters.js';
import { forgetSignedInUsers } from '../../auth/services/auth-cache.js';
import type { AuthUser } from '../../auth/types/auth-context.js';

/** After a committed change to who someone is or what they may do: signed-in checks read it fresh. */
const committed = <T>(r: T): T => {
  forgetSignedInUsers();
  return r;
};
import { SessionService } from '../../auth/services/session.service.js';
import { EmailOutboxService } from '../../email/services/email-outbox.service.js';
import { SYSTEM_ROLES } from '../../roles/domain/permissions.js';
import type { CreateAdminDto, CreateUserDto, HoldDto, SetPasswordDto, UpdateUserDto, UserListQueryDto, GrantsDto } from '../dto/users.dto.js';
import { giveRoleRefusal, manageRefusal } from '../domain/users.rules.js';

/** Fields of a user that leave the server. Never the password hash. */
const PUBLIC_USER = {
  id: true, name: true, email: true, phone: true, status: true, holdReason: true, heldAt: true, heldBy: true,
  lockedUntil: true, lastLoginAt: true, passwordChangedAt: true, employeeId: true, createdBy: true, createdAt: true, grants: true,
  role: { select: { id: true, key: true, name: true } },
} satisfies Prisma.UserSelect;

type Target = { id: string; status: string; role: { key: string } };

/**
 * Accounts. Who may manage whom:
 *
 *   Superadmin account   nobody through the API (it changes its own password at /api/v1/me/password)
 *   Admin accounts       only the Superadmin
 *   everyone else        any Admin, and the Superadmin
 *
 * Accounts are created with an email and/or phone and a password the manager sets. A hold, a
 * password reset or a removal signs the person out everywhere at once. Nobody holds, removes or
 * changes the role of their own account.
 */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly emails: EmailOutboxService,
  ) {}

  // ---------------------------------------------------------------- rules

  private assertCanManage(who: AuthUser, target: Target): void {
    const refusal = manageRefusal(who.roleKey, target.role.key);
    if (refusal) throw DomainError.forbidden(refusal);
  }

  private assertCanGiveRole(who: AuthUser, roleKey: string): void {
    const refusal = giveRoleRefusal(who.roleKey, roleKey);
    if (refusal) throw DomainError.forbidden(refusal);
  }

  private assertNotSelf(who: AuthUser, userId: string, what: string): void {
    if (who.userId === userId) throw DomainError.badRequest(`You cannot ${what} your own account.`);
  }

  private async findTarget(tx: Tx, userId: string) {
    const u = await tx.user.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true, status: true, roleId: true, role: { select: { key: true } } } });
    if (!u) throw DomainError.notFound('That account');
    return u;
  }

  private async findRole(tx: Tx, roleId: string) {
    const r = await tx.role.findUnique({ where: { id: roleId }, select: { id: true, key: true, name: true } });
    if (!r) throw DomainError.badRequest('That role does not exist.');
    return r;
  }

  private async checkEmployee(tx: Tx, employeeId: string, exceptUserId?: string) {
    const e = await tx.employee.findUnique({ where: { id: employeeId }, select: { active: true, leftOn: true } });
    if (!e) throw DomainError.badRequest('That employee does not exist.', { field: 'employeeId' });
    if (!e.active || e.leftOn) throw DomainError.badRequest('That employee has left.', { field: 'employeeId' });
    const taken = await tx.user.findFirst({ where: { employeeId, ...(exceptUserId ? { id: { not: exceptUserId } } : {}) }, select: { name: true } });
    if (taken) throw DomainError.conflict(`That employee already has a login (${taken.name}).`, { field: 'employeeId' });
  }

  // ---------------------------------------------------------------- reads

  async list(q: UserListQueryDto, onlyRoleKey?: string) {
    const where: Prisma.UserWhereInput = {
      ...(onlyRoleKey ? { role: { key: onlyRoleKey } } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.roleId ? { roleId: q.roleId } : {}),
      ...(q.q
        ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { email: { contains: q.q.toLowerCase() } }, { phone: { contains: q.q.replace(/\D/g, '') || q.q } }] }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.user.findMany({ where, select: PUBLIC_USER, orderBy: [{ status: 'asc' }, { name: 'asc' }], ...skipTake(q) }),
      this.prisma.user.count({ where }),
    ]);
    return toPage(items, total, q);
  }

  async get(userId: string) {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: PUBLIC_USER });
    if (!u) throw DomainError.notFound('That account');
    return u;
  }

  // ---------------------------------------------------------------- changes

  async create(who: AuthUser, dto: CreateUserDto) {
    const passwordHash = await hashPassword(dto.password); // outside the transaction: ~60 ms of CPU
    return this.prisma.tx(async (tx) => {
      const role = await this.findRole(tx, dto.roleId);
      this.assertCanGiveRole(who, role.key);
      if (dto.employeeId) await this.checkEmployee(tx, dto.employeeId);
      const user = await tx.user.create({
        data: { name: dto.name, email: dto.email ?? null, phone: dto.phone ?? null, passwordHash, roleId: role.id, employeeId: dto.employeeId ?? null, createdBy: who.userId },
        select: PUBLIC_USER,
      });
      await bumpBooksVersion(tx); // users[] in the books
      await this.audit.inTx(tx, who, { action: 'user.created', target: `user:${user.id}`, detail: { role: role.key } });
      await this.emails.queue(
        { to: user.email, toName: user.name, template: 'account.created', data: { name: user.name, login: user.email ?? user.phone ?? '', role: role.name }, createdBy: who.userId },
        tx,
      );
      return user;
    });
  }

  /** Superadmin only (checked by the controller and again here). */
  createAdmin(who: AuthUser, dto: CreateAdminDto) {
    return this.create(who, { ...dto, roleId: SYSTEM_ROLES.admin.id });
  }

  async update(who: AuthUser, userId: string, dto: UpdateUserDto) {
    return this.prisma.tx(async (tx) => {
      const target = await this.findTarget(tx, userId);
      this.assertCanManage(who, target);

      const data: Prisma.UserUncheckedUpdateInput = {};
      if (dto.name !== undefined) data.name = dto.name;
      if (dto.email !== undefined) data.email = dto.email;
      if (dto.phone !== undefined) data.phone = dto.phone;
      if (dto.employeeId !== undefined) {
        if (dto.employeeId) await this.checkEmployee(tx, dto.employeeId, userId);
        data.employeeId = dto.employeeId;
      }
      if (dto.roleId && dto.roleId !== target.roleId) {
        this.assertNotSelf(who, userId, 'change the role of');
        const role = await this.findRole(tx, dto.roleId);
        this.assertCanGiveRole(who, role.key);
        data.roleId = role.id;
        // the record rights belong to the admin role: another role drops them
        if (role.key !== SYSTEM_ROLES.admin.key) data.grants = [];
      }

      const user = await tx.user.update({ where: { id: userId }, data, select: PUBLIC_USER });
      if (!user.email && !user.phone) throw DomainError.badRequest('An account needs an email or a phone number.');
      await bumpBooksVersion(tx); // users[] in the books
      await this.audit.inTx(tx, who, {
        action: data.roleId ? 'user.role.changed' : 'user.updated',
        target: `user:${userId}`,
        detail: { fields: Object.keys(data), ...(data.roleId ? { role: user.role.key } : {}) },
      });
      return user;
    }).then(committed);
  }

  /**
   * The Superadmin gives an admin rights over saved records (common/access.ts GRANTS):
   * 'records.edit' corrects a posted payment, expense or transfer; 'records.delete' removes one,
   * and removes returns, stock adjustments, workshop runs, payroll runs and final bills.
   * Replaces the admin's list; [] takes every right away. Live at once (signed-in cache cleared).
   */
  async setGrants(who: AuthUser, userId: string, dto: GrantsDto) {
    return this.prisma.tx(async (tx) => {
      const target = await this.findTarget(tx, userId);
      if (target.role.key !== SYSTEM_ROLES.admin.key) throw DomainError.badRequest('Only an admin can be given these rights. Make the account an admin first.');
      const grants = [...new Set(dto.grants)].sort();
      const user = await tx.user.update({ where: { id: userId }, data: { grants }, select: PUBLIC_USER });
      await this.audit.inTx(tx, who, { action: 'user.grants.changed', target: `user:${userId}`, detail: { grants } });
      return user;
    }).then(committed);
  }

  /** A new password for someone. They are signed out everywhere and sign in with the new one. */
  async setPassword(who: AuthUser, userId: string, dto: SetPasswordDto) {
    const passwordHash = await hashPassword(dto.password);
    await this.prisma.tx(async (tx) => {
      const target = await this.findTarget(tx, userId);
      this.assertCanManage(who, target);
      await tx.user.update({ where: { id: userId }, data: { passwordHash, passwordChangedAt: new Date(), failedLogins: 0, lockedUntil: null } });
      await this.audit.inTx(tx, who, { action: 'user.password.reset', target: `user:${userId}` });
      await this.emails.queue({ to: target.email, toName: target.name, template: 'account.password_reset', data: { name: target.name }, createdBy: who.userId }, tx);
    });
    await this.sessions.revokeUser(userId, who.userId === userId ? who.sessionId : undefined);
    return { ok: true };
  }

  /** Restrict an account: it cannot sign in, and is signed out everywhere now. */
  async hold(who: AuthUser, userId: string, dto: HoldDto) {
    this.assertNotSelf(who, userId, 'hold');
    const user = await this.prisma.tx(async (tx) => {
      const target = await this.findTarget(tx, userId);
      this.assertCanManage(who, target);
      if (target.status === 'on_hold') throw DomainError.badRequest('That account is already on hold.');
      const u = await tx.user.update({
        where: { id: userId },
        data: { status: 'on_hold', holdReason: dto.reason, heldAt: new Date(), heldBy: who.userId },
        select: PUBLIC_USER,
      });
      await bumpBooksVersion(tx); // users[] in the books
      await this.audit.inTx(tx, who, { action: 'user.held', target: `user:${userId}`, detail: { reason: dto.reason } });
      await this.emails.queue({ to: target.email, toName: target.name, template: 'account.held', data: { name: target.name, reason: dto.reason }, createdBy: who.userId }, tx);
      return u;
    });
    await this.sessions.revokeUser(userId);
    return user;
  }

  async release(who: AuthUser, userId: string) {
    return this.prisma.tx(async (tx) => {
      const target = await this.findTarget(tx, userId);
      this.assertCanManage(who, target);
      if (target.status === 'active') throw DomainError.badRequest('That account is not on hold.');
      const u = await tx.user.update({
        where: { id: userId },
        data: { status: 'active', holdReason: null, heldAt: null, heldBy: null, failedLogins: 0, lockedUntil: null },
        select: PUBLIC_USER,
      });
      await bumpBooksVersion(tx); // users[] in the books
      await this.audit.inTx(tx, who, { action: 'user.released', target: `user:${userId}` });
      await this.emails.queue({ to: target.email, toName: target.name, template: 'account.released', data: { name: target.name }, createdBy: who.userId }, tx);
      return u;
    }).then(committed);
  }

  /** Clear a lockout after too many wrong passwords, without changing the password. */
  async unlock(who: AuthUser, userId: string) {
    return this.prisma.tx(async (tx) => {
      this.assertCanManage(who, await this.findTarget(tx, userId));
      const u = await tx.user.update({ where: { id: userId }, data: { failedLogins: 0, lockedUntil: null }, select: PUBLIC_USER });
      await this.audit.inTx(tx, who, { action: 'user.unlocked', target: `user:${userId}` });
      return u;
    }).then(committed);
  }

  async remove(who: AuthUser, userId: string) {
    this.assertNotSelf(who, userId, 'remove');
    await this.prisma.tx(async (tx) => {
      this.assertCanManage(who, await this.findTarget(tx, userId));
      await this.audit.inTx(tx, who, { action: 'user.removed', target: `user:${userId}` });
      await tx.user.delete({ where: { id: userId } }); // sessions go with it (ON DELETE CASCADE)
      await bumpBooksVersion(tx); // users[] in the books
    });
    forgetSignedInUsers();
    return { ok: true };
  }
}
