/**
 * Alerts (the bell): worked out from the books by the app's own rules (calc/notifications.ts), so
 * they never disagree with the screens. A person sees only alerts for screens their role can open,
 * plus those meant for them alone (their leave answer, their transfer). Read state is stored per
 * person (NotificationRead), so it follows them to every device.
 */
import { Injectable } from '@nestjs/common';
import { notifications, NOTICE_KINDS, type Notice } from '../../../shared/domain/calc/notifications.js';
import { invSubtotal } from '../../../shared/domain/calc/dealers.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { roleOf, type AuthUser } from '../../auth/types/auth-context.js';
import { BooksService } from '../../books/books.service.js';
import { isAdminUser } from '../../../common/access.js';
import { addDays, todayISO } from '../../../common/dates.js';
import type { Db } from '../../../shared/domain/types.js';
import { levelFor, type PageId } from '../../roles/domain/permissions.js';
import type { NoticeQueryDto } from '../dto/notifications.dto.js';

/**
 * Bill approval (docs 11): bills waiting for an admin, to admins; the answer, to the person who
 * sent the bill (for a week). Ids are stable per situation, so a read mark sticks until it changes.
 */
export function billApprovalNotices(db: Db, who: AuthUser): Notice[] {
  const today = todayISO();
  const weekAgo = addDays(today, -7);
  const dealer = new Map(db.dealers.map((x) => [x.id, x.name]));
  const total = (i: Db['invoices'][number]) => invSubtotal(i) - (i.discount || 0);
  const out: Notice[] = [];
  for (const i of db.invoices) {
    const a = i.approval;
    const key = (i as { uuid?: string }).uuid ?? i.id;
    if (i.status === 'pending' && isAdminUser(who)) {
      out.push({
        id: `bill-pending:${key}:${a?.submittedOn ?? i.date}`, kind: 'sales', tone: 'warn', page: 'sell', to: 'sell', date: a?.submittedOn ?? i.date, rank: 80,
        title: `Bill waiting for approval: ${dealer.get(i.dealerId) ?? 'a dealer'}, Tk ${Math.round(total(i)).toLocaleString('en-IN')}`,
        body: `${a?.submittedByName ?? 'Someone'} sent it${a?.submittedOn ? ` on ${a.submittedOn}` : ''}. Approve it or send it back.`,
      });
    }
    if (a?.submittedBy === who.userId && a.decidedOn && a.decidedOn >= weekAgo) {
      if (i.status === 'final') {
        out.push({ id: `bill-approved:${key}`, kind: 'sales', tone: 'good', page: 'sell', to: 'sell', date: a.decidedOn, rank: 40, title: `Bill ${i.id} approved`, body: `${a.decidedByName ?? 'An admin'} approved your bill for ${dealer.get(i.dealerId) ?? 'the dealer'}. It now waits in Delivery.` });
      } else if (i.status === 'declined') {
        out.push({ id: `bill-declined:${key}:${a.decidedOn}`, kind: 'sales', tone: 'warn', page: 'sell', to: 'sell', date: a.decidedOn, rank: 60, title: `Bill declined: ${a.note ?? ''}`.trim(), body: `${a.decidedByName ?? 'An admin'} sent back your bill for ${dealer.get(i.dealerId) ?? 'the dealer'}. Change it and send it again, or delete it.` });
      }
    }
  }
  return out;
}

/** Read marks for alerts that no longer exist are cleaned up after this long. */
const KEEP_READ_DAYS = 90;

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly books: BooksService,
  ) {}

  /** The alerts this person may see, newest situation first. */
  private async mine(who: AuthUser): Promise<Notice[]> {
    const db = await this.books.get();
    const role = roleOf(who);
    const shared = notifications(db).filter(
      (n) => (n.forEmployee ? n.forEmployee === who.employeeId : levelFor(role, who.employeeId, n.page as PageId) !== 'none'),
    );
    return [...billApprovalNotices(db, who), ...shared].sort((a, b) => b.rank - a.rank);
  }

  async list(who: AuthUser, q: NoticeQueryDto) {
    const [all, read] = await Promise.all([
      this.mine(who),
      this.prisma.notificationRead.findMany({ where: { userId: who.userId }, select: { noticeId: true } }),
    ]);
    const seen = new Set(read.map((r) => r.noticeId));
    const items = all
      .filter((n) => !q.kind || n.kind === q.kind)
      .map((n) => ({ ...n, read: seen.has(n.id) }))
      .filter((n) => q.unread === undefined || n.read !== q.unread);
    return { items, unread: all.filter((n) => !seen.has(n.id)).length, total: all.length, kinds: NOTICE_KINDS };
  }

  /** Just the badge number – cheap enough to poll. */
  async count(who: AuthUser) {
    const { unread } = await this.list(who, {});
    return { unread };
  }

  async markRead(who: AuthUser, ids: string[]) {
    await this.prisma.notificationRead.createMany({ data: [...new Set(ids)].map((noticeId) => ({ userId: who.userId, noticeId })), skipDuplicates: true });
    return this.count(who);
  }

  async markAllRead(who: AuthUser) {
    const all = await this.mine(who);
    if (all.length) await this.prisma.notificationRead.createMany({ data: all.map((n) => ({ userId: who.userId, noticeId: n.id })), skipDuplicates: true });
    // forget read marks of alerts long gone, so the table stays small
    await this.prisma.notificationRead.deleteMany({ where: { userId: who.userId, readAt: { lt: new Date(Date.now() - KEEP_READ_DAYS * 864e5) }, noticeId: { notIn: all.map((n) => n.id) } } });
    return { unread: 0 };
  }

  async markUnread(who: AuthUser, ids: string[]) {
    await this.prisma.notificationRead.deleteMany({ where: { userId: who.userId, noticeId: { in: ids } } });
    return this.count(who);
  }
}
