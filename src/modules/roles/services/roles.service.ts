import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { DomainError } from '../../../common/errors/domain.error.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { forgetSignedInUsers } from '../../auth/services/auth-cache.js';
import type { AuthUser } from '../../auth/types/auth-context.js';

const committed = <T>(r: T): T => {
  forgetSignedInUsers();
  return r;
};
import { PAGES, parsePerms, parseSee } from '../domain/permissions.js';
import type { RoleDto, UpdateRoleDto } from '../dto/roles.dto.js';

const keyFor = (name: string) =>
  (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'role') + '-' + randomBytes(3).toString('hex');

/**
 * Roles and what each may do per screen (admins only). The two system roles – Superadmin and
 * Admin – can do everything and cannot be edited or removed.
 */
@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** The screens the role editor shows. */
  pages() {
    return PAGES.filter(([id]) => id !== 'settings').map(([id, label]) => ({ id, label }));
  }

  async list() {
    const roles = await this.prisma.role.findMany({
      orderBy: [{ system: 'desc' }, { name: 'asc' }],
      include: { _count: { select: { users: true } } },
    });
    return roles.map((r) => ({
      id: r.id, key: r.key, name: r.name, system: r.system,
      perms: parsePerms(r.perms), see: parseSee(r.see), users: r._count.users,
    }));
  }

  create(who: AuthUser, dto: RoleDto) {
    return this.prisma.tx(async (tx) => {
      const role = await tx.role.create({
        data: {
          key: keyFor(dto.name),
          name: dto.name,
          perms: parsePerms(dto.perms) as Prisma.InputJsonValue,
          see: parseSee(dto.see) as Prisma.InputJsonValue,
        },
      });
      await this.audit.inTx(tx, who, { action: 'role.created', target: `role:${role.id}`, detail: { name: role.name } });
      return { id: role.id, key: role.key, name: role.name };
    });
  }

  /** Access is read on every request, so a change is live at once for everyone with the role. */
  update(who: AuthUser, roleId: string, dto: UpdateRoleDto) {
    return this.prisma.tx(async (tx) => {
      const role = await tx.role.findUnique({ where: { id: roleId } });
      if (!role) throw DomainError.notFound('That role');
      if (role.system) throw DomainError.badRequest('Superadmin and Admin can always do everything; they cannot be changed.');
      const updated = await tx.role.update({
        where: { id: roleId },
        data: {
          ...(dto.name ? { name: dto.name } : {}),
          ...(dto.perms ? { perms: parsePerms(dto.perms) as Prisma.InputJsonValue } : {}),
          ...(dto.see ? { see: parseSee(dto.see) as Prisma.InputJsonValue } : {}),
        },
      });
      await this.audit.inTx(tx, who, { action: 'role.updated', target: `role:${roleId}`, detail: { fields: Object.keys(dto) } });
      return { id: updated.id, key: updated.key, name: updated.name, perms: parsePerms(updated.perms), see: parseSee(updated.see) };
    }).then(committed);
  }

  remove(who: AuthUser, roleId: string) {
    return this.prisma.tx(async (tx) => {
      const role = await tx.role.findUnique({ where: { id: roleId }, include: { _count: { select: { users: true } } } });
      if (!role) throw DomainError.notFound('That role');
      if (role.system) throw DomainError.badRequest('Superadmin and Admin cannot be removed.');
      if (role._count.users > 0) throw DomainError.conflict(`${role._count.users} account(s) still use this role. Give them another role first.`);
      await tx.role.delete({ where: { id: roleId } });
      await this.audit.inTx(tx, who, { action: 'role.removed', target: `role:${roleId}`, detail: { name: role.name } });
      return { ok: true };
    }).then(committed);
  }
}
