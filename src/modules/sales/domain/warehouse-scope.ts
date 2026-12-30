import { postingOf } from '../../../shared/domain/calc/postings.js';
import { todayISO } from '../../../common/dates.js';
import { Prisma } from '@prisma/client';
import { hasLevel } from '../../../common/access.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import type { Tx } from '../../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import type { Db } from '../../../shared/domain/types.js';

// Office screens already have independent access to the company's sales.
export const hasSalesView = (who: AuthUser) =>
  hasLevel(who, ['sell', 'dealers', 'cashbook', 'reports', 'sales-analytics', 'insights', 'dashboard', 'courier', 'accounts'], 'view');

export function tracksHandoffsOnly(who: AuthUser) {
  return !hasSalesView(who) && hasLevel(who, ['warehouse', 'deliveries'], 'view');
}

export function booksSite(db: Db, who: AuthUser) {
  if (!who.employeeId) return undefined;
  const employee = db.employees.find(e => e.id === who.employeeId);
  return employee ? postingOf(db, employee, todayISO()).place?.siteId : undefined;
}

// Resolve the workplace from current records, including for queued writes.
export async function handoffScope(db: Tx, who: AuthUser): Promise<Prisma.InvoiceWhereInput> {
  if (!tracksHandoffsOnly(who)) return {};
  const [place] = who.employeeId ? await db.$queryRaw<{ siteId: string | null }[]>`
    SELECT w."siteId" FROM "Employee" e JOIN "WorkPlace" w ON w.id = COALESCE((
      SELECT t."toId" FROM "StaffTransfer" t WHERE t."employeeId" = e.id AND NOT t.cancelled
        AND t.date <= ${todayISO()}::date ORDER BY t.date DESC, t.at DESC LIMIT 1
    ), e."placeId")
    WHERE e.id = ${who.employeeId}::uuid` : [];
  return {
    status: 'final', sample: false,
    ...(place?.siteId ? { warehouseId: place.siteId }
      : hasLevel(who, 'deliveries', 'view') ? { OR: [{ warehouseId: { not: null } }, { requiresWarehouse: false }] }
      : { warehouseId: { not: null } }),
  };
}

export async function queueScope(db: Tx, who: AuthUser) {
  const scope = await handoffScope(db, who);
  if (!scope.status) return Prisma.empty;
  if (typeof scope.warehouseId === 'string') return Prisma.sql`AND NOT i.sample AND i."warehouseId" = ${scope.warehouseId}::uuid`;
  return scope.warehouseId ? Prisma.sql`AND NOT i.sample AND i."warehouseId" IS NOT NULL` : Prisma.sql`AND NOT i.sample`;
}

export async function checkHandoff(db: Tx, who: AuthUser, invoiceId: string) {
  if (!tracksHandoffsOnly(who)) return;
  const scope = await handoffScope(db, who);
  if (!await db.invoice.findFirst({ where: { id: invoiceId, ...scope }, select: { id: true } }))
    throw DomainError.forbidden('This bill is outside your warehouse assignments.');
}
