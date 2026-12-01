/**
 * The audit log screen (docs 05 §5.8): who did what, when, from where. Admins only. Read-only –
 * entries are written by AuditService inside each change's transaction and never edited.
 */
import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { requireAdmin } from '../../../common/access.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { skipTake, toPage } from '../../../common/pagination.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../../auth/types/auth-context.js';

export interface AuditQuery {
  page: number;
  size: number;
  /** action or its start: "invoice." gives every invoice change */
  action?: string;
  actorId?: string;
  /** target or its start: "invoice:<uuid>", "product:" */
  target?: string;
  from?: string;
  to?: string;
}

/** Business days are Dhaka days: from 00:00 to 24:00 Dhaka time. */
const dhaka = (day: string, end = false) => new Date(`${day}T${end ? '24:00:00' : '00:00:00'}+06:00`);

@Injectable()
export class AuditLogService {
  constructor(private readonly prisma: PrismaService) {}

  async list(who: AuthUser, q: AuditQuery) {
    requireAdmin(who);
    if (q.from && q.to && q.from > q.to) throw DomainError.badRequest('"From" must be on or before "To".');
    const where: Prisma.AuditLogWhereInput = {
      ...(q.action ? { action: { startsWith: q.action } } : {}),
      ...(q.actorId ? { actorId: q.actorId } : {}),
      ...(q.target ? { target: { startsWith: q.target } } : {}),
      ...(q.from || q.to ? { at: { ...(q.from ? { gte: dhaka(q.from) } : {}), ...(q.to ? { lt: dhaka(q.to, true) } : {}) } } : {}),
    };
    const [rows, total] = await Promise.all([this.prisma.auditLog.findMany({ where, orderBy: { at: 'desc' }, ...skipTake(q) }), this.prisma.auditLog.count({ where })]);
    const ids = [...new Set(rows.map((r) => r.actorId).filter((x): x is string => !!x && /^[0-9a-f-]{36}$/i.test(x)))];
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
    const names = new Map(users.map((u) => [u.id, u.name]));
    return toPage(
      rows.map((r) => ({ ...r, id: r.id.toString(), actorName: r.actorId ? (names.get(r.actorId) ?? null) : null })),
      total,
      q,
    );
  }

  /** The action names in use, for the filter list. */
  async actions(who: AuthUser) {
    requireAdmin(who);
    const rows = await this.prisma.auditLog.groupBy({ by: ['action'], _count: { _all: true }, orderBy: { action: 'asc' } });
    return { items: rows.map((r) => ({ action: r.action, count: r._count._all })) };
  }
}
